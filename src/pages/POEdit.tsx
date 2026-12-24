import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ambilSemua, cek, hargaBerlaku, kodeDi, supabase, type Barang, type HargaBerlaku, type Pabrik, type PO, type PODetail, type POSumber } from "../lib/supabase";
import { aturanBonus, infoBonus, gabungDiskon, fmtHargaSatuan, fmtQty, fmtRp, fmtTanggal, hargaNet, hargaPerSatuan } from "../lib/util";
import { bacaStok, stokColy, type Stok } from "../lib/stok";

type Baris = PODetail & { sumber: POSumber[] };

export default function POEdit() {
  const { id } = useParams();
  const nav = useNavigate();
  const [po, setPo] = useState<PO | null>(null);
  const [pabrik, setPabrik] = useState<Pabrik | null>(null);
  /** semua pabrik dengan pemasok Accurate yang sama (satu PO bisa berisi beberapa merek, mis. Sanpu Line + Boksu) */
  const [grup, setGrup] = useState<Pabrik[]>([]);
  const [barang, setBarang] = useState<Barang[]>([]);
  const [harga, setHarga] = useState<Map<number, HargaBerlaku>>(new Map());
  const [baris, setBaris] = useState<Baris[]>([]);
  const [stok, setStok] = useState<Map<string, Stok>>(new Map());
  const [cari, setCari] = useState("");
  /** database yang PO-nya selalu tanpa pajak (menu Pengaturan) */
  const [tanpaPajak, setTanpaPajak] = useState(false);
  const [berubah, setBerubah] = useState(false);
  const [pesan, setPesan] = useState<{ ok: boolean; teks: string } | null>(null);

  async function muat() {
    const p = cek(await supabase.from("po").select("*").eq("id", id).single()) as PO;
    setPo(p);
    const semuaPabrik = cek(await supabase.from("pabrik").select("*")) as Pabrik[];
    const utama = semuaPabrik.find((x) => x.id === p.pabrik_id)!;
    const kode = utama.kode_pemasok?.[p.database_accurate];
    const anggota = kode ? semuaPabrik.filter((x) => x.kode_pemasok?.[p.database_accurate] === kode) : [utama];
    setGrup([utama, ...anggota.filter((x) => x.id !== utama.id)]);
    const [pb, b, h, d] = await Promise.all([
      Promise.resolve({ data: utama }),
      ambilSemua<Barang>((a, z) => supabase.from("barang").select("*").in("pabrik_id", anggota.map((x) => x.id)).order("nama").range(a, z)),
      hargaBerlaku(p.tanggal),
      supabase.from("po_detail").select("*, po_sumber(*)").eq("po_id", id).order("id"),
    ]);
    supabase.from("pengaturan").select("nilai").eq("kunci", "gudang").maybeSingle()
      .then(({ data }) => setTanpaPajak(!!data?.nilai?.[p.database_accurate]?.tanpa_pajak));
    setPabrik(pb.data);
    setBarang(b);
    setHarga(h);
    bacaStok(p.database_accurate).then(setStok).catch(() => setStok(new Map()));
    setBaris((d.data ?? []).map((x: any) => ({ ...x, qty: Number(x.qty), harga: Number(x.harga), sumber: x.po_sumber })));
    setBerubah(false);
  }
  useEffect(() => { muat(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [id]);

  const bMap = useMemo(() => new Map(barang.map((b) => [b.id, b])), [barang]);
  const bisaUbah = po?.status === "draft";

  const hasilCari = cari.length >= 2
    ? barang.filter((b) => b.aktif && !baris.some((x) => x.barang_id === b.id) &&
        `${b.nama} ${b.kode_pabrik ?? ""} ${b.kode_accurate ?? ""} ${kodeDi(b, po?.database_accurate ?? "") ?? ""}`.toLowerCase().includes(cari.toLowerCase())).slice(0, 10)
    : [];

  function tambah(b: Barang) {
    const h = harga.get(b.id);
    setBaris([...baris, { barang_id: b.id, qty: 1, satuan: b.satuan || "Coly", harga: h?.harga ?? 0, diskon: gabungDiskon(h?.diskon, grup.find((x) => x.id === b.pabrik_id)?.diskon_tambahan), harga_pricelist: h?.harga ?? null, sumber: [] }]);
    setCari("");
    setBerubah(true);
  }
  const ubah = (i: number, isi: Partial<Baris>) => { setBaris(baris.map((b, j) => (j === i ? { ...b, ...isi } : b))); setBerubah(true); };

  async function simpan(statusBaru?: PO["status"]) {
    if (!po) return;
    setPesan(null);
    try {
      if (bisaUbah) {
        cek(await supabase.from("po").update({ tanggal: po.tanggal, catatan: po.catatan }).eq("id", po.id));
        // tulis ulang baris: hapus yang lama lalu masukkan lagi beserta sumber SO-nya
        cek(await supabase.from("po_detail").delete().eq("po_id", po.id));
        const valid = baris.filter((b) => b.qty > 0);
        if (valid.length) {
          const det = cek(await supabase.from("po_detail").insert(valid.map((b) => ({
            po_id: po.id, barang_id: b.barang_id, qty: b.qty, satuan: b.satuan, harga: b.harga, diskon: b.diskon, harga_pricelist: b.harga_pricelist,
          }))).select("id, barang_id"));
          const sumber = det.flatMap((d: any) => valid.find((b) => b.barang_id === d.barang_id)!.sumber
            .map((s) => ({ po_detail_id: d.id, so_nomor: s.so_nomor, pelanggan: s.pelanggan, qty: s.qty })));
          if (sumber.length) cek(await supabase.from("po_sumber").insert(sumber));
        }
      }
      if (statusBaru) cek(await supabase.from("po").update({ status: statusBaru, ...(statusBaru === "draft" ? { diekspor_at: null } : {}) }).eq("id", po.id));
      setPesan({ ok: true, teks: "Tersimpan." });
      muat();
    } catch (e: any) {
      setPesan({ ok: false, teks: e.message });
    }
  }

  async function hapus() {
    if (!po || !confirm(`Hapus ${po.nomor}?`)) return;
    cek(await supabase.from("po").delete().eq("id", po.id));
    nav("/po");
  }

  if (!po || !pabrik) return <p>Memuat…</p>;
  const total = baris.reduce((t, b) => t + hargaNet(b.harga, b.diskon) * b.qty, 0);
  const tanpaKode = baris.filter((b) => !kodeDi(bMap.get(b.barang_id), po.database_accurate)).length;

  return (
    <>
      <div className="kepala">
        <div>
          <h1>{po.nomor} <span className={`lencana ${po.status}`}>{po.status}</span></h1>
          <p>{grup.map((x) => x.nama).join(" + ")} · pemasok {pabrik.kode_pemasok?.[po.database_accurate] ?? "-"} · database {po.database_accurate} · {po.sumber === "otomatis" ? "dibuat dari SO" : "manual"}
            {po.diekspor_at && ` · diekspor ${fmtTanggal(po.diekspor_at)}`}</p>
        </div>
        <Link to="/po"><button className="kedua">Kembali</button></Link>
      </div>

      {pesan && <div className={pesan.ok ? "sukses" : "galat"} style={{ marginBottom: 12 }}>{pesan.teks}</div>}
      {tanpaKode > 0 && <div className="peringatan" style={{ marginBottom: 12 }}>{tanpaKode} barang belum punya kode Accurate di database {po.database_accurate}. Buat kodenya di menu <Link to={`/barang?pabrik=${pabrik.id}&status=belum`}>Barang</Link> sebelum ekspor.</div>}

      <div className="kartu">
        <div className="grid-form">
          <label>Tanggal<input type="date" disabled={!bisaUbah} value={po.tanggal} onChange={(e) => { setPo({ ...po, tanggal: e.target.value }); setBerubah(true); }} /></label>
          <label>Catatan<input disabled={!bisaUbah} value={po.catatan ?? ""} onChange={(e) => { setPo({ ...po, catatan: e.target.value }); setBerubah(true); }} /></label>
        </div>
      </div>

      <div className="kartu">
        {bisaUbah && (
          <div style={{ position: "relative", marginBottom: 10 }}>
            <input placeholder="Tambah barang: ketik nama atau kode…" value={cari} onChange={(e) => setCari(e.target.value)} style={{ width: "100%" }} />
            {cari.length >= 2 && hasilCari.length === 0 && (
              <div className="peringatan kecil" style={{ marginTop: 6 }}>
                Tidak ada barang "{cari}" di master {grup.map((x) => x.nama).join(" / ")} (atau sudah ada di PO ini). Kalau barangnya ada di Accurate,
                upload ulang daftar barang di menu <Link to="/accurate">Upload Data Accurate</Link>.
              </div>
            )}
            {hasilCari.length > 0 && (
              <div className="kartu" style={{ position: "absolute", zIndex: 5, left: 0, right: 0, padding: 0, maxHeight: 300, overflow: "auto" }}>
                {hasilCari.map((b) => {
                  const h = harga.get(b.id);
                  return (
                    <div key={b.id} onClick={() => tambah(b)} style={{ padding: "8px 12px", cursor: "pointer", borderBottom: "1px solid var(--garis)" }}>
                      <b>{b.nama}</b> <span className="kecil">{kodeDi(b, po.database_accurate) ?? "tanpa kode"} · {h ? `${fmtRp(h.harga)} ${h.diskon && `disc ${h.diskon}`}` : "tanpa harga"}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
        <div className="gulir">
          <table>
            <thead><tr><th>Kode</th><th>Nama</th><th className="angka">Qty (coly)</th><th className="angka">Harga</th><th>Diskon</th>
              <th className="angka">Net</th><th className="angka">Subtotal</th><th>SO</th><th></th></tr></thead>
            <tbody>
              {baris.map((b, i) => {
                const br = bMap.get(b.barang_id);
                const pb = grup.find((x) => x.id === br?.pabrik_id) ?? pabrik;
                const beda = b.harga_pricelist != null && Number(b.harga) !== Number(b.harga_pricelist);
                const net = hargaNet(b.harga, b.diskon);
                return (
                  <tr key={b.barang_id} className={beda ? "beda" : ""}>
                    <td>{kodeDi(br, po.database_accurate) ?? <span className="lencana belum">{br?.kode_accurate ? `tidak ada di ${po.database_accurate}` : "tanpa kode"}</span>}</td>
                    <td>{br?.nama}{(() => {
                      if (!br || br.status_accurate !== "ada") return null;
                      const k = kodeDi(br, po.database_accurate);
                      const s = k ? stok.get(`${po.database_accurate}|${k}`) : undefined;
                      const masalah = !k || (stok.size > 0 && !s) ? "tidak ada" : s?.nonaktif ? "non-aktif" : null;
                      return masalah && <span className="lencana belum" style={{ marginLeft: 6 }} title="Tidak ikut diekspor">{masalah} di Accurate {po.database_accurate}</span>;
                    })()}{br?.isi_per_coly ? <div className="kecil">isi {br.isi_per_coly} {br.isi_satuan}</div> : null}
                      {harga.get(b.barang_id)?.keterangan && <div className="lencana baru" style={{ whiteSpace: "normal" }}>Promo: {harga.get(b.barang_id)!.keterangan}</div>}</td>
                    <td style={{ width: 90 }}>{bisaUbah ? <input type="number" min={0} step={pb.kelipatan ?? 1} value={b.qty} onChange={(e) => ubah(i, { qty: Number(e.target.value) })} /> : fmtQty(b.qty)}
                      {(() => { const ib = infoBonus(b.qty, aturanBonus(pb, harga.get(b.barang_id)?.keterangan)); return ib && <div className="kecil" style={ib.bonus ? { color: "var(--hijau)" } : undefined}>{ib.teks}</div>; })()}
                      {pb.kelipatan && b.qty % pb.kelipatan !== 0 && <div className="kecil" style={{ color: "var(--merah, #c00)" }}>bukan kelipatan {pb.kelipatan}</div>}
                      {(() => { const st = stokColy(stok.get(`${po.database_accurate}|${kodeDi(br, po.database_accurate)}`)); return st == null ? null : <div className="kecil">stok {fmtQty(st)}</div>; })()}</td>
                    <td style={{ width: 120 }}>{bisaUbah ? <input type="number" value={b.harga} onChange={(e) => ubah(i, { harga: Number(e.target.value) })} /> : fmtRp(b.harga)}
                      {beda && <div className="kecil">pricelist {fmtRp(b.harga_pricelist)}</div>}
                      <div className="kecil">{fmtHargaSatuan(hargaPerSatuan(net, br?.isi_per_coly ?? null, br?.isi_satuan ?? null,
                        stok.get(`${po.database_accurate}|${kodeDi(br, po.database_accurate)}`)?.rasio))}</div></td>
                    <td style={{ width: 90 }}>{bisaUbah ? <input value={b.diskon} onChange={(e) => ubah(i, { diskon: e.target.value })} /> : b.diskon}</td>
                    <td className="angka">{fmtRp(net)}</td>
                    <td className="angka">{fmtRp(net * b.qty)}</td>
                    <td className="kecil">{b.sumber.map((s) => `${s.so_nomor}${s.pelanggan ? ` (${s.pelanggan})` : ""}: ${fmtQty(s.qty)}`).join("; ")}</td>
                    <td>{bisaUbah && <button className="tautan" onClick={() => { setBaris(baris.filter((_, j) => j !== i)); setBerubah(true); }}>Hapus</button>}</td>
                  </tr>
                );
              })}
              {baris.length === 0 && <tr><td colSpan={9} className="kecil">Belum ada barang.</td></tr>}
            </tbody>
            <tfoot><tr><td colSpan={6} className="angka"><b>Total{pabrik.ppn && !tanpaPajak ? " (termasuk PPN)" : ""}</b></td><td className="angka"><b>{fmtRp(total)}</b></td><td colSpan={2}></td></tr></tfoot>
          </table>
        </div>
      </div>

      <div className="kartu baris">
        {bisaUbah && <button className="kedua" disabled={!berubah} onClick={() => simpan()}>Simpan</button>}
        {po.status !== "draft" && <button className="kedua" onClick={() => simpan("draft")}>Kembalikan ke draft</button>}
        {bisaUbah && <button className="bahaya" onClick={hapus}>Hapus PO</button>}
      </div>
    </>
  );
}
