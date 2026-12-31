// Analytics pengunjung fluentf.cv — Cloudflare Pages Function.
// Catat IP, lokasi akurat kota/wilayah dari Cloudflare (request.cf),
// jenis perangkat, OS, browser, halaman. Dashboard privat di panel edit:
// GET hanya bisa dengan sesi login panel (cookie classf_edit dari /api/data).
// POST /api/analytics {path, ref, layar}  -> catat kunjungan
// GET  /api/analytics                     -> ringkasan + daftar terbaru (login panel)
// DELETE /api/analytics                   -> kosongkan data (login panel)
const PREFIX = 'analytics:visit:';
const MAKS_DAFTAR = 1000;          // kunjungan terbaru yang diringkas
const TTL = 90 * 24 * 3600;        // data disimpan 90 hari

function json(status, obj) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  });
}
async function hmac(pw) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('classf-edit-v1'));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function eq(a, b) {
  a = String(a || ''); b = String(b || '');
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function sudahLogin(request, env) {
  if (!env.EDIT_PASSWORD) return false;
  const tok = await hmac(env.EDIT_PASSWORD);
  const cookie = (request.headers.get('Cookie') || '').split(';').map(s => s.trim()).find(s => s.startsWith('classf_edit='));
  return !!(cookie && eq(cookie.slice(12), tok));
}
function potong(s, n) { return String(s == null ? '' : s).slice(0, n); }

// Jenis perangkat + OS + browser dari User-Agent
function perangkatDariUA(ua) {
  ua = String(ua || '');
  let jenis = 'Komputer';
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) jenis = 'Tablet';
  else if (/Mobi|Android|iPhone|iPod|Windows Phone/i.test(ua)) jenis = 'HP';
  let os = 'Lainnya';
  if (/Android/i.test(ua)) { const m = ua.match(/Android[ /]([\d.]+)/i); os = 'Android' + (m ? ' ' + m[1].split('.')[0] : ''); }
  else if (/iPhone|iPad|iPod/i.test(ua)) { const m = ua.match(/OS ([\d_]+)/i); os = 'iOS' + (m ? ' ' + m[1].replace(/_/g, '.').split('.')[0] : ''); }
  else if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/Mac OS X/i.test(ua)) os = 'macOS';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Linux/i.test(ua)) os = 'Linux';
  let browser = 'Lainnya';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/SamsungBrowser/i.test(ua)) browser = 'Samsung Internet';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/CriOS/i.test(ua)) browser = 'Chrome iOS';
  else if (/Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua)) browser = 'Safari';
  return { jenis, os, browser };
}

export async function onRequest(context) {
  const { request, env } = context;
  const kv = env.CLASSF_KV;

  if (request.method === 'POST') {
    if (!kv) return json(200, { ok: false, configured: false });
    const ua = request.headers.get('User-Agent') || '';
    if (/bot|crawl|spider|slurp|headless|lighthouse|pingdom|uptime/i.test(ua))
      return json(200, { ok: true, dilewati: 'bot' });
    let body = {};
    try { body = await request.json(); } catch (e) {}
    const path = potong(body.path || '/', 80);
    if (!/^\/[a-z0-9\-/]*$/i.test(path) || path.startsWith('/edit') || path.startsWith('/api'))
      return json(200, { ok: true, dilewati: 'path' });
    const cf = request.cf || {};
    const p = perangkatDariUA(ua);
    const ts = Date.now();
    const data = {
      ts,
      ip: potong(request.headers.get('CF-Connecting-IP') || '', 45),
      // Lokasi akurat dari Cloudflare: kota, wilayah/provinsi, negara
      kota: potong(cf.city || '', 60),
      wilayah: potong(cf.region || '', 60),
      negara: potong(cf.country || '', 4),
      lat: potong(cf.latitude || '', 20),
      lon: potong(cf.longitude || '', 20),
      zona: potong(cf.timezone || '', 40),
      isp: potong(cf.asOrganization || '', 80),
      jenis: p.jenis, os: p.os, browser: p.browser,
      layar: potong(body.layar || '', 12),
      path,
      ref: potong(body.ref || '', 120)
    };
    const acak = [...crypto.getRandomValues(new Uint8Array(6))]
      .map(b => b.toString(36).padStart(2, '0')).join('');
    // Metadata ikut di list() jadi dashboard tidak perlu get satu-satu
    await kv.put(PREFIX + ts + ':' + acak, JSON.stringify(data), {
      expirationTtl: TTL, metadata: data
    });
    return json(200, { ok: true });
  }

  if (request.method === 'GET' || request.method === 'DELETE') {
    if (!env.EDIT_PASSWORD)
      return json(503, { error: 'Secret EDIT_PASSWORD belum dipasang di Cloudflare.', configured: false });
    if (!(await sudahLogin(request, env)))
      return json(401, { error: 'Login panel dulu.' });
    if (!kv) return json(503, { error: 'KV binding CLASSF_KV belum dipasang.', configured: false });

    const kunci = [];
    let cursor;
    do {
      const r = await kv.list({ prefix: PREFIX, cursor, limit: 1000 });
      for (const k of r.keys) kunci.push(k);
      cursor = r.list_complete ? undefined : r.cursor;
    } while (cursor && kunci.length < 5000);

    if (request.method === 'DELETE') {
      for (const k of kunci) await kv.delete(k.name);
      return json(200, { ok: true, dihapus: kunci.length });
    }

    const kunjungan = kunci
      .map(k => k.metadata)
      .filter(Boolean)
      .sort((a, b) => b.ts - a.ts)
      .slice(0, MAKS_DAFTAR);

    const hariIni = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
    const hitung = (fn) => {
      const m = {};
      for (const v of kunjungan) { const k = fn(v) || 'Tidak diketahui'; m[k] = (m[k] || 0) + 1; }
      return Object.entries(m).sort((a, b) => b[1] - a[1]).map(([nama, jumlah]) => ({ nama, jumlah }));
    };
    return json(200, {
      ok: true, configured: true,
      ringkasan: {
        total: kunjungan.length,
        pengunjungUnik: new Set(kunjungan.map(v => v.ip).filter(Boolean)).size,
        hariIni: kunjungan.filter(v =>
          new Date(v.ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }) === hariIni).length,
        perangkat: hitung(v => v.jenis),
        os: hitung(v => v.os),
        browser: hitung(v => v.browser),
        kota: hitung(v => [v.kota, v.wilayah].filter(Boolean).join(', ')),
        halaman: hitung(v => v.path)
      },
      terbaru: kunjungan.slice(0, 100)
    });
  }

  return json(405, { error: 'method' });
}
