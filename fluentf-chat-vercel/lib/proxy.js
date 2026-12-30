// Proxy Chat AI fluentf.cv — Vercel Serverless Function.
// API key TIDAK ditulis di sini: simpan sebagai Environment Variable
// SUBQ_API_KEY di dashboard Vercel (Settings > Environment Variables).

export const ALLOWED_ORIGINS = new Set([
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
export const MAX_BODY_BYTES = 4 * 1024 * 1024; // batas payload Vercel 4,5 MB
const MAX_PART_CHARS = 3.5 * 1024 * 1024; // satu lampiran base64

export function setCors(req, res) {
  const origin = req.headers.origin || "";
  res.setHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Max-Age", "86400");
  if (ALLOWED_ORIGINS.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  return origin;
}

export function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(obj));
}

// Rate limit best-effort di memori instance: hitungan per IP per menit.
// Instance serverless bisa banyak/berganti, jadi ini hanya menahan
// spam kasar, bukan batas ketat.
const hits = new Map();
function rateLimited(req) {
  const ip =
    String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() ||
    req.socket?.remoteAddress ||
    "unknown";
  const minute = Math.floor(Date.now() / 60000);
  const key = ip + "/" + minute;
  const count = hits.get(key) || 0;
  if (count >= RATE_LIMIT) return true;
  hits.set(key, count + 1);
  if (hits.size > 5000) {
    for (const k of hits.keys()) {
      if (!k.endsWith("/" + minute)) hits.delete(k);
    }
  }
  return false;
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

async function readBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) throw new Error("body-size");
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function handleChat(req, res) {
  const origin = setCors(req, res);
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    return res.end();
  }
  if (req.method !== "POST") {
    return sendJson(res, 404, { error: "Tidak ditemukan." });
  }
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return sendJson(res, 403, { error: "Origin tidak diizinkan." });
  }
  if (rateLimited(req)) {
    return sendJson(res, 429, {
      error: "Terlalu banyak chat, tunggu sebentar ya.",
    });
  }
  const declared = parseInt(req.headers["content-length"] || "0", 10);
  if (declared > MAX_BODY_BYTES) {
    return sendJson(res, 413, {
      error: "Lampiran terlalu besar, coba file yang lebih kecil ya.",
    });
  }
  let messages;
  try {
    const raw = await readBody(req);
    if (!raw) throw new Error("body");
    messages = cleanMessages(JSON.parse(raw));
  } catch (e) {
    if (e && e.message === "body-size") {
      return sendJson(res, 413, {
        error: "Lampiran terlalu besar, coba file yang lebih kecil ya.",
      });
    }
    return sendJson(res, 400, { error: "Format pesan tidak valid." });
  }
  const key = process.env.SUBQ_API_KEY;
  if (!key) {
    return sendJson(res, 503, {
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
        return sendJson(res, 200, { reply, model });
      } catch {
        return sendJson(res, 502, {
          error: "Jawaban AI tidak bisa dibaca, coba lagi sebentar.",
        });
      }
    }
    if (resp.status === 401 || resp.status === 403) {
      return sendJson(res, 502, {
        error: "API key di server ditolak penyedia AI.",
      });
    }
    if (resp.status === 429) {
      return sendJson(res, 429, {
        error: "Kuota AI sedang penuh, coba lagi nanti.",
      });
    }
    if (resp.status === 400 || resp.status === 413) {
      return sendJson(res, 400, {
        error: "Pesan atau lampiran tidak diterima AI, coba yang lain ya.",
      });
    }
    // 404/5xx (mis. model tidak tersedia): lanjut ke model cadangan.
  }
  return sendJson(res, 502, {
    error: "AI sedang tidak bisa dihubungi, coba lagi sebentar.",
  });
}

export function handleHealth(req, res) {
  setCors(req, res);
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    return res.end();
  }
  if (req.method !== "GET") {
    return sendJson(res, 404, { error: "Tidak ditemukan." });
  }
  return sendJson(res, 200, {
    ok: true,
    key_configured: Boolean(process.env.SUBQ_API_KEY),
  });
}
