import { useEffect, useState } from "react";
import { cek, DATABASES, supabase } from "../lib/supabase";
import type { Gudang } from "../lib/ekspor";
const LABEL_BARANG: Record<string, string> = {
  kode: "Kode barang", nama: "Nama barang", jenis: "Jenis barang", satuan: "Satuan", pemasok: "Pemasok utama", harga: "Harga beli",
};

export default function Pengaturan() {
  const [gudang, setGudang] = useState<Record<string, Gudang>>({});
  const [brg, setBrg] = useState<any>(null);
  const [pesan, setPesan] = useState("");

  useEffect(() => {
    supabase.from("pengaturan").select("*").then(({ data }) => {
      const m = Object.fromEntries((data ?? []).map((r) => [r.kunci, r.nilai]));
      setGudang(m.gudang ?? {});
      setBrg(m.ekspor_barang);
    });
  }, []);

  async function simpan() {
    try {
      cek(await supabase.from("pengaturan").upsert([{ kunci: "gudang", nilai: gudang }, { kunci: "ekspor_barang", nilai: brg }]));
      setPesan("Tersimpan.");
    } catch (e: any) { setPesan(e.message); }
  }

  if (!brg) return <p>Memuat…</p>;
  return (
    <>
      <div className="kepala"><div><h1>Pengaturan</h1>
        <p>File PO mengikuti template impor Pesanan Pembelian Accurate (format baru). Gudang di bawah ini ikut tertulis di file PO.</p></div></div>
      {pesan && <div className="sukses" style={{ marginBottom: 12 }}>{pesan}</div>}

      <div className="kartu">
        <h3>Gudang tujuan PO</h3>
        <p className="kecil">Nama gudang harus sama persis dengan nama gudang di Accurate. Nama gudang boleh dikosongkan (Accurate memakai gudang default). Alamat kirim wajib. Metode pengiriman kosong = "Non Franco".</p>
        <div className="grid-form">
          {DATABASES.map((d) => (
            <div key={d}>
              <label>Nama gudang di {d}
                <input value={gudang[d]?.nama ?? ""} onChange={(e) => setGudang({ ...gudang, [d]: { ...gudang[d], alamat: gudang[d]?.alamat ?? "", nama: e.target.value } })} />
              </label>
              <label>Metode pengiriman di {d}
                <input placeholder="Non Franco" value={gudang[d]?.metode ?? ""} onChange={(e) => setGudang({ ...gudang, [d]: { ...gudang[d], nama: gudang[d]?.nama ?? "", alamat: gudang[d]?.alamat ?? "", metode: e.target.value } })} />
              </label>
              <label>Pajak PO di {d}
                <select value={gudang[d]?.tanpa_pajak ? "0" : "1"} onChange={(e) => setGudang({ ...gudang, [d]: { ...gudang[d], nama: gudang[d]?.nama ?? "", alamat: gudang[d]?.alamat ?? "", tanpa_pajak: e.target.value === "0" } })}>
                  <option value="1">ikut PPN di menu Pabrik</option><option value="0">selalu tanpa pajak</option>
                </select>
              </label>
              <label>Alamat kirim di {d} *
                <textarea rows={2} value={gudang[d]?.alamat ?? ""} onChange={(e) => setGudang({ ...gudang, [d]: { ...gudang[d], nama: gudang[d]?.nama ?? "", alamat: e.target.value } })} />
              </label>
            </div>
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
