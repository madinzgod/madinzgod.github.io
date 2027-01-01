// Bug bounty fluentf.cv — laporan celah keamanan.
// POST /api/bounty {nama,kontak,judul,lokasi,langkah,bukti?} -> simpan laporan
// GET  /api/bounty -> daftar laporan (login analytics saja)
// POST /api/bounty {action:'selesai'|'hapus',id} -> tandai/hapus (login analytics saja)
// Inbox memakai password+cookie analytics (ANALYTICS_PASSWORD), BUKAN password
// panel edit, jadi teman yang tahu password edit tidak bisa membaca laporan.
const PREFIX = 'bounty:report:';
const TTL = 180 * 24 * 3600;

function json(status, obj) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow' }
  });
}
const _hits = new Map();
function _rate(request, kunci, maks, jendelaMs) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const slot = Math.floor(Date.now() / jendelaMs);
  const k = kunci + ':' + ip + ':' + slot;
  const n = (_hits.get(k) || 0) + 1;
  _hits.set(k, n);
  if (_hits.size > 8000) for (const x of _hits.keys()) if (!x.endsWith(':' + slot)) _hits.delete(x);
  return n > maks;
}
function _originOk(request) {
  const host = new URL(request.url).host;
  const asal = request.headers.get('Origin') || '';
  if (asal) {
    try { const h = new URL(asal).host;
      return h === host || h === 'fluentf.cv' || h.endsWith('.fluentf.cv');
    } catch (e) { return false; }
  }
  const sfs = request.headers.get('Sec-Fetch-Site') || '';
  return sfs === 'same-origin' || sfs === 'same-site';
}
async function hmac(pw) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('classf-analytics-v1'));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function eq(a, b) {
  a = String(a || ''); b = String(b || '');
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function sudahLoginAnalytics(request, env) {
  if (!env.ANALYTICS_PASSWORD) return false;
  const tok = await hmac(env.ANALYTICS_PASSWORD);
  const cookie = (request.headers.get('Cookie') || '').split(';').map(s => s.trim()).find(s => s.startsWith('classf_analytics='));
  return !!(cookie && eq(cookie.slice(17), tok));
}
function potong(s, n) { return String(s == null ? '' : s).trim().slice(0, n); }

export async function onRequest(context) {
  const { request, env } = context;
  const kv = env.CLASSF_KV;
  if (!kv) return json(503, { error: 'Penyimpanan belum siap.' });

  if (request.method === 'GET') {
    if (!env.ANALYTICS_PASSWORD) return json(503, { error: 'Password analytics belum dipasang.' });
    if (!(await sudahLoginAnalytics(request, env))) return json(401, { error: 'Masukkan password analytics dulu.' });
    const kunci = [];
    let cursor;
    do {
      const r = await kv.list({ prefix: PREFIX, cursor, limit: 1000 });
      for (const k of r.keys) kunci.push(k.name);
      cursor = r.list_complete ? undefined : r.cursor;
    } while (cursor && kunci.length < 5000);
    const laporan = [];
    for (let i = 0; i < kunci.length; i += 50) {
      const nilai = await Promise.all(kunci.slice(i, i + 50).map(async k => {
        try { const v = await kv.get(k); return v ? JSON.parse(v) : null; } catch (e) { return null; }
      }));
      laporan.push(...nilai.filter(Boolean));
    }
    laporan.sort((a, b) => b.ts - a.ts);
    return json(200, { ok: true, laporan: laporan.slice(0, 500) });
  }

  if (request.method !== 'POST') return json(405, { error: 'method' });
  if (!_originOk(request)) return json(403, { error: 'Origin tidak diizinkan.' });
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > 16384) return json(413, { error: 'Laporan terlalu besar.' });
  const teks = await request.text();
  if (teks.length > 16384) return json(413, { error: 'Laporan terlalu besar.' });
  let body = {};
  try { body = JSON.parse(teks || '{}'); } catch (e) { return json(400, { error: 'Format laporan tidak valid.' }); }

  if (body.action === 'selesai' || body.action === 'hapus') {
    if (!(await sudahLoginAnalytics(request, env))) return json(401, { error: 'Masukkan password analytics dulu.' });
    const id = potong(body.id, 80);
    if (!/^\d{10,16}:[a-z0-9]{6,24}$/.test(id)) return json(400, { error: 'ID laporan tidak valid.' });
    const kunci = PREFIX + id;
    if (body.action === 'hapus') { await kv.delete(kunci); return json(200, { ok: true }); }
    const lama = await kv.get(kunci);
    if (!lama) return json(404, { error: 'Laporan tidak ditemukan.' });
    let data = {};
    try { data = JSON.parse(lama); } catch (e) { return json(500, { error: 'Laporan rusak.' }); }
    data.status = 'selesai';
    await kv.put(kunci, JSON.stringify(data), { expirationTtl: TTL });
    return json(200, { ok: true });
  }

  if (_rate(request, 'bounty-kirim', 5, 10 * 60 * 1000))
    return json(429, { error: 'Terlalu banyak laporan, tunggu sebentar.' });
  const nama = potong(body.nama, 80);
  const kontak = potong(body.kontak, 120);
  const judul = potong(body.judul, 160);
  const lokasi = potong(body.lokasi, 160);
  const langkah = potong(body.langkah, 6000);
  let bukti = potong(body.bukti, 500);
  if (!nama || !kontak || !judul || !lokasi || !langkah)
    return json(400, { error: 'Nama, kontak, judul celah, lokasi/menu, dan langkah reproduksi + dampak wajib diisi.' });
  if (bukti) {
    try {
      const u = new URL(bukti);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('skema');
      bukti = u.href;
    } catch (e) { return json(400, { error: 'Link bukti harus berupa URL http/https.' }); }
  }
  const ts = Date.now();
  const acak = [...crypto.getRandomValues(new Uint8Array(8))]
    .map(b => b.toString(36).padStart(2, '0')).join('').slice(0, 16);
  const id = ts + ':' + acak;
  await kv.put(PREFIX + id, JSON.stringify(
    { id, ts, nama, kontak, judul, lokasi, langkah, bukti, status: 'baru' }),
    { expirationTtl: TTL, metadata: { ts } });
  return json(200, { ok: true });
}
