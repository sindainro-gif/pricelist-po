import { useEffect, useState } from "react";
import PemetaanKolom, { type Field } from "../components/PemetaanKolom";
import { ambilSemua, cek, DATABASES, supabase, type Barang, type DB } from "../lib/supabase";
import { bacaSheet, fmtTanggal, keAngka, keTanggal, normalNama, potong } from "../lib/util";

type Jenis = "so" | "po" | "barang";

const JENIS: Record<Jenis, { judul: string; ket: string; fields: Field[] }> = {
  so: {
    judul: "SO belum terpenuhi",
    ket: "Laporan pesanan penjualan yang masih outstanding, per barang. Qty = sisa yang belum dikirim (coly).",
    fields: [
      { key: "nomor", label: "No. SO", wajib: true, tebak: ["no. pesanan", "nomor", "no."] },
      { key: "tanggal", label: "Tanggal", tebak: ["tanggal", "tgl", "date"] },
      { key: "pihak", label: "Pelanggan", tebak: ["pelanggan", "customer"] },
      { key: "kode_barang", label: "Kode barang", wajib: true, tebak: ["no. barang", "kode barang", "kode"] },
      { key: "nama_barang", label: "Nama barang", tebak: ["nama barang", "deskripsi", "keterangan"] },
      { key: "qty", label: "Qty sisa", wajib: true, tebak: ["sisa", "outstanding", "belum", "kuantitas", "qty"] },
      { key: "satuan", label: "Satuan", tebak: ["satuan", "unit"] },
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
    ket: "Daftar barang & jasa dari Accurate. Dipakai untuk mencocokkan barang dan menentukan nomor kode baru berikutnya.",
    fields: [
      { key: "kode_barang", label: "Kode barang", wajib: true, tebak: ["no. barang", "kode barang", "kode", "no."] },
      { key: "nama_barang", label: "Nama barang", wajib: true, tebak: ["nama barang", "nama", "deskripsi"] },
      { key: "satuan", label: "Satuan", tebak: ["satuan", "unit"] },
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

  const muatRiwayat = () =>
    supabase.from("accurate_upload").select("*").order("created_at", { ascending: false }).limit(20)
      .then(({ data }) => setRiwayat(data ?? []));
  useEffect(() => { muatRiwayat(); }, []);

  async function baca() {
    if (!file) return;
    setPesan(null);
    try { setRows(await bacaSheet(file)); } catch (e: any) { setPesan({ ok: false, teks: e.message }); }
  }

  async function simpan(hasil: Record<string, unknown>[]) {
    setProses(true);
    try {
      const baris = hasil
        .map((r) => ({
          nomor: r.nomor != null ? String(r.nomor).trim() : null,
          tanggal: keTanggal(r.tanggal),
          pihak: r.pihak != null ? String(r.pihak).trim() : null,
          kode_barang: String(r.kode_barang ?? "").trim().toUpperCase(),
          nama_barang: r.nama_barang != null ? String(r.nama_barang).trim() : null,
          qty: keAngka(r.qty),
          satuan: r.satuan != null ? String(r.satuan).trim() : null,
        }))
        .filter((r) => r.kode_barang && (jenis === "barang" || (r.qty ?? 0) > 0));

      const up = cek(await supabase.from("accurate_upload")
        .insert({ database_accurate: db, jenis, nama_file: file?.name, jumlah_baris: baris.length }).select().single());
      for (const k of potong(baris, 1000)) cek(await supabase.from("accurate_baris").insert(k.map((b) => ({ ...b, upload_id: up.id }))));

      let tambahan = "";
      if (jenis === "barang") tambahan = await cocokkanBarang(baris);
      setPesan({ ok: true, teks: `${baris.length} baris tersimpan untuk database ${db}.${tambahan}` });
      setRows(null);
      setFile(null);
      muatRiwayat();
    } catch (e: any) {
      setPesan({ ok: false, teks: e.message });
    }
    setProses(false);
  }

  /** Cocokkan barang lokal dengan daftar barang Accurate. */
  async function cocokkanBarang(baris: { kode_barang: string; nama_barang: string | null }[]): Promise<string> {
    const kodeAcc = new Set(baris.map((b) => b.kode_barang));
    const namaAcc = new Map(baris.filter((b) => b.nama_barang).map((b) => [normalNama(b.nama_barang!), b.kode_barang]));
    const pabrik = cek(await supabase.from("pabrik").select("id, nama").eq("database_accurate", db));
    const idPabrik = pabrik.map((p) => p.id);
    if (!idPabrik.length) return "";
    const lokal = await ambilSemua<Barang>((a, z) => supabase.from("barang").select("*").in("pabrik_id", idPabrik).range(a, z));
    const dipakai = new Set(lokal.map((b) => b.kode_accurate).filter(Boolean));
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
    return ` ${dipasangkan} barang otomatis dipasangkan dengan kode Accurate (nama sama persis), ${terkonfirmasi} barang baru sudah terkonfirmasi ada di Accurate.`;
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
              {(Object.keys(JENIS) as Jenis[]).map((j) => <option key={j} value={j}>{JENIS[j].judul}</option>)}
            </select>
          </label>
          <label>File Excel / CSV<input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setRows(null); }} /></label>
        </div>
        <p className="kecil">{J.ket}</p>
        <button disabled={!file} onClick={baca}>Baca file</button>
      </div>

      {pesan && <div className={pesan.ok ? "sukses" : "galat"} style={{ marginBottom: 12 }}>{pesan.teks}</div>}
      {rows && !proses && <PemetaanKolom rows={rows} fields={J.fields} simpanKey={`peta-accurate-${jenis}`} onSiap={simpan} />}
      {proses && <div className="kartu">Menyimpan…</div>}

      <div className="kartu gulir">
        <h3>Riwayat upload</h3>
        <table>
          <thead><tr><th>Waktu</th><th>Database</th><th>Jenis</th><th>File</th><th className="angka">Baris</th></tr></thead>
          <tbody>
            {riwayat.map((r) => (
              <tr key={r.id}>
                <td>{fmtTanggal(r.created_at)} {new Date(r.created_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}</td>
                <td>{r.database_accurate}</td><td>{JENIS[r.jenis as Jenis].judul}</td><td>{r.nama_file}</td><td className="angka">{r.jumlah_baris}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
