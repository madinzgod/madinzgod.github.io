// Galeri shared Class F — Cloudflare Pages Function.
// Foto disimpan di Workers KV binding CLASSF_KV, tampil di semua perangkat.
// GET    /api/galeri            -> daftar foto
// GET    /api/galeri?id=<id>    -> file foto (JPEG)
// POST   /api/galeri {data,nama}-> tambah foto (data = dataURL JPEG hasil kompres browser)
// DELETE /api/galeri?id=<id>    -> hapus foto
const INDEX = 'galeri:index';
const PREFIX = 'galeri:foto:';
const MAKS_FOTO = 500;
const MAKS_BYTE = 1500 * 1024;

function json(status, obj) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  });
}
async function bacaIndex(kv) {
  try {
    const raw = await kv.get(INDEX);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter(x => x && typeof x.id === 'string') : [];
  } catch (e) { return []; }
}
function idBaru() {
  const b = new Uint8Array(9);
  crypto.getRandomValues(b);
  return Date.now().toString(36) + [...b].map(x => x.toString(36).padStart(2, '0')).join('');
}

export async function onRequest(context) {
  const { request, env } = context;
  const kv = env.CLASSF_KV;
  const url = new URL(request.url);
  const id = url.searchParams.get('id') || '';

  if (request.method === 'GET' && id) {
    if (!kv) return json(503, { error: 'Galeri belum diaktifkan.' });
    if (!/^[a-z0-9]{8,40}$/.test(id)) return json(400, { error: 'id tidak valid.' });
    const buf = await kv.get(PREFIX + id, 'arrayBuffer');
    if (!buf) return json(404, { error: 'Foto tidak ditemukan.' });
    return new Response(buf, {
      headers: {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff'
      }
    });
  }

  if (request.method === 'GET') {
    if (!kv) return json(200, { configured: false, photos: [] });
    const list = await bacaIndex(kv);
    list.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    return json(200, {
      configured: true,
      photos: list.map(f => ({ id: f.id, ts: f.ts || 0, nama: String(f.nama || '').slice(0, 120) }))
    });
  }

  if (!kv) return json(503, { error: 'Galeri belum diaktifkan: KV binding CLASSF_KV belum dipasang di Cloudflare.' });

  if (request.method === 'POST') {
    let body = {};
    try { body = await request.json(); } catch (e) {}
    const data = typeof body.data === 'string' ? body.data : '';
    const m = data.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return json(400, { error: 'Foto tidak valid.' });
    let bin;
    try { bin = atob(m[1]); } catch (e) { return json(400, { error: 'Foto tidak valid.' }); }
    if (bin.length < 100 || bin.length > MAKS_BYTE) return json(413, { error: 'Foto terlalu besar.' });
    // magic bytes JPEG
    if (bin.charCodeAt(0) !== 0xff || bin.charCodeAt(1) !== 0xd8 || bin.charCodeAt(2) !== 0xff)
      return json(400, { error: 'Bukan file JPEG.' });
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

    const list = await bacaIndex(kv);
    if (list.length >= MAKS_FOTO) return json(413, { error: 'Galeri penuh (maks ' + MAKS_FOTO + ' foto).' });
    const foto = { id: idBaru(), ts: Date.now(), nama: String(body.nama || '').slice(0, 120) };
    await kv.put(PREFIX + foto.id, bytes.buffer);
    list.push(foto);
    await kv.put(INDEX, JSON.stringify(list));
    return json(200, { ok: true, photo: foto });
  }

  if (request.method === 'DELETE') {
    if (!/^[a-z0-9]{8,40}$/.test(id)) return json(400, { error: 'id tidak valid.' });
    const list = await bacaIndex(kv);
    await kv.put(INDEX, JSON.stringify(list.filter(f => f.id !== id)));
    await kv.delete(PREFIX + id);
    return json(200, { ok: true });
  }

  return json(405, { error: 'method' });
}
