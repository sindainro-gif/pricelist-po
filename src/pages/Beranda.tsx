import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { fmtTanggal } from "../lib/util";

interface Ringkasan {
  pabrik: number;
  barang: number;
  barangBelumKode: number;
  barangBaru: number;
  poDraft: number;
  poFinal: number;
  upload: { database_accurate: string; jenis: string; created_at: string; jumlah_baris: number }[];
}

export default function Beranda() {
  const [r, setR] = useState<Ringkasan | null>(null);

  useEffect(() => {
    (async () => {
      const hitung = async (t: string, f?: (q: any) => any) => {
        let q = supabase.from(t).select("id", { count: "exact", head: true });
        if (f) q = f(q);
        return (await q).count ?? 0;
      };
      const [pabrik, barang, barangBelumKode, barangBaru, poDraft, poFinal, up] = await Promise.all([
        hitung("pabrik"),
        hitung("barang"),
        hitung("barang", (q) => q.eq("status_accurate", "belum")),
        hitung("barang", (q) => q.eq("status_accurate", "baru")),
        hitung("po", (q) => q.eq("status", "draft")),
        hitung("po", (q) => q.eq("status", "final")),
        supabase.from("accurate_terkini").select("database_accurate, jenis, created_at, jumlah_baris"),
      ]);
      setR({ pabrik, barang, barangBelumKode, barangBaru, poDraft, poFinal, upload: up.data ?? [] });
    })();
  }, []);

  const senin = new Date().getDay() === 1;

  if (!r) return <p>Memuat…</p>;
  return (
    <>
      <div className="kepala"><div><h1>Beranda</h1><p>Ringkasan pricelist dan PO</p></div></div>

      {senin && (
        <div className="peringatan" style={{ marginBottom: 16 }}>
          Hari ini Senin, jadwal order ke pabrik. Upload SO dan PO terbaru dari Accurate, lalu buka{" "}
          <Link to="/saran-po">Saran PO</Link>.
        </div>
      )}

      <div className="statistik">
        <div className="kartu"><div className="kecil">Pabrik</div><div className="angka">{r.pabrik}</div></div>
        <div className="kartu"><div className="kecil">Barang</div><div className="angka">{r.barang}</div></div>
        <div className="kartu"><div className="kecil">Barang belum punya kode Accurate</div><div className="angka">{r.barangBelumKode}</div>
          <Link to="/barang?status=belum" className="kecil">Lihat</Link></div>
        <div className="kartu"><div className="kecil">Barang baru belum diimpor ke Accurate</div><div className="angka">{r.barangBaru}</div>
          <Link to="/barang-baru" className="kecil">Ekspor</Link></div>
        <div className="kartu"><div className="kecil">PO draft</div><div className="angka">{r.poDraft}</div>
          <Link to="/po?status=draft" className="kecil">Lihat</Link></div>
        <div className="kartu"><div className="kecil">PO final, belum diekspor</div><div className="angka">{r.poFinal}</div>
          <Link to="/po?status=final" className="kecil">Ekspor</Link></div>
      </div>

      <div className="kartu">
        <h3>Data Accurate terakhir diupload</h3>
        <table>
          <thead><tr><th>Database</th><th>Data</th><th>Diupload</th><th className="angka">Baris</th></tr></thead>
          <tbody>
            {r.upload.length === 0 && <tr><td colSpan={4} className="kecil">Belum ada. <Link to="/accurate">Upload sekarang</Link></td></tr>}
            {r.upload.map((u) => (
              <tr key={u.database_accurate + u.jenis}>
                <td>{u.database_accurate}</td>
                <td>{({ so: "SO belum terpenuhi", po: "PO belum diterima", barang: "Daftar barang" } as Record<string, string>)[u.jenis]}</td>
                <td>{fmtTanggal(u.created_at)} {new Date(u.created_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}</td>
                <td className="angka">{u.jumlah_baris}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
