import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ambilSemua, hargaBerlaku, supabase, type Barang, type HargaBerlaku, type Pabrik } from "../lib/supabase";
import { fmtHargaSatuan, fmtQty, fmtRp, hargaNet, hargaPerSatuan } from "../lib/util";
import { bacaStok, stokColy, type Stok } from "../lib/stok";

export default function BarangPage() {
  const [params, setParams] = useSearchParams();
  const [pabrik, setPabrik] = useState<Pabrik[]>([]);
  const [barang, setBarang] = useState<Barang[]>([]);
  const [harga, setHarga] = useState<Map<number, HargaBerlaku>>(new Map());
  const [stok, setStok] = useState<Map<string, Stok>>(new Map());
  const [cari, setCari] = useState("");
  const [edit, setEdit] = useState<Record<number, Partial<Barang>>>({});
  const [pesan, setPesan] = useState("");
  const [proses, setProses] = useState(false);

  const filterPabrik = params.get("pabrik") ?? "";
  const filterStatus = params.get("status") ?? "";

  const muat = async () => {
    const [p, b, h] = await Promise.all([
      supabase.from("pabrik").select("*").order("nama"),
      ambilSemua<Barang>((a, z) => supabase.from("barang").select("*").order("nama").range(a, z)),
      hargaBerlaku(),
    ]);
    bacaStok().then(setStok).catch(() => setStok(new Map()));
    setPabrik(p.data ?? []);
    setBarang(b);
    setHarga(h);
  };
  useEffect(() => { muat(); }, []);

  const pabrikMap = useMemo(() => new Map(pabrik.map((p) => [p.id, p])), [pabrik]);

  const tampil = barang.filter((b) =>
    (!filterPabrik || b.pabrik_id === Number(filterPabrik)) &&
    (!filterStatus || b.status_accurate === filterStatus) &&
    (!cari || `${b.nama} ${b.kode_pabrik ?? ""} ${b.kode_accurate ?? ""}`.toLowerCase().includes(cari.toLowerCase())),
  );

  function set(k: string, v: string) {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v); else p.delete(k);
    setParams(p);
  }

  async function simpanBaris(b: Barang) {
    const e = edit[b.id];
    if (!e) return;
    const isi: Partial<Barang> = { ...e };
    if ("kode_accurate" in e) {
      isi.kode_accurate = e.kode_accurate?.trim().toUpperCase() || null;
      isi.status_accurate = isi.kode_accurate ? "ada" : "belum";
    }
    const { error } = await supabase.from("barang").update(isi).eq("id", b.id);
    if (error) { setPesan(error.message.includes("kode_accurate") ? "Kode Accurate itu sudah dipakai barang lain" : error.message); return; }
    setEdit((x) => { const y = { ...x }; delete y[b.id]; return y; });
    setPesan("");
    muat();
  }

  /** Buat kode baru (prefix pabrik + nomor urut) untuk barang yang belum punya kode. */
  async function buatKode(daftar: Barang[]) {
    setProses(true);
    setPesan("");
    try {
      for (const b of daftar) {
        const p = pabrikMap.get(b.pabrik_id)!;
        const { data: kode, error } = await supabase.rpc("kode_barang_berikutnya", { p_prefix: p.prefix_kode });
        if (error) throw error;
        const up = await supabase.from("barang").update({ kode_accurate: kode, status_accurate: "baru" }).eq("id", b.id);
        if (up.error) throw up.error;
      }
      await muat();
      setPesan(`${daftar.length} kode baru dibuat. Ekspor lewat menu "Ekspor Barang Baru" lalu impor ke Accurate.`);
    } catch (e: any) {
      setPesan(e.message);
    }
    setProses(false);
  }

  const belumKode = tampil.filter((b) => b.status_accurate === "belum");

  return (
    <>
      <div className="kepala">
        <div><h1>Barang & Kode Accurate</h1><p>Pasangkan barang pabrik dengan kode barang di Accurate. Barang tanpa kode bisa dibuatkan kode baru.</p></div>
      </div>

      <div className="kartu baris">
        <select value={filterPabrik} onChange={(e) => set("pabrik", e.target.value)}>
          <option value="">Semua pabrik</option>
          {pabrik.map((p) => <option key={p.id} value={p.id}>{p.nama} ({p.prefix_kode})</option>)}
        </select>
        <select value={filterStatus} onChange={(e) => set("status", e.target.value)}>
          <option value="">Semua status</option>
          <option value="belum">Belum punya kode</option>
          <option value="baru">Kode baru, belum di Accurate</option>
          <option value="ada">Sudah ada di Accurate</option>
        </select>
        <input placeholder="Cari nama / kode" value={cari} onChange={(e) => setCari(e.target.value)} />
        <span className="kecil">{tampil.length} barang</span>
        {belumKode.length > 0 && (
          <button disabled={proses} onClick={() => {
            if (confirm(`Buat kode baru untuk ${belumKode.length} barang yang belum punya kode? Pastikan daftar barang Accurate sudah diupload supaya tidak bentrok.`)) buatKode(belumKode);
          }}>Buat kode untuk {belumKode.length} barang</button>
        )}
      </div>
      {pesan && <div className="peringatan" style={{ marginBottom: 12 }}>{pesan}</div>}

      <div className="kartu gulir">
        <table>
          <thead>
            <tr><th>Pabrik</th><th>Kode pabrik</th><th>Nama</th><th>Isi / coly</th><th className="angka">Harga</th><th>Diskon</th><th>Promo</th><th className="angka" title="Stok bisa dijual di Accurate, coly">Stok</th>
              <th className="angka">Net</th><th className="angka">Harga satuan (net)</th><th>Kode Accurate</th><th>Status</th><th></th></tr>
          </thead>
          <tbody>
            {tampil.map((b) => {
              const h = harga.get(b.id);
              const e = edit[b.id] ?? {};
              const ubah = (k: keyof Barang, v: unknown) => setEdit({ ...edit, [b.id]: { ...e, [k]: v } });
              return (
                <tr key={b.id}>
                  <td>{pabrikMap.get(b.pabrik_id)?.nama}</td>
                  <td>{b.kode_pabrik}</td>
                  <td>{b.nama}</td>
                  <td style={{ width: 120 }}>
                    <div className="baris" style={{ flexWrap: "nowrap" }}>
                      <input type="number" style={{ width: 60 }} value={(e.isi_per_coly ?? b.isi_per_coly ?? "") as any}
                        onChange={(ev) => ubah("isi_per_coly", ev.target.value === "" ? null : Number(ev.target.value))} />
                      <input style={{ width: 55 }} value={(e.isi_satuan ?? b.isi_satuan ?? "") as string}
                        onChange={(ev) => ubah("isi_satuan", ev.target.value)} placeholder="pcs" />
                    </div>
                  </td>
                  <td className="angka">{fmtRp(h?.harga)}</td>
                  <td>{h?.diskon}</td>
                  <td className="kecil" style={{ maxWidth: 220 }}>{h?.keterangan}</td>
                  <td className="angka kecil">{(pabrikMap.get(b.pabrik_id)?.databases ?? []).map((d) => {
                    const st = stokColy(stok.get(`${d}|${b.kode_accurate}`));
                    return st == null ? null : <div key={d}>{d}: {fmtQty(st)}</div>;
                  })}</td>
                  <td className="angka">{h ? fmtRp(hargaNet(h.harga, h.diskon)) : "-"}</td>
                  <td className="angka kecil">{h ? fmtHargaSatuan(hargaPerSatuan(hargaNet(h.harga, h.diskon), b.isi_per_coly, b.isi_satuan,
                    (pabrikMap.get(b.pabrik_id)?.databases ?? []).map((d) => stok.get(`${d}|${b.kode_accurate}`)?.rasio).find((r) => r))) : ""}</td>
                  <td style={{ width: 120 }}>
                    <input value={(e.kode_accurate ?? b.kode_accurate ?? "") as string}
                      onChange={(ev) => ubah("kode_accurate", ev.target.value)} />
                  </td>
                  <td><span className={`lencana ${b.status_accurate}`}>{b.status_accurate}</span></td>
                  <td>
                    {edit[b.id] ? <button className="kecil" onClick={() => simpanBaris(b)}>Simpan</button>
                      : b.status_accurate === "belum" ? <button className="kecil kedua" disabled={proses} onClick={() => buatKode([b])}>Buat kode</button> : null}
                  </td>
                </tr>
              );
            })}
            {tampil.length === 0 && <tr><td colSpan={13} className="kecil">Tidak ada barang. Barang masuk otomatis saat pricelist diimpor.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
