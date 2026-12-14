import { ambilSemua, supabase, type DB } from "./supabase";

export interface Stok {
  database_accurate: DB;
  kode: string;
  nama: string | null;
  tersedia: number;
  rasio: number | null;
  satuan_dasar: string | null;
  satuan_besar: string | null;
  /** barang non-aktif (suspended) di Accurate: tidak bisa dipakai di PO */
  nonaktif: boolean;
  /** harga jual default di Accurate per satuan besar (Coly) */
  harga_jual: number | null;
  /** qty di PO Accurate yang belum diterima (satuan dasar) */
  dipesan: number;
  diambil_at: string;
}

/** Stok bisa dijual dalam satuan besar (Coly). Tanpa rasio, pakai satuan dasar apa adanya. */
export const stokColy = (s: Stok | undefined) => (s ? (s.rasio ? s.tersedia / s.rasio : s.tersedia) : null);

/** Qty yang sedang dipesan (PO Accurate belum diterima) dalam coly. */
export const dipesanColy = (s: Stok | undefined) => (s ? (s.rasio ? s.dipesan / s.rasio : s.dipesan) : 0);

/** Stok tersimpan, dengan kunci "database|KODE". */
export async function bacaStok(db?: DB): Promise<Map<string, Stok>> {
  const rows = await ambilSemua<Stok>((a, z) => {
    let q = supabase.from("stok_accurate").select("database_accurate, kode, nama, tersedia, rasio, satuan_dasar, satuan_besar, nonaktif, harga_jual, dipesan, diambil_at");
    if (db) q = q.eq("database_accurate", db);
    return q.range(a, z);
  });
  return new Map(rows.map((r) => [`${r.database_accurate}|${r.kode}`, { ...r, tersedia: Number(r.tersedia), rasio: r.rasio == null ? null : Number(r.rasio), harga_jual: r.harga_jual == null ? null : Number(r.harga_jual), dipesan: Number(r.dipesan ?? 0) }]));
}

/** Waktu ambil stok terakhir per database. */
export async function waktuStok(): Promise<Partial<Record<DB, { waktu: string; jumlah: number }>>> {
  const hasil: Partial<Record<DB, { waktu: string; jumlah: number }>> = {};
  for (const db of ["pelangi", "persada"] as DB[]) {
    const { data, count } = await supabase.from("stok_accurate").select("diambil_at", { count: "exact" })
      .eq("database_accurate", db).order("diambil_at", { ascending: false }).limit(1);
    if (data?.[0]) hasil[db] = { waktu: data[0].diambil_at, jumlah: count ?? 0 };
  }
  return hasil;
}

/** Ambil stok semua barang satu database dari Accurate lewat fungsi server (dipanggil berulang sampai selesai). */
export async function ambilStokAccurate(db: DB, progres: (teks: string) => void): Promise<number> {
  let halaman = 1;
  let mulai: string | undefined;
  for (;;) {
    const { data, error } = await supabase.functions.invoke("stok-accurate", { body: { database: db, halaman, mulai } });
    if (error) {
      let pesan = error.message;
      try { pesan = (await (error as any).context.json()).error ?? pesan; } catch { /* biarkan */ }
      throw new Error(pesan);
    }
    if (data.selesai) return data.tersimpan;
    progres(`Mengambil stok ${db}… halaman ${data.lanjut_dari - 1} dari ${data.jumlah_halaman}`);
    halaman = data.lanjut_dari;
    mulai = data.mulai;
  }
}
