// Mengambil stok semua barang dari API Accurate Online dan menyimpannya di tabel stok_accurate.
// Secret per database (Supabase > Edge Functions > Secrets):
//   PELANGI_API_TOKEN, PELANGI_SIGNATURE_SECRET, PERSADA_API_TOKEN, PERSADA_SIGNATURE_SECRET
// Satu panggilan memproses sebanyak mungkin halaman dalam ~100 detik, lalu mengembalikan
// `lanjut_dari` supaya browser memanggil lagi sampai selesai (batas waktu fungsi 150 detik).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const DATABASES = ["pelangi", "persada"];
const ACCOUNT_URL = "https://account.accurate.id";
const JEDA_MS = 400; // jarak antar request supaya tidak membebani Accurate
const BATAS_WAKTU_MS = 100_000;

class AccurateError extends Error {}

function secret(db: string, nama: string): string {
  const v = Deno.env.get(`${db.toUpperCase()}_${nama}`);
  if (!v?.trim()) throw new AccurateError(`Secret ${db.toUpperCase()}_${nama} belum diisi di Supabase`);
  return v.trim();
}

async function headers(db: string): Promise<Record<string, string>> {
  const ts = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret(db, "SIGNATURE_SECRET")),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(ts)));
  return {
    Authorization: "Bearer " + secret(db, "API_TOKEN"),
    "X-Api-Timestamp": ts,
    "X-Api-Signature": btoa(String.fromCharCode(...sig)),
    Accept: "application/json",
  };
}

async function panggil(db: string, method: "GET" | "POST", url: string): Promise<any> {
  let target = url;
  for (let i = 0; i < 3; i++) {
    const h = await headers(db);
    const init: RequestInit = { method, headers: h, redirect: "manual", signal: AbortSignal.timeout(40_000) };
    if (method === "POST") { h["Content-Type"] = "application/x-www-form-urlencoded"; init.body = ""; }
    const res = await fetch(target, init);
    const loc = res.headers.get("Location");
    if ([301, 302, 307, 308].includes(res.status) && loc) { target = new URL(loc, target).toString(); continue; }
    const text = await res.text();
    let body: any = text;
    try { body = JSON.parse(text); } catch { /* bukan JSON */ }
    if (res.status === 429) throw new AccurateError("Accurate membatasi jumlah request (429). Coba lagi beberapa menit lagi.");
    if (res.status !== 200) throw new AccurateError(`HTTP ${res.status} dari Accurate: ${String(text).slice(0, 200)}`);
    if (body?.s === false) throw new AccurateError(`Accurate menolak: ${JSON.stringify(body.d).slice(0, 200)}`);
    return body;
  }
  throw new AccurateError("Terlalu banyak redirect dari Accurate");
}

const tidur = (ms: number) => new Promise((r) => setTimeout(r, ms));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const mulaiProses = Date.now();
  try {
    const { database, halaman = 1, mulai } = await req.json();
    if (!DATABASES.includes(database)) return json({ error: "database harus pelangi atau persada" }, 400);

    // host data usaha untuk token ini
    const tok = await panggil(database, "POST", `${ACCOUNT_URL}/api/api-token.do`);
    const du = tok.d?.["data usaha"] ?? tok.d?.database ?? {};
    const host = String(du.host ?? "").replace(/\/$/, "");
    if (!host) throw new AccurateError("Host data usaha tidak ditemukan dari API Token");

    const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const waktuSync = mulai ?? new Date().toISOString(); // sama untuk semua halaman satu kali sync
    let hal = Number(halaman);
    let jumlahHalaman = hal;
    let tersimpan = 0;

    while (hal <= jumlahHalaman) {
      const q = new URLSearchParams({
        fields: "no,name,availableToSell,ratio2,unit1,unit2,suspended,unitPrice,unit2Price,onOrder",
        "sp.page": String(hal),
        "sp.pageSize": "100",
      });
      const body = await panggil(database, "GET", `${host}/accurate/api/item/list.do?${q}`);
      jumlahHalaman = Number(body.sp?.pageCount ?? hal);
      const rows = (body.d ?? []).filter((x: any) => x.no).map((x: any) => ({
        database_accurate: database,
        kode: String(x.no).trim().toUpperCase(),
        nama: x.name ?? null,
        tersedia: Number(x.availableToSell) || 0,
        rasio: Number(x.ratio2) || null,
        satuan_dasar: x.unit1?.name ?? null,
        satuan_besar: x.unit2?.name ?? null,
        nonaktif: x.suspended === true,
        dipesan: Number(x.onOrder) || 0, // di PO yang belum diterima, satuan dasar
        // harga jual default per coly: harga satuan #2, atau harga satuan dasar x rasio
        harga_jual: Number(x.unit2Price) > 0 ? Number(x.unit2Price)
          : Number(x.unitPrice) > 0 ? Number(x.unitPrice) * (Number(x.ratio2) || 1) : null,
        diambil_at: waktuSync,
      }));
      if (rows.length) {
        const { error } = await supa.from("stok_accurate").upsert(rows, { onConflict: "database_accurate,kode" });
        if (error) throw new Error(error.message);
        tersimpan += rows.length;
      }
      hal++;
      if (hal <= jumlahHalaman && Date.now() - mulaiProses > BATAS_WAKTU_MS) {
        return json({ selesai: false, lanjut_dari: hal, mulai: waktuSync, jumlah_halaman: jumlahHalaman, tersimpan });
      }
      await tidur(JEDA_MS);
    }

    // barang yang sudah tidak ada di Accurate dihapus dari tabel stok
    await supa.from("stok_accurate").delete().eq("database_accurate", database).lt("diambil_at", waktuSync);
    // kode yang sama bisa berarti barang lain di database lain: perbarui kode per database dari nama barang
    const { data: kodeDiperbaiki } = await supa.rpc("sinkron_kode_db");
    return json({ selesai: true, jumlah_halaman: jumlahHalaman, tersimpan, kode_diperbaiki: kodeDiperbaiki ?? 0, data_usaha: du.alias ?? null });
  } catch (err) {
    const pesan = err instanceof Error ? err.message : String(err);
    return json({ error: pesan }, err instanceof AccurateError ? 502 : 500);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
