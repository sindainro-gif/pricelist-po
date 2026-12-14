import { useEffect, useMemo, useState } from "react";
import { cek, supabase } from "../lib/supabase";
import { fmtQty, fmtTanggal, hariIni, keAngka } from "../lib/util";

/** Jadwal truk Jakarta → Surabaya. */
interface Jadwal {
  id: number;
  berangkat: string;
  tiba: string | null;
  asal: string;
  tujuan: string;
  ekspedisi: string | null;
  nopol: string | null;
  sopir: string | null;
  muatan: string | null;
  jumlah_coly: number | null;
  status: Status;
  catatan: string | null;
}
type Status = "dijadwalkan" | "berangkat" | "tiba" | "batal";
const STATUS: Status[] = ["dijadwalkan", "berangkat", "tiba", "batal"];
const WARNA: Record<Status, string> = { dijadwalkan: "kuning", berangkat: "biru", tiba: "hijau", batal: "abu" };

type Form = Omit<Jadwal, "id" | "jumlah_coly"> & { id?: number; jumlah_coly: string };
const formKosong = (tgl: string): Form => ({
  berangkat: tgl, tiba: null, asal: "Jakarta", tujuan: "Surabaya", ekspedisi: "", nopol: "", sopir: "",
  muatan: "", jumlah_coly: "", status: "dijadwalkan", catatan: "",
});

const HARI = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
/** tanggal lokal YYYY-MM-DD tanpa geser zona waktu */
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export default function Kalender() {
  const hari = hariIni();
  const [bulan, setBulan] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [jadwal, setJadwal] = useState<Jadwal[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [pesan, setPesan] = useState("");

  async function muat() {
    // ambil satu bulan plus minggu di sekitarnya (sel kalender) dan perjalanan yang tibanya jatuh di bulan ini
    const awal = new Date(bulan.getFullYear(), bulan.getMonth(), 1 - 14);
    const akhir = new Date(bulan.getFullYear(), bulan.getMonth() + 1, 14);
    const { data, error } = await supabase.from("jadwal_truk").select("*")
      .lte("berangkat", iso(akhir)).or(`berangkat.gte.${iso(awal)},tiba.gte.${iso(awal)}`).order("berangkat");
    if (error) { setPesan(error.message); return; }
    setJadwal((data ?? []).map((j: any) => ({ ...j, jumlah_coly: j.jumlah_coly == null ? null : Number(j.jumlah_coly) })));
  }
  useEffect(() => { muat(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [bulan]);

  // sel kalender: mulai Senin sebelum/tanggal 1, 6 minggu
  const sel = useMemo(() => {
    const geser = (bulan.getDay() + 6) % 7;
    const mulai = new Date(bulan.getFullYear(), bulan.getMonth(), 1 - geser);
    return Array.from({ length: 42 }, (_, i) => new Date(mulai.getFullYear(), mulai.getMonth(), mulai.getDate() + i));
  }, [bulan]);

  const berangkatPada = (t: string) => jadwal.filter((j) => j.berangkat === t);
  const tibaPada = (t: string) => jadwal.filter((j) => j.tiba === t && j.tiba !== j.berangkat && j.status !== "batal");

  async function simpan(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setPesan("");
    const isi = {
      berangkat: form.berangkat, tiba: form.tiba || null, asal: form.asal.trim() || "Jakarta", tujuan: form.tujuan.trim() || "Surabaya",
      ekspedisi: form.ekspedisi?.trim() || null, nopol: form.nopol?.trim().toUpperCase() || null, sopir: form.sopir?.trim() || null,
      muatan: form.muatan?.trim() || null, jumlah_coly: keAngka(form.jumlah_coly), status: form.status, catatan: form.catatan?.trim() || null,
    };
    if (isi.tiba && isi.tiba < isi.berangkat) { setPesan("Tanggal tiba tidak boleh sebelum tanggal berangkat."); return; }
    try {
      const j = cek(form.id
        ? await supabase.from("jadwal_truk").update(isi).eq("id", form.id).select().single()
        : await supabase.from("jadwal_truk").insert(isi).select().single()) as any;
      // langsung tampil di kalender tanpa menunggu muat ulang
      const baru: Jadwal = { ...j, jumlah_coly: j.jumlah_coly == null ? null : Number(j.jumlah_coly) };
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
  const buka = (j: Jadwal) => setForm({ ...j, jumlah_coly: j.jumlah_coly == null ? "" : String(j.jumlah_coly),
    ekspedisi: j.ekspedisi ?? "", nopol: j.nopol ?? "", sopir: j.sopir ?? "", muatan: j.muatan ?? "", catatan: j.catatan ?? "" });
  const label = (j: Jadwal) => [j.ekspedisi, j.nopol].filter(Boolean).join(" · ") || `${j.asal} → ${j.tujuan}`;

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
            <label>Perkiraan tiba<input type="date" value={form.tiba ?? ""} min={form.berangkat} onChange={(e) => ubahForm({ tiba: e.target.value || null })} /></label>
            <label>Dari<input value={form.asal} onChange={(e) => ubahForm({ asal: e.target.value })} /></label>
            <label>Ke<input value={form.tujuan} onChange={(e) => ubahForm({ tujuan: e.target.value })} /></label>
            <label>Ekspedisi<input value={form.ekspedisi ?? ""} onChange={(e) => ubahForm({ ekspedisi: e.target.value })} placeholder="nama ekspedisi" /></label>
            <label>No. polisi<input value={form.nopol ?? ""} onChange={(e) => ubahForm({ nopol: e.target.value })} placeholder="B 1234 XYZ" /></label>
            <label>Sopir<input value={form.sopir ?? ""} onChange={(e) => ubahForm({ sopir: e.target.value })} /></label>
            <label>Jumlah coly<input inputMode="decimal" value={form.jumlah_coly} onChange={(e) => ubahForm({ jumlah_coly: e.target.value })} /></label>
            <label>Status
              <select value={form.status} onChange={(e) => ubahForm({ status: e.target.value as Status })}>
                {STATUS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          </div>
          <label className="blok">Muatan (pabrik / PO / barang)
            <textarea rows={2} value={form.muatan ?? ""} onChange={(e) => ubahForm({ muatan: e.target.value })} placeholder="mis. Yoyo PO/20261214/002, Biggy 30 coly" />
          </label>
          <label className="blok" style={{ marginTop: 8 }}>Catatan<textarea rows={2} value={form.catatan ?? ""} onChange={(e) => ubahForm({ catatan: e.target.value })} /></label>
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
                    title={`${j.asal} → ${j.tujuan}${j.muatan ? `\n${j.muatan}` : ""}`}>
                    🚚 {label(j)}{j.jumlah_coly ? ` · ${fmtQty(j.jumlah_coly)} coly` : ""}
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
          <thead><tr><th>Berangkat</th><th>Perkiraan tiba</th><th>Rute</th><th>Ekspedisi</th><th>No. polisi</th><th>Sopir</th>
            <th>Muatan</th><th className="angka">Coly</th><th>Status</th></tr></thead>
          <tbody>
            {akanDatang.map((j) => (
              <tr key={j.id} onClick={() => buka(j)} style={{ cursor: "pointer" }}>
                <td>{fmtTanggal(j.berangkat)}</td><td>{j.tiba ? fmtTanggal(j.tiba) : "-"}</td><td>{j.asal} → {j.tujuan}</td>
                <td>{j.ekspedisi ?? "-"}</td><td>{j.nopol ?? "-"}</td><td>{j.sopir ?? "-"}</td>
                <td className="kecil" style={{ maxWidth: 260 }}>{j.muatan ?? ""}</td>
                <td className="angka">{j.jumlah_coly == null ? "-" : fmtQty(j.jumlah_coly)}</td>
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
