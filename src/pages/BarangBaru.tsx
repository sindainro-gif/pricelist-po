import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ambilSemua, cek, supabase, type Barang, type Pabrik } from "../lib/supabase";
import { eksporBarangBaru, namaAccurate } from "../lib/ekspor";

export default function BarangBaru() {
  const [barang, setBarang] = useState<Barang[]>([]);
  const [pabrik, setPabrik] = useState<Map<number, Pabrik>>(new Map());
  const [pesan, setPesan] = useState("");

  const muat = async () => {
    const [p, b] = await Promise.all([
      supabase.from("pabrik").select("*"),
      ambilSemua<Barang>((a, z) => supabase.from("barang").select("*").eq("status_accurate", "baru").order("kode_accurate").range(a, z)),
    ]);
    setPabrik(new Map((p.data ?? []).map((x: Pabrik) => [x.id, x])));
    setBarang(b);
  };
  useEffect(() => { muat(); }, []);

  async function unduh() {
    const n = await eksporBarangBaru();
    setPesan(`${n} barang diekspor. Impor file-nya ke Accurate (Barang & Jasa), lalu klik "Tandai sudah diimpor" atau upload ulang daftar barang Accurate.`);
  }

  async function tandai() {
    if (!confirm(`Tandai ${barang.length} barang sudah ada di Accurate?`)) return;
    cek(await supabase.from("barang").update({ status_accurate: "ada" }).in("id", barang.map((b) => b.id)));
    setPesan("Ditandai sudah ada di Accurate.");
    muat();
  }

  return (
    <>
      <div className="kepala">
        <div><h1>Ekspor Barang Baru</h1><p>Barang yang kodenya dibuat di sini dan belum ada di Accurate. Impor ini dulu sebelum impor PO.</p></div>
        <div className="baris">
          <button disabled={!barang.length} onClick={unduh}>Unduh file impor</button>
          <button className="kedua" disabled={!barang.length} onClick={tandai}>Tandai sudah diimpor</button>
        </div>
      </div>
      {pesan && <div className="sukses" style={{ marginBottom: 12 }}>{pesan}</div>}
      <div className="kartu gulir">
        <table>
          <thead><tr><th>Kode</th><th>Nama di Accurate</th><th>Pabrik</th><th>Database</th><th>Satuan</th></tr></thead>
          <tbody>
            {barang.map((b) => {
              const p = pabrik.get(b.pabrik_id);
              return (
                <tr key={b.id}><td><b>{b.kode_accurate}</b></td><td>{p ? namaAccurate(b.nama, p.nama) : b.nama}</td>
                  <td>{p?.nama}</td><td>{p?.databases.join(", ")}</td><td>{b.satuan}</td></tr>
              );
            })}
            {barang.length === 0 && <tr><td colSpan={5} className="kecil">Tidak ada barang baru. Kode baru dibuat di menu <Link to="/barang?status=belum">Barang</Link>.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
