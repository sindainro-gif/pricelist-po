// Membaca pricelist pabrik (PDF, foto, atau teks chat) dengan Claude dan mengembalikan baris barang.
// Secret yang dibutuhkan: ANTHROPIC_API_KEY (supabase secrets set ANTHROPIC_API_KEY=...)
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
    berlaku_dari: {
      type: ["string", "null"],
      description: "Tanggal berlaku pricelist (YYYY-MM-DD) kalau tertulis, selain itu null",
    },
    baris: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kode_pabrik: { type: ["string", "null"], description: "Kode/artikel barang dari pabrik, null kalau tidak ada" },
          nama: { type: "string", description: "Nama barang persis seperti tertulis" },
          isi_per_coly: { type: ["number", "null"], description: "Jumlah isi per coly/dus/karton sebagai angka" },
          isi_satuan: { type: ["string", "null"], description: "Satuan isi, misal pcs, lusin, set" },
          harga: { type: "number", description: "Harga per coly dalam rupiah, angka saja tanpa titik ribuan" },
          harga_per: { type: "string", enum: ["coly", "isi"], description: "Harga tertulis per coly atau per isi (pcs/lusin)" },
          diskon: { type: "string", description: "Diskon bertingkat seperti '10+5+2', string kosong kalau tidak ada" },
          keterangan: { type: "string", description: "Promo atau catatan khusus barang ini, mis. 'beli 20 dus free 3 dus'. String kosong kalau tidak ada" },
        },
        required: ["kode_pabrik", "nama", "isi_per_coly", "isi_satuan", "harga", "harga_per", "diskon", "keterangan"],
        additionalProperties: false,
      },
    },
    catatan: { type: "string", description: "Hal yang meragukan atau tidak terbaca, string kosong kalau tidak ada" },
  },
  required: ["berlaku_dari", "baris", "catatan"],
  additionalProperties: false,
};

const PROMPT = `Ini adalah pricelist dari pabrik {PABRIK}. Ambil semua barang di dalamnya.

Aturan:
- Satu baris per barang. Jangan lewatkan barang, jangan menebak barang yang tidak ada.
- Harga dalam rupiah sebagai angka (contoh "Rp 1.250.000" menjadi 1250000).
- Kalau diskon berlaku untuk seluruh pricelist (misal tertulis di atas/bawah tabel), isikan ke setiap baris.
- Diskon bertingkat ditulis dengan tanda +, contoh "10+5+2".
- Promo atau catatan yang berlaku untuk barang tertentu (beli X dus free Y dus, bundling, packing khusus) masuk ke "keterangan" setiap barang yang terkena, dengan kalimat singkat. Promo untuk satu seri/grup (mis. "Monza/Genoa beli 20 dus free 3 dus") diisikan ke semua barang seri itu. Promo yang berlaku untuk semua barang cukup ditulis di catatan, bukan di keterangan.
- Kalau ada kolom harga lama dan harga baru, SELALU pakai harga baru. Harga lama bukan acuan: jangan dipakai dan jangan ditulis di keterangan.
- Kalau harga baru kosong, "KOSONG", atau "-", isi harga 0 (jangan pakai harga lama); barang itu akan dilewati.
- Kalau harga tertulis per pcs sedangkan isi per coly dalam lusin, ubah ke harga per lusin (harga pcs × 12) dan isi harga_per "isi".
- Kalau ada angka yang tidak terbaca jelas, tetap isi tebakan terbaik dan sebutkan di catatan.`;

const PROMPT_CHAT = `Di atas adalah pesan chat dari pabrik {PABRIK} tentang harga (perubahan harga, harga baru, promo, atau diskon).

Aturan tambahan untuk chat (mengalahkan aturan "ambil semua barang" di atas):
- Ambil HANYA barang yang harganya disebut atau berubah menurut pesan. Barang yang tidak disinggung jangan dimasukkan.
- Kalau pesan menyebut perubahan untuk banyak barang sekaligus (mis. "semua naik 5%", "seri Monza naik 2rb/lusin"), hitung harga baru tiap barang yang terkena dari DAFTAR HARGA SEKARANG, dan masukkan semua barang itu.
- Cocokkan barang dengan DAFTAR HARGA SEKARANG lewat kode atau nama; pakai kode_pabrik, nama, dan isi per coly dari daftar itu.
- Harga di DAFTAR HARGA SEKARANG adalah harga per coly. Kalau pesan menyebut harga per lusin/pcs/set, isi harga_per "isi" dan isi_per_coly dari daftar (harga pcs ubah dulu ke per lusin kalau isi dalam lusin).
- Harga di chat umumnya PER LUSIN. Kalau satuan tidak disebut, anggap per lusin (kecuali jelas per coly/dus/karton atau per pcs).
- Hasil harga_per "isi" berarti harga per satuan isi barang itu: kalau isi per coly dalam lusin, harga = harga per lusin; kalau isi dalam pcs, harga = harga per lusin ÷ 12; kalau isi dalam set, pakai harga per set.
- Singkatan "rb"/"k" berarti ribu (38rb = 38000, 38k = 38000); "/lsn", "/dz", "/lusin" berarti per lusin.
- Kalau diskon di daftar ada dan pesan tidak mengubahnya, isi diskon yang sama seperti di daftar.
- Tulis di catatan hal yang tidak jelas, mis. barang yang disebut tapi tidak ada di daftar.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    const { file_base64, media_type, pabrik, halaman, total_halaman, daftar_harga, aturan_pabrik } = await req.json();
    if (!file_base64 || !media_type) {
      return json({ error: "file_base64 dan media_type wajib diisi" }, 400);
    }

    const isPdf = media_type === "application/pdf";
    const isImage = ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(media_type);
    const isChat = media_type === "text/plain";
    if (!isPdf && !isImage && !isChat) return json({ error: `Format ${media_type} belum didukung` }, 400);

    if (!Deno.env.get("ANTHROPIC_API_KEY")) {
      return json({ error: "API key Anthropic belum diisi. Tambahkan secret ANTHROPIC_API_KEY di Supabase (Edge Functions > Secrets)." }, 500);
    }
    const client = new Anthropic(); // membaca ANTHROPIC_API_KEY dari secret
    const teksChat = isChat ? new TextDecoder().decode(Uint8Array.from(atob(file_base64), (c) => c.charCodeAt(0))) : "";
    const fileBlock = isChat
      ? { type: "text" as const, text: `<pesan_chat>\n${teksChat}\n</pesan_chat>\n\n<daftar_harga_sekarang>\n${daftar_harga || "(kosong)"}\n</daftar_harga_sekarang>` }
      : isPdf
      ? { type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data: file_base64 } }
      : { type: "image" as const, source: { type: "base64" as const, media_type, data: file_base64 } };

    const stream = client.beta.messages.stream({
      model: "claude-opus-5-5",
      max_tokens: 64000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: "low",
        format: { type: "json_schema", schema: SKEMA },
      },
      messages: [{
        role: "user",
        content: [fileBlock, { type: "text", text: PROMPT.replace("{PABRIK}", pabrik || "ini") +
          (isChat ? "\n\n" + PROMPT_CHAT.replace("{PABRIK}", pabrik || "ini") : "") +
          (aturan_pabrik ? `\n\nATURAN KHUSUS PABRIK INI (dari catatan pabrik, ikuti):\n${aturan_pabrik}` : "") + (halaman
          ? `\n\nPENTING: dokumen ini ${total_halaman} halaman dan dibaca per halaman. Ambil HANYA barang yang tercantum di halaman ${halaman}. ` +
            `Promo, diskon, dan tanggal berlaku boleh diambil dari halaman mana pun. Kalau halaman ${halaman} tidak berisi barang, kembalikan baris kosong.`
          : "") }],
      }],
    } as any);
    const msg = await stream.finalMessage();

    if (msg.stop_reason === "refusal") return json({ error: "Dokumen tidak bisa diproses oleh AI" }, 422);
    if (msg.stop_reason === "max_tokens") {
      return json({ error: "Pricelist terlalu panjang untuk sekali baca. Pecah file menjadi beberapa bagian." }, 422);
    }
    const text = msg.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
    return json(JSON.parse(text));
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) {
      return json({ error: "API key Anthropic belum diisi atau salah (secret ANTHROPIC_API_KEY)" }, 500);
    }
    if (err instanceof Anthropic.RateLimitError) return json({ error: "Batas pemakaian AI tercapai, coba lagi sebentar" }, 429);
    if (err instanceof Anthropic.APIError) return json({ error: `AI error ${err.status}: ${err.message}` }, 502);
    return json({ error: String(err) }, 500);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
