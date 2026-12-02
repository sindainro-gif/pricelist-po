import { useEffect, useState } from "react";
import { DATABASES, supabase, type Pabrik } from "../lib/supabase";

const kosong = { nama: "", database_accurate: "pelangi", prefix_kode: "", kode_pemasok: "", termin: "", ppn: true, catatan: "" };

export default function PabrikPage() {
  const [daftar, setDaftar] = useState<Pabrik[]>([]);
  const [form, setForm] = useState<any>(kosong);
  const [editId, setEditId] = useState<number | null>(null);
  const [galat, setGalat] = useState("");

  const muat = async () => {
    const { data } = await supabase.from("pabrik").select("*").order("nama");
    setDaftar(data ?? []);
  };
  useEffect(() => { muat(); }, []);

  async function simpan(e: React.FormEvent) {
    e.preventDefault();
    setGalat("");
    const isi = { ...form, prefix_kode: form.prefix_kode.toUpperCase().trim(), kode_pemasok: form.kode_pemasok || null };
    const res = editId
      ? await supabase.from("pabrik").update(isi).eq("id", editId)
      : await supabase.from("pabrik").insert(isi);
    if (res.error) {
      setGalat(res.error.message.includes("prefix_kode")
        ? "Prefix kode harus 2 huruf besar, misal YY"
        : res.error.message.includes("pabrik_nama_db")
          ? "Pabrik dengan nama itu sudah ada di database yang sama"
          : res.error.message);
      return;
    }
    setForm(kosong);
    setEditId(null);
    muat();
  }

  function ubah(p: Pabrik) {
    setEditId(p.id);
    setForm({ ...p, kode_pemasok: p.kode_pemasok ?? "", termin: p.termin ?? "", catatan: p.catatan ?? "" });
  }

  return (
    <>
      <div className="kepala"><div><h1>Pabrik</h1><p>Setiap pabrik terikat ke satu database Accurate dan punya prefix kode barang 2 huruf.</p></div></div>

      <form className="kartu" onSubmit={simpan}>
        <h3>{editId ? "Ubah pabrik" : "Tambah pabrik"}</h3>
        <div className="grid-form">
          <label>Nama pabrik / merek *<input required value={form.nama} onChange={(e) => setForm({ ...form, nama: e.target.value })} placeholder="Yoyo" /></label>
          <label>Database Accurate *
            <select value={form.database_accurate} onChange={(e) => setForm({ ...form, database_accurate: e.target.value })}>
              {DATABASES.map((d) => <option key={d}>{d}</option>)}
            </select>
          </label>
          <label>Prefix kode barang (2 huruf) *<input required maxLength={2} value={form.prefix_kode}
            onChange={(e) => setForm({ ...form, prefix_kode: e.target.value.toUpperCase() })} placeholder="YY" /></label>
          <label>Kode pemasok di Accurate<input value={form.kode_pemasok} onChange={(e) => setForm({ ...form, kode_pemasok: e.target.value })} /></label>
          <label>Termin<input value={form.termin} onChange={(e) => setForm({ ...form, termin: e.target.value })} placeholder="30 hari" /></label>
          <label>PPN
            <select value={form.ppn ? "1" : "0"} onChange={(e) => setForm({ ...form, ppn: e.target.value === "1" })}>
              <option value="1">Ya</option><option value="0">Tidak</option>
            </select>
          </label>
        </div>
        <label className="blok">Catatan<textarea rows={2} value={form.catatan} onChange={(e) => setForm({ ...form, catatan: e.target.value })} /></label>
        {galat && <div className="galat" style={{ marginTop: 10 }}>{galat}</div>}
        <div className="baris" style={{ marginTop: 10 }}>
          <button>{editId ? "Simpan perubahan" : "Tambah"}</button>
          {editId && <button type="button" className="kedua" onClick={() => { setEditId(null); setForm(kosong); }}>Batal</button>}
        </div>
      </form>

      <div className="kartu gulir">
        <table>
          <thead><tr><th>Nama</th><th>Database</th><th>Prefix</th><th>Kode pemasok</th><th>Termin</th><th>PPN</th><th></th></tr></thead>
          <tbody>
            {daftar.map((p) => (
              <tr key={p.id}>
                <td>{p.nama}</td><td>{p.database_accurate}</td><td><b>{p.prefix_kode}</b></td>
                <td>{p.kode_pemasok || <span className="lencana belum">kosong</span>}</td>
                <td>{p.termin}</td><td>{p.ppn ? "Ya" : "Tidak"}</td>
                <td><button className="tautan" onClick={() => ubah(p)}>Ubah</button></td>
              </tr>
            ))}
            {daftar.length === 0 && <tr><td colSpan={7} className="kecil">Belum ada pabrik.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
