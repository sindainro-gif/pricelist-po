import { createClient } from "@supabase/supabase-js";

// URL dan publishable key aman untuk browser; data dilindungi login + RLS.
// Nilai cadangan dipakai kalau variabel env tidak ikut saat build (mis. di Netlify).
const URL_DEFAULT = "https://wdjqwzxqhnhwqnicypja.supabase.co";
const KEY_DEFAULT = "sb_publishable_tnrAz35VuPuUmRYUKOfmow_cJxnA18p";

export const supabase = createClient(
  (import.meta.env.VITE_SUPABASE_URL as string) || URL_DEFAULT,
  (import.meta.env.VITE_SUPABASE_KEY as string) || KEY_DEFAULT,
);

export type DB = "pelangi" | "persada";
export const DATABASES: DB[] = ["pelangi", "persada"];

export interface Pabrik {
  id: number;
  nama: string;
  /** database Accurate tempat pabrik ini dipakai */
  databases: DB[];
  /** nama lain pabrik ini di Accurate, mis. "PT. Plasindo Prima" untuk Yoyo */
  alias: string[];
  /** database tempat PO pabrik ini selalu dibuat (mis. Biggy selalu lewat pelangi); null = sama dengan database SO */
  diskon_tambahan: string;
  kelipatan: number | null;
  bonus_per_kelipatan: number | null;
  database_pembelian: DB | null;
  prefix_kode: string;
  /** kode pemasok per database, mis. { pelangi: "V.001", persada: "S.010" } */
  kode_pemasok: Partial<Record<DB, string>>;
  termin: string | null;
  ppn: boolean;
  catatan: string | null;
}

export interface Barang {
  id: number;
  pabrik_id: number;
  kode_pabrik: string | null;
  nama: string;
  satuan: string;
  isi_per_coly: number | null;
  isi_satuan: string | null;
  kode_accurate: string | null;
  /** kode per database bila berbeda dari kode_accurate; null = barang ini tidak ada di database itu */
  kode_db?: Partial<Record<DB, string | null>>;
  status_accurate: "belum" | "baru" | "ada";
  aktif: boolean;
}

/** Kode barang di database Accurate tertentu (kode yang sama bisa berarti barang lain di pelangi dan persada). */
export function kodeDi(b: Pick<Barang, "kode_accurate" | "kode_db"> | null | undefined, db: string): string | null {
  if (!b) return null;
  const k = b.kode_db as Record<string, string | null> | undefined;
  return k && db in k ? k[db] : b.kode_accurate;
}

/** Peta kode Accurate di satu database -> id barang master (termasuk kode kembar yang cocok lewat nama). */
export async function petaKode(db: string): Promise<Map<string, number>> {
  const rows = await ambilSemua<{ kode: string; barang_id: number }>((a, z) =>
    supabase.from("kode_barang_db").select("kode, barang_id").eq("database_accurate", db).range(a, z));
  return new Map(rows.map((r) => [r.kode, r.barang_id]));
}

export interface Pricelist {
  id: number;
  pabrik_id: number;
  nama: string;
  berlaku_dari: string;
  sumber: string;
  file_path: string | null;
  catatan: string | null;
  created_at: string;
}

export interface HargaBerlaku {
  barang_id: number;
  harga: number;
  diskon: string;
  /** promo / catatan barang di pricelist yang berlaku */
  keterangan: string;
  pricelist_id: number;
  berlaku_dari: string;
}

export interface PO {
  id: number;
  pabrik_id: number;
  nomor: string;
  tanggal: string;
  database_accurate: DB;
  status: "draft" | "final" | "diekspor";
  sumber: "manual" | "otomatis";
  catatan: string | null;
  diekspor_at: string | null;
  created_at: string;
}

export interface PODetail {
  id?: number;
  po_id?: number;
  barang_id: number;
  qty: number;
  satuan: string;
  harga: number;
  diskon: string;
  harga_pricelist: number | null;
}

export interface POSumber {
  id?: number;
  po_detail_id?: number;
  so_nomor: string;
  pelanggan: string | null;
  qty: number;
}

/** Throws on Supabase error so callers can use try/catch. */
export function cek<T>(res: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (res.error) throw new Error(res.error.message);
  return res.data as NonNullable<T>;
}

/** Fetch every row of a query in pages of 1000 (PostgREST default limit). */
export async function ambilSemua<T>(
  buat: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const hasil: T[] = [];
  for (let from = 0; ; from += 1000) {
    const res = await buat(from, from + 999);
    if (res.error) throw new Error(res.error.message);
    const data = res.data ?? [];
    hasil.push(...data);
    if (data.length < 1000) return hasil;
  }
}

export async function hargaBerlaku(tanggal?: string): Promise<Map<number, HargaBerlaku>> {
  const rows = await ambilSemua<HargaBerlaku>((a, b) =>
    supabase.rpc("harga_berlaku", tanggal ? { p_tanggal: tanggal } : {}).range(a, b),
  );
  return new Map(rows.map((r) => [r.barang_id, r]));
}
