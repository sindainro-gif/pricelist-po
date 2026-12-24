// Membaca foto/PDF daftar pesanan (kode, nama, qty coly) dengan Claude untuk dijadikan draft PO.
// Secret yang dibutuhkan: ANTHROPIC_API_KEY
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import Anthropic from "npm:@anthropic-ai/sdk@1.9.0";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SKEMA = {
  type: "object",
  properties: {
    judul: { type: ["string", "null"], description: "Judul/merek di atas tabel, mis. 'Polin', null kalau tidak ada" },
    tujuan: { type: ["string", "null"], description: "Toko/kota tujuan kalau tertulis, null kalau tidak ada" },
    total_tertulis: { type: ["number", "null"], description: "Angka total qty yang TERTULIS di foto (sering di kepala kolom qty), null kalau tidak ada" },
    baris: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kode: { type: ["string", "null"], description: "Kode item persis seperti tertulis, termasuk semua angka nol" },
          nama: { type: "string", description: "Nama item lengkap, baris yang terpotong ke bawah disambung" },
          qty: { type: ["number", "null"], description: "Jumlah yang dipesan, null kalau tidak terbaca" },
          ragu: { type: "boolean", description: "true kalau kode atau qty tidak terbaca jelas" },
        },
        required: ["kode", "nama", "qty", "ragu"],
        additionalProperties: false,
      },
    },
    catatan: { type: "string", description: "Hal yang tidak jelas, string kosong kalau tidak ada" },
  },
  required: ["judul", "tujuan", "total_tertulis", "baris", "catatan"],
  additionalProperties: false,
};

const PROMPT = `Ini foto/screenshot daftar pesanan barang. Salin semua barang yang dipesan.

Aturan:
- Satu baris per barang, urut dari atas ke bawah. Jangan lewatkan baris dan jangan menambah barang yang tidak tertulis.
- Kode disalin persis per karakter (PP00102 berbeda dengan PP0102).
- Nama yang terpotong ke beberapa baris digabung menjadi satu nama.
- Angka total di kepala kolom atau baris total BUKAN barang; isikan ke total_tertulis. Jangan menghitung sendiri.
- Kalau ada beberapa gambar, itu lanjutan daftar yang sama. Baris yang sama persis karena gambarnya tumpang tindih cukup ditulis sekali, dan sebutkan di catatan.
- Kalau kode atau qty tidak terbaca jelas, isi ragu = true. Jangan menebak qty: isi null.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    if (!(await supa.auth.getUser()).data.user) return json({ error: "Harus login" }, 401);

    const { berkas } = await req.json();
    if (!Array.isArray(berkas) || !berkas.length || berkas.length > 6) return json({ error: "Kirim 1 sampai 6 foto" }, 400);
    if (!Deno.env.get("ANTHROPIC_API_KEY")) return json({ error: "API key Anthropic belum diisi (secret ANTHROPIC_API_KEY)." }, 500);
    const blok = [];
    for (const b of berkas) {
      if (b.media_type === "application/pdf") {
        blok.push({ type: "document", source: { type: "base64", media_type: b.media_type, data: b.base64 } });
      } else if (["image/jpeg", "image/png", "image/webp", "image/gif"].includes(b.media_type)) {
        blok.push({ type: "image", source: { type: "base64", media_type: b.media_type, data: b.base64 } });
      } else return json({ error: `Format ${b.media_type} belum didukung` }, 400);
    }

    const client = new Anthropic();
    const stream = client.beta.messages.stream({
      model: "claude-opus-5-5",
      max_tokens: 32000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: { type: "json_schema", schema: SKEMA } },
      messages: [{ role: "user", content: [...blok, { type: "text", text: PROMPT }] }],
    } as any);
    const msg = await stream.finalMessage();
    if (msg.stop_reason === "refusal") return json({ error: "Foto tidak bisa diproses oleh AI" }, 422);
    if (msg.stop_reason === "max_tokens") return json({ error: "Daftar terlalu panjang. Bagi menjadi beberapa foto." }, 422);
    return json(JSON.parse(msg.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("")));
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) return json({ error: "API key Anthropic salah (secret ANTHROPIC_API_KEY)" }, 500);
    if (err instanceof Anthropic.RateLimitError) return json({ error: "Batas pemakaian AI tercapai, coba lagi sebentar" }, 429);
    if (err instanceof Anthropic.APIError) return json({ error: `AI error ${err.status}: ${err.message}` }, 502);
    return json({ error: String(err) }, 500);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
