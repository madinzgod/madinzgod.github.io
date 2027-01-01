import { HTML } from './html.js';
import { checkMany, MAX_PER_CHECK } from './core.js';

const buckets = new Map(); // ip -> [timestamps]
function rateLimited(ip) {
  const now = Date.now();
  const arr = (buckets.get(ip) || []).filter(t => now - t < 60000);
  arr.push(now);
  buckets.set(ip, arr);
  if (buckets.size > 5000) buckets.clear();
  return arr.length > 20;
}

export async function handle(request, connect, resolveHost, clientIp) {
  const url = new URL(request.url);
  if (url.pathname === '/' || url.pathname === '/index.html') {
    return new Response(HTML, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'public, max-age=300',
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
    if (rateLimited(clientIp || 'unknown')) {
      return Response.json({ error: 'Terlalu sering, tunggu sebentar ya' }, { status: 429 });
    }
    let body;
    try { body = await request.json(); } catch { return Response.json({ error: 'Body tidak valid' }, { status: 400 }); }
    const proxies = Array.isArray(body.proxies) ? body.proxies.filter(x => typeof x === 'string' && x.trim()) : [];
    if (!proxies.length) return Response.json({ error: 'Daftar proxy kosong' }, { status: 400 });
    if (proxies.length > MAX_PER_CHECK) return Response.json({ error: `Maks ${MAX_PER_CHECK} proxy sekali cek` }, { status: 400 });
    if (proxies.some(p => p.length > 2048)) return Response.json({ error: 'Ada baris kepanjangan' }, { status: 400 });
    const type = ['auto', 'mtproto', 'http', 'https', 'socks4', 'socks5', 'ss'].includes(body.type) ? body.type : 'auto';
    const results = await checkMany(proxies.map(p => p.trim()), type, connect, resolveHost);
    return Response.json({ results }, { headers: { 'cache-control': 'no-store' } });
  }
  return new Response('Tidak ditemukan', { status: 404 });
}
