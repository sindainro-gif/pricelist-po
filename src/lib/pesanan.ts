/** Mencocokkan daftar pesanan dari foto dengan master barang, dan mencari PO yang sama. */
import { kodeDi, type Barang, type Pabrik } from "./supabase";
import type { Stok } from "./stok";

export interface BarisFoto { kode: string | null; nama: string; qty: number | null; ragu: boolean }

/** Nama tanpa merek, tanda baca, dan spasi: "Rantang Polin - RS 16 Polin" -> "rantangrs16". */
export function kunciBarang(nama: string, merek: string[]): string {
  let s = ` ${nama.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  for (const m of merek) {
    const k = m.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (k) s = s.split(` ${k} `).join(" ");
  }
  return s.replace(/ /g, "");
}

/** Kemiripan dua kunci nama (0-1) dari pasangan huruf yang sama (koefisien Dice). */
export function kemiripan(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const n = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) { const g = a.slice(i, i + 2); n.set(g, (n.get(g) ?? 0) + 1); }
  let sama = 0;
  for (let i = 0; i < b.length - 1; i++) { const g = b.slice(i, i + 2); const x = n.get(g) ?? 0; if (x > 0) { sama++; n.set(g, x - 1); } }
  return (2 * sama) / (a.length + b.length - 2);
}

export interface HasilCocok {
  barang: Barang | null;
  /** cara barang ini ditemukan */
  cara: "kode" | "nama" | "periksa" | "tidak ada";
  /** barang aktif lain yang namanya paling mirip, hanya sebagai usulan untuk dipilih orang */
  usulan: Barang | null;
}

/** Status barang di Accurate: null = bisa dipesan. */
export function masalahDi(b: Barang, db: string, stok: Map<string, Stok>): "non-aktif" | "tidak ada" | null {
  if (b.status_accurate === "baru") return null;
  const k = kodeDi(b, db);
  const s = k ? stok.get(`${db}|${k}`) : undefined;
  if (!s) return "tidak ada";
  return s.nonaktif ? "non-aktif" : null;
}

/**
 * Kode saja tidak dipercaya: daftar dari cabang lain kadang memakai kode yang di Accurate kita barang lain.
 * Kode dan nama harus sejalan; kalau tidak, nama yang persis sama menang; sisanya diperiksa orang.
 */
export function cocokkan(r: BarisFoto, barang: Barang[], peta: Map<string, number>, merek: string[], db: string, stok: Map<string, Stok>): HasilCocok {
  const kunci = kunciBarang(r.nama, merek);
  const nilai = barang.map((b) => ({ b, n: kemiripan(kunci, kunciBarang(b.nama, merek)), ok: !masalahDi(b, db, stok) }))
    .sort((x, y) => y.n - x.n || Number(y.ok) - Number(x.ok));
  const usulanSelain = (id?: number) => { const x = nilai.find((v) => v.ok && v.b.id !== id); return x && x.n >= 0.5 ? x.b : null; };
  const idKode = r.kode ? peta.get(r.kode.trim().toUpperCase()) : undefined;
  const lewatKode = nilai.find((v) => v.b.id === idKode);
  if (lewatKode && lewatKode.n >= 0.7) {
    return { barang: lewatKode.b, cara: "kode", usulan: lewatKode.ok ? null : usulanSelain(lewatKode.b.id) };
  }
  const persis = nilai.filter((v) => v.n === 1);
  if (persis.length) return { barang: persis[0].b, cara: "nama", usulan: persis[0].ok ? null : usulanSelain(persis[0].b.id) };
  if (lewatKode) return { barang: lewatKode.b, cara: "periksa", usulan: usulanSelain(lewatKode.b.id) };
  return { barang: null, cara: "tidak ada", usulan: usulanSelain() };
}

/** Pabrik dari daftar: judul foto dulu, lalu pabrik yang barangnya paling banyak cocok lewat kode atau merek di akhir nama. */
export function tebakPabrikFoto(judul: string | null, baris: BarisFoto[], pabrik: Pabrik[], pabrikDariKode: (kode: string) => number | undefined): Pabrik | undefined {
  const bersih = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const nama = (p: Pabrik) => [p.nama, ...(p.alias ?? [])].map(bersih).filter(Boolean);
  const j = bersih(judul ?? "");
  const dariJudul = j && pabrik.find((p) => nama(p).includes(j));
  if (dariJudul) return dariJudul;
  const suara = new Map<number, number>();
  for (const r of baris) {
    const n = bersih(r.nama);
    const id = pabrik.find((p) => nama(p).some((m) => n.endsWith(` ${m}`)))?.id ?? (r.kode ? pabrikDariKode(r.kode.trim().toUpperCase()) : undefined);
    if (id) suara.set(id, (suara.get(id) ?? 0) + 1);
  }
  const top = [...suara.entries()].sort((a, b) => b[1] - a[1])[0];
  return top && pabrik.find((p) => p.id === top[0]);
}

/** Bagian daftar yang sama (kode dan qty sama) antara dua pesanan, 0-1. */
export function kesamaan(a: Map<string, number>, b: Map<string, number>): number {
  if (!a.size || !b.size) return 0;
  let sama = 0;
  for (const [k, q] of a) if (b.get(k) === q) sama++;
  return sama / Math.max(a.size, b.size);
}
