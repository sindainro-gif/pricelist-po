import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { cek, supabase, type Pabrik } from "../lib/supabase";
import { eksporBarangBaru, eksporPO, periksaPO, type MasalahEkspor } from "../lib/ekspor";
import { fmtRp, fmtTanggal, hargaNet, hariIni } from "../lib/util";

export default function POList() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "";
  const dibuat = params.get("dibuat");
  const [daftar, setDaftar] = useState<any[]>([]);
  const [pabrik, setPabrik] = useState<Pabrik[]>([]);
  const [pilih, setPilih] = useState<Set<number>>(new Set());
  const [masalah, setMasalah] = useState<MasalahEkspor | null>(null);
  const [pesan, setPesan] = useState("");
  const [pabrikBaru, setPabrikBaru] = useState("");
  const [dbBaru, setDbBaru] = useState("");
  const pbBaru = pabrik.find((p) => p.id === Number(pabrikBaru));

  const muat = async () => {
    let q = supabase.from("po").select("*, pabrik(nama), po_detail(qty, harga, diskon)").order("created_at", { ascending: false }).limit(300);
    if (status) q = q.eq("status", status);
    const { data } = await q;
    setDaftar(data ?? []);
    setPilih(new Set());
  };
  useEffect(() => { muat(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [status]);
  useEffect(() => { supabase.from("pabrik").select("*").order("nama").then(({ data }) => setPabrik(data ?? [])); }, []);

  async function buatManual() {
    if (!pabrikBaru) return;
    const { data: nomor } = await supabase.rpc("nomor_po_berikutnya", { p_tanggal: hariIni() });
    const db = pbBaru!.database_pembelian ?? (pbBaru!.databases.length === 1 ? pbBaru!.databases[0] : dbBaru);
    if (!db) return;
    const po = cek(await supabase.from("po").insert({ pabrik_id: Number(pabrikBaru), nomor, database_accurate: db, sumber: "manual" }).select().single());
    nav(`/po/${po.id}`);
  }

  async function mulaiEkspor() {
    const ids = [...pilih];
    const kosong = daftar.filter((p) => pilih.has(p.id) && !p.po_detail.length);
    if (kosong.length) { setPesan(`PO tanpa barang tidak bisa diekspor: ${kosong.map((p) => p.nomor).join(", ")}`); return; }
    const m = await periksaPO(ids);
    if (m.kosongKode.length || m.tanpaPemasok.length || m.barangBaru.length || m.dilewati.length) { setMasalah(m); return; }
    await jalankanEkspor(ids);
  }

  async function jalankanEkspor(ids: number[]) {
    try {
      const dilewati = await eksporPO(ids);
      setPesan(`${ids.length} PO diekspor. Impor file Excel-nya ke Accurate (Pesanan Pembelian).` +
        (dilewati.length ? ` ${dilewati.length} barang non-aktif / tidak ada di Accurate tidak dimasukkan: ${dilewati.join("; ")}.` : ""));
      setMasalah(null);
      muat();
    } catch (e: any) { setPesan(e.message); }
  }

  async function hapusTerpilih() {
    const dipilih = daftar.filter((p) => pilih.has(p.id));
    if (!confirm(`Hapus ${dipilih.length} PO?\n\n${dipilih.map((p) => `${p.nomor} (${p.pabrik.nama})`).join("\n")}\n\nPO yang dihapus tidak bisa dikembalikan.`)) return;
    try {
      cek(await supabase.from("po").delete().in("id", dipilih.map((p) => p.id)));
      setPesan(`${dipilih.length} PO dihapus.`);
      muat();
    } catch (e: any) { setPesan(e.message); }
  }

  const total = (p: any) => p.po_detail.reduce((t: number, d: any) => t + hargaNet(d.harga, d.diskon) * d.qty, 0);

  return (
    <>
      <div className="kepala">
        <div><h1>Daftar PO</h1><p>Draft → Diekspor ke Accurate</p></div>
        <div className="baris">
          <select value={pabrikBaru} onChange={(e) => { setPabrikBaru(e.target.value); setDbBaru(""); }}>
            <option value="">PO manual untuk pabrik…</option>
            {pabrik.map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}
          </select>
          {pbBaru && !pbBaru.database_pembelian && pbBaru.databases.length > 1 && (
            <select value={dbBaru} onChange={(e) => setDbBaru(e.target.value)}>
              <option value="">Database…</option>
              {pbBaru.databases.map((d) => <option key={d}>{d}</option>)}
            </select>
          )}
          <button disabled={!pbBaru || (!pbBaru.database_pembelian && pbBaru.databases.length > 1 && !dbBaru)} onClick={buatManual}>Buat PO manual</button>
        </div>
      </div>

      {dibuat && <div className="sukses" style={{ marginBottom: 12 }}>{dibuat} draft PO dibuat dari SO. Periksa, lalu ekspor ke Accurate.</div>}
      {pesan && <div className="peringatan" style={{ marginBottom: 12 }}>{pesan}</div>}

      {masalah && (
        <div className="kartu">
          <h3>Sebelum ekspor</h3>
          {masalah.tanpaPemasok.length > 0 && <div className="galat" style={{ marginBottom: 8 }}>Kode pemasok Accurate belum diisi untuk: {masalah.tanpaPemasok.join(", ")}. Isi di menu <Link to="/pabrik">Pabrik</Link>.</div>}
          {masalah.kosongKode.length > 0 && <div className="galat" style={{ marginBottom: 8 }}>Barang tanpa kode Accurate: {masalah.kosongKode.join("; ")}. Buat kodenya di menu <Link to="/barang?status=belum">Barang</Link>.</div>}
          {masalah.barangBaru.length > 0 && (
            <div className="peringatan" style={{ marginBottom: 8 }}>
              {masalah.barangBaru.length} barang di PO ini masih baru dan belum ada di Accurate ({masalah.barangBaru.map((b) => b.kode_accurate).join(", ")}).
              Impor barang barunya ke Accurate dulu, baru impor PO.
              <div className="baris" style={{ marginTop: 8 }}>
                <button className="kedua" onClick={() => eksporBarangBaru(masalah.barangBaru.map((b) => b.id))}>1. Unduh file Barang Baru</button>
                {!masalah.kosongKode.length && !masalah.tanpaPemasok.length && <button onClick={() => jalankanEkspor([...pilih])}>2. Unduh file PO</button>}
              </div>
            </div>
          )}
          {masalah.dilewati.length > 0 && (
            <div className="peringatan" style={{ marginBottom: 8 }}>
              <b>{masalah.dilewati.length} barang tidak akan dimasukkan ke file</b> karena non-aktif atau tidak ada di Accurate.
              Kalau barang ini masih mau dipesan: aktifkan / buat dulu di Accurate, klik <b>Ambil stok</b> di menu{" "}
              <Link to="/accurate">Upload Data Accurate</Link>, lalu ekspor lagi.
              <div className="gulir" style={{ marginTop: 8 }}>
                <table>
                  <thead><tr><th>PO</th><th>Barang</th><th>Kode</th><th>Masalah</th></tr></thead>
                  <tbody>
                    {masalah.dilewati.map((x, i) => (
                      <tr key={i}><td>{x.po}</td><td>{x.nama}</td><td>{x.kode ?? "-"}</td>
                        <td><span className="lencana belum">{x.alasan} di {x.database}</span></td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!masalah.kosongKode.length && !masalah.tanpaPemasok.length && !masalah.barangBaru.length &&
                <button style={{ marginTop: 8 }} onClick={() => jalankanEkspor([...pilih])}>Ekspor tanpa barang ini</button>}
            </div>
          )}
          <button className="tautan" onClick={() => setMasalah(null)}>Tutup</button>
        </div>
      )}

      <div className="kartu baris">
        {["", "draft", "diekspor"].map((s) => (
          <button key={s} className={status === s ? "" : "kedua"} onClick={() => setParams(s ? { status: s } : {})}>{s || "Semua"}</button>
        ))}
        <span style={{ flex: 1 }} />
        <button className="bahaya" disabled={!pilih.size} onClick={hapusTerpilih}>Hapus {pilih.size || ""} PO</button>
        <button disabled={!pilih.size} onClick={mulaiEkspor}>Ekspor {pilih.size || ""} PO ke Accurate</button>
      </div>

      <div className="kartu gulir">
        <table>
          <thead><tr>
            <th><input type="checkbox" checked={pilih.size > 0 && pilih.size === daftar.length}
              onChange={(e) => setPilih(e.target.checked ? new Set(daftar.map((p) => p.id)) : new Set())} /></th>
            <th>Nomor</th><th>Tanggal</th><th>Pabrik</th><th>Database</th><th>Sumber</th><th className="angka">Baris</th><th className="angka">Total</th><th>Status</th></tr></thead>
          <tbody>
            {daftar.map((p) => (
              <tr key={p.id}>
                <td><input type="checkbox" checked={pilih.has(p.id)} onChange={(e) => {
                  const s = new Set(pilih); if (e.target.checked) s.add(p.id); else s.delete(p.id); setPilih(s);
                }} /></td>
                <td><Link to={`/po/${p.id}`}>{p.nomor}</Link></td>
                <td>{fmtTanggal(p.tanggal)}</td>
                <td>{p.pabrik.nama}</td>
                <td>{p.database_accurate}</td>
                <td>{p.sumber}</td>
                <td className="angka">{p.po_detail.length}</td>
                <td className="angka">{fmtRp(total(p))}</td>
                <td><span className={`lencana ${p.status}`}>{p.status}</span></td>
              </tr>
            ))}
            {daftar.length === 0 && <tr><td colSpan={9} className="kecil">Tidak ada PO.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
