import { HTML } from './html.js';
import { checkMany } from './core.js';

// Anti-abuse dasar saja, bukan batas pemakaian: frontend mengirim batch
// internal 100 proxy dan mengantre otomatis, jadi list ribuan pun jalan
// terus. Kuota per IP dibuat longgar (300 batch / 30.000 proxy per menit)
// dan frontend mencoba lagi otomatis kalau kena 429.
const buckets = new Map(); // ip -> {start, requests, proxies}
function rateLimited(ip, proxyCount) {
  const now = Date.now();
  let b = buckets.get(ip);
  if (!b || now - b.start >= 60000) {
    b = { start: now, requests: 0, proxies: 0 };
    buckets.set(ip, b);
  }
  b.requests++;
  b.proxies += proxyCount;
  if (buckets.size > 5000) buckets.clear();
  const limited = b.requests > 300 || b.proxies > 30000;
  return limited ? Math.max(1, Math.ceil((b.start + 60000 - now) / 1000)) : 0;
}

export async function handle(request, connect, resolveHost, clientIp) {
  const url = new URL(request.url);
  if (url.pathname === '/' || url.pathname === '/index.html') {
    return new Response(HTML, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-cache',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      },
    });
  }
  if (url.pathname === '/api/health') {
    return Response.json({ ok: true, service: 'cek-proxy' });
  }
  if (url.pathname === '/api/check') {
    if (request.method !== 'POST') return Response.json({ error: 'Method tidak didukung' }, { status: 405 });
    let body;
    try { body = await request.json(); } catch { return Response.json({ error: 'Body tidak valid' }, { status: 400 }); }
    const proxies = Array.isArray(body.proxies) ? body.proxies.filter(x => typeof x === 'string' && x.trim()) : [];
    if (!proxies.length) return Response.json({ error: 'Daftar proxy kosong' }, { status: 400 });
    const retryAfter = rateLimited(clientIp || 'unknown', proxies.length);
    if (retryAfter) {
      return Response.json(
        { error: 'Server lagi antre, mencoba lagi otomatis', retryAfter },
        { status: 429, headers: { 'retry-after': String(retryAfter) } },
      );
    }
    const type = ['auto', 'mtproto', 'http', 'https', 'socks4', 'socks5', 'ss'].includes(body.type) ? body.type : 'auto';
    // Semua proxy di request ini dicek, berapa pun jumlahnya. Frontend
    // memecah list besar jadi batch internal dan mengantre sampai habis.
    const results = await checkMany(proxies.map(p => p.trim()), type, connect, resolveHost);
    return Response.json({ results }, { headers: { 'cache-control': 'no-store' } });
  }
  return new Response('Tidak ditemukan', { status: 404 });
}
