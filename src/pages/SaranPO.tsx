import { Fragment, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ambilSemua, cek, DATABASES, hargaBerlaku, kodeDi, petaKode, supabase, type Barang, type DB, type HargaBerlaku, type Pabrik } from "../lib/supabase";
import { hitungSaran, type BarisSO, type SaranBarang } from "../lib/saran";
import { aturanBonus, bulatkanKelipatan, infoBonus, fmtQty, gabungDiskon, fmtRp, fmtTanggal, hargaNet, hariIni, keAngka, normalDiskon } from "../lib/util";
import { bacaStok, dipesanColy, stokColy, type Stok } from "../lib/stok";

interface Upload { id: number; created_at: string; jenis: string }
interface Baris extends SaranBarang { barang: Barang | null; pilih: boolean; qty: number }

/** Pricelist "Harga manual" milik pabrik (dibuat kalau belum ada); tanggalnya lama supaya pricelist pabrik selalu menang. */
async function pricelistManual(pabrikId: number) {
  const { data } = await supabase.from("pricelist").select("id, berlaku_dari").eq("pabrik_id", pabrikId).eq("sumber", "manual").limit(1).maybeSingle();
  if (data) return data;
  return cek(await supabase.from("pricelist").insert({ pabrik_id: pabrikId, nama: "Harga manual", berlaku_dari: "2000-01-01", sumber: "manual",
    catatan: "Harga yang diisi atau disalin di Saran PO untuk barang yang belum ada di pricelist pabrik." }).select("id, berlaku_dari").single());
}

interface PilihanHarga { barang: Barang; harga: HargaBerlaku }

/**
 * Untuk barang yang belum punya harga: pilih barang dari pricelist pabrik yang sama.
 * Barang pricelist tanpa kode digabung ke barang ini (harga pindah permanen); barang berkode disalin harganya.
 * Isian manual tetap ada sebagai cadangan.
 */
function IsiHarga({ barangId, pabrikId, pilihan, onTersimpan, onDigabung }: {
  barangId: number; pabrikId: number; pilihan: PilihanHarga[];
  onTersimpan: (h: HargaBerlaku) => void; onDigabung: (sumberId: number) => void;
}) {
  const [manual, setManual] = useState(pilihan.length === 0);
  const [cari, setCari] = useState("");
  const [harga, setHarga] = useState("");
  const [diskon, setDiskon] = useState("");
  const [proses, setProses] = useState(false);
  const [galat, setGalat] = useState("");

  const label = (p: PilihanHarga) => `${p.barang.nama}${p.barang.kode_pabrik ? ` · ${p.barang.kode_pabrik}` : ""} — ${fmtRp(hargaNet(p.harga.harga, p.harga.diskon))}${p.barang.kode_accurate ? ` (${p.barang.kode_accurate})` : ""}`;
  const dipilih = pilihan.find((p) => label(p) === cari);
  const idList = `pilih-harga-${barangId}`;

  async function pakai() {
    if (!dipilih) return;
    setProses(true); setGalat("");
    try {
      if (!dipilih.barang.kode_accurate) {
        // barang dari pricelist tanpa kode = barang yang sama: gabungkan supaya harga menempel permanen
        cek(await supabase.rpc("gabung_barang", { p_sumber: dipilih.barang.id, p_tujuan: barangId }));
        onDigabung(dipilih.barang.id);
        onTersimpan({ ...dipilih.harga, barang_id: barangId });
      } else {
        const pl = await pricelistManual(pabrikId);
        const baris = { pricelist_id: pl.id, barang_id: barangId, harga: dipilih.harga.harga, diskon: dipilih.harga.diskon,
          keterangan: dipilih.harga.keterangan ?? "" }; // promo ikut disalin
        cek(await supabase.from("harga").upsert(baris, { onConflict: "pricelist_id,barang_id" }));
        onTersimpan({ ...baris, berlaku_dari: pl.berlaku_dari });
      }
    } catch (e: any) { setGalat(e.message); }
    setProses(false);
  }

  async function simpanManual() {
    const nilai = keAngka(harga);
    if (!nilai || nilai <= 0) { setGalat("isi harga"); return; }
    setProses(true); setGalat("");
    try {
      const pl = await pricelistManual(pabrikId);
      const baris = { pricelist_id: pl.id, barang_id: barangId, harga: nilai, diskon: normalDiskon(diskon), keterangan: "" };
      cek(await supabase.from("harga").upsert(baris, { onConflict: "pricelist_id,barang_id" }));
      onTersimpan({ ...baris, berlaku_dari: pl.berlaku_dari });
    } catch (e: any) { setGalat(e.message); }
    setProses(false);
  }

  if (manual) {
    return (
      <div className="baris" style={{ flexWrap: "nowrap", justifyContent: "flex-end" }}>
        <input placeholder="harga/coly" value={harga} onChange={(e) => setHarga(e.target.value)} style={{ width: 95 }}
          onKeyDown={(e) => { if (e.key === "Enter") simpanManual(); }} />
        <input placeholder="disc" value={diskon} onChange={(e) => setDiskon(e.target.value)} style={{ width: 55 }}
          onKeyDown={(e) => { if (e.key === "Enter") simpanManual(); }} />
        <button className="kecil" disabled={proses || !harga} onClick={simpanManual}>Simpan</button>
        {pilihan.length > 0 && <button className="tautan kecil" onClick={() => setManual(false)}>dari pricelist</button>}
        {galat && <span className="kecil" style={{ color: "var(--merah)" }}>{galat}</span>}
      </div>
    );
  }
  return (
    <div style={{ textAlign: "left" }}>
      <div className="baris" style={{ flexWrap: "nowrap", justifyContent: "flex-end" }}>
        <input list={idList} placeholder="cari di pricelist…" value={cari} onChange={(e) => setCari(e.target.value)} style={{ width: 230 }} />
        <datalist id={idList}>{pilihan.map((p) => <option key={p.barang.id} value={label(p)} />)}</datalist>
        <button className="kecil" disabled={proses || !dipilih} onClick={pakai}>Pakai</button>
      </div>
      <div className="kecil" style={{ textAlign: "right" }}>
        {dipilih && !dipilih.barang.kode_accurate && "barang pricelist ini akan digabung ke barang ini · "}
        <button className="tautan kecil" onClick={() => setManual(true)}>isi manual</button>
        {galat && <span style={{ color: "var(--merah)" }}> {galat}</span>}
      </div>
    </div>
  );
}

export default function SaranPO() {
  const nav = useNavigate();
  const [db, setDb] = useState<DB>("pelangi");
  const [upload, setUpload] = useState<Record<string, Upload | undefined>>({});
  const [pabrik, setPabrik] = useState<Pabrik[]>([]);
  const [baris, setBaris] = useState<Baris[]>([]);
  const [harga, setHarga] = useState<Map<number, HargaBerlaku>>(new Map());
  const [buka, setBuka] = useState<Set<string>>(new Set());
  const [memuat, setMemuat] = useState(false);
  const [proses, setProses] = useState(false);
  const [galat, setGalat] = useState("");
  const [stok, setStok] = useState<Map<string, Stok>>(new Map());
  const [semuaBarang, setSemuaBarang] = useState<Barang[]>([]);
  const [kurangiStok, setKurangiStok] = useState(true);
  /** kurangi dengan qty yang masih dipesan di PO Accurate (belum diterima) */
  const [kurangiPO, setKurangiPO] = useState(false);
  /** pabrik yang daftar barangnya sedang ditampilkan (default tertutup supaya ringkas) */
  const [terbuka, setTerbuka] = useState<Set<string>>(new Set());
  /** barang SO dari pabrik yang PO-nya dibuat di database lain (dipesan lewat SO internal di database itu) */
  const [dbLain, setDbLain] = useState<{ pabrik: string; db: string; barang: number }[]>([]);
  /** grup pemasok yang tidak dibuatkan draft PO (centang dilepas) */
  const [lewatiPabrik, setLewatiPabrik] = useState<Set<string>>(new Set());
  const ikut = (g: string) => !lewatiPabrik.has(g);
  const centangPabrik = (g: string, on: boolean) =>
    setLewatiPabrik((s) => { const x = new Set(s); if (on) x.delete(g); else x.add(g); return x; });

  useEffect(() => { muat(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [db, kurangiStok, kurangiPO]);

  async function muat() {
    setMemuat(true);
    setGalat("");
    setBaris([]); // jangan tampilkan saran database sebelumnya saat ganti database
    try {
      const up = cek(await supabase.from("accurate_terkini").select("id, created_at, jenis").eq("database_accurate", db)) as Upload[];
      const u = Object.fromEntries(up.map((x) => [x.jenis, x]));
      setUpload(u);
      const pb = cek(await supabase.from("pabrik").select("*").contains("databases", [db]).order("nama")) as Pabrik[];
      setPabrik(pb);
      if (!u.so) { setBaris([]); setMemuat(false); return; }

      const idPabrik = pb.map((p) => p.id);
      const [so, barang, h, peta] = await Promise.all([
        ambilSemua<BarisSO>((a, z) => supabase.from("accurate_baris").select("nomor, tanggal, pihak, kode_barang, nama_barang, qty").eq("upload_id", u.so.id).range(a, z)),
        idPabrik.length ? ambilSemua<Barang>((a, z) => supabase.from("barang").select("*").in("pabrik_id", idPabrik).range(a, z)) : Promise.resolve([]),
        hargaBerlaku(),
        petaKode(db),
      ]);
      setHarga(h);
      setSemuaBarang(barang);
      const st = await bacaStok(); // dua database: PO pabrik tertentu dibuat di database lain
      setStok(st);
      const stokPerKode = new Map([...st.values()].filter((x) => x.database_accurate === db).map((x) => [x.kode, stokColy(x) ?? 0]));
      // PO Accurate yang belum diterima (coly utuh) ikut menutup SO
      const dipesanPerKode = new Map([...st.values()].filter((x) => x.database_accurate === db && x.dipesan > 0)
        .map((x) => [x.kode, Math.floor(dipesanColy(x) + 1e-9)]));

      // kode SO adalah kode di database ini; kode yang sama bisa berarti barang lain di database lain
      const perId = new Map(barang.map((b) => [b.id, b]));
      const perKode = new Map([...peta].flatMap(([kode, id]) => (perId.has(id) ? [[kode, perId.get(id)!] as const] : [])));
      const saran = hitungSaran(so.map((s) => ({ ...s, nomor: s.nomor ?? "", qty: Number(s.qty) })),
        kurangiPO ? dipesanPerKode : new Map(), new Map(), kurangiStok ? stokPerKode : undefined);
      // pabrik yang PO-nya dibuat di database lain tidak dipesan dari SO database ini:
      // database ini membeli dari database lain, dan kebutuhannya sudah ada di SO database itu
      const dbBeli = (br: Barang | null | undefined) => (br ? pb.find((p) => p.id === br.pabrik_id)?.database_pembelian ?? db : db);
      const lain = new Map<string, { pabrik: string; db: string; barang: number }>();
      for (const s of saran) {
        const br = perKode.get(s.kode);
        if (!br || s.kurang <= 0 || dbBeli(br) === db) continue;
        const p = pb.find((x) => x.id === br.pabrik_id)!;
        const x = lain.get(p.nama) ?? { pabrik: p.nama, db: dbBeli(br), barang: 0 };
        x.barang++;
        lain.set(p.nama, x);
      }
      setDbLain([...lain.values()].sort((a, b) => a.pabrik.localeCompare(b.pabrik)));
      setBaris(saran.filter((s) => s.kurang > 0 && dbBeli(perKode.get(s.kode)) === db).map((s) => {
        const br = perKode.get(s.kode) ?? null;
        // pabrik dengan promo "beli 10 bonus 1": qty dibulatkan ke kelipatan terdekat
        const kelipatan = br ? pb.find((p) => p.id === br.pabrik_id)?.kelipatan : null;
        const tidakAktif = !!br && nonaktifDiAccurate(br, pb, st);
        return { ...s, barang: br, pilih: !!br?.aktif && !tidakAktif, qty: bulatkanKelipatan(s.kurang, kelipatan) };
      }));
    } catch (e: any) {
      setGalat(e.message);
    }
    setMemuat(false);
  }

  /**
   * Satu grup = satu PO: pabrik dengan pemasok Accurate yang sama (kode pemasok sama di database PO)
   * digabung, mis. Sanpu Line + Boksu + Bola Dunia = PT. Delapan Pilar Plastik.
   */
  const grupDari = (pid: number) => {
    const p = pabrik.find((x) => x.id === pid);
    const d = p?.database_pembelian ?? db;
    const k = p?.kode_pemasok?.[d];
    return k ? `${d}|${k}` : `pabrik|${pid}`;
  };
  const perPabrik = useMemo(() => {
    const m = new Map<string, Baris[]>();
    for (const b of baris) if (b.barang) {
      const g = grupDari(b.barang.pabrik_id);
      if (!m.has(g)) m.set(g, []);
      m.get(g)!.push(b);
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baris, pabrik, db]);
  /** pabrik dalam satu grup, urut dari yang barangnya paling banyak (dipakai sebagai pabrik PO) */
  const pabrikGrup = (daftar: Baris[]) => {
    const n = new Map<number, number>();
    for (const b of daftar) n.set(b.barang!.pabrik_id, (n.get(b.barang!.pabrik_id) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => pabrik.find((x) => x.id === id)).filter(Boolean) as Pabrik[];
  };
  const namaGrup = (daftar: Baris[]) => pabrikGrup(daftar).map((p) => p.nama).join(" + ");
  const pabrikBaris = (b: Baris) => pabrik.find((x) => x.id === b.barang!.pabrik_id);
  const tidakDikenal = baris.filter((b) => !b.barang);

  /** Database tempat PO pabrik ini dibuat (mis. Yoyo selalu lewat pelangi). */
  function dbPO(br: Barang, pb: Pabrik[] = pabrik): DB {
    return pb.find((p) => p.id === br.pabrik_id)?.database_pembelian ?? db;
  }
  /** Barang yang non-aktif atau tidak ada di Accurate (database PO-nya) tidak boleh masuk PO. */
  function masalahAccurate(br: Barang, pb: Pabrik[] = pabrik, st: Map<string, Stok> = stok): "non-aktif" | "tidak ada" | null {
    if (br.status_accurate !== "ada") return null; // kode baru: diimpor ke Accurate dulu lewat Barang Baru
    const d = dbPO(br, pb);
    const k = kodeDi(br, d);
    if (!k) return "tidak ada";
    const s = st.get(`${d}|${k}`);
    if (!s) return [...st.keys()].some((x) => x.startsWith(`${d}|`)) ? "tidak ada" : null;
    return s.nonaktif ? "non-aktif" : null;
  }
  const nonaktifDiAccurate = (br: Barang, pb?: Pabrik[], st?: Map<string, Stok>) => masalahAccurate(br, pb, st) != null;

  /** Tandai barang discontinue dari Saran PO; barang discontinue tidak dicentang untuk PO. */
  async function tandaiDiscontinue(br: Barang, discontinue: boolean) {
    const { error } = await supabase.from("barang").update({ aktif: !discontinue }).eq("id", br.id);
    if (error) { setGalat(error.message); return; }
    setBaris((x) => x.map((b) => (b.barang?.id === br.id ? { ...b, barang: { ...br, aktif: !discontinue }, pilih: !discontinue } : b)));
  }

  /** Barang ber-harga di pabrik yang sama, untuk dipilih sebagai harga barang yang belum punya harga (tanpa kode dulu). */
  const pilihanHarga = (pabrikId: number, kecuali: number): PilihanHarga[] => semuaBarang
    .filter((x) => x.pabrik_id === pabrikId && x.id !== kecuali && harga.has(x.id))
    .map((x) => ({ barang: x, harga: harga.get(x.id)! }))
    .sort((a, b) => Number(!!a.barang.kode_accurate) - Number(!!b.barang.kode_accurate) || a.barang.nama.localeCompare(b.barang.nama));

  /** Tebak pabrik dari merek di akhir nama Accurate (mis. "... Biggy"), atau dari prefix kode kalau hanya satu pabrik. */
  function tebakPabrik(kode: string, nama: string | null): Pabrik | undefined {
    const n = (nama ?? "").toLowerCase().trim();
    const perMerek = pabrik.find((p) => [p.nama, ...(p.alias ?? [])].some((m) => n.endsWith(" " + m.toLowerCase().trim())));
    if (perMerek) return perMerek;
    const perPrefix = pabrik.filter((p) => p.prefix_kode === kode.slice(0, 2));
    return perPrefix.length === 1 ? perPrefix[0] : undefined;
  }

  /** Masukkan barang SO yang belum ada di master (biasanya barang non-aktif di Accurate). */
  async function masukkanMaster(daftar: Baris[]) {
    setGalat("");
    const isi = daftar.flatMap((b) => {
      const p = tebakPabrik(b.kode, b.nama_accurate);
      if (!p || b.kode.startsWith("?")) return [];
      const nama = b.nama_accurate ?? b.kode;
      const merek = [p.nama, ...(p.alias ?? [])].find((m) => nama.toLowerCase().endsWith(" " + m.toLowerCase()));
      return [{
        pabrik_id: p.id, kode_accurate: b.kode, kode_db: { [db]: b.kode }, status_accurate: "ada",
        nama: merek ? nama.slice(0, -(merek.length + 1)).trim() : nama,
        satuan: stok.get(`${db}|${b.kode}`)?.satuan_besar ?? "Coly",
      }];
    });
    if (!isi.length) { setGalat("Pabrik barang ini tidak bisa ditebak. Tambahkan lewat menu Barang atau upload ulang daftar barang."); return; }
    const { error } = await supabase.from("barang").insert(isi);
    if (error) { setGalat(error.message); return; }
    await supabase.rpc("sinkron_kode_db"); // kode yang sama di database lain mungkin milik barang lain
    muat();
  }

  const ubah = (kode: string, isi: Partial<Baris>) => setBaris(baris.map((b) => (b.kode === kode ? { ...b, ...isi } : b)));

  async function buatDraft() {
    setProses(true);
    setGalat("");
    try {
      const tanggal = hariIni();
      let jumlah = 0;
      for (const [g, daftar] of perPabrik) {
        if (!ikut(g)) continue;
        const dipilih = daftar.filter((b) => b.pilih && b.qty > 0 && !nonaktifDiAccurate(b.barang!));
        if (!dipilih.length) continue;
        const { data: nomor } = await supabase.rpc("nomor_po_berikutnya", { p_tanggal: tanggal });
        // pabrik PO = pabrik dengan barang terbanyak di grup pemasok ini; database PO mengikuti pabrik itu
        const pabrikId = pabrikGrup(dipilih)[0].id;
        const dbPO = pabrik.find((p) => p.id === pabrikId)?.database_pembelian ?? db;
        const po = cek(await supabase.from("po").insert({ pabrik_id: pabrikId, nomor, tanggal, database_accurate: dbPO, sumber: "otomatis", status: "draft" }).select().single());
        const det = cek(await supabase.from("po_detail").insert(dipilih.map((b) => {
          const h = harga.get(b.barang!.id);
          return { po_id: po.id, barang_id: b.barang!.id, qty: b.qty, satuan: b.barang!.satuan || "Coly", harga: h?.harga ?? 0,
            diskon: gabungDiskon(h?.diskon, pabrikBaris(b)?.diskon_tambahan), harga_pricelist: h?.harga ?? null };
        })).select("id, barang_id"));
        const sumber = [];
        for (const d of det) {
          const b = dipilih.find((x) => x.barang!.id === d.barang_id)!;
          let q = b.qty;
          for (const s of b.so) {
            if (q <= 0) break;
            const pakai = Math.min(q, s.qty_kurang);
            sumber.push({ po_detail_id: d.id, so_nomor: s.so_nomor, pelanggan: s.pelanggan, qty: pakai });
            q -= pakai;
          }
        }
        if (sumber.length) cek(await supabase.from("po_sumber").insert(sumber));
        jumlah++;
      }
      nav(`/po?status=draft&dibuat=${jumlah}`);
    } catch (e: any) {
      setGalat(e.message);
    }
    setProses(false);
  }

  const umurSO = upload.so ? (Date.now() - new Date(upload.so.created_at).getTime()) / 3600000 : null;
  const jumlahDipilih = baris.filter((b) => b.barang && ikut(grupDari(b.barang.pabrik_id)) && b.pilih && b.qty > 0).length;
  const pabrikDipilih = [...perPabrik.entries()].filter(([pid, d]) => ikut(pid) && d.some((b) => b.pilih && b.qty > 0)).length;

  return (
    <>
      <div className="kepala">
        <div><h1>Saran PO</h1><p>Qty PO = SO belum terpenuhi − stok − yang masih dipesan di PO Accurate. Satu draft PO per pabrik, menggabungkan semua SO.
          Data stok & PO berjalan diambil saat Ambil stok.</p></div>
        <div className="baris">
          <select value={db} onChange={(e) => setDb(e.target.value as DB)}>{DATABASES.map((d) => <option key={d}>{d}</option>)}</select>
          <label className="baris kecil" title="Stok bisa dijual di Accurate (coly utuh) ikut menutup SO">
            <input type="checkbox" checked={kurangiStok} onChange={(e) => setKurangiStok(e.target.checked)} /> Kurangi dengan stok Accurate
          </label>
          <label className="baris kecil" title="Qty di PO Accurate yang belum diterima (coly utuh) ikut menutup SO. Lepas centang kalau PO lama akan dihapus dan diganti.">
            <input type="checkbox" checked={kurangiPO} onChange={(e) => setKurangiPO(e.target.checked)} /> Kurangi dengan PO yang masih berjalan
          </label>
          <button className="kedua" onClick={muat}>Hitung ulang</button>
        </div>
      </div>

      <div className="kartu kecil">
        SO: {upload.so ? `diupload ${fmtTanggal(upload.so.created_at)} ${new Date(upload.so.created_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}` : "belum ada"} ·
        <Link to="/accurate">Upload data terbaru</Link>
        {umurSO != null && umurSO > 24 && <div className="peringatan" style={{ marginTop: 8 }}>Data SO sudah lebih dari sehari. Upload ulang supaya saran sesuai kondisi terbaru.</div>}
      </div>

      {galat && <div className="galat" style={{ marginBottom: 12 }}>{galat}</div>}
      {memuat && <div className="kartu">Menghitung…</div>}
      {!memuat && !upload.so && <div className="kartu">Belum ada data SO untuk database {db}. <Link to="/accurate">Upload SO dari Accurate</Link>.</div>}
      {!memuat && upload.so && baris.length === 0 && <div className="sukses">Semua SO sudah tertutup PO. Tidak ada yang perlu dipesan.</div>}

      {dbLain.length > 0 && (
        <div className="kartu kecil">
          Tidak dihitung di sini karena PO-nya dibuat di database lain (database ini membeli dari sana, kebutuhannya sudah ada di SO database itu):{" "}
          {dbLain.map((x) => `${x.pabrik} (${x.barang} barang → ${x.db})`).join(", ")}.
        </div>
      )}

      {tidakDikenal.length > 0 && (
        <div className="kartu">
          <h3>Barang SO yang belum dikenali ({tidakDikenal.length})</h3>
          <p className="kecil">Kode ini ada di SO tetapi belum ada di master barang, biasanya karena barangnya Non Aktif di Accurate sehingga dilewati saat upload daftar barang. Klik "Masukkan ke master" supaya bisa ikut di-PO.</p>
          <table>
            <thead><tr><th>Kode</th><th>Nama di Accurate</th><th className="angka">Kurang (coly)</th><th>SO</th><th>Pabrik</th><th></th></tr></thead>
            <tbody>{tidakDikenal.map((b) => {
              const p = tebakPabrik(b.kode, b.nama_accurate);
              return (
                <tr key={b.kode}><td>{b.kode}</td><td>{b.nama_accurate}</td><td className="angka">{fmtQty(b.kurang)}</td>
                  <td className="kecil">{b.so.map((s) => s.so_nomor).join(", ")}</td>
                  <td>{p?.nama ?? <span className="lencana belum">tidak diketahui</span>}</td>
                  <td>{p && <button className="kecil kedua" onClick={() => masukkanMaster([b])}>Masukkan ke master</button>}</td></tr>
              );
            })}</tbody>
          </table>
          {tidakDikenal.filter((b) => tebakPabrik(b.kode, b.nama_accurate)).length > 1 && (
            <button style={{ marginTop: 10 }} onClick={() => masukkanMaster(tidakDikenal)}>
              Masukkan semua ({tidakDikenal.filter((b) => tebakPabrik(b.kode, b.nama_accurate)).length}) ke master
            </button>
          )}
        </div>
      )}

      {(() => {
        const bermasalah = baris.filter((b) => b.barang && masalahAccurate(b.barang));
        if (!bermasalah.length) return null;
        return (
          <div className="kartu peringatan">
            <h3>{bermasalah.length} barang tidak bisa masuk PO</h3>
            <p className="kecil">Barang ini ada di SO, tapi non-aktif atau tidak ada di Accurate database tempat PO dibuat, jadi tidak dicentang.
              Kalau masih mau dipesan: aktifkan / buat barangnya di Accurate, lalu klik <b>Ambil stok</b> di menu{" "}
              <Link to="/accurate">Upload Data Accurate</Link> dan muat ulang halaman ini.</p>
            <div className="gulir">
              <table>
                <thead><tr><th>Kode SO</th><th>Barang</th><th>Pabrik</th><th className="angka">Kurang</th><th>Masalah</th></tr></thead>
                <tbody>
                  {bermasalah.map((b) => (
                    <tr key={b.kode}><td>{b.kode}</td><td>{b.barang!.nama}</td>
                      <td>{pabrik.find((p) => p.id === b.barang!.pabrik_id)?.nama}</td>
                      <td className="angka">{fmtQty(b.kurang)}</td>
                      <td><span className="lencana belum">{masalahAccurate(b.barang!)} di {dbPO(b.barang!)}</span>
                        {kodeDi(b.barang!, dbPO(b.barang!)) && <span className="kecil"> ({kodeDi(b.barang!, dbPO(b.barang!))})</span>}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {perPabrik.size > 0 && (() => {
        // ringkasan semua pabrik yang dicentang
        let jmlBarang = 0, jmlColy = 0, totalRp = 0, tanpaHarga = 0;
        for (const [g, daftar] of perPabrik) {
          if (!ikut(g)) continue;
          for (const b of daftar) {
            if (!b.pilih || b.qty <= 0) continue;
            const h = harga.get(b.barang!.id);
            const p = pabrikBaris(b);
            jmlBarang++; jmlColy += b.qty;
            if (h && p) totalRp += hargaNet(h.harga, gabungDiskon(h.diskon, p.diskon_tambahan)) * b.qty; else tanpaHarga++;
          }
        }
        return (
          <div className="kartu ringkasan">
            <div><div className="kecil">PO (pemasok)</div><b>{pabrikDipilih} / {perPabrik.size}</b></div>
            <div><div className="kecil">Barang dipilih</div><b>{jmlBarang}</b></div>
            <div><div className="kecil">Total coly</div><b>{fmtQty(jmlColy)}</b></div>
            <div><div className="kecil">Total</div><b>{fmtRp(totalRp)}</b></div>
            {tanpaHarga > 0 && <div><div className="kecil">Belum ada harga</div><b style={{ color: "var(--merah)" }}>{tanpaHarga} barang</b></div>}
            <span style={{ flex: 1 }} />
            <button className="kedua kecil" onClick={() => setTerbuka(new Set(perPabrik.keys()))}>Buka semua</button>
            <button className="kedua kecil" onClick={() => setTerbuka(new Set())}>Tutup semua</button>
          </div>
        );
      })()}

      {[...perPabrik.entries()].sort((a, b) => namaGrup(a[1]).localeCompare(namaGrup(b[1])))
        .map(([pid, daftar]) => {
        const anggota = pabrikGrup(daftar);
        if (!anggota.length) return null; // data database sebelumnya, sedang dihitung ulang
        const p = anggota[0];
        const multi = anggota.length > 1;
        const netDari = (b: Baris) => { const h = harga.get(b.barang!.id); return h ? hargaNet(h.harga, gabungDiskon(h.diskon, pabrikBaris(b)?.diskon_tambahan)) : null; };
        const dipilih = daftar.filter((b) => b.pilih && b.qty > 0);
        const total = dipilih.reduce((t, b) => t + (netDari(b) ?? 0) * b.qty, 0);
        const coly = dipilih.reduce((t, b) => t + b.qty, 0);
        const tanpaHarga = dipilih.filter((b) => netDari(b) == null).length;
        const buka1 = terbuka.has(pid);
        const toggle = () => setTerbuka((x) => { const y = new Set(x); if (y.has(pid)) y.delete(pid); else y.add(pid); return y; });
        return (
          <div className="kartu pabrik-kartu" key={pid} style={ikut(pid) ? undefined : { opacity: 0.55 }}>
            <div className="pabrik-kepala" onClick={toggle} title={buka1 ? "Sembunyikan barang" : "Tampilkan barang"}>
              <span className="panah">{buka1 ? "▾" : "▸"}</span>
              <input type="checkbox" checked={ikut(pid)} title="Centang untuk dibuatkan draft PO"
                onClick={(e) => e.stopPropagation()} onChange={(e) => centangPabrik(pid, e.target.checked)} />
              <b className="pabrik-nama">{anggota.map((x) => x.nama).join(" + ")}</b>
              {multi && <span className="chip" title="Pabrik dengan pemasok Accurate yang sama dijadikan satu PO">1 PO · {p.kode_pemasok?.[p.database_pembelian ?? db]}</span>}
              <span className="chip">{dipilih.length}/{daftar.length} barang</span>
              <span className="chip">{fmtQty(coly)} coly</span>
              {tanpaHarga > 0 && <span className="chip merah">{tanpaHarga} tanpa harga</span>}
              {anggota.filter((x) => x.kelipatan).map((x) => <span key={"k" + x.id} className="chip kuning">{multi ? `${x.nama}: ` : ""}beli {x.kelipatan}{x.bonus_per_kelipatan ? ` bonus ${x.bonus_per_kelipatan}` : ""}</span>)}
              {anggota.filter((x) => x.diskon_tambahan).map((x) => <span key={"d" + x.id} className="chip kuning">{multi ? `${x.nama}: ` : ""}potongan {x.diskon_tambahan}</span>)}
              {!ikut(pid) && <span className="chip">tidak dibuatkan PO</span>}
              <span style={{ flex: 1 }} />
              <b className="pabrik-total">{fmtRp(total)}</b>
            </div>
            {buka1 && (
              <div className="gulir" style={{ marginTop: 10 }}>
                <table className="tabel-saran">
                  <thead><tr><th style={{ width: 28 }}></th><th>Barang</th>
                    <th className="angka">SO</th><th className="angka" title="Stok bisa dijual di Accurate (coly)">Stok</th>
                    <th className="angka" title="Sudah dipesan di PO Accurate, belum diterima (coly)">Dipesan</th><th className="angka">Kurang</th>
                    <th className="angka" style={{ width: 90 }}>Qty PO</th><th className="angka">Harga net / coly</th><th className="angka">Subtotal</th><th></th></tr></thead>
                  <tbody>
                    {daftar.map((b) => {
                      const h = harga.get(b.barang!.id);
                      const pb = pabrikBaris(b) ?? p;
                      const net = netDari(b);
                      const masalah = masalahAccurate(b.barang!);
                      const st = stokColy(stok.get(`${db}|${b.kode}`));
                      const nol = (x: number | null | undefined) => (x ? fmtQty(x) : <span className="redup">–</span>);
                      return (
                        <Fragment key={b.kode}>
                          <tr className={b.pilih ? "" : "tidak-dipilih"}>
                            <td><input type="checkbox" checked={b.pilih} disabled={!!masalah} onChange={(e) => ubah(b.kode, { pilih: e.target.checked })} /></td>
                            <td>
                              <div className="kode-kecil">{b.kode}{multi && ` · ${pb.nama}`}</div>
                              <div>{b.barang!.nama}</div>
                              {(!b.barang!.aktif || masalah || h?.keterangan) && (
                                <div className="baris" style={{ gap: 4, marginTop: 3 }}>
                                  {!b.barang!.aktif && <span className="lencana belum">discontinue</span>}
                                  {masalah && <span className="lencana belum" title="Tidak bisa masuk PO">{masalah} di Accurate {dbPO(b.barang!)}</span>}
                                  {h?.keterangan && <span className="lencana baru" style={{ whiteSpace: "normal" }}>Promo: {h.keterangan}</span>}
                                </div>
                              )}
                            </td>
                            <td className="angka">{fmtQty(b.total_so)}</td>
                            <td className="angka">{st == null ? <span className="redup">–</span> : nol(st)}</td>
                            <td className="angka">{nol(b.po_accurate)}</td>
                            <td className="angka"><b>{fmtQty(b.kurang)}</b></td>
                            <td className="angka"><input type="number" min={0} step={pb.kelipatan ?? 1} value={b.qty} style={{ width: 70, textAlign: "right" }}
                                onChange={(e) => ubah(b.kode, { qty: Number(e.target.value) })} />
                              {(() => { const ib = infoBonus(b.qty, aturanBonus(pb, h?.keterangan)); return ib && <div className="kecil" style={ib.bonus ? { color: "var(--hijau)" } : undefined}>{ib.teks}</div>; })()}
                              {pb.kelipatan && b.qty % pb.kelipatan !== 0 && <div className="kecil" style={{ color: "var(--merah)" }}>bukan kelipatan {pb.kelipatan}</div>}</td>
                            <td className="angka">{net == null
                              ? <IsiHarga barangId={b.barang!.id} pabrikId={pb.id} pilihan={pilihanHarga(pb.id, b.barang!.id)}
                                  onTersimpan={(hb) => setHarga((m) => new Map(m).set(hb.barang_id, hb))}
                                  onDigabung={(sid) => setSemuaBarang((x) => x.filter((y) => y.id !== sid))} />
                              : <>{fmtRp(net)}{h?.pricelist_id && h.berlaku_dari === "2000-01-01" && <div className="kecil">harga manual</div>}</>}</td>
                            <td className="angka">{net == null ? <span className="redup">–</span> : fmtRp(net * b.qty)}</td>
                            <td className="aksi">
                              <button className="tautan kecil" onClick={() => { const s2 = new Set(buka); if (s2.has(b.kode)) s2.delete(b.kode); else s2.add(b.kode); setBuka(s2); }}>
                                {b.so.length} SO {buka.has(b.kode) ? "▴" : "▾"}</button>
                              <button className="tautan kecil redup" onClick={() => tandaiDiscontinue(b.barang!, b.barang!.aktif)}>
                                {b.barang!.aktif ? "discontinue" : "aktifkan"}</button>
                            </td>
                          </tr>
                          {buka.has(b.kode) && b.so.map((s2) => (
                            <tr key={b.kode + s2.so_nomor} className="baris-so">
                              <td></td><td colSpan={4}>{s2.so_nomor} · {fmtTanggal(s2.tanggal)} · {s2.pelanggan}</td>
                              <td className="angka">{fmtQty(s2.qty_kurang)}</td><td colSpan={4}></td>
                            </tr>
                          ))}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}

      {perPabrik.size > 0 && (
        <div className="kartu baris">
          <div style={{ width: "100%" }}>
            <div className="baris kecil" style={{ marginBottom: 6 }}>
              <b>Dibuatkan PO:</b>
              <button className="tautan kecil" onClick={() => setLewatiPabrik(new Set())}>pilih semua</button>
              <button className="tautan kecil" onClick={() => setLewatiPabrik(new Set(perPabrik.keys()))}>kosongkan</button>
            </div>
            <div className="baris" style={{ flexWrap: "wrap", gap: "4px 14px", marginBottom: 10 }}>
              {[...perPabrik.entries()].sort((a, b) => namaGrup(a[1]).localeCompare(namaGrup(b[1]))).map(([g, d]) => (
                  <label key={g} className="baris kecil" style={{ gap: 4, cursor: "pointer" }}>
                    <input type="checkbox" checked={ikut(g)} onChange={(e) => centangPabrik(g, e.target.checked)} />{namaGrup(d)}
                  </label>
                ))}
            </div>
          </div>
          <button disabled={proses || jumlahDipilih === 0} onClick={buatDraft}>
            {proses ? "Membuat…" : `Buat draft PO (${pabrikDipilih} PO, ${jumlahDipilih} barang)`}
          </button>
          <span className="kecil">Draft bisa diubah dulu sebelum diekspor ke Accurate.</span>
        </div>
      )}
    </>
  );
}
