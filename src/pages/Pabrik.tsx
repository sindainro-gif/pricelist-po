import { useEffect, useMemo, useState } from "react";
import { DATABASES, supabase, type DB, type Pabrik } from "../lib/supabase";
import { normalDiskon } from "../lib/util";

interface Form {
  nama: string;
  alias: string;
  databases: DB[];
  prefix_kode: string;
  kode_pemasok: Partial<Record<DB, string>>;
  termin: string;
  ppn: boolean;
  catatan: string;
  database_pembelian: DB | "";
  diskon_tambahan: string;
  kelipatan: string;
  bonus_per_kelipatan: string;
}

const kosong: Form = { kelipatan: "", bonus_per_kelipatan: "", diskon_tambahan: "", database_pembelian: "", nama: "", alias: "", databases: ["pelangi"], prefix_kode: "", kode_pemasok: {}, termin: "", ppn: true, catatan: "" };

export default function PabrikPage() {
  const [daftar, setDaftar] = useState<(Pabrik & { jumlah: number })[]>([]);
  const [form, setForm] = useState<Form>(kosong);
  const [editId, setEditId] = useState<number | null>(null);
  const [galat, setGalat] = useState("");
  const [pesan, setPesan] = useState("");
  const [cari, setCari] = useState("");
  const [hanyaKembar, setHanyaKembar] = useState(false);
  const [gabungKe, setGabungKe] = useState<Record<number, string>>({});

  const muat = async () => {
    const { data } = await supabase.from("pabrik").select("*, barang(count)").order("nama");
    setDaftar((data ?? []).map((p: any) => ({ ...p, alias: p.alias ?? [], jumlah: p.barang?.[0]?.count ?? 0 })));
  };
  useEffect(() => { muat(); }, []);

  // prefix yang dipakai lebih dari satu pabrik: kemungkinan perusahaan yang sama dengan nama berbeda
  const perPrefix = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of daftar) m.set(p.prefix_kode, (m.get(p.prefix_kode) ?? 0) + 1);
    return m;
  }, [daftar]);

  async function simpan(e: React.FormEvent) {
    e.preventDefault();
    setGalat("");
    if (!form.databases.length) { setGalat("Pilih minimal satu database"); return; }
    const kode = Object.fromEntries(form.databases.map((d) => [d, form.kode_pemasok[d]?.trim()]).filter(([, v]) => v));
    const alias = [...new Set(form.alias.split(/[,\n]/).map((a) => a.trim()).filter((a) => a && a.toLowerCase() !== form.nama.trim().toLowerCase()))];
    const isi = { ...form, database_pembelian: form.database_pembelian || null, nama: form.nama.trim(), alias, prefix_kode: form.prefix_kode.toUpperCase().trim(), kode_pemasok: kode, diskon_tambahan: normalDiskon(form.diskon_tambahan),
      kelipatan: Number(form.kelipatan) > 1 ? Number(form.kelipatan) : null, bonus_per_kelipatan: Number(form.bonus_per_kelipatan) > 0 ? Number(form.bonus_per_kelipatan) : null };
    const res = editId
      ? await supabase.from("pabrik").update(isi).eq("id", editId)
      : await supabase.from("pabrik").insert(isi);
    if (res.error) {
      setGalat(res.error.message.includes("prefix_kode")
        ? "Prefix kode harus 2 huruf besar, misal YY"
        : res.error.message.includes("pabrik_nama")
          ? "Pabrik dengan nama itu sudah ada. Kalau perusahaannya sama, gabungkan saja."
          : res.error.message);
      return;
    }
    setForm(kosong);
    setEditId(null);
    muat();
  }

  function ubah(p: Pabrik) {
    setEditId(p.id);
    setForm({ nama: p.nama, alias: p.alias.join(", "), databases: p.databases, prefix_kode: p.prefix_kode, kode_pemasok: p.kode_pemasok ?? {},
      termin: p.termin ?? "", ppn: p.ppn, catatan: p.catatan ?? "", database_pembelian: p.database_pembelian ?? "", diskon_tambahan: p.diskon_tambahan ?? "",
      kelipatan: p.kelipatan ? String(p.kelipatan) : "", bonus_per_kelipatan: p.bonus_per_kelipatan ? String(p.bonus_per_kelipatan) : "" });
    window.scrollTo(0, 0);
  }

  async function gabung(sumber: Pabrik & { jumlah: number }) {
    const tujuan = daftar.find((p) => p.id === Number(gabungKe[sumber.id]));
    if (!tujuan) return;
    if (!confirm(`Gabungkan "${sumber.nama}" ke "${tujuan.nama}"?\n\n` +
      `${sumber.jumlah} barang, pricelist, dan PO milik "${sumber.nama}" pindah ke "${tujuan.nama}". ` +
      `"${sumber.nama}" menjadi nama lain (alias) dari "${tujuan.nama}", lalu dihapus dari daftar pabrik.`)) return;
    const { error } = await supabase.rpc("gabung_pabrik", { p_sumber: sumber.id, p_tujuan: tujuan.id });
    if (error) { setPesan(error.message); return; }
    setPesan(`"${sumber.nama}" sudah digabung ke "${tujuan.nama}". Cek centang database dan kode pemasok "${tujuan.nama}".`);
    setGabungKe((g) => { const x = { ...g }; delete x[sumber.id]; return x; });
    muat();
  }

  const centang = (d: DB, on: boolean) =>
    setForm({ ...form, databases: on ? DATABASES.filter((x) => x === d || form.databases.includes(x)) : form.databases.filter((x) => x !== d) });

  const q = cari.toLowerCase();
  const tampil = daftar
    .filter((p) => !hanyaKembar || (perPrefix.get(p.prefix_kode) ?? 0) > 1)
    .filter((p) => !cari || p.nama.toLowerCase().includes(q) || p.alias.some((a) => a.toLowerCase().includes(q)) || p.prefix_kode === cari.toUpperCase())
    .sort((a, b) => (hanyaKembar ? a.prefix_kode.localeCompare(b.prefix_kode) : 0) || a.nama.localeCompare(b.nama));
  const jumlahKembar = daftar.filter((p) => (perPrefix.get(p.prefix_kode) ?? 0) > 1).length;

  return (
    <>
      <div className="kepala"><div><h1>Pabrik</h1>
        <p>Satu pabrik bisa dipakai di beberapa database Accurate dan punya nama lain (mis. Yoyo = PT. Plasindo Prima).</p></div></div>

      <form className="kartu" onSubmit={simpan}>
        <h3>{editId ? "Ubah pabrik" : "Tambah pabrik"}</h3>
        <div className="grid-form">
          <label>Nama pabrik / merek *<input required value={form.nama} onChange={(e) => setForm({ ...form, nama: e.target.value })} placeholder="Yoyo" /></label>
          <label>Prefix kode barang (2 huruf) *<input required maxLength={2} value={form.prefix_kode}
            onChange={(e) => setForm({ ...form, prefix_kode: e.target.value.toUpperCase() })} placeholder="YY" /></label>
          <label>Termin<input value={form.termin} onChange={(e) => setForm({ ...form, termin: e.target.value })} placeholder="30 hari" /></label>
          <label>PO selalu dibuat di database
            <select value={form.database_pembelian} onChange={(e) => setForm({ ...form, database_pembelian: e.target.value as DB | "" })}>
              <option value="">sama dengan database SO</option>
              {DATABASES.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
          <label>Potongan tambahan pabrik
            <input value={form.diskon_tambahan} onChange={(e) => setForm({ ...form, diskon_tambahan: e.target.value })} placeholder="9+5" title="Ditambahkan di belakang diskon pricelist pada setiap baris PO" />
          </label>
          <label>Beli kelipatan (coly per barang)
            <input type="number" min={0} value={form.kelipatan} onChange={(e) => setForm({ ...form, kelipatan: e.target.value })} placeholder="10" />
          </label>
          <label>Bonus per kelipatan
            <input type="number" min={0} value={form.bonus_per_kelipatan} onChange={(e) => setForm({ ...form, bonus_per_kelipatan: e.target.value })} placeholder="1" />
          </label>
          <label>PPN
            <select value={form.ppn ? "1" : "0"} onChange={(e) => setForm({ ...form, ppn: e.target.value === "1" })}>
              <option value="1">Ya</option><option value="0">Tidak</option>
            </select>
          </label>
        </div>
        <label className="blok">Nama lain di Accurate (pisahkan dengan koma)
          <input value={form.alias} onChange={(e) => setForm({ ...form, alias: e.target.value })} placeholder="PT. Plasindo Prima, PT Polin" />
        </label>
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

      {pesan && <div className="sukses" style={{ marginBottom: 12 }}>{pesan}</div>}

      <div className="kartu gulir">
        <div className="baris" style={{ marginBottom: 10 }}>
          <input placeholder="Cari nama / alias / prefix" value={cari} onChange={(e) => setCari(e.target.value)} />
          <label className="baris kecil"><input type="checkbox" checked={hanyaKembar} onChange={(e) => setHanyaKembar(e.target.checked)} />
            Hanya prefix kembar ({jumlahKembar} pabrik), kemungkinan perusahaan yang sama</label>
          <span className="kecil">{tampil.length} pabrik</span>
        </div>
        <table>
          <thead><tr><th>Nama</th><th>Prefix</th><th className="angka">Barang</th><th>Database</th>{DATABASES.map((d) => <th key={d}>Pemasok {d}</th>)}<th>Gabungkan ke…</th><th></th></tr></thead>
          <tbody>
            {tampil.map((p) => {
              // pabrik dengan prefix sama ditaruh paling atas di pilihan gabung
              const pilihan = [...daftar.filter((x) => x.id !== p.id)].sort((a, b) =>
                Number(b.prefix_kode === p.prefix_kode) - Number(a.prefix_kode === p.prefix_kode) || a.nama.localeCompare(b.nama));
              return (
                <tr key={p.id} className={(perPrefix.get(p.prefix_kode) ?? 0) > 1 ? "beda" : ""}>
                  <td>{p.nama}{p.alias.length > 0 && <div className="kecil">alias: {p.alias.join(", ")}</div>}</td>
                  <td><b>{p.prefix_kode}</b></td>
                  <td className="angka">{p.jumlah}</td>
                  <td>{p.databases.join(", ")}{p.database_pembelian && <div className="kecil">PO selalu ke {p.database_pembelian}</div>}
                    {p.diskon_tambahan && <div className="kecil">potongan tambahan {p.diskon_tambahan}</div>}
                    {p.kelipatan && <div className="kecil">beli {p.kelipatan}{p.bonus_per_kelipatan ? ` bonus ${p.bonus_per_kelipatan}` : ""}</div>}</td>
                  {DATABASES.map((d) => (
                    <td key={d}>{!p.databases.includes(d) ? <span className="kecil">—</span>
                      : p.kode_pemasok?.[d] || <span className="lencana belum">kosong</span>}</td>
                  ))}
                  <td style={{ minWidth: 220 }}>
                    <div className="baris" style={{ flexWrap: "nowrap" }}>
                      <select value={gabungKe[p.id] ?? ""} onChange={(e) => setGabungKe({ ...gabungKe, [p.id]: e.target.value })} style={{ maxWidth: 170 }}>
                        <option value="">—</option>
                        {pilihan.map((x) => <option key={x.id} value={x.id}>{x.prefix_kode === p.prefix_kode ? "★ " : ""}{x.nama}</option>)}
                      </select>
                      {gabungKe[p.id] && <button className="kecil" onClick={() => gabung(p)}>Gabung</button>}
                    </div>
                  </td>
                  <td><button className="tautan" onClick={() => ubah(p)}>Ubah</button></td>
                </tr>
              );
            })}
            {tampil.length === 0 && <tr><td colSpan={6 + DATABASES.length} className="kecil">Tidak ada pabrik.</td></tr>}
          </tbody>
        </table>
        <p className="kecil">★ = prefix sama. Baris kuning = prefix dipakai lebih dari satu pabrik. Tidak semua prefix kembar itu perusahaan yang sama (mis. Nina & Nagoya), jadi pilih sendiri.</p>
      </div>
    </>
  );
}
