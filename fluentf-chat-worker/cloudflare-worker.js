// Proxy Chat AI fluentf.cv — Cloudflare Worker (single file, siap paste).
// API key TIDAK ditulis di sini: simpan sebagai secret SUBQ_API_KEY
// di Settings > Variables and Secrets pada dashboard Cloudflare.

const ALLOWED_ORIGINS = new Set([
  "https://fluentf.cv",
  "https://www.fluentf.cv",
  "https://madinzgod.github.io",
]);
const MODELS = ["subq-savant-1.5", "subq-savant-latest"];
const API_URL = "https://api.subq.ai/v1/chat/completions";

const RATE_LIMIT = 20; // chat per menit per IP
const MAX_MESSAGES = 20;
const MAX_CHARS = 4000; // per pesan teks
const MAX_PARTS = 8; // lampiran+teks per pesan
const MAX_BODY_BYTES = 15 * 1024 * 1024; // total payload (termasuk base64)
const MAX_PART_CHARS = 12 * 1024 * 1024; // satu lampiran base64

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const headers = {
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
  };
  if (ALLOWED_ORIGINS.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Vary"] = "Origin";
  }
  return headers;
}

function json(request, status, obj) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(request) },
  });
}

// Rate limit best-effort pakai Cache API: hitungan per IP per menit.
// Tidak sempurna (cache per-datacenter, bisa race), tapi cukup untuk
// menahan spam kasar. Kegagalan cache tidak memblokir chat.
async function rateLimited(request) {
  try {
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const minute = Math.floor(Date.now() / 60000);
    const key = new Request(
      `https://rate-limit.fluentf.internal/${encodeURIComponent(ip)}/${minute}`
    );
    const cache = caches.default;
    const hit = await cache.match(key);
    const count = hit ? parseInt(await hit.text(), 10) || 0 : 0;
    if (count >= RATE_LIMIT) return true;
    await cache.put(
      key,
      new Response(String(count + 1), {
        headers: { "Cache-Control": "max-age=120" },
      })
    );
    return false;
  } catch {
    return false;
  }
}

// Bersihkan satu content: string teks, atau array parts
// (text / image_url / file) seperti format OpenAI-compatible SubQ.
function cleanContent(content) {
  if (typeof content === "string") {
    const text = content.slice(0, MAX_CHARS);
    if (!text.trim()) throw new Error("empty");
    return text;
  }
  if (!Array.isArray(content) || content.length < 1 || content.length > MAX_PARTS) {
    throw new Error("parts");
  }
  return content.map((part) => {
    if (!part || typeof part !== "object") throw new Error("part");
    if (part.type === "text") {
      const text = String(part.text || "").slice(0, MAX_CHARS);
      if (!text.trim()) throw new Error("empty-text");
      return { type: "text", text };
    }
    if (part.type === "image_url") {
      const url = part.image_url && part.image_url.url;
      if (typeof url !== "string" || !url.startsWith("data:image/")) {
        throw new Error("image");
      }
      if (url.length > MAX_PART_CHARS) throw new Error("image-size");
      return { type: "image_url", image_url: { url } };
    }
    if (part.type === "file") {
      // Format flat SubQ: {type:"file", file_data:"<base64>", filename:"x.pdf"}
      // Juga terima bentuk nested OpenAI: {type:"file", file:{file_data, filename}}
      const src = part.file && typeof part.file === "object" ? part.file : part;
      const data = src.file_data;
      if (typeof data !== "string" || !data) throw new Error("file");
      if (data.length > MAX_PART_CHARS) throw new Error("file-size");
      const out = { type: "file", file_data: data };
      if (typeof src.filename === "string" && src.filename) {
        out.filename = src.filename.slice(0, 200);
      }
      return out;
    }
    throw new Error("part-type");
  });
}

function cleanMessages(data) {
  const msgs = data && data.messages;
  if (!Array.isArray(msgs) || msgs.length < 1 || msgs.length > MAX_MESSAGES) {
    throw new Error("messages");
  }
  return msgs.map((m) => {
    if (!m || !["system", "user", "assistant"].includes(m.role)) {
      throw new Error("role");
    }
    // Lampiran hanya untuk pesan user; system/assistant teks saja.
    if (m.role !== "user" && typeof m.content !== "string") {
      throw new Error("role-content");
    }
    return { role: m.role, content: cleanContent(m.content) };
  });
}

async function handleChat(request, env) {
  const origin = request.headers.get("Origin") || "";
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return json(request, 403, { error: "Origin tidak diizinkan." });
  }
  if (await rateLimited(request)) {
    return json(request, 429, {
      error: "Terlalu banyak chat, tunggu sebentar ya.",
    });
  }
  const declared = parseInt(request.headers.get("Content-Length") || "0", 10);
  if (declared > MAX_BODY_BYTES) {
    return json(request, 413, {
      error: "Lampiran terlalu besar, coba file yang lebih kecil ya.",
    });
  }
  let messages;
  try {
    const raw = await request.text();
    if (!raw || raw.length > MAX_BODY_BYTES) throw new Error("body");
    messages = cleanMessages(JSON.parse(raw));
  } catch {
    return json(request, 400, { error: "Format pesan tidak valid." });
  }
  const key = env.SUBQ_API_KEY;
  if (!key) {
    return json(request, 503, {
      error: "Chat AI belum aktif, API key belum dipasang di server.",
    });
  }
  for (const model of MODELS) {
    let resp;
    try {
      resp = await fetch(API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + key,
        },
        body: JSON.stringify({ model, messages }),
      });
    } catch {
      continue; // jaringan gagal: coba model cadangan
    }
    if (resp.ok) {
      try {
        const data = await resp.json();
        const reply = data.choices[0].message.content;
        return json(request, 200, { reply, model });
      } catch {
        return json(request, 502, {
          error: "Jawaban AI tidak bisa dibaca, coba lagi sebentar.",
        });
      }
    }
    if (resp.status === 401 || resp.status === 403) {
      return json(request, 502, {
        error: "API key di server ditolak penyedia AI.",
      });
    }
    if (resp.status === 429) {
      return json(request, 429, {
        error: "Kuota AI sedang penuh, coba lagi nanti.",
      });
    }
    if (resp.status === 400 || resp.status === 413) {
      return json(request, 400, {
        error: "Pesan atau lampiran tidak diterima AI, coba yang lain ya.",
      });
    }
    // 404/5xx (mis. model tidak tersedia): lanjut ke model cadangan.
  }
  return json(request, 502, {
    error: "AI sedang tidak bisa dihubungi, coba lagi sebentar.",
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }
    if (request.method === "GET" && url.pathname === "/health") {
      return json(request, 200, {
        ok: true,
        key_configured: Boolean(env.SUBQ_API_KEY),
      });
    }
    if (request.method === "POST" && url.pathname === "/chat") {
      return handleChat(request, env);
    }
    return json(request, 404, { error: "Tidak ditemukan." });
  },
};
