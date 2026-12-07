import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ambilSemua, DATABASES, hargaBerlaku, kodeDi, supabase, type Barang, type DB, type HargaBerlaku, type Pabrik } from "../lib/supabase";
import { fmtHargaSatuan, fmtQty, fmtRp, hargaNet, hargaPerSatuan, potong } from "../lib/util";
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
  // hasil pencocokan AI: barang tanpa kode (sumber) -> barang berkode (tujuan)
  const [usulan, setUsulan] = useState<{ sumber: Barang; tujuan: Barang; yakin: string; alasan: string; pilih: boolean }[] | null>(null);
  const [infoAI, setInfoAI] = useState("");

  const filterPabrik = params.get("pabrik") ?? "";
  const filterStatus = params.get("status") ?? "";
  const db = (params.get("db") ?? "pelangi") as DB;
  type Tab = "accurate" | "pricelist" | "semua";
  const tab = (params.get("tab") ?? "accurate") as Tab;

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

  // data barang Accurate database ini sudah pernah diambil (lewat Ambil stok)?
  const adaDataDb = useMemo(() => [...stok.keys()].some((k) => k.startsWith(`${db}|`)), [stok, db]);
  /** Barang ini ada di Accurate database terpilih (kode untuk database itu memang ada di Accurate). */
  const diAccurate = (b: Barang) => {
    const k = kodeDi(b, db);
    if (!k) return false;
    return adaDataDb ? stok.has(`${db}|${k}`) : b.status_accurate === "ada";
  };
  const dipakaiDiDb = (b: Barang) => (pabrikMap.get(b.pabrik_id)?.databases ?? []).includes(db);
  const diTab = (b: Barang, t: Tab) => t === "semua" ? true
    : t === "accurate" ? diAccurate(b)
    : dipakaiDiDb(b) && harga.has(b.id) && !diAccurate(b);
  const jumlahTab = (t: Tab) => barang.filter((b) => diTab(b, t) && (!filterPabrik || b.pabrik_id === Number(filterPabrik))).length;

  const tampil = barang.filter((b) =>
    diTab(b, tab) &&
    (!filterPabrik || b.pabrik_id === Number(filterPabrik)) &&
    (!filterStatus || (filterStatus === "discontinue" ? !b.aktif : b.status_accurate === filterStatus)) &&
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
      isi.kode_db = {}; // kode per database dihitung ulang dari nama barang di Accurate
    }
    const { error } = await supabase.from("barang").update(isi).eq("id", b.id);
    if (error) { setPesan(error.message); return; }
    if ("kode_accurate" in e) await supabase.rpc("sinkron_kode_db");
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

  const belumKode = tampil.filter((b) => b.status_accurate === "belum" && b.aktif);

  /** Tandai barang discontinue (tidak dipesan lagi) atau aktifkan kembali. */
  async function setAktif(b: Barang, aktif: boolean) {
    const { error } = await supabase.from("barang").update({ aktif }).eq("id", b.id);
    if (error) { setPesan(error.message); return; }
    setBarang((x) => x.map((y) => (y.id === b.id ? { ...y, aktif } : y)));
  }

  /** AI memasangkan barang tanpa kode Accurate (biasanya dari pricelist) dengan barang berkode di pabrik yang sama. */
  async function cocokkanAI() {
    const pid = Number(filterPabrik);
    const sumber = barang.filter((b) => b.pabrik_id === pid && !b.kode_accurate);
    const kandidat = barang.filter((b) => b.pabrik_id === pid && b.kode_accurate);
    if (!sumber.length || !kandidat.length) return;
    setPesan(""); setUsulan(null);
    const hasil: { sumber: Barang; tujuan: Barang; yakin: string; alasan: string; pilih: boolean }[] = [];
    try {
      const kelompok = potong(sumber, 60);
      for (const [n, k] of kelompok.entries()) {
        setInfoAI(`AI mencocokkan ${sumber.length} barang… (${n + 1}/${kelompok.length})`);
        const { data, error } = await supabase.functions.invoke("cocokkan-barang", {
          body: {
            pabrik: pabrikMap.get(pid)?.nama,
            baris: k.map((b, i) => ({ i, kode: b.kode_pabrik, nama: b.nama, isi_per_coly: b.isi_per_coly, isi_satuan: b.isi_satuan })),
            kandidat: kandidat.map((b) => ({ id: b.id, kode_accurate: b.kode_accurate, nama: b.nama, isi_per_coly: b.isi_per_coly, isi_satuan: b.isi_satuan })),
          },
        });
        if (error) {
          let m = error.message;
          try { m = (await (error as any).context.json()).error ?? m; } catch { /* biarkan */ }
          throw new Error(m);
        }
        for (const c of data.cocok) {
          const t = kandidat.find((x) => x.id === c.barang_id);
          if (t) hasil.push({ sumber: k[c.i], tujuan: t, yakin: c.yakin, alasan: c.alasan, pilih: c.yakin === "tinggi" });
        }
      }
      // satu barang berkode hanya untuk satu barang tanpa kode
      const peringkat: Record<string, number> = { tinggi: 3, sedang: 2, rendah: 1 };
      const terbaik = new Map<number, (typeof hasil)[number]>();
      for (const h of hasil) { const l = terbaik.get(h.tujuan.id); if (!l || peringkat[h.yakin] > peringkat[l.yakin]) terbaik.set(h.tujuan.id, h); }
      const akhir = [...terbaik.values()].sort((a, b) => peringkat[b.yakin] - peringkat[a.yakin] || a.sumber.nama.localeCompare(b.sumber.nama));
      setUsulan(akhir);
      setInfoAI(`AI menemukan ${akhir.length} pasangan dari ${sumber.length} barang tanpa kode. Yang "tinggi" sudah dicentang; cek yang lain sebelum menggabungkan.`);
    } catch (e: any) {
      setInfoAI("");
      setPesan(`Pencocokan AI gagal: ${e.message}`);
    }
  }

  async function gabungkanUsulan() {
    const pilih = (usulan ?? []).filter((u) => u.pilih);
    setProses(true);
    let ok = 0;
    for (const u of pilih) {
      const { error } = await supabase.rpc("gabung_barang", { p_sumber: u.sumber.id, p_tujuan: u.tujuan.id });
      if (error) { setPesan(`Gagal menggabung ${u.sumber.nama}: ${error.message}`); break; }
      ok++;
    }
    setProses(false);
    setUsulan(null);
    setInfoAI(`${ok} barang digabung: harga pricelist sekarang menempel ke barang berkode Accurate.`);
    muat();
  }

  const pidFilter = Number(filterPabrik);
  const jumlahTanpaKode = filterPabrik ? barang.filter((b) => b.pabrik_id === pidFilter && !b.kode_accurate).length : 0;
  const jumlahBerkode = filterPabrik ? barang.filter((b) => b.pabrik_id === pidFilter && b.kode_accurate).length : 0;

  return (
    <>
      <div className="kepala">
        <div><h1>Barang & Kode Accurate</h1><p>Pasangkan barang pabrik dengan kode barang di Accurate. Barang tanpa kode bisa dibuatkan kode baru.</p></div>
        <select value={db} onChange={(e) => set("db", e.target.value)}>
          {DATABASES.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </div>

      <div className="kartu baris" style={{ flexWrap: "wrap" }}>
        {([["accurate", `Ada di Accurate ${db}`], ["pricelist", `Di pricelist, tidak ada di Accurate ${db}`], ["semua", "Semua barang"]] as [Tab, string][]).map(([t, label]) => (
          <button key={t} className={tab === t ? "" : "kedua"} onClick={() => set("tab", t === "accurate" ? "" : t)}>{label} ({jumlahTab(t)})</button>
        ))}
        {!adaDataDb && <span className="kecil">Data barang Accurate {db} belum diambil: klik Ambil stok di menu Upload Data Accurate supaya pemisahannya akurat.</span>}
      </div>
      {tab === "pricelist" && (
        <p className="kecil" style={{ margin: "0 0 12px" }}>
          Barang yang punya harga di pricelist tapi kodenya tidak ada di Accurate {db}. Pasangkan dengan barang berkode (Cocokkan dengan AI, pilih pabrik dulu),
          isi kode Accurate yang benar, atau buat kode baru lalu impor lewat menu Ekspor Barang Baru.
        </p>
      )}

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
          <option value="discontinue">Discontinue</option>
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

      {filterPabrik && jumlahTanpaKode > 0 && jumlahBerkode > 0 && (
        <div className="kartu">
          <h3>{jumlahTanpaKode} barang tanpa kode Accurate di {pabrikMap.get(pidFilter)?.nama}</h3>
          <p className="kecil">Biasanya barang dari pricelist yang namanya beda dengan di Accurate, sehingga harganya tidak tersambung ke kode yang dipakai SO.
            AI bisa memasangkannya dengan {jumlahBerkode} barang berkode di pabrik ini; setelah digabung, harga pindah ke barang berkode.</p>
          <div className="baris">
            <button className="kedua" disabled={proses || infoAI.startsWith("AI mencocokkan")} onClick={cocokkanAI}>Cocokkan dengan AI</button>
            {infoAI && <span className="kecil">{infoAI}</span>}
          </div>
          {usulan && usulan.length > 0 && (
            <>
              <div className="gulir" style={{ marginTop: 10 }}>
                <table>
                  <thead><tr><th></th><th>Barang tanpa kode (pricelist)</th><th>→ Barang berkode (Accurate)</th><th>Keyakinan</th><th>Alasan</th></tr></thead>
                  <tbody>
                    {usulan.map((u, i) => (
                      <tr key={u.sumber.id}>
                        <td><input type="checkbox" checked={u.pilih} onChange={(e) => setUsulan(usulan.map((x, j) => (j === i ? { ...x, pilih: e.target.checked } : x)))} /></td>
                        <td>{u.sumber.nama}{u.sumber.kode_pabrik && <span className="kecil"> · {u.sumber.kode_pabrik}</span>}
                          {harga.get(u.sumber.id) && <div className="kecil">harga {fmtRp(harga.get(u.sumber.id)!.harga)}</div>}</td>
                        <td><b className="kecil">{u.tujuan.kode_accurate}</b> {u.tujuan.nama}</td>
                        <td><span className={`lencana ${u.yakin === "tinggi" ? "ada" : u.yakin === "sedang" ? "baru" : "belum"}`}>{u.yakin}</span></td>
                        <td className="kecil">{u.alasan}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button style={{ marginTop: 10 }} disabled={proses || !usulan.some((u) => u.pilih)} onClick={gabungkanUsulan}>
                {proses ? "Menggabungkan…" : `Gabungkan ${usulan.filter((u) => u.pilih).length} barang yang dicentang`}
              </button>
            </>
          )}
        </div>
      )}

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
                  <td className="angka kecil">{(tab === "semua" ? pabrikMap.get(b.pabrik_id)?.databases ?? [] : [db]).map((d) => {
                    const st = stokColy(stok.get(`${d}|${kodeDi(b, d)}`));
                    return st == null ? null : <div key={d}>{d}: {fmtQty(st)}</div>;
                  })}</td>
                  <td className="angka">{h ? fmtRp(hargaNet(h.harga, h.diskon)) : "-"}</td>
                  <td className="angka kecil">{h ? fmtHargaSatuan(hargaPerSatuan(hargaNet(h.harga, h.diskon), b.isi_per_coly, b.isi_satuan,
                    (pabrikMap.get(b.pabrik_id)?.databases ?? []).map((d) => stok.get(`${d}|${kodeDi(b, d)}`)?.rasio).find((r) => r))) : ""}</td>
                  <td style={{ width: 120 }}>
                    <input value={(e.kode_accurate ?? b.kode_accurate ?? "") as string}
                      onChange={(ev) => ubah("kode_accurate", ev.target.value)} />
                    {Object.entries(b.kode_db ?? {}).map(([d, k]) => (
                      <div key={d} className="kecil" title="Kode di database ini berbeda dengan kode utama">{d}: {k ?? "tidak ada"}</div>
                    ))}
                    {tab === "pricelist" && kodeDi(b, db) && <div className="kecil" style={{ color: "#b45309" }}>{kodeDi(b, db)} tidak ada di Accurate {db}</div>}
                  </td>
                  <td><span className={`lencana ${b.status_accurate}`}>{b.status_accurate}</span>
                    {!b.aktif && <div><span className="lencana belum">discontinue</span></div>}</td>
                  <td>
                    {edit[b.id] ? <button className="kecil" onClick={() => simpanBaris(b)}>Simpan</button>
                      : b.status_accurate === "belum" && b.aktif ? <button className="kecil kedua" disabled={proses} onClick={() => buatKode([b])}>Buat kode</button> : null}
                    <div><button className="tautan kecil" onClick={() => setAktif(b, !b.aktif)}>{b.aktif ? "Discontinue" : "Aktifkan lagi"}</button></div>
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
