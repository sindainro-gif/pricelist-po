// Mencocokkan barang di pricelist dengan master barang (dari Accurate) memakai Claude.
// Secret yang dibutuhkan: ANTHROPIC_API_KEY
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import Anthropic from "npm:@anthropic-ai/sdk@1.9.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SKEMA = {
  type: "object",
  properties: {
    cocok: {
      type: "array",
      items: {
        type: "object",
        properties: {
          i: { type: "integer", description: "Nomor baris pricelist" },
          barang_id: { type: ["integer", "null"], description: "id master barang yang sama, null kalau tidak ada yang cocok" },
          yakin: { type: "string", enum: ["tinggi", "sedang", "rendah"] },
          alasan: { type: "string", description: "Alasan singkat, maksimal 12 kata" },
        },
        required: ["i", "barang_id", "yakin", "alasan"],
        additionalProperties: false,
      },
    },
  },
  required: ["cocok"],
  additionalProperties: false,
};

const PROMPT = `Kamu mencocokkan barang di pricelist pabrik {PABRIK} dengan master barang di sistem akuntansi (Accurate).
Nama di pricelist sering disingkat atau tanpa jenis barang, misalnya "GENOA 10 LTR" = "Ice Bucket Genoa 10 L".

Aturan:
- Satu hasil untuk setiap baris pricelist, pakai nomor baris (i) yang sama.
- Cocok hanya kalau model/seri DAN ukuran/varian sama (10 L ≠ 15 L, S ≠ M, warna/tipe berbeda = beda barang).
- Isi per coly yang sama menguatkan kecocokan; yang berbeda jauh melemahkan.
- Satu master barang sebaiknya hanya dipakai untuk satu baris.
- Kalau ragu atau tidak ada yang cocok, isi barang_id null. Lebih baik null daripada salah.
- yakin "tinggi" hanya kalau model, ukuran, dan isi jelas sama.

BARIS PRICELIST (i | kode | nama | isi per coly):
{BARIS}

MASTER BARANG (id | kode Accurate | nama | isi per coly):
{KANDIDAT}`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { pabrik, baris, kandidat } = await req.json();
    if (!Array.isArray(baris) || !Array.isArray(kandidat)) return json({ error: "baris dan kandidat wajib diisi" }, 400);
    if (!baris.length || !kandidat.length) return json({ cocok: [] });
    if (!Deno.env.get("ANTHROPIC_API_KEY")) {
      return json({ error: "API key Anthropic belum diisi (secret ANTHROPIC_API_KEY di Supabase)." }, 500);
    }

    const isi = (x: any) => (x.isi_per_coly ? `${x.isi_per_coly} ${x.isi_satuan ?? ""}`.trim() : "-");
    const teksBaris = baris.map((b: any) => `${b.i} | ${b.kode || "-"} | ${b.nama} | ${isi(b)}`).join("\n");
    const teksKandidat = kandidat.map((k: any) => `${k.id} | ${k.kode_accurate || "-"} | ${k.nama} | ${isi(k)}`).join("\n");

    const client = new Anthropic();
    const stream = client.beta.messages.stream({
      model: "claude-opus-5-5",
      max_tokens: 32000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: { type: "json_schema", schema: SKEMA } },
      messages: [{
        role: "user",
        content: PROMPT.replace("{PABRIK}", pabrik || "ini").replace("{BARIS}", teksBaris).replace("{KANDIDAT}", teksKandidat),
      }],
    } as any);
    const msg = await stream.finalMessage();

    if (msg.stop_reason === "refusal") return json({ error: "Permintaan tidak bisa diproses oleh AI" }, 422);
    if (msg.stop_reason === "max_tokens") return json({ error: "Terlalu banyak barang sekaligus. Coba lagi dengan baris lebih sedikit." }, 422);
    const text = msg.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("");

    // hanya id yang memang ada di kandidat
    const idValid = new Set(kandidat.map((k: any) => k.id));
    const hasil = JSON.parse(text).cocok.map((c: any) => (c.barang_id != null && !idValid.has(c.barang_id) ? { ...c, barang_id: null } : c));
    return json({ cocok: hasil });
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
