import { useEffect, useMemo, useState } from "react";
import { cek, supabase, type Pabrik } from "../lib/supabase";
import { fmtQty, fmtRp, fmtTanggal, hargaNet, hariIni, keAngka } from "../lib/util";

/** Jadwal truk Jakarta → Surabaya; satu truk bisa membawa muatan beberapa pabrik. */
interface Muatan { pabrik_id: number | null; po_id: number | null; coly: number | null; nilai: number | null }
interface Jadwal {
  id: number;
  berangkat: string;
  tiba: string | null;
  ekspedisi: string | null;
  nopol: string | null;
  sopir: string | null;
  ongkos: number | null;
  status: Status;
  catatan: string | null;
  muatan: Muatan[];
}
type Status = "dijadwalkan" | "berangkat" | "tiba" | "batal";
const STATUS: Status[] = ["dijadwalkan", "berangkat", "tiba", "batal"];
const WARNA: Record<Status, string> = { dijadwalkan: "kuning", berangkat: "biru", tiba: "hijau", batal: "abu" };

interface BarisForm { pabrik_id: string; po_id: string; coly: string; nilai: string }
interface Form {
  id?: number; berangkat: string; tiba: string; ekspedisi: string; nopol: string; sopir: string;
  ongkos: string; status: Status; catatan: string; muatan: BarisForm[];
}
const barisKosong = (): BarisForm => ({ pabrik_id: "", po_id: "", coly: "", nilai: "" });
const formKosong = (tgl: string): Form => ({
  berangkat: tgl, tiba: "", ekspedisi: "", nopol: "", sopir: "", ongkos: "", status: "dijadwalkan", catatan: "", muatan: [barisKosong()],
});

interface POInfo { id: number; nomor: string; pabrik_id: number; status: string; coly: number; nilai: number }

const HARI = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
/** tanggal lokal YYYY-MM-DD tanpa geser zona waktu */
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const angka = (x: unknown) => (x == null ? null : Number(x));
const totalColy = (m: Muatan[]) => m.reduce((t, x) => t + (x.coly ?? 0), 0);
const totalNilai = (m: Muatan[]) => m.reduce((t, x) => t + (x.nilai ?? 0), 0);

export default function Kalender() {
  const hari = hariIni();
  const [bulan, setBulan] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [jadwal, setJadwal] = useState<Jadwal[]>([]);
  const [pabrik, setPabrik] = useState<Pabrik[]>([]);
  const [daftarPO, setDaftarPO] = useState<POInfo[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [pesan, setPesan] = useState("");

  useEffect(() => {
    supabase.from("pabrik").select("*").order("nama").then(({ data }) => setPabrik(data ?? []));
    // PO terbaru untuk dipilih sebagai muatan; coly & nilai dihitung dari baris PO
    supabase.from("po").select("id, nomor, pabrik_id, status, po_detail(qty, harga, diskon)").order("created_at", { ascending: false }).limit(300)
      .then(({ data }) => setDaftarPO((data ?? []).map((p: any) => ({
        id: p.id, nomor: p.nomor, pabrik_id: p.pabrik_id, status: p.status,
        coly: p.po_detail.reduce((t: number, d: any) => t + Number(d.qty), 0),
        nilai: Math.round(p.po_detail.reduce((t: number, d: any) => t + hargaNet(Number(d.harga), d.diskon) * Number(d.qty), 0)),
      }))));
  }, []);

  async function muat() {
    // satu bulan plus minggu di sekitarnya (sel kalender), termasuk perjalanan yang tibanya jatuh di rentang ini
    const awal = new Date(bulan.getFullYear(), bulan.getMonth(), 1 - 14);
    const akhir = new Date(bulan.getFullYear(), bulan.getMonth() + 1, 14);
    const { data, error } = await supabase.from("jadwal_truk").select("*, jadwal_truk_muatan(pabrik_id, po_id, coly, nilai)")
      .lte("berangkat", iso(akhir)).or(`berangkat.gte.${iso(awal)},tiba.gte.${iso(awal)}`).order("berangkat");
    if (error) { setPesan(error.message); return; }
    setJadwal((data ?? []).map(keJadwal));
  }
  useEffect(() => { muat(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [bulan]);

  const keJadwal = (j: any): Jadwal => ({
    ...j, ongkos: angka(j.ongkos),
    muatan: (j.jadwal_truk_muatan ?? []).map((m: any) => ({ ...m, coly: angka(m.coly), nilai: angka(m.nilai) })),
  });

  // sel kalender: mulai Senin sebelum/tanggal 1, 6 minggu
  const sel = useMemo(() => {
    const geser = (bulan.getDay() + 6) % 7;
    const mulai = new Date(bulan.getFullYear(), bulan.getMonth(), 1 - geser);
    return Array.from({ length: 42 }, (_, i) => new Date(mulai.getFullYear(), mulai.getMonth(), mulai.getDate() + i));
  }, [bulan]);

  const berangkatPada = (t: string) => jadwal.filter((j) => j.berangkat === t);
  const tibaPada = (t: string) => jadwal.filter((j) => j.tiba === t && j.tiba !== j.berangkat && j.status !== "batal");
  const namaPabrik = (id: number | null) => pabrik.find((p) => p.id === id)?.nama ?? "";
  const nomorPO = (id: number | null) => daftarPO.find((p) => p.id === id)?.nomor ?? "";
  const pabrikMuatan = (j: Jadwal) => [...new Set(j.muatan.map((m) => namaPabrik(m.pabrik_id)).filter(Boolean))].join(", ");

  async function simpan(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setPesan("");
    const muatan = form.muatan
      .map((m) => ({ pabrik_id: m.pabrik_id ? Number(m.pabrik_id) : null, po_id: m.po_id ? Number(m.po_id) : null, coly: keAngka(m.coly), nilai: keAngka(m.nilai) }))
      .filter((m) => m.pabrik_id || m.po_id || m.coly || m.nilai);
    const isi = {
      berangkat: form.berangkat, tiba: form.tiba || null,
      ekspedisi: form.ekspedisi.trim() || null, nopol: form.nopol.trim().toUpperCase() || null, sopir: form.sopir.trim() || null,
      ongkos: keAngka(form.ongkos), status: form.status, catatan: form.catatan.trim() || null,
      jumlah_coly: totalColy(muatan as Muatan[]) || null,
    };
    if (isi.tiba && isi.tiba < isi.berangkat) { setPesan("Tanggal tiba tidak boleh sebelum tanggal berangkat."); return; }
    try {
      const j = cek(form.id
        ? await supabase.from("jadwal_truk").update(isi).eq("id", form.id).select().single()
        : await supabase.from("jadwal_truk").insert(isi).select().single()) as any;
      // kalau langkah berikutnya gagal, Simpan lagi akan mengubah jadwal ini (bukan membuat jadwal ganda)
      if (!form.id) ubahForm({ id: j.id });
      // muatan ditulis ulang
      cek(await supabase.from("jadwal_truk_muatan").delete().eq("jadwal_id", j.id));
      if (muatan.length) cek(await supabase.from("jadwal_truk_muatan").insert(muatan.map((m) => ({ ...m, jadwal_id: j.id }))));
      const baru = keJadwal({ ...j, jadwal_truk_muatan: muatan });
      // langsung tampil di kalender tanpa menunggu muat ulang
      setJadwal((x) => [...x.filter((y) => y.id !== baru.id), baru].sort((a, b) => a.berangkat.localeCompare(b.berangkat)));
      setForm(null);
    } catch (err: any) { setPesan(err.message); }
  }

  async function hapus() {
    if (!form?.id || !confirm("Hapus jadwal truk ini?")) return;
    const id = form.id;
    try { cek(await supabase.from("jadwal_truk").delete().eq("id", id)); setJadwal((x) => x.filter((y) => y.id !== id)); setForm(null); }
    catch (err: any) { setPesan(err.message); }
  }

  const ubahForm = (isi: Partial<Form>) => setForm((f) => (f ? { ...f, ...isi } : f));
  const ubahBaris = (i: number, isi: Partial<BarisForm>) =>
    setForm((f) => (f ? { ...f, muatan: f.muatan.map((m, k) => (k === i ? { ...m, ...isi } : m)) } : f));
  /** pilih PO: pabrik, coly, dan nilai terisi dari PO itu (masih bisa diubah) */
  const pilihPO = (i: number, poId: string) => {
    const po = daftarPO.find((p) => p.id === Number(poId));
    ubahBaris(i, po ? { po_id: poId, pabrik_id: String(po.pabrik_id), coly: String(po.coly), nilai: String(po.nilai) } : { po_id: "" });
  };
  const buka = (j: Jadwal) => setForm({
    id: j.id, berangkat: j.berangkat, tiba: j.tiba ?? "", ekspedisi: j.ekspedisi ?? "", nopol: j.nopol ?? "", sopir: j.sopir ?? "",
    ongkos: j.ongkos == null ? "" : String(j.ongkos), status: j.status, catatan: j.catatan ?? "",
    muatan: j.muatan.length ? j.muatan.map((m) => ({ pabrik_id: m.pabrik_id ? String(m.pabrik_id) : "", po_id: m.po_id ? String(m.po_id) : "",
      coly: m.coly == null ? "" : String(m.coly), nilai: m.nilai == null ? "" : String(m.nilai) })) : [barisKosong()],
  });
  const label = (j: Jadwal) => pabrikMuatan(j) || [j.ekspedisi, j.nopol].filter(Boolean).join(" · ") || "truk";

  // ringkasan di form
  const fColy = form ? form.muatan.reduce((t, m) => t + (keAngka(m.coly) ?? 0), 0) : 0;
  const fNilai = form ? form.muatan.reduce((t, m) => t + (keAngka(m.nilai) ?? 0), 0) : 0;
  const fOngkos = form ? keAngka(form.ongkos) ?? 0 : 0;

  const akanDatang = jadwal.filter((j) => (j.tiba ?? j.berangkat) >= hari && j.status !== "batal" && j.status !== "tiba");

  return (
    <>
      <div className="kepala">
        <div><h1>Kalender Truk</h1><p>Jadwal truk Jakarta → Surabaya. Klik tanggal untuk menambah jadwal, klik jadwal untuk mengubah.</p></div>
        <button onClick={() => setForm(formKosong(hari))}>+ Jadwal truk</button>
      </div>
      {pesan && <div className="galat" style={{ marginBottom: 12 }}>{pesan}</div>}

      {form && (
        <form className="kartu" onSubmit={simpan}>
          <h3>{form.id ? "Ubah jadwal truk" : "Jadwal truk baru"}</h3>
          <div className="grid-form">
            <label>Berangkat *<input type="date" required value={form.berangkat} onChange={(e) => ubahForm({ berangkat: e.target.value })} /></label>
            <label>Perkiraan tiba<input type="date" value={form.tiba} min={form.berangkat} onChange={(e) => ubahForm({ tiba: e.target.value })} /></label>
            <label>Ekspedisi<input value={form.ekspedisi} onChange={(e) => ubahForm({ ekspedisi: e.target.value })} placeholder="nama ekspedisi" /></label>
            <label>Ongkos ekspedisi (Rp)<input inputMode="numeric" value={form.ongkos} onChange={(e) => ubahForm({ ongkos: e.target.value })} placeholder="0" /></label>
            <label>No. polisi<input value={form.nopol} onChange={(e) => ubahForm({ nopol: e.target.value })} placeholder="B 1234 XYZ" /></label>
            <label>Sopir<input value={form.sopir} onChange={(e) => ubahForm({ sopir: e.target.value })} /></label>
            <label>Status
              <select value={form.status} onChange={(e) => ubahForm({ status: e.target.value as Status })}>
                {STATUS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          </div>

          <h3 style={{ marginTop: 14 }}>Muatan</h3>
          <table className="tabel-muatan">
            <thead><tr><th>Pabrik</th><th>PO (opsional)</th><th className="angka">Coly</th><th className="angka">Nilai muatan (Rp)</th><th></th></tr></thead>
            <tbody>
              {form.muatan.map((m, i) => {
                const poPabrik = daftarPO.filter((p) => !m.pabrik_id || p.pabrik_id === Number(m.pabrik_id));
                return (
                  <tr key={i}>
                    <td><select value={m.pabrik_id} onChange={(e) => ubahBaris(i, { pabrik_id: e.target.value, po_id: "" })}>
                      <option value="">pilih pabrik</option>
                      {pabrik.map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}
                    </select></td>
                    <td><select value={m.po_id} onChange={(e) => pilihPO(i, e.target.value)}>
                      <option value="">tanpa PO</option>
                      {poPabrik.slice(0, 100).map((p) => <option key={p.id} value={p.id}>{p.nomor}{m.pabrik_id ? "" : ` · ${namaPabrik(p.pabrik_id)}`} ({fmtQty(p.coly)} coly)</option>)}
                    </select></td>
                    <td><input inputMode="decimal" style={{ textAlign: "right" }} value={m.coly} onChange={(e) => ubahBaris(i, { coly: e.target.value })} /></td>
                    <td><input inputMode="numeric" style={{ textAlign: "right" }} value={m.nilai} onChange={(e) => ubahBaris(i, { nilai: e.target.value })} /></td>
                    <td>{form.muatan.length > 1 && <button type="button" className="tautan" title="Hapus baris"
                      onClick={() => ubahForm({ muatan: form.muatan.filter((_, k) => k !== i) })}>✕</button>}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot><tr>
              <td colSpan={2}><button type="button" className="kedua kecil" onClick={() => ubahForm({ muatan: [...form.muatan, barisKosong()] })}>+ Tambah pabrik</button></td>
              <td className="angka"><b>{fmtQty(fColy)}</b></td><td className="angka"><b>{fmtRp(fNilai)}</b></td><td></td>
            </tr></tfoot>
          </table>
          {fOngkos > 0 && (
            <p className="kecil" style={{ margin: "8px 0 0" }}>
              Ongkos {fmtRp(fOngkos)}{fColy > 0 && ` · ${fmtRp(fOngkos / fColy)} per coly`}{fNilai > 0 && ` · ${(fOngkos / fNilai * 100).toFixed(2)}% dari nilai muatan`}
            </p>
          )}

          <label className="blok" style={{ marginTop: 10 }}>Catatan<textarea rows={2} value={form.catatan} onChange={(e) => ubahForm({ catatan: e.target.value })} /></label>
          <div className="baris" style={{ marginTop: 10 }}>
            <button>Simpan</button>
            <button type="button" className="kedua" onClick={() => setForm(null)}>Batal</button>
            {form.id && <button type="button" className="bahaya" onClick={hapus}>Hapus</button>}
          </div>
        </form>
      )}

      <div className="kartu">
        <div className="baris" style={{ justifyContent: "space-between", marginBottom: 10 }}>
          <div className="baris">
            <button className="kedua kecil" onClick={() => setBulan(new Date(bulan.getFullYear(), bulan.getMonth() - 1, 1))}>‹</button>
            <h3 style={{ margin: 0, minWidth: 150, textAlign: "center" }}>{BULAN[bulan.getMonth()]} {bulan.getFullYear()}</h3>
            <button className="kedua kecil" onClick={() => setBulan(new Date(bulan.getFullYear(), bulan.getMonth() + 1, 1))}>›</button>
            <button className="tautan kecil" onClick={() => { const d = new Date(); setBulan(new Date(d.getFullYear(), d.getMonth(), 1)); }}>hari ini</button>
          </div>
          <div className="baris kecil">
            {STATUS.map((s) => <span key={s} className={`truk ${WARNA[s]}`}>{s}</span>)}
            <span className="truk tiba-garis">perkiraan tiba</span>
          </div>
        </div>
        <div className="kalender">
          {HARI.map((h) => <div key={h} className="kal-hari">{h}</div>)}
          {sel.map((d) => {
            const t = iso(d);
            const luar = d.getMonth() !== bulan.getMonth();
            return (
              <div key={t} className={`kal-sel${luar ? " luar" : ""}${t === hari ? " hari-ini" : ""}`}
                onClick={() => setForm(formKosong(t))} title="Klik untuk menambah jadwal">
                <div className="kal-tgl">{d.getDate()}</div>
                {berangkatPada(t).map((j) => (
                  <div key={j.id} className={`truk ${WARNA[j.status]}`} onClick={(e) => { e.stopPropagation(); buka(j); }}
                    title={[j.ekspedisi, j.nopol, pabrikMuatan(j), totalColy(j.muatan) ? `${fmtQty(totalColy(j.muatan))} coly` : "",
                      totalNilai(j.muatan) ? fmtRp(totalNilai(j.muatan)) : ""].filter(Boolean).join(" · ")}>
                    🚚 {label(j)}{totalColy(j.muatan) ? ` · ${fmtQty(totalColy(j.muatan))} coly` : ""}
                  </div>
                ))}
                {tibaPada(t).map((j) => (
                  <div key={"t" + j.id} className="truk tiba-garis" onClick={(e) => { e.stopPropagation(); buka(j); }}>
                    tiba: {label(j)}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </div>

      <div className="kartu gulir">
        <h3>Truk yang akan datang</h3>
        <table>
          <thead><tr><th>Berangkat</th><th>Perkiraan tiba</th><th>Ekspedisi</th><th>No. polisi</th><th>Muatan</th>
            <th className="angka">Coly</th><th className="angka">Nilai muatan</th><th className="angka">Ongkos</th><th>Status</th></tr></thead>
          <tbody>
            {akanDatang.map((j) => (
              <tr key={j.id} onClick={() => buka(j)} style={{ cursor: "pointer" }}>
                <td>{fmtTanggal(j.berangkat)}</td><td>{j.tiba ? fmtTanggal(j.tiba) : "-"}</td>
                <td>{j.ekspedisi ?? "-"}{j.sopir && <div className="kecil">{j.sopir}</div>}</td><td>{j.nopol ?? "-"}</td>
                <td className="kecil" style={{ maxWidth: 280 }}>{j.muatan.map((m, i) => (
                  <div key={i}>{namaPabrik(m.pabrik_id) || "-"}{m.po_id ? ` · ${nomorPO(m.po_id)}` : ""}{m.coly ? ` · ${fmtQty(m.coly)} coly` : ""}</div>
                ))}</td>
                <td className="angka">{totalColy(j.muatan) ? fmtQty(totalColy(j.muatan)) : "-"}</td>
                <td className="angka">{totalNilai(j.muatan) ? fmtRp(totalNilai(j.muatan)) : "-"}</td>
                <td className="angka">{j.ongkos ? fmtRp(j.ongkos) : "-"}</td>
                <td><span className={`truk ${WARNA[j.status]}`}>{j.status}</span></td>
              </tr>
            ))}
            {akanDatang.length === 0 && <tr><td colSpan={9} className="kecil">Belum ada jadwal truk yang akan datang di sekitar bulan ini.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
