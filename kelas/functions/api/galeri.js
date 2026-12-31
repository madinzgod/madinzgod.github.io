// Galeri shared Class F — Cloudflare Pages Function.
// Foto & video disimpan di Workers KV binding CLASSF_KV, tampil di semua perangkat.
// GET    /api/galeri            -> daftar foto/video
// GET    /api/galeri?id=<id>    -> file foto/video (dukung Range untuk video)
// POST   /api/galeri?nama=<nama> body biner foto JPEG / video MP4, WebM, MOV
// POST   /api/galeri {data,nama}-> tambah foto (format lama, dataURL JPEG)
// DELETE /api/galeri?id=<id>    -> hapus foto/video
const INDEX = 'galeri:index';
const PREFIX = 'galeri:foto:';
const MAKS_ITEM = 500;
const MAKS_FOTO_BYTE = 1500 * 1024;
const MAKS_VIDEO_BYTE = 24 * 1024 * 1024; // di bawah batas nilai KV 25 MiB
const MIME_VIDEO = {
  'video/mp4': 'mp4',
  'video/x-m4v': 'mp4',
  'video/quicktime': 'mp4',
  'video/3gpp': 'mp4',
  'video/webm': 'webm'
};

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
function jenisDariMime(mime) {
  return mime && mime.startsWith('video/') ? 'video' : 'foto';
}
function validasi(bytes, mime) {
  if (!bytes || bytes.length < 100) return false;
  if (mime === 'image/jpeg')
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const wadah = MIME_VIDEO[mime];
  if (wadah === 'mp4')
    return bytes.length > 12 &&
      bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70; // ftyp
  if (wadah === 'webm')
    return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3; // EBML
  return false;
}

export async function onRequest(context) {
  const { request, env } = context;
  const kv = env.CLASSF_KV;
  const url = new URL(request.url);
  const id = url.searchParams.get('id') || '';

  if (request.method === 'GET' && id) {
    if (!kv) return json(503, { error: 'Galeri belum diaktifkan.' });
    if (!/^[a-z0-9]{8,40}$/.test(id)) return json(400, { error: 'id tidak valid.' });
    const list = await bacaIndex(kv);
    const meta = list.find(f => f.id === id) || {};
    const mime = meta.mime || 'image/jpeg';
    const buf = await kv.get(PREFIX + id, 'arrayBuffer');
    if (!buf) return json(404, { error: 'Foto/video tidak ditemukan.' });
    const total = buf.byteLength;
    const headers = {
      'Content-Type': mime,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Accept-Ranges': 'bytes',
      'Content-Disposition': 'inline'
    };
    const range = request.headers.get('Range') || '';
    const m = range.match(/^bytes=(\d*)-(\d*)$/);
    if (m && (m[1] !== '' || m[2] !== '')) {
      let awal, akhir;
      if (m[1] === '') { // suffix: N byte terakhir
        const n = parseInt(m[2], 10);
        awal = Math.max(0, total - n); akhir = total - 1;
      } else {
        awal = parseInt(m[1], 10);
        akhir = m[2] === '' ? total - 1 : Math.min(parseInt(m[2], 10), total - 1);
      }
      if (awal > akhir || awal >= total) {
        return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + total } });
      }
      const potong = buf.slice(awal, akhir + 1);
      headers['Content-Range'] = 'bytes ' + awal + '-' + akhir + '/' + total;
      headers['Content-Length'] = String(potong.byteLength);
      return new Response(potong, { status: 206, headers });
    }
    headers['Content-Length'] = String(total);
    return new Response(buf, { headers });
  }

  if (request.method === 'GET') {
    if (!kv) return json(200, { configured: false, photos: [] });
    const list = await bacaIndex(kv);
    list.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    return json(200, {
      configured: true,
      photos: list.map(f => ({
        id: f.id, ts: f.ts || 0, nama: String(f.nama || '').slice(0, 120),
        jenis: f.jenis || jenisDariMime(f.mime), mime: f.mime || 'image/jpeg'
      }))
    });
  }

  if (!kv) return json(503, { error: 'Galeri belum diaktifkan: KV binding CLASSF_KV belum dipasang di Cloudflare.' });

  if (request.method === 'POST') {
    const tipe = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    let bytes, mime, nama;
    if (tipe === 'image/jpeg' || MIME_VIDEO[tipe]) {
      mime = tipe;
      nama = url.searchParams.get('nama') || '';
      const buf = await request.arrayBuffer();
      bytes = new Uint8Array(buf);
    } else {
      // format lama: JSON dataURL JPEG dari klien yang belum ter-update
      let body = {};
      try { body = await request.json(); } catch (e) {}
      const data = typeof body.data === 'string' ? body.data : '';
      const m = data.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
      if (!m) return json(400, { error: 'Foto/video tidak valid.' });
      let bin;
      try { bin = atob(m[1]); } catch (e) { return json(400, { error: 'Foto tidak valid.' }); }
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      mime = 'image/jpeg';
      nama = body.nama || '';
    }
    const jenis = jenisDariMime(mime);
    const maks = jenis === 'video' ? MAKS_VIDEO_BYTE : MAKS_FOTO_BYTE;
    if (bytes.length > maks)
      return json(413, { error: jenis === 'video' ? 'Video terlalu besar (maks 24 MB).' : 'Foto terlalu besar.' });
    if (!validasi(bytes, mime))
      return json(400, { error: jenis === 'video' ? 'Format video tidak didukung. Pakai MP4, WebM, atau MOV.' : 'Bukan file JPEG.' });

    const list = await bacaIndex(kv);
    if (list.length >= MAKS_ITEM) return json(413, { error: 'Galeri penuh (maks ' + MAKS_ITEM + ' foto/video).' });
    const item = {
      id: idBaru(), ts: Date.now(), nama: String(nama || '').slice(0, 120),
      jenis, mime, ukuran: bytes.length
    };
    await kv.put(PREFIX + item.id, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    list.push(item);
    await kv.put(INDEX, JSON.stringify(list));
    return json(200, { ok: true, photo: item });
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
