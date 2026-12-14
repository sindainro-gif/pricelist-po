import * as XLSX from "xlsx";

/** "10+5+2" -> [10, 5, 2] */
export function parseDiskon(diskon: string): number[] {
  return (diskon || "")
    .split("+")
    .map((s) => parseFloat(s.trim().replace(",", ".").replace("%", "")))
    .filter((n) => !isNaN(n) && n > 0);
}

/** Harga setelah diskon bertingkat, dihitung berurutan. */
export function hargaNet(harga: number, diskon: string): number {
  return parseDiskon(diskon).reduce((h, d) => h * (1 - d / 100), harga || 0);
}

/** Diskon pricelist lalu potongan tambahan pabrik, mis. "15+8" + "9+5" = "15+8+9+5". */
export function gabungDiskon(diskon: string | null | undefined, tambahan: string | null | undefined): string {
  return [normalDiskon(diskon), normalDiskon(tambahan)].filter(Boolean).join("+");
}

/** Qty dibulatkan ke kelipatan terdekat, minimal satu kelipatan (Vindo: 3 -> 10, 14 -> 10, 15 -> 20). */
export function bulatkanKelipatan(qty: number, kelipatan: number | null | undefined): number {
  if (!kelipatan || qty <= 0) return qty;
  return Math.max(kelipatan, Math.round(qty / kelipatan) * kelipatan);
}

/** Bonus gratis untuk qty yang dibeli, mis. beli 20 dengan "10 bonus 1" = 2. */
export function hitungBonus(qty: number, kelipatan: number | null | undefined, bonus: number | null | undefined): number {
  if (!kelipatan || !bonus) return 0;
  return Math.floor(qty / kelipatan) * bonus;
}

/**
 * Promo barang dari keterangan pricelist, mis. "promo 10+1" atau "beli 20 dus free 3 dus" = beli 10 bonus 1.
 * Ini bonus barang (gratis), BUKAN potongan harga: harga beli tetap harga normal.
 */
export function promoBarang(keterangan: string | null | undefined): { beli: number; bonus: number } | null {
  const t = (keterangan ?? "").toLowerCase();
  let m = t.match(/beli\s*(\d+)[^0-9]*?(?:free|gratis|bonus|dapat)\s*(\d+)/);
  if (!m && /promo|bonus|free|gratis|beli/.test(t)) m = t.match(/(\d+)\s*\+\s*(\d+)/);
  if (!m) return null;
  const beli = Number(m[1]), bonus = Number(m[2]);
  return beli > 0 && bonus > 0 ? { beli, bonus } : null;
}

/** Aturan bonus barang: promo pabrik (mis. Vindo beli 10 bonus 1) atau promo per barang dari pricelist. */
export function aturanBonus(pabrik: { kelipatan?: number | null; bonus_per_kelipatan?: number | null } | null | undefined,
  keterangan: string | null | undefined): { beli: number; bonus: number } | null {
  if (pabrik?.kelipatan && pabrik.bonus_per_kelipatan) return { beli: pabrik.kelipatan, bonus: pabrik.bonus_per_kelipatan };
  return promoBarang(keterangan);
}

/** Teks bonus untuk qty tertentu: "+1 bonus", atau berapa coly lagi supaya dapat promo. */
export function infoBonus(qty: number, aturan: { beli: number; bonus: number } | null): { bonus: number; teks: string } | null {
  if (!aturan || !(qty > 0)) return null;
  const bonus = Math.floor(qty / aturan.beli) * aturan.bonus;
  if (bonus > 0) return { bonus, teks: `+${bonus} bonus (promo ${aturan.beli}+${aturan.bonus})` };
  return { bonus: 0, teks: `${aturan.beli - qty} coly lagi untuk promo ${aturan.beli}+${aturan.bonus}` };
}

export function normalDiskon(diskon: unknown): string {
  return parseDiskon(String(diskon ?? "")).join("+");
}

const rp = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });
export const fmtRp = (n: number | null | undefined) => (n == null ? "-" : rp.format(Math.round(n)));
export const fmtQty = (n: number | null | undefined) =>
  n == null ? "-" : new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 }).format(n);

export function fmtTanggal(iso: string | null | undefined): string {
  if (!iso) return "-";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

export const hariIni = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Angka dari sel Excel: menerima number, "1.250.000", "1,250,000.50", "Rp 12.500". */
export function keAngka(v: unknown): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return v;
  let s = String(v).replace(/[^\d.,-]/g, "");
  if (!s) return null;
  const titik = (s.match(/\./g) || []).length;
  const koma = (s.match(/,/g) || []).length;
  if (titik > 0 && koma > 0) {
    // pemisah terakhir dianggap desimal
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (titik > 1 || (titik === 1 && /\.\d{3}$/.test(s))) {
    s = s.replace(/\./g, "");
  } else if (koma > 1 || (koma === 1 && /,\d{3}$/.test(s))) {
    s = s.replace(/,/g, "");
  } else {
    s = s.replace(",", ".");
  }
  const n = parseFloat(s);
  return isNaN(n) ? null : n;
}

/** Tanggal dari sel Excel (serial number, Date, "dd/mm/yyyy", "yyyy-mm-dd") ke ISO. */
export function keTanggal(v: unknown): string | null {
  if (v == null || v === "") return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "number" && v > 0 && v < 100000) {
    // nomor seri tanggal Excel (hari sejak 30/12/1899)
    return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000).toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  return null;
}

/** Baca sheet pertama file Excel/CSV sebagai array of arrays. */
export async function bacaSheet(file: File): Promise<unknown[][]> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array" });
  const ws = wb.Sheets[wb.SheetNames[0]];
  return XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: "", raw: true });
}

export function unduhXlsx(baris: Record<string, unknown>[], namaFile: string, namaSheet = "Data") {
  const ws = XLSX.utils.json_to_sheet(baris);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, namaSheet);
  XLSX.writeFile(wb, namaFile);
}

export async function keBase64(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

export const normalNama = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

export function potong<T>(arr: T[], ukuran: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += ukuran) out.push(arr.slice(i, i + ukuran));
  return out;
}

/** Berapa satuan dasar (Bj/pcs) dalam satu satuan isi, mis. Dz = 12. */
function bjPerSatuan(satuan: string): number | null {
  const s = satuan.trim().toLowerCase().replace(/\.$/, "");
  if (["dz", "lusin", "lsn", "dozen"].includes(s)) return 12;
  if (["gross", "gr", "grs"].includes(s)) return 144;
  if (["bj", "biji", "pcs", "pc", "buah", "bh"].includes(s)) return 1;
  return null;
}

/**
 * Harga per satuan isi dan per Bj dari harga per coly.
 * @param bjPerColy jumlah Bj per coly dari Accurate (ratio2), kalau ada
 */
export function hargaPerSatuan(hargaColy: number, isi: number | null, isiSatuan: string | null, bjPerColy?: number | null) {
  const hasil: { satuan: string; harga: number }[] = [];
  if (!hargaColy) return hasil;
  const sat = (isiSatuan ?? "").trim();
  if (isi && isi > 0 && sat) hasil.push({ satuan: sat, harga: hargaColy / isi });
  const perSat = sat ? bjPerSatuan(sat) : null;
  const bj = bjPerColy && bjPerColy > 0 ? bjPerColy : isi && perSat ? isi * perSat : null;
  // per Bj ditampilkan kalau berbeda dari satuan isi (mis. isi dalam Dz/Set)
  if (bj && perSat !== 1) hasil.push({ satuan: "Bj", harga: hargaColy / bj });
  return hasil;
}

export const fmtHargaSatuan = (x: { satuan: string; harga: number }[]) =>
  x.map((h) => `${h.satuan} ${fmtRp(h.harga)}`).join(" · ");
