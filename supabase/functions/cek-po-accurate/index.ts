// Membaca PO terakhir satu pemasok di Accurate (hanya baca): untuk peringatan PO dobel dan harga PO terakhir.
// Secret: PELANGI_API_TOKEN, PELANGI_SIGNATURE_SECRET, PERSADA_API_TOKEN, PERSADA_SIGNATURE_SECRET
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const JUMLAH_PO = 12;
class AccurateError extends Error {}

async function panggil(db: string, method: string, url: string): Promise<any> {
  const rahasia = (n: string) => {
    const v = Deno.env.get(`${db.toUpperCase()}_${n}`)?.trim();
    if (!v) throw new AccurateError(`Secret ${db.toUpperCase()}_${n} belum diisi di Supabase`);
    return v;
  };
  const ts = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(rahasia("SIGNATURE_SECRET")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(ts)));
  const headers: Record<string, string> = {
    Authorization: "Bearer " + rahasia("API_TOKEN"), "X-Api-Timestamp": ts,
    "X-Api-Signature": btoa(String.fromCharCode(...sig)), Accept: "application/json",
  };
  let target = url;
  for (let i = 0; i < 3; i++) {
    const res = await fetch(target, { method, headers, redirect: "manual", signal: AbortSignal.timeout(30_000), ...(method === "POST" ? { body: "" } : {}) });
    const loc = res.headers.get("Location");
    if ([301, 302, 307, 308].includes(res.status) && loc) { target = new URL(loc, target).toString(); continue; }
    const text = await res.text();
    if (res.status !== 200) throw new AccurateError(`HTTP ${res.status} dari Accurate: ${text.slice(0, 200)}`);
    const body = JSON.parse(text);
    if (body?.s === false) throw new AccurateError(`Accurate menolak: ${JSON.stringify(body.d).slice(0, 200)}`);
    return body;
  }
  throw new AccurateError("Terlalu banyak redirect dari Accurate");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    if (!(await supa.auth.getUser()).data.user) return json({ error: "Harus login" }, 401);

    const { database, pemasok } = await req.json();
    if (!["pelangi", "persada"].includes(database) || !pemasok) return json({ error: "database dan pemasok wajib diisi" }, 400);
    const tok = await panggil(database, "POST", "https://account.accurate.id/api/api-token.do");
    const du = tok.d?.["data usaha"] ?? tok.d?.database ?? {};
    const host = String(du.host ?? "").replace(/\/$/, "");
    if (!host) throw new AccurateError("Host data usaha tidak ditemukan dari API Token");

    const q = new URLSearchParams({ fields: "id,number,vendor", "filter.vendorNo": pemasok, "sp.sort": "transDate|desc", "sp.pageSize": String(JUMLAH_PO) });
    const daftar = (await panggil(database, "GET", `${host}/accurate/api/purchase-order/list.do?${q}`)).d ?? [];
    const hasil = [];
    for (const p of daftar) {
      const { d } = await panggil(database, "GET", `${host}/accurate/api/purchase-order/detail.do?id=${p.id}`);
      if (d.vendor?.vendorNo !== pemasok) continue; // jaga-jaga kalau filter pemasok diabaikan Accurate
      hasil.push({
        nomor: d.number, tanggal: d.transDate, status: d.statusName, keterangan: d.description ?? "",
        barang: (d.detailItem ?? []).map((x: any) => ({
          kode: String(x.item?.no ?? "").toUpperCase(), qty: Number(x.quantity), satuan: x.itemUnit?.name ?? "",
          harga: Number(x.unitPrice) || 0, diskon: String(x.itemDiscPercent ?? ""),
        })),
      });
      await new Promise((r) => setTimeout(r, 200));
    }
    return json({ po: hasil });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, err instanceof AccurateError ? 502 : 500);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
