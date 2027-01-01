// Unggahan lampiran Chat AI besar (maks 32 MB/file) per potongan 4 MB ke KV.
// File hanya sementara (TTL 1 jam), id acak 128-bit, dihapus setelah dipakai.
const MAX_BYTES = 32 * 1024 * 1024;
const CHUNK = 4 * 1024 * 1024;
const PREFIX = "chatlamp:";
const EXT_OK = new Set(["pdf","doc","docx","txt","md","markdown","csv","tsv","json","xml","png","jpg","jpeg","webp","gif"]);
const MIME_DARI_EXT = { pdf:"application/pdf", doc:"application/msword",
  docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt:"text/plain", md:"text/markdown", markdown:"text/markdown", csv:"text/csv",
  tsv:"text/tab-separated-values", json:"application/json", xml:"application/xml",
  png:"image/png", jpg:"image/jpeg", jpeg:"image/jpeg", webp:"image/webp", gif:"image/gif" };
function corsUntuk(request) {
  const asal = (request && request.headers.get("Origin")) || "";
  let boleh = "https://fluentf.cv";
  try { const h = new URL(asal).host;
    if (h === "fluentf.cv" || h.endsWith(".fluentf.cv") || h === "madinzgod.github.io" || h.endsWith(".pages.dev"))
      boleh = asal;
  } catch (e) {}
  return { "Access-Control-Allow-Origin": boleh, "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type" };
}
function originOk(request) {
  const asal = request.headers.get("Origin") || "";
  if (!asal) return (request.headers.get("Sec-Fetch-Site") || "") === "same-origin";
  try { const h = new URL(asal).host;
    return h === "fluentf.cv" || h.endsWith(".fluentf.cv") ||
      h === "madinzgod.github.io" || h.endsWith(".pages.dev");
  } catch (e) { return false; }
}
function json(obj, status = 200, request) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff", ...corsUntuk(request) },
  });
}
const hits = new Map();
function rateLimited(request, max) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const minute = Math.floor(Date.now() / 60000);
  const key = ip + "/" + minute;
  const n = (hits.get(key) || 0) + 1;
  hits.set(key, n);
  if (hits.size > 5000) for (const k of hits.keys()) if (!k.endsWith("/" + minute)) hits.delete(k);
  return n > max;
}
function idBaru() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}
const idValid = (id) => /^[a-f0-9]{32}$/.test(id || "");

export async function onRequestOptions({ request }) {
  return new Response(null, { status: 204, headers: corsUntuk(request) });
}

export async function onRequestPost({ request, env }) {
  const kv = env && env.CLASSF_KV;
  if (!kv) return json({ error: "Penyimpanan lampiran belum aktif." }, 503);
  if (!originOk(request)) return json({ error: "Origin tidak diizinkan." }, 403, request);
  if (rateLimited(request, 60)) return json({ error: "Terlalu banyak unggahan, tunggu sebentar." }, 429, request);
  const url = new URL(request.url);
  const aksi = url.searchParams.get("aksi") || "";
  try {
    if (aksi === "mulai") {
      const nama = String(url.searchParams.get("nama") || "lampiran").slice(0, 200);
      const ext = (nama.split(".").pop() || "").toLowerCase();
      // MIME dari klien TIDAK dipercaya (cegah stored XSS text/html/svg):
      // mime ditentukan server dari ekstensi whitelist saja.
      const mime = MIME_DARI_EXT[ext] || "";
      const ukuran = parseInt(url.searchParams.get("ukuran") || "0", 10);
      const bagian = parseInt(url.searchParams.get("bagian") || "0", 10);
      if (!EXT_OK.has(ext) || !mime)
        return json({ error: "Format lampiran belum didukung." }, 400);
      if (!(ukuran > 0) || ukuran > MAX_BYTES)
        return json({ error: "File lebih dari 32 MB." }, 413);
      if (bagian !== Math.ceil(ukuran / CHUNK) || bagian < 1 || bagian > 8)
        return json({ error: "Jumlah potongan tidak valid." }, 400);
      const id = idBaru();
      await kv.put(PREFIX + id + ":meta", JSON.stringify({ nama, mime, ukuran, bagian, selesai: false }),
        { expirationTtl: 3600 });
      return json({ ok: true, id, chunk: CHUNK });
    }
    if (aksi === "bagian") {
      const id = url.searchParams.get("id") || "";
      const n = parseInt(url.searchParams.get("n") || "-1", 10);
      if (!idValid(id) || n < 0 || n > 7) return json({ error: "Potongan tidak valid." }, 400);
      const metaRaw = await kv.get(PREFIX + id + ":meta");
      if (!metaRaw) return json({ error: "Sesi unggahan tidak ditemukan." }, 404);
      const meta = JSON.parse(metaRaw);
      if (n >= meta.bagian) return json({ error: "Potongan tidak valid." }, 400);
      const harap = n === meta.bagian - 1 ? meta.ukuran - CHUNK * n : CHUNK;
      if (Number(request.headers.get("Content-Length") || 0) > harap)
        return json({ error: "Ukuran potongan tidak cocok." }, 400, request);
      const buf = await request.arrayBuffer();
      if (buf.byteLength !== harap) return json({ error: "Ukuran potongan tidak cocok." }, 400);
      await kv.put(PREFIX + id + ":" + n, buf, { expirationTtl: 3600 });
      return json({ ok: true, n });
    }
    if (aksi === "selesai") {
      const id = url.searchParams.get("id") || "";
      if (!idValid(id)) return json({ error: "Id tidak valid." }, 400);
      const metaRaw = await kv.get(PREFIX + id + ":meta");
      if (!metaRaw) return json({ error: "Sesi unggahan tidak ditemukan." }, 404);
      const meta = JSON.parse(metaRaw);
      for (let i = 0; i < meta.bagian; i++) {
        const ada = await kv.get(PREFIX + id + ":" + i, "stream");
        if (!ada) return json({ error: "Potongan " + (i + 1) + " belum terunggah." }, 400, request);
        try { await ada.cancel(); } catch (e) {}
      }
      meta.selesai = true;
      await kv.put(PREFIX + id + ":meta", JSON.stringify(meta), { expirationTtl: 3600 });
      return json({ ok: true, id, ukuran: meta.ukuran });
    }
  } catch (e) {
    return json({ error: "Unggahan gagal: " + ((e && e.message) || e) }, 500);
  }
  return json({ error: "Aksi tidak dikenal." }, 400);
}

export async function onRequestGet({ request, env }) {
  const kv = env && env.CLASSF_KV;
  if (!kv) return json({ error: "Penyimpanan lampiran belum aktif." }, 503);
  const url = new URL(request.url);
  const id = url.searchParams.get("id") || "";
  if (!idValid(id)) return json({ error: "Id tidak valid." }, 400);
  const metaRaw = await kv.get(PREFIX + id + ":meta");
  if (!metaRaw) return json({ error: "Lampiran tidak ditemukan / sudah kedaluwarsa." }, 404);
  const meta = JSON.parse(metaRaw);
  if (!meta.selesai) return json({ error: "Unggahan belum selesai." }, 409);
  let i = 0;
  const stream = new ReadableStream({
    async pull(controller) {
      if (i >= meta.bagian) return controller.close();
      const buf = await kv.get(PREFIX + id + ":" + i, "arrayBuffer");
      i++;
      if (!buf) return controller.error(new Error("potongan hilang"));
      controller.enqueue(new Uint8Array(buf));
    },
  });
  return new Response(stream, {
    headers: {
      // Selalu attachment + nosniff + sandbox: file lampiran tidak pernah
      // dieksekusi sebagai halaman di origin fluentf.cv.
      "Content-Type": MIME_DARI_EXT[(meta.nama || "").split(".").pop().toLowerCase()] || "application/octet-stream",
      "Content-Disposition": "attachment",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox",
      "Content-Length": String(meta.ukuran),
      "Cache-Control": "no-store",
      ...corsUntuk(request),
    },
  });
}

export async function onRequestDelete({ request, env }) {
  if (!originOk(request)) return json({ error: "Origin tidak diizinkan." }, 403, request);
  const kv = env && env.CLASSF_KV;
  if (!kv) return json({ ok: true });
  const url = new URL(request.url);
  const id = url.searchParams.get("id") || "";
  if (!idValid(id)) return json({ error: "Id tidak valid." }, 400);
  const metaRaw = await kv.get(PREFIX + id + ":meta");
  const bagian = metaRaw ? JSON.parse(metaRaw).bagian || 0 : 8;
  const hapus = [kv.delete(PREFIX + id + ":meta")];
  for (let i = 0; i < bagian; i++) hapus.push(kv.delete(PREFIX + id + ":" + i));
  await Promise.allSettled(hapus);
  return json({ ok: true });
}
