import { ambilSemua, cek, hargaBerlaku, kodeDi, supabase, type Barang, type Pabrik } from "./supabase";
import * as XLSX from "xlsx";
import { aturanBonus, fmtTanggal, hargaNet, parseDiskon, unduhXlsx } from "./util";
import { KOLOM_IMPOR_PO } from "./templateAccurate";

async function pengaturan<T>(kunci: string): Promise<T> {
  const { data } = await supabase.from("pengaturan").select("nilai").eq("kunci", kunci).single();
  return data?.nilai as T;
}

/** Nama barang di Accurate diakhiri nama merek/pabrik, contoh "Amora Basket Yoyo". */
export function namaAccurate(nama: string, pabrik: string): string {
  return nama.toLowerCase().endsWith(pabrik.toLowerCase()) ? nama : `${nama} ${pabrik}`;
}

/** Barang yang tidak bisa diimpor karena non-aktif atau tidak ada di database Accurate PO-nya. */
export interface BarangDilewati { po: string; nama: string; kode: string | null; alasan: "non-aktif" | "tidak ada"; database: string }

export interface MasalahEkspor { kosongKode: string[]; barangBaru: Barang[]; tanpaPemasok: string[]; dilewati: BarangDilewati[] }

/** Pemeriksa barang terhadap data barang Accurate terakhir (diambil lewat Ambil stok). */
async function pemeriksaAccurate() {
  const acc = await ambilSemua<{ database_accurate: string; kode: string; nonaktif: boolean }>((a, z) =>
    supabase.from("stok_accurate").select("database_accurate, kode, nonaktif").range(a, z));
  const status = new Map(acc.map((s) => [`${s.database_accurate}|${s.kode}`, s.nonaktif]));
  const dbAdaData = new Set(acc.map((s) => s.database_accurate));
  /** null = bisa diimpor */
  return (b: any, db: string): "non-aktif" | "tidak ada" | null => {
    if (!b.kode_accurate || b.status_accurate === "baru") return null; // kode baru diimpor lewat file Barang Baru
    const k = kodeDi(b, db);
    if (!k) return "tidak ada";
    if (!dbAdaData.has(db)) return null; // data barang database ini belum pernah diambil
    const nonaktif = status.get(`${db}|${k}`);
    return nonaktif === undefined ? "tidak ada" : nonaktif ? "non-aktif" : null;
  };
}

/** Periksa PO sebelum ekspor: semua barang harus punya kode, pabrik harus punya kode pemasok. */
export async function periksaPO(poIds: number[]): Promise<MasalahEkspor> {
  const pos = cek(await supabase.from("po").select("nomor, database_accurate, pabrik(nama, kode_pemasok), po_detail(barang(*))").in("id", poIds)) as any[];
  const kosongKode: string[] = [];
  const baru = new Map<number, Barang>();
  const tanpaPemasok: string[] = [];
  const dilewati: BarangDilewati[] = [];
  const periksa = await pemeriksaAccurate();
  for (const po of pos) {
    if (!po.pabrik.kode_pemasok?.[po.database_accurate]) tanpaPemasok.push(`${po.pabrik.nama} (${po.database_accurate})`);
    for (const d of po.po_detail) {
      const alasan = periksa(d.barang, po.database_accurate);
      if (alasan) dilewati.push({ po: po.nomor, nama: d.barang.nama, kode: kodeDi(d.barang, po.database_accurate) ?? d.barang.kode_accurate, alasan, database: po.database_accurate });
      if (!d.barang.kode_accurate) kosongKode.push(`${po.nomor}: ${d.barang.nama}`);
      else if (d.barang.status_accurate === "baru") baru.set(d.barang.id, d.barang);
    }
  }
  return { kosongKode, barangBaru: [...baru.values()], tanpaPemasok: [...new Set(tanpaPemasok)], dilewati };
}

/** Diskon bertingkat ("15+8") menjadi satu persentase efektif (21.8), karena template Accurate hanya menerima satu angka. */
export function diskonEfektif(diskon: string): number {
  const sisa = parseDiskon(diskon).reduce((h, d) => h * (1 - d / 100), 1);
  return Math.round((1 - sisa) * 100 * 10000) / 10000;
}

/** Pengaturan PO per database: gudang, alamat kirim (wajib di Accurate), metode pengiriman (custom field wajib = CUSTOM CHARACTER 1). */
export interface Gudang { nama: string; alamat: string; metode?: string; /** PO di database ini tidak kena pajak, apa pun pengaturan PPN pabriknya */ tanpa_pajak?: boolean }

/**
 * File impor Pesanan Pembelian Accurate, persis mengikuti template "purchase-order-import-file-new-format":
 * kepala PO (pemasok, tanggal, alamat, PPN, keterangan) hanya di baris pertama tiap PO, baris berikutnya hanya ITEM.
 */
export async function eksporPO(poIds: number[]): Promise<string[]> {
  const gudang = (await pengaturan<Record<string, Gudang>>("gudang")) ?? {};
  // barang non-aktif atau tidak ada di Accurate ditolak saat impor, jadi tidak dimasukkan ke file
  const periksa = await pemeriksaAccurate();
  const dilewati: string[] = [];
  const hargaKini = await hargaBerlaku(); // keterangan promo per barang, mis. "promo 10+1"
  const pos = cek(await supabase.from("po")
    .select("id, nomor, tanggal, catatan, database_accurate, pabrik(nama, kode_pemasok, ppn, kelipatan, bonus_per_kelipatan), po_detail(id, qty, satuan, harga, diskon, barang(id, kode_accurate, kode_db, status_accurate, nama, pabrik(nama, kelipatan, bonus_per_kelipatan)), po_sumber(so_nomor))")
    .in("id", poIds).order("nomor")) as any[];

  const perDb = new Map<string, unknown[][]>();
  for (const po of pos) {
    const rows = perDb.get(po.database_accurate) ?? [];
    const g: Gudang = gudang[po.database_accurate] ?? { nama: "", alamat: "" };
    if (!g.alamat?.trim()) throw new Error(`Alamat kirim untuk database ${po.database_accurate} belum diisi. Isi di menu Pengaturan.`);
    const detail = [...po.po_detail].sort((a: any, b: any) => a.id - b.id).filter((d: any) => {
      const ok = !periksa(d.barang, po.database_accurate);
      if (!ok) dilewati.push(`${po.nomor}: ${d.barang.nama}`);
      return ok;
    });
    detail.forEach((d: any, i: number) => {
      const r: Record<string, unknown> = {};
      if (i === 0) {
        r["SUPPLIER NO"] = po.pabrik.kode_pemasok?.[po.database_accurate] ?? "";
        r["ORDER DATE"] = fmtTanggal(po.tanggal);
        r["SHIPPING ADDRESS"] = g.alamat ?? "";
        const kenaPajak = po.pabrik.ppn && !g.tanpa_pajak;
        r["VAT TAXABLE"] = kenaPajak ? "YES" : "NO";
        // harga pricelist pabrik sudah termasuk PPN
        r["TOTAL INCLUDES VAT"] = kenaPajak ? "YES" : "NO";
        r["CUSTOM CHARACTER 1"] = g.metode?.trim() || "Non Franco";
        r["DESCRIPTION"] = [`PO ${po.nomor}`, po.catatan].filter(Boolean).join(" · ");
      }
      const so = [...new Set((d.po_sumber as { so_nomor: string }[]).map((x) => x.so_nomor))];
      const persen = diskonEfektif(d.diskon);
      r["ITEM : CODE"] = kodeDi(d.barang, po.database_accurate);
      // satu PO bisa berisi beberapa merek dari pemasok yang sama: nama & promo mengikuti pabrik barangnya
      const pb = d.barang.pabrik ?? po.pabrik;
      r["ITEM : NAME"] = namaAccurate(d.barang.nama, pb.nama);
      r["ITEM : QUANTITY"] = Number(d.qty);
      r["ITEM : UNIT"] = d.satuan;
      r["ITEM : UNIT PRICE"] = Number(d.harga);
      if (persen) r["ITEM : DISCOUNT (%)"] = persen;
      r["ITEM : NOTE"] = [d.diskon && d.diskon.includes("+") ? `disc ${d.diskon}` : "", so.length ? `SO: ${so.join(", ")}` : ""].filter(Boolean).join(" · ");
      if (g.nama) r["ITEM : WAREHOUSE NAME"] = g.nama;
      rows.push(KOLOM_IMPOR_PO.map((k) => r[k] ?? ""));
      // promo "beli 10 bonus 1" (pabrik atau per barang): baris bonus barang yang sama dengan harga 0,
      // hanya kalau qty sudah mencapai syarat promo; harga barang tetap harga normal
      const ab = aturanBonus(pb, hargaKini.get(d.barang.id)?.keterangan);
      const bonus = ab ? Math.floor(Number(d.qty) / ab.beli) * ab.bonus : 0;
      if (bonus > 0) {
        const rb: Record<string, unknown> = {
          "ITEM : CODE": r["ITEM : CODE"], "ITEM : NAME": r["ITEM : NAME"], "ITEM : QUANTITY": bonus, "ITEM : UNIT": d.satuan,
          "ITEM : UNIT PRICE": 0, "ITEM : NOTE": `bonus (promo beli ${ab!.beli} bonus ${ab!.bonus})`,
        };
        if (g.nama) rb["ITEM : WAREHOUSE NAME"] = g.nama;
        rows.push(KOLOM_IMPOR_PO.map((k) => rb[k] ?? ""));
      }
    });
    perDb.set(po.database_accurate, rows);
  }
  const tgl = new Date().toISOString().slice(0, 10);
  // file terpisah per database Accurate, karena diimpor ke data usaha yang berbeda
  for (const [db, rows] of perDb) {
    const ws = XLSX.utils.aoa_to_sheet([[...KOLOM_IMPOR_PO], ...rows]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Template");
    XLSX.writeFile(wb, `PO-${db}-${tgl}.xlsx`);
  }

  cek(await supabase.from("po").update({ status: "diekspor", diekspor_at: new Date().toISOString() }).in("id", poIds));
  return dilewati;
}

/** File impor Barang & Jasa untuk barang dengan kode baru. */
export async function eksporBarangBaru(barangIds?: number[]) {
  const cfg = await pengaturan<{ kolom: Record<string, string>; jenis_default: string }>("ekspor_barang");
  const k = cfg.kolom;
  const [pabrik, barang, harga] = await Promise.all([
    supabase.from("pabrik").select("*"),
    ambilSemua<Barang>((a, z) => {
      let q = supabase.from("barang").select("*").eq("status_accurate", "baru");
      if (barangIds) q = q.in("id", barangIds);
      return q.order("kode_accurate").range(a, z);
    }),
    hargaBerlaku(),
  ]);
  const pMap = new Map((pabrik.data ?? []).map((p: Pabrik) => [p.id, p]));
  const perDb = new Map<string, Record<string, unknown>[]>();
  for (const b of barang) {
    const p = pMap.get(b.pabrik_id)!;
    const h = harga.get(b.id);
    // barang baru diimpor ke setiap database tempat pabriknya dipakai
    for (const db of p.databases) {
      if (!kodeDi(b, db)) continue;
      const rows = perDb.get(db) ?? [];
      rows.push({
        [k.kode]: kodeDi(b, db),
        [k.nama]: namaAccurate(b.nama, p.nama),
        [k.jenis]: cfg.jenis_default,
        [k.satuan]: b.satuan,
        [k.pemasok]: p.kode_pemasok?.[db] ?? "",
        [k.harga]: h ? Math.round(hargaNet(h.harga, h.diskon)) : "",
      });
      perDb.set(db, rows);
    }
  }
  const tgl = new Date().toISOString().slice(0, 10);
  for (const [db, rows] of perDb) unduhXlsx(rows, `BarangBaru-${db}-${tgl}.xlsx`, "Barang");
  return barang.length;
}
