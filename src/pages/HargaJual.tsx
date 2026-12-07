import { useEffect, useMemo, useState } from "react";
import { ambilSemua, cek, DATABASES, hargaBerlaku, kodeDi, supabase, type Barang, type DB, type HargaBerlaku, type Pabrik } from "../lib/supabase";
import { bacaStok, waktuStok, type Stok } from "../lib/stok";
import { fmtRp, fmtTanggal, gabungDiskon, hargaNet, unduhXlsx } from "../lib/util";

/** Aturan profit: persen dihitung dari harga beli (markup), bisa berbeda per pabrik. */
interface Aturan {
  persen: number; toleransi: number; per_pabrik: Record<string, number>;
  /** harga jual default di Accurate sudah termasuk PPN? Harga beli pricelist dianggap sudah termasuk PPN. */
  jual_termasuk_ppn: boolean; tarif_ppn: number;
}
const ATURAN_AWAL: Aturan = { persen: 10, toleransi: 1, per_pabrik: {}, jual_termasuk_ppn: true, tarif_ppn: 11 };

type Status = "bawah" | "atas" | "sesuai" | "kosong";
const LABEL: Record<Status, string> = { bawah: "di bawah target", atas: "di atas target", sesuai: "sesuai", kosong: "belum ada harga jual" };
const KELAS: Record<Status, string> = { bawah: "belum", atas: "baru", sesuai: "ada", kosong: "belum" };

interface Baris {
  barang: Barang; pabrik: Pabrik; kode: string;
  /** beli: termasuk PPN; jual & saran: dalam dasar yang sama dengan Accurate */
  beli: number; jual: number | null; margin: number | null; target: number; saran: number; status: Status;
}

/** Harga jual saran dibulatkan ke atas ke kelipatan Rp100. */
const bulatkan = (x: number) => Math.ceil(x / 100) * 100;

export default function HargaJual() {
  const [db, setDb] = useState<DB>("pelangi");
  const [aturan, setAturan] = useState<Aturan>(ATURAN_AWAL);
  const [aturanBerubah, setAturanBerubah] = useState(false);
  const [pabrik, setPabrik] = useState<Pabrik[]>([]);
  const [barang, setBarang] = useState<Barang[]>([]);
  const [harga, setHarga] = useState<Map<number, HargaBerlaku>>(new Map());
  const [stok, setStok] = useState<Map<string, Stok>>(new Map());
  const [waktu, setWaktu] = useState<string | null>(null);
  const [filterPabrik, setFilterPabrik] = useState("");
  const [filterStatus, setFilterStatus] = useState<Status | "">("bawah");
  const [cari, setCari] = useState("");
  const [memuat, setMemuat] = useState(true);
  const [pesan, setPesan] = useState("");

  useEffect(() => {
    supabase.from("pengaturan").select("nilai").eq("kunci", "aturan_harga_jual").maybeSingle()
      .then(({ data }) => data?.nilai && setAturan({ ...ATURAN_AWAL, ...data.nilai }));
  }, []);

  useEffect(() => {
    (async () => {
      setMemuat(true);
      const pb = cek(await supabase.from("pabrik").select("*").contains("databases", [db]).order("nama")) as Pabrik[];
      const [b, h, st, w] = await Promise.all([
        ambilSemua<Barang>((a, z) => supabase.from("barang").select("*").eq("aktif", true).in("pabrik_id", pb.map((p) => p.id)).range(a, z)),
        hargaBerlaku(),
        bacaStok(db),
        waktuStok(),
      ]);
      setPabrik(pb); setBarang(b); setHarga(h); setStok(st); setWaktu(w[db]?.waktu ?? null);
      setMemuat(false);
    })().catch((e) => { setPesan(e.message); setMemuat(false); });
  }, [db]);

  const semua = useMemo<Baris[]>(() => {
    const pMap = new Map(pabrik.map((p) => [p.id, p]));
    const hasil: Baris[] = [];
    for (const b of barang) {
      const p = pMap.get(b.pabrik_id);
      const h = harga.get(b.id);
      const kode = kodeDi(b, db);
      const s = kode ? stok.get(`${db}|${kode}`) : undefined;
      if (!p || !h || !kode || !s || s.nonaktif) continue; // hanya barang yang ada & aktif di Accurate dan punya harga beli
      let beli = hargaNet(h.harga, gabungDiskon(h.diskon, p.diskon_tambahan));
      // promo "beli 10 bonus 1": harga beli efektif per coly lebih murah
      if (p.kelipatan && p.bonus_per_kelipatan) beli = beli * p.kelipatan / (p.kelipatan + p.bonus_per_kelipatan);
      if (!(beli > 0)) continue;
      const target = aturan.per_pabrik[String(p.id)] ?? aturan.persen;
      const jual = s.harga_jual && s.harga_jual > 0 ? s.harga_jual : null;
      // samakan dasar: kalau harga jual Accurate belum termasuk PPN, tambahkan PPN sebelum dibandingkan
      const faktorPpn = aturan.jual_termasuk_ppn ? 1 : 1 + aturan.tarif_ppn / 100;
      const margin = jual == null ? null : ((jual * faktorPpn - beli) / beli) * 100;
      const status: Status = margin == null ? "kosong"
        : margin < target - aturan.toleransi ? "bawah" : margin > target + aturan.toleransi ? "atas" : "sesuai";
      hasil.push({ barang: b, pabrik: p, kode, beli, jual, margin, target, saran: bulatkan(beli * (1 + target / 100) / faktorPpn), status });
    }
    return hasil.sort((a, b) => a.pabrik.nama.localeCompare(b.pabrik.nama) || a.kode.localeCompare(b.kode));
  }, [barang, harga, stok, pabrik, aturan, db]);

  const hitung = useMemo(() => {
    const m: Record<Status, number> = { bawah: 0, atas: 0, sesuai: 0, kosong: 0 };
    for (const r of semua) if (!filterPabrik || r.pabrik.id === Number(filterPabrik)) m[r.status]++;
    return m;
  }, [semua, filterPabrik]);

  const q = cari.toLowerCase();
  const tampil = semua.filter((r) => (!filterPabrik || r.pabrik.id === Number(filterPabrik)) && (!filterStatus || r.status === filterStatus) &&
    (!q || `${r.kode} ${r.barang.nama} ${r.barang.kode_pabrik ?? ""}`.toLowerCase().includes(q)));
  const pabrikAda = pabrik.filter((p) => semua.some((r) => r.pabrik.id === p.id));

  const ubahAturan = (isi: Partial<Aturan>) => { setAturan({ ...aturan, ...isi }); setAturanBerubah(true); };
  const ubahPabrik = (pid: number, nilai: string) => {
    const per = { ...aturan.per_pabrik };
    if (nilai === "") delete per[String(pid)]; else per[String(pid)] = Number(nilai);
    ubahAturan({ per_pabrik: per });
  };

  async function simpanAturan() {
    try {
      cek(await supabase.from("pengaturan").upsert({ kunci: "aturan_harga_jual", nilai: aturan }));
      setAturanBerubah(false);
      setPesan("Aturan profit tersimpan.");
    } catch (e: any) { setPesan(e.message); }
  }

  function unduh() {
    unduhXlsx(tampil.map((r) => ({
      "Kode Accurate": r.kode, "Nama Barang": r.barang.nama, Pabrik: r.pabrik.nama,
      "Harga Beli Net / Coly": Math.round(r.beli), "Harga Jual Accurate / Coly": r.jual ?? "",
      "Profit %": r.margin == null ? "" : Math.round(r.margin * 10) / 10, "Target %": r.target,
      "Harga Jual Saran / Coly": r.saran, Status: LABEL[r.status],
    })), `cek-harga-jual-${db}-${new Date().toISOString().slice(0, 10)}.xlsx`, "Harga Jual");
  }

  return (
    <>
      <div className="kepala">
        <div><h1>Cek Harga Jual</h1>
          <p>Bandingkan harga jual default di Accurate dengan harga beli dari pricelist. Profit dihitung dari harga beli (markup).</p></div>
        <select value={db} onChange={(e) => setDb(e.target.value as DB)}>
          {DATABASES.map((d) => <option key={d}>{d}</option>)}
        </select>
      </div>
      {pesan && <div className="sukses" style={{ marginBottom: 12 }}>{pesan}</div>}

      <div className="kartu">
        <h3>Aturan profit</h3>
        <div className="grid-form">
          <label>Profit default (%)<input type="number" step="0.5" value={aturan.persen} onChange={(e) => ubahAturan({ persen: Number(e.target.value) })} /></label>
          <label>Toleransi (± %)<input type="number" step="0.5" min={0} value={aturan.toleransi} onChange={(e) => ubahAturan({ toleransi: Number(e.target.value) })} /></label>
          <label>Harga jual di Accurate
            <select value={aturan.jual_termasuk_ppn ? "1" : "0"} onChange={(e) => ubahAturan({ jual_termasuk_ppn: e.target.value === "1" })}>
              <option value="1">sudah termasuk PPN</option>
              <option value="0">belum termasuk PPN</option>
            </select>
          </label>
          {!aturan.jual_termasuk_ppn && <label>Tarif PPN (%)<input type="number" step="0.5" value={aturan.tarif_ppn} onChange={(e) => ubahAturan({ tarif_ppn: Number(e.target.value) })} /></label>}
        </div>
        <details style={{ marginTop: 8 }}>
          <summary className="kecil">Profit per pabrik ({Object.keys(aturan.per_pabrik).length} pabrik diatur khusus) — kosongkan untuk memakai default</summary>
          <div className="baris" style={{ flexWrap: "wrap", gap: "6px 16px", marginTop: 8 }}>
            {pabrikAda.map((p) => (
              <label key={p.id} className="baris kecil" style={{ gap: 6 }}>{p.nama}
                <input type="number" step="0.5" style={{ width: 70 }} placeholder={String(aturan.persen)}
                  value={aturan.per_pabrik[String(p.id)] ?? ""} onChange={(e) => ubahPabrik(p.id, e.target.value)} />%
              </label>
            ))}
          </div>
        </details>
        <div className="baris" style={{ marginTop: 10 }}>
          <button disabled={!aturanBerubah} onClick={simpanAturan}>Simpan aturan</button>
          <span className="kecil">Harga beli = harga pricelist (termasuk PPN) setelah diskon & potongan tambahan pabrik (promo bonus ikut dihitung), per coly.
            Harga jual saran ditulis dalam dasar yang sama dengan Accurate ({aturan.jual_termasuk_ppn ? "termasuk" : "belum termasuk"} PPN).
            Harga jual = harga jual default satuan Coly di Accurate {db}, diambil saat <b>Ambil stok</b>{waktu ? ` (terakhir ${fmtTanggal(waktu)})` : ""}.</span>
        </div>
      </div>

      <div className="kartu baris" style={{ flexWrap: "wrap" }}>
        {(["bawah", "kosong", "atas", "sesuai"] as Status[]).map((s) => (
          <button key={s} className={filterStatus === s ? "" : "kedua"} onClick={() => setFilterStatus(filterStatus === s ? "" : s)}>
            {LABEL[s]} ({hitung[s]})</button>
        ))}
        <select value={filterPabrik} onChange={(e) => setFilterPabrik(e.target.value)}>
          <option value="">Semua pabrik</option>
          {pabrikAda.map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}
        </select>
        <input placeholder="Cari kode / nama" value={cari} onChange={(e) => setCari(e.target.value)} />
        <span style={{ flex: 1 }} />
        <button className="kedua" disabled={!tampil.length} onClick={unduh}>Unduh Excel ({tampil.length})</button>
      </div>

      <div className="kartu gulir">
        {memuat ? <p>Memuat…</p> : (
          <table>
            <thead><tr><th>Kode</th><th>Barang</th><th>Pabrik</th><th className="angka">Beli net / coly</th><th className="angka">Jual Accurate / coly</th>
              <th className="angka">Profit</th><th className="angka">Target</th><th className="angka">Jual saran / coly</th><th>Status</th></tr></thead>
            <tbody>
              {tampil.slice(0, 500).map((r) => (
                <tr key={r.barang.id} className={r.status === "bawah" ? "beda" : ""}>
                  <td>{r.kode}</td><td>{r.barang.nama}</td><td>{r.pabrik.nama}</td>
                  <td className="angka">{fmtRp(r.beli)}</td>
                  <td className="angka">{r.jual == null ? "-" : fmtRp(r.jual)}</td>
                  <td className="angka">{r.margin == null ? "-" : `${r.margin.toFixed(1)}%`}</td>
                  <td className="angka">{r.target}%</td>
                  <td className="angka">{fmtRp(r.saran)}</td>
                  <td><span className={`lencana ${KELAS[r.status]}`}>{LABEL[r.status]}</span></td>
                </tr>
              ))}
              {tampil.length === 0 && <tr><td colSpan={9} className="kecil">Tidak ada barang.</td></tr>}
            </tbody>
          </table>
        )}
        {tampil.length > 500 && <p className="kecil">Menampilkan 500 dari {tampil.length} barang. Pakai filter atau Unduh Excel untuk melihat semuanya.</p>}
      </div>
    </>
  );
}
