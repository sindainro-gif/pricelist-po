import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase, type Pabrik, type Pricelist } from "../lib/supabase";
import { fmtTanggal } from "../lib/util";

export default function PricelistPage() {
  const [daftar, setDaftar] = useState<(Pricelist & { jumlah: number })[]>([]);
  const [pabrik, setPabrik] = useState<Map<number, Pabrik>>(new Map());
  const [filter, setFilter] = useState("");

  useEffect(() => {
    (async () => {
      const [p, pl] = await Promise.all([
        supabase.from("pabrik").select("*").order("nama"),
        supabase.from("pricelist").select("*, harga(count)").order("berlaku_dari", { ascending: false }),
      ]);
      setPabrik(new Map((p.data ?? []).map((x: Pabrik) => [x.id, x])));
      setDaftar((pl.data ?? []).map((x: any) => ({ ...x, jumlah: x.harga?.[0]?.count ?? 0 })));
    })();
  }, []);

  const tampil = daftar.filter((d) => !filter || d.pabrik_id === Number(filter));

  return (
    <>
      <div className="kepala">
        <div><h1>Pricelist</h1><p>Semua pricelist pabrik. Harga lama tetap tersimpan sebagai riwayat.</p></div>
        <Link to="/pricelist/impor"><button>Impor pricelist</button></Link>
      </div>
      <div className="kartu baris">
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">Semua pabrik</option>
          {[...pabrik.values()].map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}
        </select>
      </div>
      <div className="kartu gulir">
        <table>
          <thead><tr><th>Berlaku dari</th><th>Pabrik</th><th>Nama</th><th>Sumber</th><th className="angka">Barang</th><th>Diimpor</th></tr></thead>
          <tbody>
            {tampil.map((d) => (
              <tr key={d.id}>
                <td>{fmtTanggal(d.berlaku_dari)}</td>
                <td>{pabrik.get(d.pabrik_id)?.nama}</td>
                <td><Link to={`/pricelist/${d.id}`}>{d.nama}</Link></td>
                <td><span className="lencana">{d.sumber}</span></td>
                <td className="angka">{d.jumlah}</td>
                <td>{fmtTanggal(d.created_at)}</td>
              </tr>
            ))}
            {tampil.length === 0 && <tr><td colSpan={6} className="kecil">Belum ada pricelist.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
