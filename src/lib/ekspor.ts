import { ambilSemua, cek, hargaBerlaku, supabase, type Barang, type Pabrik } from "./supabase";
import { fmtTanggal, hargaNet, unduhXlsx } from "./util";

async function pengaturan<T>(kunci: string): Promise<T> {
  const { data } = await supabase.from("pengaturan").select("nilai").eq("kunci", kunci).single();
  return data?.nilai as T;
}

/** Nama barang di Accurate diakhiri nama merek/pabrik, contoh "Amora Basket Yoyo". */
export function namaAccurate(nama: string, pabrik: string): string {
  return nama.toLowerCase().endsWith(pabrik.toLowerCase()) ? nama : `${nama} ${pabrik}`;
}

export interface MasalahEkspor { kosongKode: string[]; barangBaru: Barang[]; tanpaPemasok: string[] }

/** Periksa PO sebelum ekspor: semua barang harus punya kode, pabrik harus punya kode pemasok. */
export async function periksaPO(poIds: number[]): Promise<MasalahEkspor> {
  const pos = cek(await supabase.from("po").select("nomor, database_accurate, pabrik(nama, kode_pemasok), po_detail(barang(*))").in("id", poIds)) as any[];
  const kosongKode: string[] = [];
  const baru = new Map<number, Barang>();
  const tanpaPemasok: string[] = [];
  for (const po of pos) {
    if (!po.pabrik.kode_pemasok?.[po.database_accurate]) tanpaPemasok.push(`${po.pabrik.nama} (${po.database_accurate})`);
    for (const d of po.po_detail) {
      if (!d.barang.kode_accurate) kosongKode.push(`${po.nomor}: ${d.barang.nama}`);
      else if (d.barang.status_accurate === "baru") baru.set(d.barang.id, d.barang);
    }
  }
  return { kosongKode, barangBaru: [...baru.values()], tanpaPemasok: [...new Set(tanpaPemasok)] };
}

/** File impor Pesanan Pembelian untuk Accurate. Satu baris per barang. */
export async function eksporPO(poIds: number[]) {
  const cfg = await pengaturan<{ kolom: Record<string, string> }>("ekspor_po");
  const k = cfg.kolom;
  const pos = cek(await supabase.from("po")
    .select("id, nomor, tanggal, catatan, database_accurate, pabrik(nama, kode_pemasok), po_detail(qty, satuan, harga, diskon, barang(kode_accurate, nama), po_sumber(so_nomor))")
    .in("id", poIds).order("nomor")) as any[];

  const perDb = new Map<string, Record<string, unknown>[]>();
  for (const po of pos) {
    const rows = perDb.get(po.database_accurate) ?? [];
    for (const d of po.po_detail) {
      const so = [...new Set((d.po_sumber as { so_nomor: string }[]).map((s) => s.so_nomor))];
      rows.push({
        [k.nomor]: po.nomor,
        [k.tanggal]: fmtTanggal(po.tanggal),
        [k.pemasok]: po.pabrik.kode_pemasok?.[po.database_accurate] ?? "",
        [k.kode]: d.barang.kode_accurate,
        [k.nama]: namaAccurate(d.barang.nama, po.pabrik.nama),
        [k.qty]: Number(d.qty),
        [k.satuan]: d.satuan,
        [k.harga]: Number(d.harga),
        [k.diskon]: d.diskon,
        [k.keterangan]: so.length ? `SO: ${so.join(", ")}` : po.catatan ?? "",
      });
    }
    perDb.set(po.database_accurate, rows);
  }
  const tgl = new Date().toISOString().slice(0, 10);
  // file terpisah per database Accurate, karena diimpor ke data usaha yang berbeda
  for (const [db, rows] of perDb) unduhXlsx(rows, `PO-${db}-${tgl}.xlsx`, "Pesanan Pembelian");

  cek(await supabase.from("po").update({ status: "diekspor", diekspor_at: new Date().toISOString() }).in("id", poIds));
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
      const rows = perDb.get(db) ?? [];
      rows.push({
        [k.kode]: b.kode_accurate,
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
