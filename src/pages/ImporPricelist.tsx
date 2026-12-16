import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import PemetaanKolom from "../components/PemetaanKolom";
import { ambilSemua, cek, hargaBerlaku, kodeDi, supabase, type Barang, type HargaBerlaku, type Pabrik } from "../lib/supabase";
import { bacaSheet, fmtHargaSatuan, fmtRp, hargaNet, hargaPerSatuan, hariIni, keAngka, keBase64, normalDiskon, normalNama, potong } from "../lib/util";
import { bacaStok, type Stok } from "../lib/stok";

interface Item {
  kode_pabrik: string;
  nama: string;
  isi_per_coly: number | null;
  isi_satuan: string;
  harga: number;
  diskon: string;
  /** promo / catatan khusus barang ini, disimpan bersama harganya */
  keterangan: string;
  catatan?: string;
  /** undefined = cocokkan otomatis, null = barang baru, angka = id barang yang dipilih manual */
  pasangan?: number | null;
  /** hasil pencocokan AI, untuk ditampilkan supaya dicek */
  ai?: { yakin: "tinggi" | "sedang" | "rendah"; alasan: string };
}

const FIELDS = [
  { key: "kode_pabrik", label: "Kode barang pabrik", tebak: ["kode", "code", "art"] },
  { key: "nama", label: "Nama barang", wajib: true, tebak: ["nama", "name", "barang", "item", "description", "uraian"] },
  { key: "isi_per_coly", label: "Isi per coly", tebak: ["isi", "qty/", "pcs/", "per dus", "per coly", "packing"] },
  { key: "isi_satuan", label: "Satuan isi (pcs/lusin)", tebak: ["satuan", "unit"] },
  { key: "harga", label: "Harga per coly", wajib: true, tebak: ["harga", "price", "hrg"] },
  { key: "diskon", label: "Diskon", tebak: ["disc", "diskon", "potongan"] },
  { key: "keterangan", label: "Keterangan / promo", tebak: ["keterangan", "promo", "catatan", "bonus"] },
];

type Langkah = "pilih" | "petakan" | "baca" | "tinjau";

export default function ImporPricelist() {
  const nav = useNavigate();
  const [pabrik, setPabrik] = useState<Pabrik[]>([]);
  const [pabrikId, setPabrikId] = useState("");
  const [nama, setNama] = useState("");
  const [berlaku, setBerlaku] = useState(hariIni());
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<"file" | "chat">("file");
  const [teksChat, setTeksChat] = useState("");
  const [rows, setRows] = useState<unknown[][]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [diskonSemua, setDiskonSemua] = useState("");
  const [langkah, setLangkah] = useState<Langkah>("pilih");
  const [catatanAI, setCatatanAI] = useState("");
  const [infoBaca, setInfoBaca] = useState("");
  const [prosesAI, setProsesAI] = useState("");
  const [galat, setGalat] = useState("");
  const [proses, setProses] = useState(false);
  const [barang, setBarang] = useState<Barang[]>([]);
  const [hargaLama, setHargaLama] = useState<Map<number, HargaBerlaku>>(new Map());
  const [stok, setStok] = useState<Map<string, Stok>>(new Map());

  useEffect(() => { supabase.from("pabrik").select("*").order("nama").then(({ data }) => setPabrik(data ?? [])); }, []);

  const pb = pabrik.find((p) => p.id === Number(pabrikId));
  const jenis = file ? (file.type === "application/pdf" ? "pdf" : file.type.startsWith("image/") ? "foto" : file.type === "text/plain" ? "chat" : "excel") : null;
  /** Harga yang berlaku sekarang (per coly), untuk AI saat membaca chat perubahan harga. */
  const daftarHarga = (b: Barang[], h: Map<number, HargaBerlaku>) => b.filter((x) => x.aktif)
    .map((x) => { const hh = h.get(x.id); return [x.kode_pabrik ?? "-", x.nama, x.isi_per_coly ? `isi ${x.isi_per_coly} ${x.isi_satuan ?? ""}` : "isi ?",
      hh ? `harga/coly ${hh.harga}${hh.diskon ? ` disc ${hh.diskon}` : ""}` : "belum ada harga"].join(" | "); }).join("\n");

  async function mulai() {
    if (!pb || !file) return;
    setGalat("");
    if (!nama) setNama(`${pb.nama} ${berlaku}`);
    const [b, h] = await Promise.all([
      ambilSemua<Barang>((a, z) => supabase.from("barang").select("*").eq("pabrik_id", pb.id).range(a, z)),
      // harga yang berlaku sehari sebelum pricelist ini, untuk perbandingan
      hargaBerlaku(new Date(new Date(berlaku).getTime() - 86400000).toISOString().slice(0, 10)),
    ]);
    setBarang(b);
    setHargaLama(h);
    bacaStok().then(setStok).catch(() => setStok(new Map()));

    if (jenis === "excel") {
      try {
        setRows(await bacaSheet(file));
        setLangkah("petakan");
      } catch (e: any) { setGalat(`File tidak bisa dibaca: ${e.message}`); }
      return;
    }

    setLangkah("baca");
    setProses(true);
    try {
      const base64 = await keBase64(file);
      // PDF dibaca per halaman (paralel) supaya tiap panggilan selesai jauh di bawah batas waktu server
      let halaman = 1;
      if (jenis === "pdf") {
        try {
          const { PDFDocument } = await import("pdf-lib");
          halaman = (await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true })).getPageCount();
        } catch { halaman = 1; }
      }
      const baca = async (hal?: number) => {
        const { data, error } = await supabase.functions.invoke("baca-pricelist", {
          body: { file_base64: base64, media_type: file.type, pabrik: pb.nama, ...(hal ? { halaman: hal, total_halaman: halaman } : {}),
            ...(jenis === "chat" ? { daftar_harga: daftarHarga(b, h) } : {}),
            // catatan di menu Pabrik dipakai sebagai aturan khusus, mis. "Supreme = rata-rata Tosca, Coklat, Ungu"
            ...(pb.catatan?.trim() ? { aturan_pabrik: pb.catatan.trim() } : {}) },
        });
        if (error) {
          let pesan = error.message;
          try { pesan = (await (error as any).context.json()).error ?? pesan; } catch { /* biarkan */ }
          if ((error as any).context?.status === 546) pesan = "waktu proses habis";
          throw new Error(hal ? `halaman ${hal}: ${pesan}` : pesan);
        }
        return data as { berlaku_dari: string | null; baris: any[]; catatan: string };
      };
      let hasil: { berlaku_dari: string | null; baris: any[]; catatan: string }[];
      if (halaman <= 1) {
        setInfoBaca("Membaca dengan AI…");
        hasil = [await baca()];
      } else {
        hasil = new Array(halaman);
        let selesai = 0;
        setInfoBaca(`Membaca ${halaman} halaman dengan AI… (0/${halaman} selesai)`);
        const antrian = Array.from({ length: halaman }, (_, i) => i + 1);
        await Promise.all(Array.from({ length: Math.min(3, halaman) }, async () => {
          for (let hal = antrian.shift(); hal; hal = antrian.shift()) {
            hasil[hal - 1] = await baca(hal);
            setInfoBaca(`Membaca ${halaman} halaman dengan AI… (${++selesai}/${halaman} selesai)`);
          }
        }));
      }
      const data = {
        berlaku_dari: hasil.find((h) => h.berlaku_dari)?.berlaku_dari ?? null,
        catatan: [...new Set(hasil.map((h) => h.catatan?.trim()).filter(Boolean))].join(" "),
        baris: hasil.flatMap((h) => h.baris),
      };
      if (data.berlaku_dari) setBerlaku(data.berlaku_dari);
      // barang tanpa harga (mis. harga baru "KOSONG") tidak disimpan: harga lama bukan acuan
      const tanpaHarga = (data.baris as any[]).filter((r) => !(Number(r.harga) > 0));
      setCatatanAI([data.catatan ?? "", tanpaHarga.length
        ? `${tanpaHarga.length} barang tanpa harga (baru) dilewati: ${tanpaHarga.map((r) => r.nama).join(", ")}.` : ""].filter(Boolean).join(" "));
      setItems((data.baris as any[]).filter((r) => Number(r.harga) > 0).map((r) => {
        const isi = r.isi_per_coly ?? null;
        const perIsi = r.harga_per === "isi" && isi;
        return {
          kode_pabrik: r.kode_pabrik ?? "",
          nama: r.nama,
          isi_per_coly: isi,
          isi_satuan: r.isi_satuan ?? "",
          harga: perIsi ? r.harga * isi : r.harga,
          diskon: normalDiskon(r.diskon),
          keterangan: r.keterangan ?? "",
          catatan: perIsi ? `harga per ${r.isi_satuan || "isi"} ${fmtRp(r.harga)} × ${isi}` : r.harga_per === "isi" ? "harga per isi, isi per coly tidak diketahui" : undefined,
        };
      }));
      setLangkah("tinjau");
    } catch (e: any) {
      setGalat(`Gagal membaca file: ${e.message}`);
      setLangkah("pilih");
    }
    setProses(false);
  }

  function dariExcel(hasil: Record<string, unknown>[]) {
    setItems(hasil
      .map((r) => ({
        kode_pabrik: String(r.kode_pabrik ?? "").trim(),
        nama: String(r.nama ?? "").trim(),
        isi_per_coly: keAngka(r.isi_per_coly),
        isi_satuan: String(r.isi_satuan ?? "").trim(),
        harga: keAngka(r.harga) ?? NaN,
        diskon: normalDiskon(r.diskon),
        keterangan: String(r.keterangan ?? "").trim(),
      }))
      .filter((r) => r.nama && !isNaN(r.harga)));
    setLangkah("tinjau");
  }

  // kode pabrik yang muncul lebih dari sekali di file ini
  const kodeDobel = useMemo(() => {
    const n = new Map<string, number>();
    for (const it of items) { const k = it.kode_pabrik.trim().toLowerCase(); if (k) n.set(k, (n.get(k) ?? 0) + 1); }
    return new Set([...n].filter(([, c]) => c > 1).map(([k]) => k));
  }, [items]);
  // cocokkan dengan barang yang sudah ada: pilihan manual, kode pabrik, lalu nama (dengan/tanpa nama merek)
  const bMap = useMemo(() => new Map(barang.map((b) => [b.id, b])), [barang]);
  const cocok = useMemo(() => {
    const perKode = new Map(barang.filter((b) => b.kode_pabrik).map((b) => [b.kode_pabrik!.toLowerCase(), b]));
    const perKodeAcc = new Map(barang.filter((b) => b.kode_accurate).map((b) => [b.kode_accurate!.toLowerCase(), b]));
    const perNama = new Map(barang.map((b) => [normalNama(b.nama), b]));
    const merek = pb ? ` ${pb.nama.toLowerCase()}` : "";
    const tanpaMerek = (n: string) => (merek && n.endsWith(merek) ? n.slice(0, -merek.length) : n);
    return items.map((i) => {
      if (i.pasangan === null) return null;
      if (i.pasangan != null) return bMap.get(i.pasangan) ?? null;
      const k = i.kode_pabrik.trim().toLowerCase();
      // kode yang muncul lebih dari sekali di file tidak bisa dipakai untuk mencocokkan (beda varian)
      return (k && !kodeDobel.has(k) && (perKode.get(k) || perKodeAcc.get(k))) || perNama.get(tanpaMerek(normalNama(i.nama))) || null;
    });
  }, [items, barang, bMap, pb, kodeDobel]);

  /** "YY0246 — Amora Basket" untuk pilihan manual */
  const labelBarang = (b: Barang) => `${b.kode_accurate ?? b.kode_pabrik ?? "-"} — ${b.nama}`;
  const perLabel = useMemo(() => new Map(barang.map((b) => [labelBarang(b), b])), [barang]);

  /** Minta AI memasangkan baris yang belum cocok dengan master barang pabrik ini. */
  async function cocokkanAI() {
    const belum = items.map((it, i) => ({ it, i })).filter(({ it, i }) => !cocok[i] && it.pasangan === undefined);
    const dipakai = new Set(cocok.filter(Boolean).map((b) => b!.id));
    const kandidat = barang.filter((b) => !dipakai.has(b.id))
      .map((b) => ({ id: b.id, kode_accurate: b.kode_accurate, nama: b.nama, isi_per_coly: b.isi_per_coly, isi_satuan: b.isi_satuan }));
    if (!belum.length || !kandidat.length) return;
    setGalat("");
    const hasil = new Map<number, { barang_id: number | null; yakin: "tinggi" | "sedang" | "rendah"; alasan: string }>();
    try {
      const kelompok = potong(belum, 60);
      for (const [n, k] of kelompok.entries()) {
        setProsesAI(`AI mencocokkan ${belum.length} barang… (${n + 1}/${kelompok.length})`);
        const { data, error } = await supabase.functions.invoke("cocokkan-barang", {
          body: {
            pabrik: pb?.nama,
            baris: k.map(({ it, i }) => ({ i, kode: it.kode_pabrik, nama: it.nama, isi_per_coly: it.isi_per_coly, isi_satuan: it.isi_satuan })),
            kandidat,
          },
        });
        if (error) {
          let pesan = error.message;
          try { pesan = (await (error as any).context.json()).error ?? pesan; } catch { /* biarkan */ }
          throw new Error(pesan);
        }
        for (const c of data.cocok) hasil.set(c.i, c);
      }
      // satu master barang hanya untuk satu baris: yang keyakinannya lebih tinggi menang
      const peringkat = { tinggi: 3, sedang: 2, rendah: 1 };
      const pemilik = new Map<number, number>();
      for (const [i, c] of hasil) {
        if (c.barang_id == null) continue;
        const lain = pemilik.get(c.barang_id);
        if (lain == null || peringkat[c.yakin] > peringkat[hasil.get(lain)!.yakin]) pemilik.set(c.barang_id, i);
      }
      const menang = new Set(pemilik.values());
      setItems((lama) => lama.map((it, i) => {
        const c = hasil.get(i);
        if (!c || c.barang_id == null || !menang.has(i)) return it;
        return { ...it, pasangan: c.barang_id, ai: { yakin: c.yakin, alasan: c.alasan } };
      }));
      setProsesAI(`AI memasangkan ${menang.size} dari ${belum.length} barang. Cek yang bertanda AI sebelum menyimpan.`);
    } catch (e: any) {
      setProsesAI("");
      setGalat(`Pencocokan AI gagal: ${e.message}`);
    }
  }
  const jumlahBelum = items.filter((it, i) => !cocok[i] && it.pasangan === undefined).length;

  const ringkasan = useMemo(() => {
    const r = { baru: 0, naik: 0, turun: 0, sama: 0, hilang: 0 };
    const dipakai = new Set<number>();
    items.forEach((it, i) => {
      const b = cocok[i];
      if (!b) { r.baru++; return; }
      dipakai.add(b.id);
      const lama = hargaLama.get(b.id);
      if (!lama) return; // sudah ada di master, harga pertama kali
      const d = hargaNet(it.harga, it.diskon || diskonSemua) - hargaNet(lama.harga, lama.diskon);
      if (Math.abs(d) < 0.5) r.sama++; else if (d > 0) r.naik++; else r.turun++;
    });
    r.hilang = barang.filter((b) => hargaLama.has(b.id) && !dipakai.has(b.id)).length;
    return r;
  }, [items, cocok, hargaLama, barang, diskonSemua]);

  const ubah = (i: number, k: keyof Item, v: unknown) => setItems(items.map((it, j) => (j === i ? { ...it, [k]: v } : it)));

  async function simpan() {
    if (!pb || !file) return;
    setProses(true);
    setGalat("");
    // dicatat supaya bisa dibatalkan kalau penyimpanan gagal di tengah jalan
    let path: string | null = null;
    let plId: number | null = null;
    const barangDibuat: number[] = [];
    try {
      path = `${pb.id}/${Date.now()}-${file.name.replace(/[^\w.-]/g, "_")}`;
      const up = await supabase.storage.from("pricelist").upload(path, file);
      if (up.error) { path = null; throw up.error; }

      const pl = cek(await supabase.from("pricelist").insert({
        pabrik_id: pb.id, nama: nama || `${pb.nama} ${berlaku}`, berlaku_dari: berlaku,
        sumber: jenis, file_path: path, catatan: catatanAI || null,
      }).select().single());
      plId = pl.id;

      // kode pabrik harus unik per pabrik: kode yang sudah dipakai tidak dipasang lagi
      const terpakai = new Set(barang.map((b) => b.kode_pabrik?.trim().toLowerCase()).filter(Boolean) as string[]);
      const ambilKode = (kode: string) => {
        const k = kode.trim().toLowerCase();
        if (!k || terpakai.has(k)) return null;
        terpakai.add(k);
        return kode.trim();
      };

      // barang baru
      const baru = items.map((it, i) => ({ it, i })).filter(({ i }) => !cocok[i]);
      const idBarang: (number | null)[] = cocok.map((b) => b?.id ?? null);
      for (const kelompok of potong(baru, 500)) {
        const ins = cek(await supabase.from("barang").insert(kelompok.map(({ it }) => ({
          pabrik_id: pb.id, kode_pabrik: ambilKode(it.kode_pabrik), nama: it.nama,
          isi_per_coly: it.isi_per_coly, isi_satuan: it.isi_satuan || null,
        }))).select("id"));
        kelompok.forEach(({ i }, k) => { idBarang[i] = ins[k].id; barangDibuat.push(ins[k].id); });
      }
      // perbarui isi per coly / kode pabrik barang lama kalau berubah
      for (const [i, b] of cocok.entries()) {
        const it = items[i];
        if (!b) continue;
        const isi: Partial<Barang> = {};
        if (it.isi_per_coly != null && it.isi_per_coly !== b.isi_per_coly) { isi.isi_per_coly = it.isi_per_coly; isi.isi_satuan = it.isi_satuan || b.isi_satuan; }
        if (!b.kode_pabrik && it.kode_pabrik) { const k = ambilKode(it.kode_pabrik); if (k) isi.kode_pabrik = k; }
        if (Object.keys(isi).length) await supabase.from("barang").update(isi).eq("id", b.id);
      }
      // harga (barang yang muncul dua kali: pakai yang terakhir)
      const hargaRows = new Map<number, { pricelist_id: number; barang_id: number; harga: number; diskon: string; keterangan: string }>();
      items.forEach((it, i) => hargaRows.set(idBarang[i]!, {
        pricelist_id: pl.id, barang_id: idBarang[i]!, harga: it.harga, diskon: it.diskon || normalDiskon(diskonSemua), keterangan: it.keterangan.trim(),
      }));
      for (const kelompok of potong([...hargaRows.values()], 500)) cek(await supabase.from("harga").insert(kelompok));

      nav(`/pricelist/${pl.id}`);
    } catch (e: any) {
      // batalkan: jangan tinggalkan pricelist kosong atau barang yatim
      if (plId) await supabase.from("pricelist").delete().eq("id", plId);
      if (barangDibuat.length) await supabase.from("barang").delete().in("id", barangDibuat);
      if (path) await supabase.storage.from("pricelist").remove([path]);
      setGalat(`Gagal menyimpan, tidak ada yang tersimpan: ${e.message}`);
    }
    setProses(false);
  }


  return (
    <>
      <div className="kepala"><div><h1>Impor pricelist</h1><p>Excel, CSV, PDF, foto, atau teks chat dari pabrik. PDF, foto, dan chat dibaca otomatis oleh AI, lalu Anda cek sebelum disimpan.</p></div></div>
      {galat && <div className="galat" style={{ marginBottom: 12 }}>{galat}</div>}

      <div className="kartu">
        <div className="grid-form">
          <label>Pabrik *
            <select value={pabrikId} disabled={langkah !== "pilih"} onChange={(e) => setPabrikId(e.target.value)}>
              <option value="">Pilih pabrik</option>
              {pabrik.map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}
            </select>
          </label>
          <label>Berlaku dari *<input type="date" value={berlaku} onChange={(e) => setBerlaku(e.target.value)} /></label>
          <label>Nama pricelist<input value={nama} onChange={(e) => setNama(e.target.value)} placeholder={pb ? `${pb.nama} ${berlaku}` : ""} /></label>
          <label>Sumber
            <select value={mode} disabled={langkah !== "pilih"} onChange={(e) => { setMode(e.target.value as "file" | "chat"); setFile(null); setTeksChat(""); }}>
              <option value="file">File (Excel, PDF, foto)</option>
              <option value="chat">Tempel teks chat</option>
            </select>
          </label>
          {mode === "file" && <label>File *
            <input type="file" disabled={langkah !== "pilih"} accept=".xlsx,.xls,.csv,.pdf,image/*"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>}
        </div>
        {mode === "chat" && (
          <label className="blok">Teks chat dari pabrik *
            <textarea rows={8} disabled={langkah !== "pilih"} value={teksChat}
              placeholder={"Tempel pesan WhatsApp dari pabrik, contoh:\nMulai 15 Des harga naik:\nBK-140 jadi 38rb/lusin\nBotol Pajero 42.000/lusin\nSemua toples naik 5%"}
              onChange={(e) => { setTeksChat(e.target.value); setFile(e.target.value.trim() ? new File([e.target.value], `chat-${berlaku}.txt`, { type: "text/plain" }) : null); }} />
            <span className="kecil">Hanya barang yang disebut di chat yang harganya diperbarui. Barang lain tetap memakai harga lama.
              Tanggal "Berlaku dari" isi sesuai tanggal mulai harga baru.</span>
          </label>
        )}
        {langkah === "pilih" && <button disabled={!pb || !file || proses} onClick={mulai}>{jenis === "excel" ? "Baca file" : "Baca dengan AI"}</button>}
        {langkah !== "pilih" && <button className="kedua" onClick={() => { setLangkah("pilih"); setItems([]); }}>Ulangi</button>}
      </div>

      {langkah === "baca" && <div className="kartu">{infoBaca || "Menyiapkan file…"} Biasanya 30–90 detik.</div>}

      {langkah === "petakan" && <PemetaanKolom rows={rows} fields={FIELDS} simpanKey={`peta-pricelist-${pabrikId}`} onSiap={dariExcel} />}

      {langkah === "tinjau" && (
        <>
          <div className="statistik">
            <div className="kartu"><div className="kecil">Barang di file</div><div className="angka">{items.length}</div></div>
            <div className="kartu"><div className="kecil">Barang baru (belum ada di master)</div><div className="angka">{ringkasan.baru}</div></div>
            <div className="kartu"><div className="kecil">Harga naik</div><div className="angka" style={{ color: "var(--merah)" }}>{ringkasan.naik}</div></div>
            <div className="kartu"><div className="kecil">Harga turun</div><div className="angka" style={{ color: "var(--hijau)" }}>{ringkasan.turun}</div></div>
            <div className="kartu"><div className="kecil">Tidak ada di pricelist ini</div><div className="angka">{ringkasan.hilang}</div></div>
          </div>
          {catatanAI && <div className="peringatan" style={{ marginBottom: 12 }}>Catatan AI: {catatanAI}</div>}
          <div className="kartu">
            {barang.length > 0 && (jumlahBelum > 0 || prosesAI) && (
              <div className="baris" style={{ marginBottom: 10 }}>
                <button className="kedua" disabled={jumlahBelum === 0 || prosesAI.startsWith("AI mencocokkan")} onClick={cocokkanAI}>
                  Cocokkan dengan AI ({jumlahBelum} barang belum cocok)
                </button>
                {prosesAI && <span className="kecil">{prosesAI}</span>}
              </div>
            )}
            <div className="baris" style={{ marginBottom: 10 }}>
              <label className="baris">Diskon untuk baris yang kosong <input value={diskonSemua} onChange={(e) => setDiskonSemua(e.target.value)} placeholder="10+5" style={{ width: 100 }} /></label>
              <span className="kecil">Baris kuning = harga berubah. Cek ulang angka hasil AI sebelum menyimpan.</span>
            </div>
            <datalist id="daftar-barang">{barang.map((b) => <option key={b.id} value={labelBarang(b)} />)}</datalist>
            <div className="gulir">
              <table>
                <thead><tr><th>Kode pabrik</th><th>Nama</th><th>Isi/coly</th><th>Satuan isi</th><th className="angka">Harga/coly</th><th>Diskon</th><th>Keterangan / promo</th>
                  <th className="angka">Net</th><th className="angka">Net lama</th><th>Barang di master</th><th></th></tr></thead>
                <tbody>
                  {items.map((it, i) => {
                    const b = cocok[i];
                    const lama = b ? hargaLama.get(b.id) : undefined;
                    const net = hargaNet(it.harga, it.diskon || diskonSemua);
                    const netLama = lama ? hargaNet(lama.harga, lama.diskon) : null;
                    const beda = netLama != null && Math.abs(net - netLama) >= 0.5;
                    return (
                      <tr key={i} className={beda ? "beda" : ""}>
                        <td><input value={it.kode_pabrik} onChange={(e) => ubah(i, "kode_pabrik", e.target.value)} style={{ width: 90 }} />
                          {kodeDobel.has(it.kode_pabrik.trim().toLowerCase()) && <div className="lencana baru" title="Kode ini muncul lebih dari sekali. Barang baru disimpan tanpa kode pabrik kalau bentrok.">kode dobel</div>}</td>
                        <td><input value={it.nama} onChange={(e) => ubah(i, "nama", e.target.value)} style={{ minWidth: 220 }} />
                          {it.catatan && <div className="kecil">{it.catatan}</div>}</td>
                        <td><input type="number" value={it.isi_per_coly ?? ""} style={{ width: 70 }}
                          onChange={(e) => ubah(i, "isi_per_coly", e.target.value === "" ? null : Number(e.target.value))} /></td>
                        <td><input value={it.isi_satuan} onChange={(e) => ubah(i, "isi_satuan", e.target.value)} style={{ width: 70 }} /></td>
                        <td><input type="number" value={it.harga} onChange={(e) => ubah(i, "harga", Number(e.target.value))} style={{ width: 110 }} /></td>
                        <td><input value={it.diskon} onChange={(e) => ubah(i, "diskon", e.target.value)} placeholder={diskonSemua} style={{ width: 80 }} /></td>
                        <td><textarea rows={1} value={it.keterangan} onChange={(e) => ubah(i, "keterangan", e.target.value)} placeholder="promo" style={{ width: 170 }} /></td>
                        <td className="angka">{fmtRp(net)}
                          <div className="kecil">{fmtHargaSatuan(hargaPerSatuan(net, it.isi_per_coly, it.isi_satuan,
                            b?.kode_accurate ? stok.get(`pelangi|${kodeDi(b, "pelangi")}`)?.rasio ?? stok.get(`persada|${kodeDi(b, "persada")}`)?.rasio : null))}</div></td>
                        <td className="angka">{fmtRp(netLama)}</td>
                        <td style={{ minWidth: 200 }}>
                          {b ? (
                            <div className="baris" style={{ flexWrap: "nowrap" }}>
                              {it.ai && <span className={`lencana ${it.ai.yakin === "tinggi" ? "ada" : it.ai.yakin === "sedang" ? "baru" : "belum"}`} title={it.ai.alasan}>AI · {it.ai.yakin}</span>}
                              {b.kode_accurate ? <b className="kecil">{b.kode_accurate}</b> : <span className="lencana belum">tanpa kode</span>}
                              {normalNama(b.nama) !== normalNama(it.nama) && <span className="kecil">{b.nama}</span>}
                              <button className="tautan kecil" onClick={() => setItems(items.map((x, j) => (j === i ? { ...x, pasangan: null, ai: undefined } : x)))}>lepas</button>
                            </div>
                          ) : (
                            <>
                              <span className="lencana baru">baru</span>
                              <input list="daftar-barang" placeholder="atau pasangkan: ketik kode/nama" style={{ marginTop: 4 }}
                                onChange={(e) => { const x = perLabel.get(e.target.value); if (x) ubah(i, "pasangan", x.id); }} />
                            </>
                          )}
                        </td>
                        <td><button className="tautan" title="Hapus baris" onClick={() => setItems(items.filter((_, j) => j !== i))}>✕</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="baris" style={{ marginTop: 12 }}>
              <button disabled={proses || items.length === 0} onClick={simpan}>{proses ? "Menyimpan…" : `Simpan pricelist (${items.length} barang)`}</button>
              <button className="kedua" onClick={() => setItems([...items, { kode_pabrik: "", nama: "", isi_per_coly: null, isi_satuan: "", harga: 0, diskon: "", keterangan: "" }])}>Tambah baris</button>
            </div>
          </div>
        </>
      )}
    </>
  );
}
