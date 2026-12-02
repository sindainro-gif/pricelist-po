import { useEffect, useState } from "react";
import { DATABASES, supabase, type DB, type Pabrik } from "../lib/supabase";

interface Form {
  nama: string;
  databases: DB[];
  prefix_kode: string;
  kode_pemasok: Partial<Record<DB, string>>;
  termin: string;
  ppn: boolean;
  catatan: string;
}

const kosong: Form = { nama: "", databases: ["pelangi"], prefix_kode: "", kode_pemasok: {}, termin: "", ppn: true, catatan: "" };

export default function PabrikPage() {
  const [daftar, setDaftar] = useState<Pabrik[]>([]);
  const [form, setForm] = useState<Form>(kosong);
  const [editId, setEditId] = useState<number | null>(null);
  const [galat, setGalat] = useState("");
  const [cari, setCari] = useState("");

  const muat = async () => {
    const { data } = await supabase.from("pabrik").select("*").order("nama");
    setDaftar(data ?? []);
  };
  useEffect(() => { muat(); }, []);

  async function simpan(e: React.FormEvent) {
    e.preventDefault();
    setGalat("");
    if (!form.databases.length) { setGalat("Pilih minimal satu database"); return; }
    // kode pemasok hanya untuk database yang dicentang, yang kosong dibuang
    const kode = Object.fromEntries(form.databases.map((d) => [d, form.kode_pemasok[d]?.trim()]).filter(([, v]) => v));
    const isi = { ...form, prefix_kode: form.prefix_kode.toUpperCase().trim(), kode_pemasok: kode };
    const res = editId
      ? await supabase.from("pabrik").update(isi).eq("id", editId)
      : await supabase.from("pabrik").insert(isi);
    if (res.error) {
      setGalat(res.error.message.includes("prefix_kode")
        ? "Prefix kode harus 2 huruf besar, misal YY"
        : res.error.message.includes("pabrik_nama")
          ? "Pabrik dengan nama itu sudah ada"
          : res.error.message);
      return;
    }
    setForm(kosong);
    setEditId(null);
    muat();
  }

  function ubah(p: Pabrik) {
    setEditId(p.id);
    setForm({ nama: p.nama, databases: p.databases, prefix_kode: p.prefix_kode, kode_pemasok: p.kode_pemasok ?? {},
      termin: p.termin ?? "", ppn: p.ppn, catatan: p.catatan ?? "" });
    window.scrollTo(0, 0);
  }

  const centang = (d: DB, on: boolean) =>
    setForm({ ...form, databases: on ? DATABASES.filter((x) => x === d || form.databases.includes(x)) : form.databases.filter((x) => x !== d) });

  const tampil = daftar.filter((p) => !cari || p.nama.toLowerCase().includes(cari.toLowerCase()) || p.prefix_kode === cari.toUpperCase());

  return (
    <>
      <div className="kepala"><div><h1>Pabrik</h1><p>Satu pabrik bisa dipakai di beberapa database Accurate. Kode pemasok diisi per database.</p></div></div>

      <form className="kartu" onSubmit={simpan}>
        <h3>{editId ? "Ubah pabrik" : "Tambah pabrik"}</h3>
        <div className="grid-form">
          <label>Nama pabrik / merek *<input required value={form.nama} onChange={(e) => setForm({ ...form, nama: e.target.value })} placeholder="Yoyo" /></label>
          <label>Prefix kode barang (2 huruf) *<input required maxLength={2} value={form.prefix_kode}
            onChange={(e) => setForm({ ...form, prefix_kode: e.target.value.toUpperCase() })} placeholder="YY" /></label>
          <label>Termin<input value={form.termin} onChange={(e) => setForm({ ...form, termin: e.target.value })} placeholder="30 hari" /></label>
          <label>PPN
            <select value={form.ppn ? "1" : "0"} onChange={(e) => setForm({ ...form, ppn: e.target.value === "1" })}>
              <option value="1">Ya</option><option value="0">Tidak</option>
            </select>
          </label>
        </div>
        <div className="grid-form">
          {DATABASES.map((d) => (
            <label key={d}>
              <span className="baris"><input type="checkbox" checked={form.databases.includes(d)} onChange={(e) => centang(d, e.target.checked)} /> Dipakai di database <b>{d}</b></span>
              <input placeholder={`Kode pemasok di ${d}`} disabled={!form.databases.includes(d)} value={form.kode_pemasok[d] ?? ""}
                onChange={(e) => setForm({ ...form, kode_pemasok: { ...form.kode_pemasok, [d]: e.target.value } })} />
            </label>
          ))}
        </div>
        <label className="blok">Catatan<textarea rows={2} value={form.catatan} onChange={(e) => setForm({ ...form, catatan: e.target.value })} /></label>
        {galat && <div className="galat" style={{ marginTop: 10 }}>{galat}</div>}
        <div className="baris" style={{ marginTop: 10 }}>
          <button>{editId ? "Simpan perubahan" : "Tambah"}</button>
          {editId && <button type="button" className="kedua" onClick={() => { setEditId(null); setForm(kosong); }}>Batal</button>}
        </div>
      </form>

      <div className="kartu gulir">
        <div className="baris" style={{ marginBottom: 10 }}>
          <input placeholder="Cari pabrik / prefix" value={cari} onChange={(e) => setCari(e.target.value)} />
          <span className="kecil">{tampil.length} pabrik</span>
        </div>
        <table>
          <thead><tr><th>Nama</th><th>Prefix</th>{DATABASES.map((d) => <th key={d}>Kode pemasok {d}</th>)}<th>Termin</th><th>PPN</th><th></th></tr></thead>
          <tbody>
            {tampil.map((p) => (
              <tr key={p.id}>
                <td>{p.nama}</td><td><b>{p.prefix_kode}</b></td>
                {DATABASES.map((d) => (
                  <td key={d}>{!p.databases.includes(d) ? <span className="kecil">—</span>
                    : p.kode_pemasok?.[d] || <span className="lencana belum">kosong</span>}</td>
                ))}
                <td>{p.termin}</td><td>{p.ppn ? "Ya" : "Tidak"}</td>
                <td><button className="tautan" onClick={() => ubah(p)}>Ubah</button></td>
              </tr>
            ))}
            {tampil.length === 0 && <tr><td colSpan={4 + DATABASES.length} className="kecil">Belum ada pabrik.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
