import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { kodeDi, supabase, type Pricelist } from "../lib/supabase";
import { fmtHargaSatuan, fmtRp, fmtTanggal, hargaNet, hargaPerSatuan } from "../lib/util";
import { bacaStok, type Stok } from "../lib/stok";

interface Baris {
  barang_id: number;
  harga: number;
  diskon: string;
  keterangan: string;
  barang: { nama: string; kode_pabrik: string | null; kode_accurate: string | null; kode_db?: Record<string, string | null>; isi_per_coly: number | null; isi_satuan: string | null };
  sebelum?: { harga: number; diskon: string };
}

export default function PricelistDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const [pl, setPl] = useState<Pricelist | null>(null);
  const [baris, setBaris] = useState<Baris[]>([]);
  const [file, setFile] = useState<string | null>(null);
  const [stok, setStok] = useState<Map<string, Stok>>(new Map());
  useEffect(() => { bacaStok().then(setStok).catch(() => setStok(new Map())); }, []);

  useEffect(() => {
    (async () => {
      const { data: p } = await supabase.from("pricelist").select("*").eq("id", id).single();
      if (!p) return;
      setPl(p);
      const { data: h } = await supabase.from("harga")
        .select("barang_id, harga, diskon, keterangan, barang(nama, kode_pabrik, kode_accurate, kode_db, isi_per_coly, isi_satuan)")
        .eq("pricelist_id", id).order("barang_id");
      // pricelist sebelumnya dari pabrik yang sama
      const { data: prev } = await supabase.from("pricelist").select("id")
        .eq("pabrik_id", p.pabrik_id).lt("berlaku_dari", p.berlaku_dari)
        .order("berlaku_dari", { ascending: false }).limit(1);
      const sebelum = new Map<number, { harga: number; diskon: string }>();
      if (prev?.[0]) {
        const { data: hp } = await supabase.from("harga").select("barang_id, harga, diskon").eq("pricelist_id", prev[0].id);
        (hp ?? []).forEach((x) => sebelum.set(x.barang_id, x));
      }
      setBaris(((h ?? []) as any[]).map((x) => ({ ...x, sebelum: sebelum.get(x.barang_id) })));
      if (p.file_path) {
        const { data: s } = await supabase.storage.from("pricelist").createSignedUrl(p.file_path, 3600);
        setFile(s?.signedUrl ?? null);
      }
    })();
  }, [id]);

  /** Simpan keterangan/promo satu barang di pricelist ini (saat kolom ditinggalkan). */
  async function simpanKeterangan(barangId: number, nilai: string) {
    const lama = baris.find((b) => b.barang_id === barangId)?.keterangan ?? "";
    if (nilai.trim() === lama) return;
    const { error } = await supabase.from("harga").update({ keterangan: nilai.trim() }).eq("pricelist_id", pl!.id).eq("barang_id", barangId);
    if (error) { alert(error.message); return; }
    setBaris((x) => x.map((b) => (b.barang_id === barangId ? { ...b, keterangan: nilai.trim() } : b)));
  }

  /** Hapus pricelist + harganya + file asli. Barang di master dan PO yang sudah dibuat tidak berubah. */
  async function hapus() {
    if (!pl) return;
    if (!confirm(`Hapus pricelist "${pl.nama}" beserta ${baris.length} harganya?\n\nBarang di master dan PO yang sudah dibuat tidak berubah. Harga akan kembali memakai pricelist sebelumnya.`)) return;
    if (pl.file_path) await supabase.storage.from("pricelist").remove([pl.file_path]);
    const { error } = await supabase.from("pricelist").delete().eq("id", pl.id);
    if (error) { alert(error.message); return; }
    nav("/pricelist");
  }

  if (!pl) return <p>Memuat…</p>;
  return (
    <>
      <div className="kepala">
        <div>
          <h1>{pl.nama}</h1>
          <p>Berlaku dari {fmtTanggal(pl.berlaku_dari)} · sumber {pl.sumber} {pl.catatan && `· ${pl.catatan}`}</p>
        </div>
        <div className="baris">
          {file && <a href={file} target="_blank" rel="noreferrer"><button className="kedua">Lihat file asli</button></a>}
          <Link to="/pricelist"><button className="kedua">Kembali</button></Link>
          <button className="bahaya" onClick={hapus}>Hapus pricelist</button>
        </div>
      </div>
      <div className="kartu gulir">
        <table>
          <thead><tr><th>Kode pabrik</th><th>Nama</th><th>Isi</th><th>Kode Accurate</th><th className="angka">Harga</th><th>Diskon</th><th>Keterangan / promo</th>
            <th className="angka">Net</th><th className="angka">Harga satuan (net)</th><th className="angka">Sebelumnya (net)</th><th>Perubahan</th></tr></thead>
          <tbody>
            {baris.map((b) => {
              const net = hargaNet(b.harga, b.diskon);
              const netLama = b.sebelum ? hargaNet(b.sebelum.harga, b.sebelum.diskon) : null;
              const persen = netLama ? ((net - netLama) / netLama) * 100 : null;
              return (
                <tr key={b.barang_id}>
                  <td>{b.barang.kode_pabrik}</td><td>{b.barang.nama}</td>
                  <td>{b.barang.isi_per_coly ?? ""} {b.barang.isi_satuan ?? ""}</td>
                  <td>{b.barang.kode_accurate}</td>
                  <td className="angka">{fmtRp(b.harga)}</td><td>{b.diskon}</td>
                  <td style={{ minWidth: 200 }}>
                    <textarea rows={1} defaultValue={b.keterangan} placeholder="promo" style={{ width: "100%" }}
                      onBlur={(e) => simpanKeterangan(b.barang_id, e.target.value)} />
                  </td>
                  <td className="angka">{fmtRp(net)}</td>
                  <td className="angka kecil">{fmtHargaSatuan(hargaPerSatuan(net, b.barang.isi_per_coly, b.barang.isi_satuan,
                    stok.get(`pelangi|${kodeDi(b.barang, "pelangi")}`)?.rasio ?? stok.get(`persada|${kodeDi(b.barang, "persada")}`)?.rasio))}</td>
                  <td className="angka">{fmtRp(netLama)}</td>
                  <td>{netLama == null ? <span className="lencana baru">baru</span>
                    : Math.abs(persen!) < 0.01 ? "" : <span className={`lencana ${persen! > 0 ? "naik" : "turun"}`}>{persen! > 0 ? "+" : ""}{persen!.toFixed(1)}%</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
