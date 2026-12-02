import { useEffect, useState } from "react";
import { cek, supabase } from "../lib/supabase";

const LABEL_PO: Record<string, string> = {
  nomor: "Nomor PO", tanggal: "Tanggal", pemasok: "Kode pemasok", kode: "Kode barang", nama: "Nama barang",
  qty: "Kuantitas", satuan: "Satuan", harga: "Harga satuan", diskon: "Diskon", keterangan: "Keterangan (nomor SO)",
};
const LABEL_BARANG: Record<string, string> = {
  kode: "Kode barang", nama: "Nama barang", jenis: "Jenis barang", satuan: "Satuan", pemasok: "Pemasok utama", harga: "Harga beli",
};

export default function Pengaturan() {
  const [po, setPo] = useState<any>(null);
  const [brg, setBrg] = useState<any>(null);
  const [pesan, setPesan] = useState("");

  useEffect(() => {
    supabase.from("pengaturan").select("*").then(({ data }) => {
      const m = Object.fromEntries((data ?? []).map((r) => [r.kunci, r.nilai]));
      setPo(m.ekspor_po);
      setBrg(m.ekspor_barang);
    });
  }, []);

  async function simpan() {
    try {
      cek(await supabase.from("pengaturan").upsert([{ kunci: "ekspor_po", nilai: po }, { kunci: "ekspor_barang", nilai: brg }]));
      setPesan("Tersimpan.");
    } catch (e: any) { setPesan(e.message); }
  }

  if (!po || !brg) return <p>Memuat…</p>;
  return (
    <>
      <div className="kepala"><div><h1>Pengaturan</h1>
        <p>Judul kolom file ekspor. Samakan dengan judul kolom di template impor Accurate yang Anda pakai.</p></div></div>
      {pesan && <div className="sukses" style={{ marginBottom: 12 }}>{pesan}</div>}

      <div className="kartu">
        <h3>File impor Pesanan Pembelian (PO)</h3>
        <div className="grid-form">
          {Object.keys(LABEL_PO).map((k) => (
            <label key={k}>{LABEL_PO[k]}
              <input value={po.kolom[k] ?? ""} onChange={(e) => setPo({ ...po, kolom: { ...po.kolom, [k]: e.target.value } })} />
            </label>
          ))}
        </div>
      </div>

      <div className="kartu">
        <h3>File impor Barang & Jasa (barang baru)</h3>
        <div className="grid-form">
          {Object.keys(LABEL_BARANG).map((k) => (
            <label key={k}>{LABEL_BARANG[k]}
              <input value={brg.kolom[k] ?? ""} onChange={(e) => setBrg({ ...brg, kolom: { ...brg.kolom, [k]: e.target.value } })} />
            </label>
          ))}
          <label>Isi kolom jenis barang
            <input value={brg.jenis_default} onChange={(e) => setBrg({ ...brg, jenis_default: e.target.value })} />
          </label>
        </div>
      </div>
      <button onClick={simpan}>Simpan pengaturan</button>
    </>
  );
}
