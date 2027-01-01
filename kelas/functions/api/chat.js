// Chat AI agent berinternet fluentf.cv — Cloudflare Pages Function.
// Loop agent seperti opencode: model boleh memanggil tool web_search /
// fetch_url, hasilnya dikembalikan ke model, sampai jawaban final.
// API key TIDAK ditulis di sini: pakai secret SUBQ_API_KEY (key yang sama)
// di Cloudflare Pages > Settings > Variables and Secrets. Selama secret
// belum dipasang, LLM dipanggil lewat proxy Vercel lama yang memegang
// key yang sama, jadi agent langsung jalan tanpa langkah dashboard.

const MODELS = ["subq-savant-1.5", "subq-savant-latest"];
const API_URL = "https://api.subq.ai/v1/chat/completions";
const PROXY_URL =
  "https://madinzgodgithubio-fluentf-chat-verc.vercel.app/api/chat";
const MAX_STEPS = 5; // maks panggilan tool per pesan
const TOOL_RESULT_CHARS = 3400; // proxy memotong pesan di 4000 karakter
const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

const AGENT_SYS = `Kamu asisten AI agent yang punya akses internet lewat tool.
Jawab dalam Bahasa Indonesia yang jelas dan ringkas, kecuali pengguna memakai bahasa lain.
Kalau pertanyaan butuh info terkini, fakta yang bisa berubah, harga, berita, jadwal, atau pengguna memberi URL, WAJIB pakai tool dulu, jangan menebak.
Untuk memakai tool, balas HANYA dengan satu baris persis format ini, tanpa teks lain:
<tool>{"name":"web_search","query":"kata kunci pencarian"}</tool>
atau
<tool>{"name":"fetch_url","url":"https://contoh.com/halaman"}</tool>
Tool lain:
<tool>{"name":"kalkulator","ekspresi":"(1250*3)+15%"}</tool> untuk hitungan persis.
<tool>{"name":"waktu"}</tool> untuk tanggal/jam sekarang (WIB) dan hitung selisih hari.
<tool>{"name":"data_kelas","topik":"jadwal"}</tool> topik: jadwal, anggota, pj, struktur, kalender, pengumuman. WAJIB pakai ini untuk pertanyaan soal Class F (jadwal kuliah, dosen, ruang, PJ, anggota, absen, ketua, libur, kalender akademik).
Hasil tool akan diberikan sebagai pesan [HASIL TOOL]. Setelah itu kamu boleh memanggil tool lagi (maks ${MAX_STEPS} kali) atau memberi jawaban final.
Jawaban final: langsung jawab, sebutkan sumber sebagai tautan markdown [judul](url). Jangan tampilkan format <tool> di jawaban final.
Kalau pertanyaan umum yang tidak butuh internet (pelajaran, menulis, brainstorming, lampiran), langsung jawab tanpa tool.`;

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

// Rate limit best-effort per IP (memori isolate).
const hits = new Map();
function originOkChat(request) {
  const asal = request.headers.get("Origin") || "";
  if (!asal) return (request.headers.get("Sec-Fetch-Site") || "") === "same-origin";
  try { const h = new URL(asal).host;
    return h === "fluentf.cv" || h.endsWith(".fluentf.cv") ||
      h === "madinzgod.github.io" || h.endsWith(".pages.dev");
  } catch (e) { return false; }
}
function rateLimited(request) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const minute = Math.floor(Date.now() / 60000);
  const key = ip + "/" + minute;
  const count = hits.get(key) || 0;
  if (count >= 10) return true;
  hits.set(key, count + 1);
  if (hits.size > 5000)
    for (const k of hits.keys()) if (!k.endsWith("/" + minute)) hits.delete(k);
  return false;
}


// Lampiran besar: file_ref (unggahan chunk ke KV, maks 32 MB).
// Ada secret -> rakit base64 langsung ke SubQ. Tanpa secret -> ubah jadi
// file_url/image_url fluentf.cv supaya proxy Vercel mengambilnya server-side
// (batas body Vercel 4,5 MB tidak lagi jadi batas lampiran).
const LAMP_PREFIX = "chatlamp:";
const idLampValid = (id) => /^[a-f0-9]{32}$/.test(id || "");
async function rakitBase64(env, id) {
  const kv = env && env.CLASSF_KV;
  if (!kv || !idLampValid(id)) throw new Error("Lampiran besar tidak ditemukan, unggah ulang ya.");
  const metaRaw = await kv.get(LAMP_PREFIX + id + ":meta");
  if (!metaRaw) throw new Error("Lampiran besar kedaluwarsa, unggah ulang ya.");
  const meta = JSON.parse(metaRaw);
  let bin = "";
  for (let i = 0; i < meta.bagian; i++) {
    const buf = await kv.get(LAMP_PREFIX + id + ":" + i, "arrayBuffer");
    if (!buf) throw new Error("Lampiran besar tidak lengkap, unggah ulang ya.");
    const bytes = new Uint8Array(buf);
    for (let j = 0; j < bytes.length; j += 32768)
      bin += String.fromCharCode.apply(null, bytes.subarray(j, j + 32768));
  }
  return { base64: btoa(bin), meta };
}
async function simpanKeKv(env, base64, nama, mime) {
  const kv = env && env.CLASSF_KV;
  if (!kv) return null;
  const bin = atob(base64);
  const CH = 4 * 1024 * 1024;
  const bagian = Math.ceil(bin.length / CH);
  if (bagian > 8) return null;
  const b = new Uint8Array(16); crypto.getRandomValues(b);
  const id = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  await kv.put(LAMP_PREFIX + id + ":meta",
    JSON.stringify({ nama, mime, ukuran: bin.length, bagian, selesai: true }), { expirationTtl: 3600 });
  for (let i = 0; i < bagian; i++) {
    const potong = bin.slice(i * CH, (i + 1) * CH);
    const bytes = new Uint8Array(potong.length);
    for (let j = 0; j < potong.length; j++) bytes[j] = potong.charCodeAt(j);
    await kv.put(LAMP_PREFIX + id + ":" + i, bytes.buffer, { expirationTtl: 3600 });
  }
  return id;
}
async function selesaikanLampiran(env, messages, origin) {
  const pakaiSecret = Boolean(env && env.SUBQ_API_KEY);
  const ids = [];
  for (const m of messages) {
    if (!Array.isArray(m.content)) continue;
    const baru = [];
    for (const part of m.content) {
      if (part && part.type === "file_ref" && idLampValid(part.id)) {
        ids.push(part.id);
        if (pakaiSecret) {
          const { base64 } = await rakitBase64(env, part.id);
          baru.push({ type: "file", filename: String(part.filename || "lampiran").slice(0, 200), file_data: base64 });
        } else {
          baru.push({ type: "file_url", filename: String(part.filename || "lampiran").slice(0, 200),
            url: origin + "/api/chat-upload?id=" + part.id });
        }
        continue;
      }
      // Inline besar (banyak gambar/file) tanpa secret: pindah ke KV + URL.
      if (!pakaiSecret && part && part.type === "image_url" && part.image_url &&
          typeof part.image_url.url === "string" && part.image_url.url.length > 2.5 * 1024 * 1024) {
        const mdata = part.image_url.url.match(/^data:([^;]+);base64,(.*)$/s);
        const id = mdata && await simpanKeKv(env, mdata[2], "gambar.jpg", mdata[1]);
        if (id) { ids.push(id); baru.push({ type: "image_url", image_url: { url: origin + "/api/chat-upload?id=" + id } }); continue; }
      }
      if (!pakaiSecret && part && part.type === "file" && typeof part.file_data === "string" &&
          part.file_data.length > 2.5 * 1024 * 1024) {
        const id = await simpanKeKv(env, part.file_data, part.filename || "lampiran.pdf", "application/octet-stream");
        if (id) { ids.push(id); baru.push({ type: "file_url", filename: part.filename || "lampiran", url: origin + "/api/chat-upload?id=" + id }); continue; }
      }
      baru.push(part);
    }
    m.content = baru;
  }
  return ids;
}
async function hapusLampiran(env, ids) {
  const kv = env && env.CLASSF_KV;
  if (!kv || !ids.length) return;
  await Promise.allSettled(ids.flatMap((id) => {
    const del = [kv.delete(LAMP_PREFIX + id + ":meta")];
    for (let i = 0; i < 8; i++) del.push(kv.delete(LAMP_PREFIX + id + ":" + i));
    return del;
  }));
}

async function callLLM(env, messages) {
  if (env && env.SUBQ_API_KEY) {
    for (const model of MODELS) {
      let resp;
      try {
        resp = await fetch(API_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + env.SUBQ_API_KEY,
          },
          body: JSON.stringify({ model, messages }),
        });
      } catch {
        continue;
      }
      if (resp.ok) {
        const data = await resp.json();
        return data.choices[0].message.content;
      }
      if (resp.status === 401 || resp.status === 403)
        throw new Error("API key di server ditolak penyedia AI.");
      if (resp.status === 429)
        throw new Error("Kuota AI sedang penuh, coba lagi nanti.");
    }
    throw new Error("AI sedang tidak bisa dihubungi, coba lagi sebentar.");
  }
  // Jalur cadangan: proxy Vercel lama (key yang sama tersimpan di sana).
  const resp = await fetch(PROXY_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://fluentf.cv" },
    body: JSON.stringify({ messages }),
  });
  let data = null;
  try {
    data = await resp.json();
  } catch {}
  if (!resp.ok)
    throw new Error((data && data.error) || "Chat AI lagi bermasalah (" + resp.status + ")");
  return data.reply;
}

function decodeEntities(s) {
  return String(s || "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
}
function stripTags(html) {
  return decodeEntities(
    String(html || "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  ).replace(/\s+/g, " ").trim();
}

async function fetchText(url, ms = 10000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const resp = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,text/plain" },
      redirect: "follow",
      signal: ctrl.signal,
    });
    // Baca stream dengan cap 600 KB lalu putus (jangan muat body raksasa).
    const potong = [];
    let total = 0;
    if (resp.body) {
      const reader = resp.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > 600 * 1024) { try { await reader.cancel(); } catch (e) {} break; }
        potong.push(value);
      }
    }
    const buf = new Uint8Array(potong.reduce((a, c) => a + c.byteLength, 0));
    let off = 0; for (const c of potong) { buf.set(c, off); off += c.byteLength; }
    const text = new TextDecoder("utf-8", { fatal: false }).decode(buf);
    return { status: resp.status, url: resp.url, text };
  } finally {
    clearTimeout(t);
  }
}

function bingRealUrl(href) {
  try {
    const u = new URL(decodeEntities(href));
    const enc = u.searchParams.get("u");
    if (enc && enc.startsWith("a1")) {
      const b64 = enc.slice(2).replace(/-/g, "+").replace(/_/g, "/");
      return atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    }
  } catch {}
  return decodeEntities(href);
}

async function webSearch(query) {
  const results = [];
  try {
    const { text } = await fetchText(
      "https://www.bing.com/search?q=" + encodeURIComponent(query) + "&setlang=id&cc=ID"
    );
    const blocks = text.split(/<li class="b_algo"/).slice(1, 7);
    for (const b of blocks) {
      const m = b.match(/<h2[^>]*><a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
      if (!m) continue;
      const snip = b.match(/<p[^>]*>([\s\S]*?)<\/p>/);
      results.push({
        title: stripTags(m[2]),
        url: bingRealUrl(m[1]),
        snippet: snip ? stripTags(snip[1]).slice(0, 300) : "",
      });
    }
  } catch {}
  if (!results.length) {
    try {
      const { text } = await fetchText(
        "https://lite.duckduckgo.com/lite/?q=" + encodeURIComponent(query)
      );
      const re = /<a[^>]+class='result-link'[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
      let m;
      while ((m = re.exec(text)) && results.length < 6) {
        let url = decodeEntities(m[1]);
        const ud = url.match(/[?&]uddg=([^&]+)/);
        if (ud) url = decodeURIComponent(ud[1]);
        results.push({ title: stripTags(m[2]), url, snippet: "" });
      }
    } catch {}
  }
  if (!results.length) {
    // Cadangan: Wikipedia (id + en) — API resmi, tidak memblokir server.
    for (const lang of ["id", "en"]) {
      try {
        const { text } = await fetchText(
          `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srlimit=4&format=json&srsearch=` +
            encodeURIComponent(query)
        );
        const j = JSON.parse(text);
        for (const it of (j.query && j.query.search) || [])
          results.push({
            title: it.title + " (Wikipedia)",
            url: `https://${lang}.wikipedia.org/wiki/` + encodeURIComponent(it.title.replace(/ /g, "_")),
            snippet: stripTags(it.snippet).slice(0, 250),
          });
      } catch {}
      if (results.length) break;
    }
  }
  if (!results.length)
    return "Pencarian tidak memberi hasil (mesin pencari memblokir server). Coba kata kunci lain atau fetch_url langsung.";
  return results
    .map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}${r.snippet ? "\n   " + r.snippet : ""}`)
    .join("\n")
    .slice(0, TOOL_RESULT_CHARS);
}

function urlAman(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(u.protocol)) return null;
  const host = u.hostname.toLowerCase();
  if (
    host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") ||
    host.endsWith(".lan") || host.endsWith(".home") || host.endsWith(".corp") ||
    host.endsWith(".onion") || (!host.includes(".") && !host.includes(":")) ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) ||
    /^198\.(1[8-9])\./.test(host) || host === "::1" || host.includes(":")
  )
    return null;
  return u;
}

async function fetchUrl(raw) {
  const u = urlAman(raw);
  if (!u) return "URL tidak valid atau tidak diizinkan.";
  try {
    const { status, url, text } = await fetchText(u.href, 12000);
    if (status >= 400) return `Halaman ${url} membalas HTTP ${status}.`;
    const title = stripTags((text.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "");
    const body = stripTags(text).slice(0, TOOL_RESULT_CHARS - 200);
    return `Judul: ${title}\nURL: ${url}\nIsi:\n${body}`;
  } catch (e) {
    return "Gagal membaca URL: " + (e && e.name === "AbortError" ? "timeout" : "jaringan");
  }
}


// --- Tool kalkulator: parser aman, tanpa eval ---
function kalkulator(expr) {
  const src = String(expr).replace(/,/g, ".").replace(/\s+/g, "");
  if (!/^[0-9.+\-*/%^()]+$/.test(src) || src.length > 200)
    return "Ekspresi tidak valid. Pakai angka dan + - * / % ^ ( ).";
  let i = 0;
  const peek = () => src[i];
  function parseExpr() {
    let v = parseTerm();
    while (peek() === "+" || peek() === "-") { const op = src[i++]; const r = parseTerm(); v = op === "+" ? v + r : v - r; }
    return v;
  }
  function parseTerm() {
    let v = parseFactor();
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = src[i++]; const r = parseFactor();
      v = op === "*" ? v * r : op === "/" ? v / r : v % r;
    }
    return v;
  }
  function parseFactor() {
    let v = parseAtom();
    if (peek() === "^") { i++; v = Math.pow(v, parseFactor()); }
    if (peek() === "%" && !/[0-9.(]/.test(src[i + 1] || "")) { /* persen akhir ditangani di atom */ }
    return v;
  }
  function parseAtom() {
    if (peek() === "-") { i++; return -parseAtom(); }
    if (peek() === "+") { i++; return parseAtom(); }
    if (peek() === "(") { i++; const v = parseExpr(); if (peek() !== ")") throw new Error("kurung"); i++; return persen(v); }
    const m = src.slice(i).match(/^\d*\.?\d+/);
    if (!m) throw new Error("angka");
    i += m[0].length;
    return persen(parseFloat(m[0]));
  }
  function persen(v) {
    // "15%" di akhir ekspresi / sebelum ) + - berarti 15/100.
    if (peek() === "%" && !/[0-9.(]/.test(src[i + 1] || "")) { i++; return v / 100; }
    return v;
  }
  try {
    const v = parseExpr();
    if (i !== src.length || !isFinite(v)) return "Ekspresi tidak bisa dihitung.";
    return `${expr} = ${Math.round(v * 1e10) / 1e10}`;
  } catch { return "Ekspresi tidak bisa dihitung."; }
}

function waktu() {
  const now = new Date();
  const wib = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta", weekday: "long", day: "numeric", month: "long",
    year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(now);
  const hari = (d) => Math.ceil((new Date(d + "T00:00:00+07:00") - now) / 86400000);
  return `Sekarang: ${wib} WIB.\nLibur tengah semester berakhir 14 Februari 2027 (${hari("2027-02-14")} hari lagi). Perkuliahan semester genap mulai 15 Februari 2027 (${hari("2027-02-15")} hari lagi).`;
}

const DATA_KELAS = {
  jadwal: `Jadwal reguler Class F (S1 Pendidikan Bahasa Inggris, Untirta), Senin-Jumat, Rabu LIBUR. Saat ini libur tengah semester 25 Des 2026 - 14 Feb 2027.
Senin: Intensive Reading 10:50-12:30 (Yusti Fargianti, M.Pd, CC 306); Intensive Listening 16:35-18:15 (Dea Venda Marpaung, M.Pd, Language Lab).
Selasa: Digital Information and Technology 13:00-14:40 (Syifa Fadhilah Hamid, M.Pd, CC 304); Basic English Grammar 16:35-18:15 (Dhafid Wahyu Utomo, MA, CC 305).
Rabu: LIBUR.
Kamis: Bahasa Indonesia 07:30-09:10 (Ade Anggraini Kartika Devi, M.Pd, CC 302); Studi Kebantenan 09:10-10:50 (Dr. Wieka Barathayomi, M.Hum, CC 306); Agama 10:50-12:30 (Dr. Jakaria, MA, CC 301).
Jumat: Pancasila 09:10-10:50 (Tb. Umar Syarif H.W., M.Pd, CC 303); Landasan Pendidikan 10:50-11:40 + 13:00-13:50 (Prof. Dr. H. John Pahamizah, M.Hum, CC 301); Survival Speaking 13:50-15:30 (Dr. Siti Aisah, M.Hum, CC 302).`,
  pj: `PJ mata kuliah Class F: Basic English Grammar: Tri Dewi. Survival Speaking: Lily. Intensive Reading: There. Agama: Ajeng. Landasan Pendidikan: Nala. Intensive Listening: Dewi Aini. Digital Information and Technology: Khadijah. Bahasa Indonesia: Eza. Studi Kebantenan: Dinda. Pancasila: Gibran.`,
  struktur: `Struktur Class F: Ketua Kelas: Indra. Wakil Ketua: Yuna. Instagram kelas: @fantasticclass2026.`,
  kalender: `Kalender akademik: Libur tengah semester 25 Desember 2026 - 14 Februari 2027. Perkuliahan semester genap dimulai Senin 15 Februari 2027.`,
  pengumuman: `Pengumuman: Sedang libur tengah semester 25 Des 2026 - 14 Feb 2027. Info kelas lewat Assignment Channel WhatsApp. Jadwal reguler Senin-Jumat, Rabu libur.`,
  anggota: `Anggota Class F 40 orang (nomor absen = urutan): 1 Anggun Riznada Via Al Fath, 2 Theresya Nibenia Bate'e, 3 Tri Dewi Utami, 4 Junesya Milhatun Nikmah, 5 Nissa Aulia Rahmah, 6 Iin Fitriyani, 7 Nahdya Unais, 8 Ghiyatussuci Rulyani, 9 Dewi Qurotul Aini, 10 Lista Lestari, 11 Gibran Radithya Irawan, 12 Ezarudin Afdan, 13 Erlangga Maulana Yusup, 14 Raisya Fibrila Purwitasari, 15 Siti Khodijah, 16 Intan Nuraeni, 17 Mellany Savitri, 18 Dinda Rofifah Assila, 19 Nur Amelia Fajar Solehah, 20 Moh Azzahid Abid Al Arif, 21 Muhammad Restu Saputra, 22 Qurotul Uyuna, 23 Aofa Dimas Muntohar, 24 Siti Raisya Mulya, 25 Nurul Aulia Urrohmah, 26 Madinah, 27 Nayla Hoqikah, 28 Queena Azzahra Purnama, 29 Dwi Putra Rahadi, 30 Muhammad Al Fachri, 31 Diana Okta Febriyani, 32 Nabilah Carissa Azzahra, 33 Aghata Belva Verina, 34 Chika Zulhuda, 35 Muhammad Indra Nurhadi, 36 Adhika Tiara, 37 Alma Alfiana, 38 Naila Agustin, 39 Citra Rosmawati Pangaribuan, 40 Ajeng Avril Latifah.`,
};
function dataKelas(topik) {
  return DATA_KELAS[String(topik || "").toLowerCase()] ||
    "Topik tidak dikenal. Pilihan: jadwal, anggota, pj, struktur, kalender, pengumuman.";
}

function parseTool(reply) {
  const m = String(reply || "").match(/<tool>\s*(\{[\s\S]*?\})\s*<\/tool>/);
  if (!m) return null;
  try {
    const t = JSON.parse(m[1]);
    if (t.name === "web_search" && t.query) return { name: t.name, query: String(t.query).slice(0, 200) };
    if (t.name === "fetch_url" && t.url) return { name: t.name, url: String(t.url).slice(0, 500) };
    if (t.name === "kalkulator" && t.ekspresi) return { name: t.name, ekspresi: String(t.ekspresi).slice(0, 200) };
    if (t.name === "waktu") return { name: t.name };
    if (t.name === "data_kelas") return { name: t.name, topik: String(t.topik || "jadwal").slice(0, 40) };
  } catch {}
  return null;
}

export async function onRequestPost(ctx) {
  try { return await tanganiChat(ctx); }
  catch (e) { return json({ error: "Chat AI bermasalah: " + ((e && e.message) || e) }, 502); }
}
async function tanganiChat({ request, env }) {
  if (!originOkChat(request))
    return json({ error: "Origin tidak diizinkan." }, 403);
  if (Number(request.headers.get("Content-Length") || 0) > 96 * 1024 * 1024)
    return json({ error: "Pesan/lampiran terlalu besar." }, 413);
  if (rateLimited(request))
    return json({ error: "Terlalu banyak chat, tunggu sebentar ya." }, 429);
  let data;
  try {
    data = await request.json();
  } catch {
    return json({ error: "Format pesan tidak valid." }, 400);
  }
  const masuk = Array.isArray(data && data.messages) ? data.messages : [];
  // Buang system dari client, pakai system agent; jaga maks 16 pesan riwayat.
  const riwayat = masuk
    .filter((m) => m && ["user", "assistant"].includes(m.role))
    .slice(-16)
    .map((m) => ({ role: m.role, content: m.content }));
  if (!riwayat.length) return json({ error: "Format pesan tidak valid." }, 400);
  // Batas longgar anti-bakar kuota/KV: total teks + jumlah lampiran.
  let totalTeks = 0, totalLampiran = 0;
  for (const m of riwayat) {
    if (typeof m.content === "string") totalTeks += m.content.length;
    else if (Array.isArray(m.content)) {
      if (m.content.length > 24) return json({ error: "Lampiran terlalu banyak." }, 400);
      for (const p of m.content) {
        if (p && p.type === "text") totalTeks += String(p.text || "").length;
        else totalLampiran++;
      }
    } else return json({ error: "Format pesan tidak valid." }, 400);
  }
  if (totalTeks > 300000) return json({ error: "Pesan terlalu panjang." }, 413);
  if (totalLampiran > 16) return json({ error: "Lampiran terlalu banyak (maks 16)." }, 400);

  const messages = [{ role: "system", content: AGENT_SYS }, ...riwayat];
  const steps = [];
  let lampIds = [];
  try {
    lampIds = await selesaikanLampiran(env, messages, new URL(request.url).origin);
  } catch (e) {
    return json({ error: (e && e.message) || "Lampiran tidak bisa dibaca." }, 400);
  }
  try {
    for (let i = 0; i <= MAX_STEPS; i++) {
      const reply = await callLLM(env, messages);
      const tool = i < MAX_STEPS ? parseTool(reply) : null;
      if (!tool) {
        let bersih = String(reply || "").replace(/<tool>[\s\S]*?<\/tool>/g, "").trim();
        if (!bersih) {
          messages.push({ role: "user", content: "Berikan jawaban final sekarang berdasarkan hasil tool di atas. Jangan panggil tool lagi." });
          bersih = String(await callLLM(env, messages) || "")
            .replace(/<tool>[\s\S]*?<\/tool>/g, "").trim();
        }
        await hapusLampiran(env, lampIds);
        return json({ reply: bersih || "Maaf, saya belum bisa menjawab itu. Coba tanya dengan cara lain ya.", steps });
      }
      const hasil =
        tool.name === "web_search" ? await webSearch(tool.query)
        : tool.name === "fetch_url" ? await fetchUrl(tool.url)
        : tool.name === "kalkulator" ? kalkulator(tool.ekspresi)
        : tool.name === "waktu" ? waktu()
        : dataKelas(tool.topik);
      const label =
        tool.name === "web_search" ? "Mencari: " + tool.query
        : tool.name === "fetch_url" ? "Membaca: " + tool.url
        : tool.name === "kalkulator" ? "Menghitung: " + tool.ekspresi
        : tool.name === "waktu" ? "Mengecek waktu"
        : "Data kelas: " + tool.topik;
      steps.push({ tool: tool.name, label });
      messages.push({ role: "assistant", content: reply.slice(0, 500) });
      messages.push({
        role: "user",
        content: `[HASIL TOOL ${tool.name}]\n${hasil.slice(0, TOOL_RESULT_CHARS)}\n[/HASIL TOOL]\nLanjut: panggil tool lain bila perlu, atau beri jawaban final dengan sumber.`,
      });
      // Lampiran besar cukup dikirim sekali; ganti dengan catatan teks.
      for (const m of messages)
        if (Array.isArray(m.content))
          m.content = m.content
            .filter((p) => p.type === "text")
            .map((p) => p.text)
            .join(" ") || "(lampiran)";
    }
  } catch (e) {
    return json({ error: (e && e.message) || "Chat AI lagi bermasalah." }, 502);
  }
}

export async function onRequestGet({ env }) {
  return json({ ok: true, agent: true });
}
