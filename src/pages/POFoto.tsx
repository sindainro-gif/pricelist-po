import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ambilSemua, cek, DATABASES, hargaBerlaku, kodeDi, petaKode, supabase, type Barang, type DB, type HargaBerlaku, type Pabrik } from "../lib/supabase";
import { bacaStok, type Stok } from "../lib/stok";
import { cocokkan, kesamaan, masalahDi, tebakPabrikFoto, type BarisFoto, type HasilCocok } from "../lib/pesanan";
import { aturanBonus, fmtQty, fmtRp, gabungDiskon, hargaNet, hariIni, infoBonus, keAngka, keBase64, normalDiskon } from "../lib/util";

interface HasilBaca { judul: string | null; tujuan: string | null; total_tertulis: number | null; baris: BarisFoto[]; catatan: string }
interface POAda { nomor: string; tanggal: string; status: string; keterangan: string; barang: { kode: string; qty: number; satuan: string; harga: number; diskon: string }[] }
interface Baris {
  asal: BarisFoto; cocok: HasilCocok; barang: Barang | null; pilih: boolean; qty: string;
  /** null = ikut harga pricelist / PO terakhir; terisi = diketik orang */
  harga: string | null; diskon: string | null;
}

const TOKO = ["DEPOK", "BEKASI", "PAMULANG", "CILEDUG", "SURABAYA KKB"];
const MAKS_FOTO = 6;

/** Foto HP dikecilkan supaya cepat dikirim; ukuran ini masih terbaca jelas oleh AI. */
async function siapkan(file: File): Promise<{ media_type: string; base64: string }> {
  if (!file.type.startsWith("image/")) return { media_type: file.type, base64: await keBase64(file) };
  const bmp = await createImageBitmap(file);
  const skala = Math.min(1, 2500 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * skala); c.height = Math.round(bmp.height * skala);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "white"; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  return { media_type: "image/jpeg", base64: c.toDataURL("image/jpeg", 0.92).split(",")[1] };
}

async function panggil<T>(nama: string, body: unknown): Promise<T> {
  const { data, error } = await supabase.functions.invoke(nama, { body: body as any });
  if (error) {
    let pesan = error.message;
    try { pesan = (await (error as any).context.json()).error ?? pesan; } catch { /* biarkan */ }
    throw new Error(pesan);
  }
  return data as T;
}

export default function POFoto() {
  const nav = useNavigate();
  const [foto, setFoto] = useState<{ file: File; url: string }[]>([]);
  const [semuaPabrik, setSemuaPabrik] = useState<Pabrik[]>([]);
  const [semuaBarang, setSemuaBarang] = useState<Barang[]>([]);
  const [harga, setHarga] = useState<Map<number, HargaBerlaku>>(new Map());
  const [stok, setStok] = useState<Map<string, Stok>>(new Map());
  const [peta, setPeta] = useState<Record<string, Map<string, number>>>({});
  const [siap, setSiap] = useState(false);
  const [hasil, setHasil] = useState<HasilBaca | null>(null);
  const [pabrikId, setPabrikId] = useState<number | null>(null);
  const [db, setDb] = useState<DB>("persada");
  const [baris, setBaris] = useState<Baris[]>([]);
  const [tujuan, setTujuan] = useState("");
  /** PO terakhir pemasok ini: null = sedang dicari */
  const [poAda, setPoAda] = useState<POAda[] | null>(null);
  const [galatPO, setGalatPO] = useState("");
  const [yakinDobel, setYakinDobel] = useState(false);
  const [proses, setProses] = useState("");
  const [galat, setGalat] = useState("");

  useEffect(() => {
    Promise.all([
      supabase.from("pabrik").select("*").order("nama"),
      ambilSemua<Barang>((a, z) => supabase.from("barang").select("*").order("id").range(a, z)),
      hargaBerlaku(), bacaStok(), ...DATABASES.map((d) => petaKode(d)),
    ]).then(([p, b, h, s, ...pt]) => {
      setSemuaPabrik(cek(p) as Pabrik[]); setSemuaBarang(b); setHarga(h); setStok(s);
      setPeta(Object.fromEntries(DATABASES.map((d, i) => [d, pt[i]])));
      setSiap(true);
    }).catch((e) => setGalat(e.message));
  }, []);

  function tambahFoto(files: File[]) {
    const ok = files.filter((f) => f.type.startsWith("image/") || f.type === "application/pdf");
    if (!ok.length) return;
    setFoto((x) => {
      if (x.length + ok.length > MAKS_FOTO) setGalat(`Paling banyak ${MAKS_FOTO} foto sekaligus.`);
      return [...x, ...ok.map((file) => ({ file, url: URL.createObjectURL(file) }))].slice(0, MAKS_FOTO);
    });
  }
  // foto dari WhatsApp Web bisa langsung ditempel (Ctrl+V)
  useEffect(() => {
    if (hasil) return;
    const tempel = (e: ClipboardEvent) => tambahFoto([...(e.clipboardData?.files ?? [])]);
    window.addEventListener("paste", tempel);
    return () => window.removeEventListener("paste", tempel);
  }, [hasil]);

  const pabrik = semuaPabrik.find((p) => p.id === pabrikId);
  /** pabrik lain dengan pemasok yang sama (mis. Sanpu Line + Boksu) boleh ada di PO yang sama */
  const anggotaDari = (p: Pabrik, d: DB) => {
    const k = p.kode_pemasok?.[d];
    return k ? semuaPabrik.filter((x) => x.kode_pemasok?.[d] === k) : [p];
  };
  const anggota = pabrik ? anggotaDari(pabrik, db) : [];
  const barangPabrik = useMemo(() => {
    const id = new Set(anggota.map((p) => p.id));
    return semuaBarang.filter((b) => id.has(b.pabrik_id)).sort((a, b) => a.nama.localeCompare(b.nama));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [semuaBarang, semuaPabrik, pabrikId, db]);

  /** Cocokkan ulang semua baris untuk pabrik & database terpilih, lalu cari PO terakhir pemasoknya. */
  function terapkan(h: HasilBaca, p: Pabrik | undefined, d: DB) {
    setPabrikId(p?.id ?? null); setDb(d); setYakinDobel(false); setPoAda(null); setGalatPO("");
    if (!p) { setBaris([]); return; }
    const ang = anggotaDari(p, d);
    const id = new Set(ang.map((x) => x.id));
    const kandidat = semuaBarang.filter((b) => id.has(b.pabrik_id));
    const merek = ang.flatMap((x) => [x.nama, ...(x.alias ?? [])]);
    setBaris(h.baris.map((r) => {
      const c = cocokkan(r, kandidat, peta[d], merek, d, stok);
      // yang meragukan tidak dicentang: harus dilihat orang dulu
      const aman = !!c.barang && c.cara !== "periksa" && !masalahDi(c.barang, d, stok);
      return { asal: r, cocok: c, barang: c.barang, pilih: aman, qty: r.qty == null ? "" : String(r.qty), harga: null, diskon: null };
      // yang perlu diperiksa ditaruh paling atas, sisanya sesuai urutan foto
    }).sort((a, b) => Number(a.pilih && !!a.qty) - Number(b.pilih && !!b.qty)));
    const pemasok = p.kode_pemasok?.[d];
    if (!pemasok) { setPoAda([]); setGalatPO("kode pemasok belum diisi"); return; }
    panggil<{ po: POAda[] }>("cek-po-accurate", { database: d, pemasok })
      .then((x) => setPoAda(x.po)).catch((e) => { setPoAda([]); setGalatPO(e.message); });
  }

  async function baca() {
    setGalat(""); setProses("Membaca foto dengan AI… biasanya 15–30 detik.");
    try {
      const h = await panggil<HasilBaca>("baca-pesanan", { berkas: await Promise.all(foto.map((f) => siapkan(f.file))) });
      if (!h.baris.length) throw new Error("Tidak ada barang yang terbaca di foto ini.");
      const perId = new Map(semuaBarang.map((b) => [b.id, b]));
      const p = tebakPabrikFoto(h.judul, h.baris, semuaPabrik, (k) => {
        for (const d of DATABASES) { const id = peta[d].get(k); if (id) return perId.get(id)?.pabrik_id; }
      });
      setHasil(h);
      setTujuan(h.tujuan ?? "");
      terapkan(h, p, p?.database_pembelian ?? "persada");
    } catch (e: any) { setGalat(e.message); }
    setProses("");
  }

  /** harga PO Accurate terakhir per kode (daftar sudah urut dari yang terbaru) */
  const hargaPO = useMemo(() => {
    const m = new Map<string, { harga: number; diskon: string; nomor: string }>();
    for (const p of poAda ?? []) for (const b of p.barang) {
      if (b.harga > 0 && b.satuan.toLowerCase() === "coly" && !m.has(b.kode)) m.set(b.kode, { harga: b.harga, diskon: b.diskon, nomor: p.nomor });
    }
    return m;
  }, [poAda]);

  const rinci = (r: Baris) => {
    const b = r.barang;
    const kode = b ? kodeDi(b, db) : null;
    const pl = b ? harga.get(b.id) : undefined;
    const po = kode ? hargaPO.get(kode) : undefined;
    const dasar = pl ? { harga: pl.harga, diskon: gabungDiskon(pl.diskon, semuaPabrik.find((p) => p.id === b!.pabrik_id)?.diskon_tambahan) }
      : po ? { harga: po.harga, diskon: normalDiskon(po.diskon) } : null;
    const h = r.harga == null ? dasar?.harga ?? null : keAngka(r.harga);
    const d = r.diskon == null ? dasar?.diskon ?? "" : normalDiskon(r.diskon);
    const qty = keAngka(r.qty) ?? 0;
    return { kode, pl, po, h, d, qty, net: h ? hargaNet(h, d) : null, masalah: b ? masalahDi(b, db, stok) : null,
      sumber: r.harga != null ? "diketik" : pl ? "" : po ? `dari ${po.nomor}` : "" };
  };

  const ubah = (i: number, isi: Partial<Baris>) => setBaris((x) => x.map((r, k) => (k === i ? { ...r, ...isi } : r)));
  const gantiBarang = (i: number, b: Barang | null) => ubah(i, { barang: b, harga: null, diskon: null, pilih: !!b && !masalahDi(b, db, stok) });

  const dipilih = baris.map((r) => ({ r, x: rinci(r) })).filter(({ r, x }) => r.pilih && r.barang && !x.masalah && x.qty > 0);
  const totalFoto = baris.reduce((t, r) => t + (r.asal.qty ?? 0), 0);
  const totalColy = dipilih.reduce((t, { x }) => t + x.qty, 0);
  const totalRp = dipilih.reduce((t, { x }) => t + (x.net ?? 0) * x.qty, 0);
  const tanpaHarga = dipilih.filter(({ x }) => !x.h).length;
  const belumDipilih = baris.length - dipilih.length;
  // barang yang sama dari dua baris foto: satu PO hanya boleh satu baris per barang
  const kembar = [...dipilih.reduce((m, { r }) => m.set(r.barang!.id, [...(m.get(r.barang!.id) ?? []), r.barang!.nama]), new Map<number, string[]>()).values()].filter((n) => n.length > 1).map((n) => n[0]);

  /** PO Accurate yang isinya hampir sama dengan daftar ini */
  const serupa = useMemo(() => {
    const ini = new Map<string, number>();
    for (const { x } of dipilih) if (x.kode) ini.set(x.kode, (ini.get(x.kode) ?? 0) + x.qty);
    return (poAda ?? []).map((p) => {
      const m = new Map<string, number>();
      for (const b of p.barang) m.set(b.kode, (m.get(b.kode) ?? 0) + b.qty);
      return { p, n: kesamaan(ini, m) };
    }).filter((x) => x.n >= 0.7).sort((a, b) => b.n - a.n);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poAda, baris]);

  async function buat() {
    if (!pabrik || !dipilih.length) return;
    setGalat(""); setProses("Membuat draft PO…");
    let poId: number | null = null;
    try {
      const tanggal = hariIni();
      const nomor = cek(await supabase.rpc("nomor_po_berikutnya", { p_tanggal: tanggal })) as string;
      const po = cek(await supabase.from("po").insert({ pabrik_id: pabrik.id, nomor, tanggal, database_accurate: db, sumber: "manual",
        catatan: tujuan.trim() || null }).select("id").single());
      poId = po.id;
      cek(await supabase.from("po_detail").insert(dipilih.map(({ r, x }) => ({
        po_id: po.id, barang_id: r.barang!.id, qty: x.qty, satuan: r.barang!.satuan || "Coly", harga: x.h ?? 0, diskon: x.d, harga_pricelist: x.pl?.harga ?? null,
      }))).select("id"));
      nav(`/po/${po.id}`);
    } catch (e: any) {
      if (poId) await supabase.from("po").delete().eq("id", poId); // jangan tinggalkan PO kosong
      setGalat(`Gagal membuat PO: ${e.message}`);
      setProses("");
    }
  }

  function ulang() { setHasil(null); setBaris([]); setFoto([]); setGalat(""); setTujuan(""); setPoAda(null); }

  const idList = "barang-po-foto";
  const labelBarang = (b: Barang) => `${kodeDi(b, db) ?? "tanpa kode"} · ${b.nama}`;

  return (
    <>
      <div className="kepala">
        <div><h1>PO dari Foto</h1><p>Upload foto daftar pesanan (mis. dari admin KKB). AI membacanya, Anda periksa, lalu jadi draft PO.</p></div>
        {hasil && <button className="kedua" onClick={ulang}>Foto lain</button>}
      </div>
      {galat && <div className="galat" style={{ marginBottom: 12 }}>{galat}</div>}

      {!hasil && (
        <div className="kartu">
          <label className="area-foto" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); tambahFoto([...e.dataTransfer.files]); }}>
            <input type="file" accept="image/*,application/pdf" multiple disabled={!!proses}
              onChange={(e) => { tambahFoto([...(e.target.files ?? [])]); e.target.value = ""; }} />
            <b>Pilih foto</b>
            <span className="kecil">atau tarik ke sini, atau salin gambar dari WhatsApp lalu tekan Ctrl+V. Daftar panjang boleh beberapa foto (maks. {MAKS_FOTO}).</span>
          </label>
          {foto.length > 0 && (
            <div className="baris" style={{ marginTop: 12 }}>
              {foto.map((f, i) => (
                <div key={f.url} className="foto-kecil">
                  {f.file.type.startsWith("image/") ? <img src={f.url} alt={f.file.name} /> : <span className="kecil">{f.file.name}</span>}
                  <button className="tautan kecil" disabled={!!proses} onClick={() => setFoto(foto.filter((_, k) => k !== i))}>hapus</button>
                </div>
              ))}
            </div>
          )}
          <div className="baris" style={{ marginTop: 12 }}>
            <button disabled={!foto.length || !siap || !!proses} onClick={baca}>Baca dengan AI</button>
            <span className="kecil">{proses || (!siap && !galat ? "Memuat data barang…" : "")}</span>
          </div>
        </div>
      )}

      {hasil && (
        <>
          <div className="kartu">
            <div className="grid-form" style={{ marginTop: 0 }}>
              <label>Pabrik
                <select value={pabrikId ?? ""} onChange={(e) => { const p = semuaPabrik.find((x) => x.id === Number(e.target.value)); terapkan(hasil, p, p?.database_pembelian ?? db); }}>
                  <option value="">pilih pabrik</option>
                  {semuaPabrik.map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}
                </select>
              </label>
              <label>PO dibuat di database
                <select value={db} onChange={(e) => terapkan(hasil, pabrik, e.target.value as DB)}>{DATABASES.map((d) => <option key={d}>{d}</option>)}</select>
              </label>
              <label>Toko tujuan (jadi keterangan PO)
                <input list="toko-tujuan" value={tujuan} placeholder="mis. DEPOK" onChange={(e) => setTujuan(e.target.value)} />
                <datalist id="toko-tujuan">{TOKO.map((t) => <option key={t} value={t} />)}</datalist>
              </label>
            </div>
            {!pabrik && <div className="peringatan">Pabriknya tidak dikenali dari foto. Pilih dulu pabriknya.</div>}
            {pabrik && !pabrik.kode_pemasok?.[db] && <div className="peringatan">Kode pemasok {pabrik.nama} di {db} belum diisi, jadi PO-nya belum bisa diekspor. Isi di menu <Link to="/pabrik">Pabrik</Link>.</div>}
            {hasil.total_tertulis != null && hasil.total_tertulis !== totalFoto &&
              <div className="galat" style={{ marginTop: 8 }}>Total di foto {fmtQty(hasil.total_tertulis)}, tapi yang terbaca {fmtQty(totalFoto)}. Ada baris yang salah atau terlewat; cocokkan dengan fotonya.</div>}
            {hasil.catatan && <p className="kecil" style={{ margin: "8px 0 0" }}>Catatan AI: {hasil.catatan}</p>}
          </div>

          {pabrik && (
            <div className="kartu ringkasan">
              <div><div className="kecil">Terbaca di foto</div><b>{baris.length} barang · {fmtQty(totalFoto)} coly</b></div>
              <div><div className="kecil">Masuk PO</div><b>{dipilih.length} barang · {fmtQty(totalColy)} coly</b></div>
              <div><div className="kecil">Total</div><b>{fmtRp(totalRp)}</b></div>
              {belumDipilih > 0 && <div><div className="kecil">Tidak masuk PO</div><b style={{ color: "var(--merah)" }}>{belumDipilih} barang</b></div>}
              {tanpaHarga > 0 && <div><div className="kecil">Belum ada harga</div><b style={{ color: "var(--merah)" }}>{tanpaHarga} barang</b></div>}
            </div>
          )}

          {pabrik && serupa.map(({ p, n }) => (
            <div key={p.nomor} className="galat" style={{ marginBottom: 12 }}>
              <b>{n === 1 ? "PO yang sama persis sudah ada di Accurate" : `PO yang hampir sama (${Math.round(n * 100)}%) sudah ada di Accurate`}: {p.nomor}</b>
              {" "}· {p.tanggal} · {p.keterangan || "tanpa keterangan"} · {p.status}. Kalau dibuat lagi, pesanannya bisa dobel.
            </div>
          ))}
          {pabrik && poAda === null && <p className="kecil">Mengecek PO terakhir {pabrik.nama} di Accurate {db}…</p>}
          {pabrik && galatPO && <div className="peringatan" style={{ marginBottom: 12 }}>PO dobel tidak bisa dicek di Accurate: {galatPO}.</div>}

          {pabrik && (
            <div className="po-foto">
              <div className="kartu gulir" style={{ padding: 0 }}>
                <datalist id={idList}>{barangPabrik.map((b) => <option key={b.id} value={labelBarang(b)} />)}</datalist>
                <table className="tabel-saran">
                  <thead><tr><th style={{ width: 28 }}></th><th>Di foto</th><th>Barang</th><th className="angka">Qty (coly)</th>
                    <th className="angka">Harga / coly</th><th>Diskon</th><th className="angka">Subtotal</th></tr></thead>
                  <tbody>
                    {baris.map((r, i) => {
                      const x = rinci(r);
                      const ib = r.barang ? infoBonus(x.qty, aturanBonus(semuaPabrik.find((p) => p.id === r.barang!.pabrik_id), x.pl?.keterangan)) : null;
                      const beda = r.barang && r.asal.kode && x.kode !== r.asal.kode.trim().toUpperCase();
                      return (
                        <tr key={i} className={r.pilih && !x.masalah ? "" : "tidak-dipilih"}>
                          <td><input type="checkbox" aria-label={`Masukkan ${r.asal.nama}`} checked={r.pilih && !!r.barang && !x.masalah} disabled={!r.barang || !!x.masalah} onChange={(e) => ubah(i, { pilih: e.target.checked })} /></td>
                          <td style={{ minWidth: 190 }}><div className="kode-kecil">{r.asal.kode ?? "tanpa kode"}</div>{r.asal.nama}
                            {r.asal.ragu && <div><span className="lencana belum">kurang jelas di foto</span></div>}</td>
                          <td style={{ minWidth: 230 }}>
                            <PilihBarang key={r.barang?.id ?? "kosong"} idList={idList} nilai={r.barang ? labelBarang(r.barang) : ""}
                              onPilih={(t) => { const b = barangPabrik.find((y) => labelBarang(y) === t); if (b) gantiBarang(i, b); }} />
                            <div className="baris" style={{ gap: 4, marginTop: 3 }}>
                              {!r.barang && <span className="lencana belum">tidak ketemu, pilih barangnya</span>}
                              {r.barang && r.barang === r.cocok.barang && r.cocok.cara === "periksa" && <span className="lencana belum">kode cocok tapi namanya beda, periksa lalu centang</span>}
                              {x.masalah && <span className="lencana belum">{x.masalah} di Accurate {db}, tidak bisa dipesan</span>}
                              {beda && !x.masalah && <span className="lencana baru">kode di foto {r.asal.kode}, dipakai {x.kode}</span>}
                              {r.barang && !r.barang.aktif && <span className="lencana belum">bertanda discontinue</span>}
                              {r.cocok.usulan && r.cocok.usulan.id !== r.barang?.id && (!r.barang || x.masalah || r.cocok.cara === "periksa") && (
                                <button className="tautan kecil" onClick={() => gantiBarang(i, r.cocok.usulan)}>Pakai {labelBarang(r.cocok.usulan)}?</button>
                              )}
                            </div>
                          </td>
                          <td className="angka"><input inputMode="decimal" aria-label={`Qty ${r.asal.nama}`} style={{ width: 65, textAlign: "right" }} value={r.qty} onChange={(e) => ubah(i, { qty: e.target.value })} />
                            {!x.qty && <div className="kecil" style={{ color: "var(--merah)" }}>isi qty</div>}
                            {ib && <div className="kecil" style={ib.bonus ? { color: "var(--hijau)" } : undefined}>{ib.teks}</div>}</td>
                          <td className="angka"><input inputMode="numeric" aria-label={`Harga ${r.asal.nama}`} style={{ width: 95, textAlign: "right" }} disabled={!r.barang} value={r.harga ?? (x.h == null ? "" : String(x.h))} onChange={(e) => ubah(i, { harga: e.target.value })} />
                            {r.barang && !x.h ? <div className="kecil" style={{ color: "var(--merah)" }}>belum ada harga</div> : x.sumber && <div className="kecil">{x.sumber}</div>}</td>
                          <td><input aria-label={`Diskon ${r.asal.nama}`} style={{ width: 60 }} disabled={!r.barang} value={r.diskon ?? x.d} onChange={(e) => ubah(i, { diskon: e.target.value })} />
                            {x.pl && x.po && r.diskon == null && (Math.round(hargaNet(x.po.harga, x.po.diskon)) !== Math.round(x.net ?? 0)) &&
                              <div className="kecil">{x.po.nomor}: {fmtRp(x.po.harga)}{x.po.diskon && ` disc ${x.po.diskon}`}{" "}
                                <button className="tautan kecil" onClick={() => ubah(i, { harga: String(x.po!.harga), diskon: x.po!.diskon })}>pakai</button></div>}</td>
                          <td className="angka">{x.net == null || !x.qty ? "–" : fmtRp(x.net * x.qty)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="kartu foto-asli">
                {foto.map((f) => f.file.type.startsWith("image/")
                  ? <a key={f.url} href={f.url} target="_blank" rel="noreferrer" title="Buka ukuran penuh"><img src={f.url} alt="Daftar pesanan asli" /></a>
                  : <a key={f.url} href={f.url} target="_blank" rel="noreferrer">{f.file.name}</a>)}
              </div>
            </div>
          )}

          {pabrik && (
            <div className="kartu baris">
              {kembar.length > 0 && <div className="galat" style={{ width: "100%" }}>Barang yang sama muncul lebih dari sekali: {kembar.join(", ")}. Gabungkan qty-nya di satu baris dan lepas centang baris yang lain.</div>}
              {serupa.length > 0 && <label className="baris kecil" style={{ width: "100%" }}><input type="checkbox" checked={yakinDobel} onChange={(e) => setYakinDobel(e.target.checked)} />
                Ini memang pesanan baru, bukan {serupa.map((s) => s.p.nomor).join(" / ")}</label>}
              <button disabled={!dipilih.length || kembar.length > 0 || !!proses || poAda === null || (serupa.length > 0 && !yakinDobel)} onClick={buat}>
                {proses || `Buat draft PO (${dipilih.length} barang, ${fmtQty(totalColy)} coly)`}
              </button>
              <span className="kecil">Draft masih bisa diubah sebelum diekspor ke Accurate.</span>
            </div>
          )}
        </>
      )}
    </>
  );
}

/** Kotak pilih barang: ketik kode atau nama, lalu pilih dari daftar. */
function PilihBarang({ idList, nilai, onPilih }: { idList: string; nilai: string; onPilih: (teks: string) => void }) {
  const [teks, setTeks] = useState(nilai);
  return <input list={idList} aria-label="Barang" placeholder="cari kode / nama barang" value={teks} title={teks}
    onFocus={(e) => e.target.select()} onChange={(e) => { setTeks(e.target.value); onPilih(e.target.value); }} onBlur={() => setTeks(nilai)} />;
}
