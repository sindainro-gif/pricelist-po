import { useEffect, useState } from "react";
import PemetaanKolom, { type Field } from "../components/PemetaanKolom";
import { ambilSemua, cek, DATABASES, kodeDi, petaKode, supabase, type Barang, type DB, type Pabrik } from "../lib/supabase";
import { bacaSheet, fmtTanggal, keAngka, keTanggal, normalNama, potong } from "../lib/util";
import { ambilStokAccurate, bacaStok, waktuStok } from "../lib/stok";

type Jenis = "so" | "po" | "barang";

type PabrikRingkas = Pick<Pabrik, "id" | "nama" | "prefix_kode" | "databases" | "alias">;

/** Angka dari sel: hanya sel yang memang angka (judul seperti "Kts (Unit#1)" tidak dianggap angka). */
function angkaKetat(v: unknown): number | null {
  if (typeof v === "number") return v;
  if (typeof v === "string" && /^\s*-?[\d.,]+\s*$/.test(v)) return keAngka(v);
  return null;
}
const normal = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

interface BarisBarang {
  kode_barang: string;
  nama_barang: string | null;
  satuan: string | null;
  merek: string;
  isi_per_coly: number | null;
  isi_satuan: string | null;
  nonaktif: boolean;
}

/** "Amora Basket Yoyo" -> "Amora Basket" (nama merek di akhir dibuang supaya cocok dengan nama di pricelist). */
function hapusMerek(nama: string, merek: string): string {
  const n = nama.trim();
  return n.toLowerCase().endsWith(` ${merek.toLowerCase()}`) ? n.slice(0, -(merek.length + 1)).trim() : n;
}

const JENIS: Record<Jenis, { judul: string; ket: string; fields: Field[] }> = {
  so: {
    judul: "SO belum terpenuhi",
    ket: "Laporan Accurate \"Pesanan per Barang (Belum Proses)\" atau rincian SO outstanding. Kode barang boleh kosong (dicari dari nama). Qty dalam Bj otomatis diubah ke coly memakai isi per coly dari Accurate.",
    fields: [
      { key: "nama_barang", label: "Nama barang", wajib: true, tebak: ["nama barang", "deskripsi", "keterangan"] },
      { key: "kode_barang", label: "Kode barang", tebak: ["no. barang", "kode barang"] },
      { key: "qty", label: "Qty dipesan / sisa", wajib: true, tebak: ["kts (unit#1)", "sisa", "outstanding", "kuantitas", "qty", "kts"] },
      { key: "qty_terproses", label: "Qty sudah terproses", tebak: ["kts terproses", "terproses", "terkirim"] },
      { key: "nomor", label: "No. SO", tebak: ["no. pesanan", "nomor pesanan"] },
      { key: "tanggal", label: "Tanggal", tebak: ["tanggal", "tgl"] },
      { key: "pihak", label: "Pelanggan", tebak: ["pelanggan", "customer"] },
    ],
  },
  po: {
    judul: "PO belum diterima",
    ket: "Laporan pesanan pembelian yang barangnya belum datang, per barang. Qty = sisa yang belum diterima.",
    fields: [
      { key: "nomor", label: "No. PO", wajib: true, tebak: ["no. pesanan", "nomor", "no."] },
      { key: "tanggal", label: "Tanggal", tebak: ["tanggal", "tgl"] },
      { key: "pihak", label: "Pemasok", tebak: ["pemasok", "vendor", "supplier"] },
      { key: "kode_barang", label: "Kode barang", wajib: true, tebak: ["no. barang", "kode barang", "kode"] },
      { key: "nama_barang", label: "Nama barang", tebak: ["nama barang", "deskripsi"] },
      { key: "qty", label: "Qty sisa", wajib: true, tebak: ["sisa", "outstanding", "belum", "kuantitas", "qty"] },
      { key: "satuan", label: "Satuan", tebak: ["satuan", "unit"] },
    ],
  },
  barang: {
    judul: "Daftar barang",
    ket: "Export Barang & Jasa dari Accurate. Barang otomatis masuk master barang pabrik: pabrik dicari dari kolom Pemasok (nama merek), kalau kosong dari 2 huruf awal kode. Kode Accurate ikut tersimpan. Barang non-aktif dilewati.",
    fields: [
      { key: "kode_barang", label: "Kode barang", wajib: true, tebak: ["kode barang", "no. barang", "kode"] },
      { key: "nama_barang", label: "Nama barang", wajib: true, tebak: ["nama barang", "nama", "deskripsi"] },
      { key: "satuan", label: "Satuan beli (untuk PO)", tebak: ["satuan beli", "satuan"] },
      { key: "merek", label: "Pabrik / merek", tebak: ["pemasok", "merek barang", "merek"] },
      { key: "isi_per_coly", label: "Isi per coly", tebak: ["rasio (2)", "rasio satuan #2"] },
      { key: "isi_satuan", label: "Satuan isi", tebak: ["satuan"], akhir: true },
      { key: "nonaktif", label: "Non aktif", tebak: ["non aktif"] },
    ],
  },
};

export default function DataAccurate() {
  const [db, setDb] = useState<DB>("pelangi");
  const [jenis, setJenis] = useState<Jenis>("so");
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<unknown[][] | null>(null);
  const [pesan, setPesan] = useState<{ ok: boolean; teks: string } | null>(null);
  const [proses, setProses] = useState(false);
  const [riwayat, setRiwayat] = useState<any[]>([]);
  // daftar barang terakhir yang dibaca, dan merek di dalamnya yang belum terdaftar sebagai pabrik
  const [barisBarang, setBarisBarang] = useState<BarisBarang[]>([]);
  const [merekBaru, setMerekBaru] = useState<{
    merek: string; prefix: string; jumlah: number; pilih: boolean;
    /** sudah terdaftar tapi belum dipakai di database ini */
    pabrik?: PabrikRingkas;
    /** id pabrik yang dipilih sebagai perusahaan yang sama, "" = pabrik baru */
    samaDengan: string;
  }[]>([]);
  const [semuaPabrikState, setSemuaPabrikState] = useState<PabrikRingkas[]>([]);

  const muatRiwayat = () =>
    supabase.from("accurate_upload").select("*").order("created_at", { ascending: false }).limit(20)
      .then(({ data }) => setRiwayat(data ?? []));
  useEffect(() => { muatRiwayat(); }, []);

  // stok langsung dari API Accurate
  const [infoStok, setInfoStok] = useState<Awaited<ReturnType<typeof waktuStok>>>({});
  const [prosesStok, setProsesStok] = useState<{ db: DB; teks: string } | null>(null);
  const [pesanStok, setPesanStok] = useState<{ ok: boolean; teks: string } | null>(null);
  const muatInfoStok = () => waktuStok().then(setInfoStok);
  useEffect(() => { muatInfoStok(); }, []);

  async function ambilStok(d: DB) {
    setPesanStok(null);
    setProsesStok({ db: d, teks: `Menghubungi Accurate ${d}…` });
    try {
      const n = await ambilStokAccurate(d, (teks) => setProsesStok({ db: d, teks }));
      setPesanStok({ ok: true, teks: `Stok ${n} barang dari Accurate ${d} tersimpan.` });
    } catch (e: any) {
      setPesanStok({ ok: false, teks: `Gagal mengambil stok ${d}: ${e.message}` });
    }
    setProsesStok(null);
    muatInfoStok();
  }

  async function baca() {
    if (!file) return;
    setPesan(null);
    try { setRows(await bacaSheet(file)); } catch (e: any) { setPesan({ ok: false, teks: e.message }); }
  }

  async function simpan(hasil: Record<string, unknown>[]) {
    setProses(true);
    try {
      let baris = hasil
        .map((r) => ({
          nomor: r.nomor != null && String(r.nomor).trim() ? String(r.nomor).trim() : null,
          tanggal: keTanggal(r.tanggal),
          pihak: r.pihak != null ? String(r.pihak).trim() : null,
          kode_barang: String(r.kode_barang ?? "").trim().toUpperCase(),
          nama_barang: r.nama_barang != null ? String(r.nama_barang).trim() : null,
          qty: jenis === "barang" ? keAngka(r.qty) : angkaKetat(r.qty),
          satuan: r.satuan != null ? String(r.satuan).trim() : null,
          terproses: angkaKetat(r.qty_terproses) ?? 0,
        }))
        // lewati judul halaman, baris "Total ...", dan footer laporan
        .filter((r) => !/^total\b/i.test(r.nama_barang ?? ""));

      let catatanSO = "";
      if (jenis === "so") {
        const hasilSO = await siapkanSO(baris);
        baris = hasilSO.baris;
        catatanSO = hasilSO.catatan;
      } else {
        baris = baris.filter((r) => r.kode_barang && (jenis === "barang" || (r.qty ?? 0) > 0));
      }
      const barisSimpan = baris.map((b) => { const salin: Partial<typeof b> = { ...b }; delete salin.terproses; return salin; });

      const up = cek(await supabase.from("accurate_upload")
        .insert({ database_accurate: db, jenis, nama_file: file?.name, jumlah_baris: barisSimpan.length }).select().single());
      for (const k of potong(barisSimpan, 1000)) cek(await supabase.from("accurate_baris").insert(k.map((b) => ({ ...b, upload_id: up.id }))));

      let tambahan = "";
      if (jenis === "barang") {
        const bb = hasil
          .map((r) => ({
            kode_barang: String(r.kode_barang ?? "").trim().toUpperCase(),
            nama_barang: r.nama_barang != null ? String(r.nama_barang).trim() : null,
            satuan: r.satuan != null && String(r.satuan).trim() ? String(r.satuan).trim() : null,
            merek: r.merek != null ? String(r.merek).trim() : "",
            isi_per_coly: keAngka(r.isi_per_coly) || null,
            isi_satuan: r.isi_satuan != null && String(r.isi_satuan).trim() ? String(r.isi_satuan).trim() : null,
            nonaktif: String(r.nonaktif ?? "").trim().toUpperCase() === "YA",
          }))
          .filter((r) => r.kode_barang);
        setBarisBarang(bb);
        tambahan = await cocokkanBarang(bb);
      }
      setPesan({ ok: true, teks: `${barisSimpan.length} baris tersimpan untuk database ${db}.${catatanSO}${tambahan}` });
      setRows(null);
      setFile(null);
      muatRiwayat();
    } catch (e: any) {
      setPesan({ ok: false, teks: e.message });
    }
    setProses(false);
  }

  /**
   * Siapkan baris SO: sisa = qty - terproses, kode dicari dari nama (data stok Accurate) kalau kosong,
   * dan qty satuan dasar (Bj) diubah ke coly memakai isi per coly dari Accurate.
   */
  async function siapkanSO<T extends { kode_barang: string; nama_barang: string | null; qty: number | null; terproses: number; nomor: string | null; satuan: string | null }>(baris: T[]) {
    // laporan "per barang" dari Accurate memakai satuan dasar (Unit#1); rincian SO biasanya sudah coly
    const satuanDasar = (rows ?? []).slice(0, 15).some((r) => r.some((c) => /unit\s*#?\s*1/i.test(String(c))));
    let stok = await bacaStok(db);
    if (stok.size === 0) {
      setPesan({ ok: true, teks: `Mengambil data barang & stok dari Accurate ${db} dulu…` });
      await ambilStokAccurate(db, (teks) => setPesan({ ok: true, teks }));
      stok = await bacaStok(db);
    }
    const perKode = new Map([...stok.values()].map((x) => [x.kode, x]));
    const perNama = new Map<string, string[]>();
    for (const x of stok.values()) {
      const n = normal(x.nama ?? "");
      if (n) perNama.set(n, [...(perNama.get(n) ?? []), x.kode]);
    }
    const master = new Set((await petaKode(db)).keys()); // kode di database ini yang sudah ada di master

    const label = `Laporan per barang ${fmtTanggal(new Date().toISOString())}`;
    let tanpaKode = 0, dibulatkan = 0, selesai = 0;
    const hasil: T[] = [];
    for (const r of baris) {
      if (r.qty == null || !r.nama_barang && !r.kode_barang) continue;
      const sisaDasar = r.qty - (r.terproses ?? 0);
      if (sisaDasar <= 0) { selesai++; continue; }
      let kode = r.kode_barang;
      if (!kode && r.nama_barang) {
        const calon = perNama.get(normal(r.nama_barang)) ?? [];
        kode = calon.find((k) => master.has(k)) ?? calon[0] ?? "";
      }
      if (!kode) { tanpaKode++; kode = `?${r.nama_barang}`; }
      const rasio = perKode.get(kode)?.rasio;
      let qty = sisaDasar;
      if (satuanDasar && rasio) {
        qty = sisaDasar / rasio;
        if (Math.abs(qty - Math.round(qty)) > 1e-9) { qty = Math.ceil(qty); dibulatkan++; } else qty = Math.round(qty);
      }
      hasil.push({ ...r, kode_barang: kode, qty, nomor: r.nomor ?? label, satuan: satuanDasar && rasio ? (perKode.get(kode)?.satuan_besar ?? "Coly") : r.satuan });
    }
    const catatan = (satuanDasar ? " Qty Bj sudah diubah ke coly." : "") +
      (selesai ? ` ${selesai} barang sudah terproses semua, dilewati.` : "") +
      (dibulatkan ? ` ${dibulatkan} barang qty-nya bukan coly utuh, dibulatkan ke atas.` : "") +
      (tanpaKode ? ` ${tanpaKode} barang tidak ditemukan kodenya di Accurate (cek namanya di Saran PO).` : "");
    return { baris: hasil, catatan };
  }

  /**
   * Cocokkan barang lokal dengan daftar barang Accurate, lalu jadikan barang Accurate yang
   * prefix kodenya milik salah satu pabrik sebagai master barang pabrik itu.
   */
  async function cocokkanBarang(baris: BarisBarang[]): Promise<string> {
    const kodeAcc = new Set(baris.map((b) => b.kode_barang));
    const namaAcc = new Map(baris.filter((b) => b.nama_barang).map((b) => [normalNama(b.nama_barang!), b.kode_barang]));
    const semuaPabrik = cek(await supabase.from("pabrik").select("id, nama, prefix_kode, databases, alias")) as PabrikRingkas[];
    setSemuaPabrikState(semuaPabrik);
    const namaCocok = (p: PabrikRingkas, n: string) => [p.nama, ...(p.alias ?? [])].some((x) => x.trim().toLowerCase() === n);
    const pabrik = semuaPabrik.filter((p) => p.databases.includes(db)); // pabrik yang dipakai di database ini
    const idPabrik = pabrik.map((p) => p.id);
    const lokal = idPabrik.length
      ? await ambilSemua<Barang>((a, z) => supabase.from("barang").select("*").in("pabrik_id", idPabrik).range(a, z))
      : [];
    // kode yang sudah dipakai di master UNTUK DATABASE INI (kode yang sama di database lain bisa barang lain)
    const dipakai = new Set((await petaKode(db)).keys());
    // barang master per pabrik + nama, untuk barang yang sama tapi berkode lain di database ini
    const namaPerKode = new Map(baris.map((x) => [x.kode_barang, x.nama_barang ?? ""]));
    const perNamaLokal = new Map(lokal.map((b) => [`${b.pabrik_id}|${normalNama(b.nama)}`, b]));
    let terkonfirmasi = 0, dipasangkan = 0;
    for (const b of lokal) {
      if (b.status_accurate === "baru" && b.kode_accurate && kodeAcc.has(b.kode_accurate)) {
        await supabase.from("barang").update({ status_accurate: "ada" }).eq("id", b.id);
        terkonfirmasi++;
      } else if (b.status_accurate === "belum") {
        const pNama = pabrik.find((p) => p.id === b.pabrik_id)!.nama;
        const kode = namaAcc.get(normalNama(b.nama)) ?? namaAcc.get(normalNama(`${b.nama} ${pNama}`));
        if (kode && !dipakai.has(kode)) {
          const r = await supabase.from("barang").update({ kode_accurate: kode, status_accurate: "ada" }).eq("id", b.id);
          if (!r.error) { dipakai.add(kode); dipasangkan++; }
        }
      }
    }
    // Barang Accurate yang belum ada di master: pabrik dari kolom Pemasok (merek), cadangannya prefix kode
    // nama pabrik dan semua nama lainnya (alias)
    const perNama = new Map(pabrik.flatMap((p) => [p.nama, ...(p.alias ?? [])].map((n) => [n.trim().toLowerCase(), p] as const)));
    const perPrefix = new Map(pabrik.map((p) => [p.prefix_kode, p]));
    const cariPabrik = (b: BarisBarang) => (b.merek && perNama.get(b.merek.toLowerCase())) || (!b.merek ? perPrefix.get(b.kode_barang.slice(0, 2)) : undefined);
    let nonaktif = 0, tanpaPabrik = 0;
    const belum = new Map<string, Map<string, number>>(); // merek (huruf kecil) -> prefix -> jumlah
    const namaAsli = new Map<string, string>(); // "biggy" -> "Biggy" (ejaan yang pertama ditemukan)
    const baru = [];
    for (const b of baris) {
      if (!b.nama_barang || dipakai.has(b.kode_barang)) continue;
      if (b.nonaktif) { nonaktif++; continue; }
      const p = cariPabrik(b);
      if (!p) {
        tanpaPabrik++;
        if (b.merek) {
          const kunci = b.merek.toLowerCase();
          if (!belum.has(kunci)) { belum.set(kunci, new Map()); namaAsli.set(kunci, b.merek); }
          const m = belum.get(kunci)!;
          const pre = b.kode_barang.slice(0, 2);
          if (/^[A-Z]{2}$/.test(pre)) m.set(pre, (m.get(pre) ?? 0) + 1);
        }
        continue;
      }
      dipakai.add(b.kode_barang);
      const sama = perNamaLokal.get(`${p.id}|${normalNama(hapusMerek(b.nama_barang, p.nama))}`);
      if (sama) {
        // barang yang sama sudah ada di master dengan kode lain: simpan kodenya untuk database ini,
        // kecuali kode barang itu di database ini memang sudah benar (barang kembar di Accurate)
        const kini = kodeDi(sama, db);
        const kiniBenar = kini && normalNama(namaPerKode.get(kini) ?? "") === normalNama(b.nama_barang);
        if (!kiniBenar) await supabase.from("barang").update({ kode_db: { ...(sama.kode_db ?? {}), [db]: b.kode_barang } }).eq("id", sama.id);
        continue;
      }
      baru.push({
        pabrik_id: p.id,
        nama: hapusMerek(b.nama_barang, p.nama),
        kode_accurate: b.kode_barang,
        kode_db: { [db]: b.kode_barang },
        satuan: b.satuan || "Coly",
        isi_per_coly: b.isi_per_coly,
        isi_satuan: b.isi_satuan,
        status_accurate: "ada",
      });
    }
    for (const k of potong(baru, 500)) cek(await supabase.from("barang").insert(k));
    await supabase.rpc("sinkron_kode_db"); // rapikan kode yang artinya berbeda antar database
    setMerekBaru([...belum.entries()]
      .map(([kunci, m]) => {
        const urut = [...m.entries()].sort((a, b) => b[1] - a[1]);
        // pabrik bernama sama yang sudah ada di database lain: cukup ditambahkan ke database ini
        const ada = semuaPabrik.find((p) => namaCocok(p, kunci));
        // saran: pabrik dengan prefix sama yang namanya saling memuat, mis. "PT. Vindo International" ~ "Vindo"
        const pre = urut[0]?.[0];
        const saran = ada ?? semuaPabrik.find((p) => p.prefix_kode === pre &&
          [p.nama, ...(p.alias ?? [])].some((n) => { const a = n.toLowerCase(); return a.length >= 3 && (kunci.includes(a) || a.includes(kunci)); }));
        return { merek: namaAsli.get(kunci)!, prefix: ada?.prefix_kode ?? urut[0]?.[0] ?? "", jumlah: urut.reduce((t, x) => t + x[1], 0), pilih: true, pabrik: ada, samaDengan: saran ? String(saran.id) : "" };
      })
      .sort((a, b) => b.jumlah - a.jumlah));

    return ` ${baru.length} barang masuk ke master barang, ` +
      `${dipasangkan} barang dari pricelist dipasangkan dengan kodenya, ${terkonfirmasi} barang baru terkonfirmasi ada di Accurate.` +
      (nonaktif ? ` ${nonaktif} barang non-aktif dilewati.` : "") +
      (tanpaPabrik ? ` ${tanpaPabrik} barang belum masuk karena pabriknya belum terdaftar untuk database ${db}. Daftarkan pabriknya di bawah.` : "");
  }

  /** Daftarkan merek yang dipilih sebagai pabrik di database ini, lalu proses ulang daftar barang. */
  async function daftarkanPabrik() {
    setProses(true);
    try {
      const pilih = merekBaru.filter((m) => m.pilih && (m.samaDengan || /^[A-Z]{2}$/.test(m.prefix)));
      const baru = pilih.filter((m) => !m.samaDengan);
      if (baru.length) cek(await supabase.from("pabrik").insert(baru.map((m) => ({ nama: m.merek, databases: [db], prefix_kode: m.prefix }))));
      // perusahaan yang sama: tambahkan nama ini sebagai alias dan aktifkan di database ini
      for (const m of pilih.filter((x) => x.samaDengan)) {
        const p = semuaPabrikState.find((x) => x.id === Number(m.samaDengan))!;
        const alias = [...new Set([...(p.alias ?? []), m.merek].filter((a) => a.toLowerCase() !== p.nama.toLowerCase()))];
        cek(await supabase.from("pabrik").update({ alias, databases: DATABASES.filter((d) => d === db || p.databases.includes(d)) }).eq("id", p.id));
      }
      const hasil = await cocokkanBarang(barisBarang);
      setPesan({ ok: true, teks: `${baru.length} pabrik baru didaftarkan, ${pilih.length - baru.length} dipasangkan ke pabrik yang sudah ada.${hasil} Lengkapi kode pemasok tiap pabrik di menu Pabrik.` });
    } catch (e: any) {
      setPesan({ ok: false, teks: e.message });
    }
    setProses(false);
  }

  /** Hapus satu upload beserta barisnya. Master barang yang sudah terbentuk tidak ikut terhapus. */
  async function hapusUpload(r: { id: number; database_accurate: string; jenis: Jenis; nama_file: string | null }) {
    const ket = r.jenis === "barang"
      ? "\n\nPabrik dan barang yang sudah masuk master TIDAK ikut terhapus."
      : "\n\nSaran PO akan memakai upload sebelumnya (kalau ada).";
    if (!confirm(`Hapus upload "${JENIS[r.jenis].judul}" database ${r.database_accurate} (${r.nama_file ?? "-"})?${ket}`)) return;
    const { error } = await supabase.from("accurate_upload").delete().eq("id", r.id);
    setPesan(error ? { ok: false, teks: error.message } : { ok: true, teks: "Upload dihapus." });
    muatRiwayat();
  }

  const J = JENIS[jenis];
  return (
    <>
      <div className="kepala"><div><h1>Upload Data Accurate</h1><p>Export laporan dari Accurate ke Excel, lalu upload di sini. Data lama untuk database & jenis yang sama otomatis diganti oleh upload terbaru.</p></div></div>

      <div className="kartu">
        <div className="grid-form">
          <label>Database
            <select value={db} onChange={(e) => { setDb(e.target.value as DB); setRows(null); }}>
              {DATABASES.map((d) => <option key={d}>{d}</option>)}
            </select>
          </label>
          <label>Jenis data
            <select value={jenis} onChange={(e) => { setJenis(e.target.value as Jenis); setRows(null); }}>
              {(["so", "barang"] as Jenis[]).map((j) => <option key={j} value={j}>{JENIS[j].judul}</option>)}
            </select>
          </label>
          <label>File Excel / CSV<input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setRows(null); }} /></label>
        </div>
        <p className="kecil">{J.ket}</p>
        <button disabled={!file} onClick={baca}>Baca file</button>
      </div>

      {pesan && <div className={pesan.ok ? "sukses" : "galat"} style={{ marginBottom: 12 }}>{pesan.teks}</div>}
      {rows && !proses && <PemetaanKolom rows={rows} fields={J.fields} simpanKey={`peta-accurate-${jenis}-v2`} onSiap={simpan} />}
      {proses && <div className="kartu">Menyimpan…</div>}

      {!proses && merekBaru.length > 0 && (
        <div className="kartu">
          <h3>Pabrik belum dipakai di database {db} ({merekBaru.length})</h3>
          <p className="kecil">Diambil dari kolom Pemasok. Prefix diisi dari 2 huruf awal kode yang paling sering dipakai merek itu; ubah kalau perlu. Hapus centang merek yang bukan pabrik. Kalau nama itu sebenarnya perusahaan yang sudah terdaftar (mis. PT. Plasindo Prima = Yoyo), pilih di kolom "Perusahaan yang sama dengan" supaya jadi nama lain, bukan pabrik baru. ★ = prefix sama.</p>
          <table>
            <thead><tr><th></th><th>Nama di kolom Pemasok</th><th>Perusahaan yang sama dengan</th><th>Prefix</th><th className="angka">Barang</th></tr></thead>
            <tbody>
              {merekBaru.map((m, i) => (
                <tr key={m.merek}>
                  <td><input type="checkbox" checked={m.pilih} onChange={(e) => setMerekBaru(merekBaru.map((x, j) => (j === i ? { ...x, pilih: e.target.checked } : x)))} /></td>
                  <td>{m.merek}</td>
                  <td>
                    <select value={m.samaDengan} onChange={(e) => setMerekBaru(merekBaru.map((x, j) => (j === i ? { ...x, samaDengan: e.target.value } : x)))}>
                      <option value="">— pabrik baru —</option>
                      {[...semuaPabrikState].sort((a, b) => Number(b.prefix_kode === m.prefix) - Number(a.prefix_kode === m.prefix) || a.nama.localeCompare(b.nama))
                        .map((p) => <option key={p.id} value={p.id}>{p.prefix_kode === m.prefix ? "★ " : ""}{p.nama} ({p.prefix_kode})</option>)}
                    </select>
                  </td>
                  <td style={{ width: 90 }}><input maxLength={2} value={m.prefix} disabled={!!m.samaDengan}
                    onChange={(e) => setMerekBaru(merekBaru.map((x, j) => (j === i ? { ...x, prefix: e.target.value.toUpperCase() } : x)))} /></td>
                  <td className="angka">{m.jumlah}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <button style={{ marginTop: 10 }} disabled={!merekBaru.some((m) => m.pilih)} onClick={daftarkanPabrik}>
            Simpan {merekBaru.filter((m) => m.pilih).length} pabrik untuk {db} & masukkan barangnya
          </button>
        </div>
      )}

      <div className="kartu">
        <h3>Stok dari Accurate (langsung lewat API)</h3>
        <p className="kecil">Stok bisa dijual semua barang diambil langsung dari Accurate, tanpa export Excel. Tampil dalam coly di Saran PO, PO, dan Barang.</p>
        <table>
          <thead><tr><th>Database</th><th>Terakhir diambil</th><th className="angka">Barang</th><th></th></tr></thead>
          <tbody>
            {DATABASES.map((d) => (
              <tr key={d}>
                <td>{d}</td>
                <td>{infoStok[d] ? `${fmtTanggal(infoStok[d]!.waktu)} ${new Date(infoStok[d]!.waktu).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}` : <span className="kecil">belum pernah</span>}</td>
                <td className="angka">{infoStok[d]?.jumlah ?? "-"}</td>
                <td>
                  {prosesStok?.db === d ? <span className="kecil">{prosesStok.teks}</span>
                    : <button className="kedua kecil" disabled={!!prosesStok} onClick={() => ambilStok(d)}>Ambil stok sekarang</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {pesanStok && <div className={pesanStok.ok ? "sukses" : "galat"} style={{ marginTop: 10 }}>{pesanStok.teks}</div>}
      </div>

      <div className="kartu gulir">
        <h3>Riwayat upload</h3>
        <table>
          <thead><tr><th>Waktu</th><th>Database</th><th>Jenis</th><th>File</th><th className="angka">Baris</th><th></th></tr></thead>
          <tbody>
            {riwayat.map((r) => (
              <tr key={r.id}>
                <td>{fmtTanggal(r.created_at)} {new Date(r.created_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}</td>
                <td>{r.database_accurate}</td><td>{JENIS[r.jenis as Jenis].judul}</td><td>{r.nama_file}</td><td className="angka">{r.jumlah_baris}</td>
                <td><button className="tautan" onClick={() => hapusUpload(r)}>Hapus</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
