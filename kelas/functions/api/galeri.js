// Galeri shared Class F — Cloudflare Pages Function.
// Foto & video disimpan di Workers KV binding CLASSF_KV, tampil di semua perangkat.
// Tanpa batas jumlah item. File besar diunggah per potongan (chunk) supaya
// melewati batas nilai KV 25 MiB; potongan digabung lagi saat diputar/diunduh,
// Range dilayani hanya dari potongan yang dibutuhkan (seek video tetap jalan).
// GET    /api/galeri                     -> daftar foto/video
// GET    /api/galeri?id=<id>             -> file foto/video (dukung Range)
// GET    /api/galeri?id=<id>&unduh=1     -> download file (attachment)
// POST   /api/galeri?nama=<nama>         body biner foto JPEG / video (<=24 MiB)
// POST   /api/galeri {data,nama}         -> tambah foto (format lama, dataURL JPEG)
// POST   /api/galeri?aksi=mulai&nama=&mime=&ukuran=&bagian=  -> mulai unggah besar
// POST   /api/galeri?aksi=bagian&id=&n=  body potongan file (<=20 MiB)
// POST   /api/galeri?aksi=selesai&id=    -> selesaikan unggah besar
// DELETE /api/galeri?id=<id>             -> hapus foto/video (+ semua potongannya)
const INDEX = 'galeri:index';          // format lama (sebelum metadata per item)
const PREFIX_LAMA = 'galeri:foto:';    // format lama
const PREFIX_ITEM = 'galeri:item:';    // nilai = file utuh, atau "chunk" bila berpotongan
const PREFIX_BAGIAN = 'galeri:bagian:'; // galeri:bagian:<id>:<n>
const PREFIX_SESI = 'galeri:sesi:';    // unggah besar yang belum selesai
const MAKS_SEKALI_BYTE = 24 * 1024 * 1024;  // satu nilai KV maks 25 MiB
const MAKS_BAGIAN_BYTE = 20 * 1024 * 1024;
const MAKS_FILE_BYTE = 2 * 1024 * 1024 * 1024; // pengaman saja; praktis tanpa batas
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
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff' }
  });
}
// --- hardening audit 2 Jan 2027 ---
const _hits = new Map();
function _rate(request, kunci, maks) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const slot = Math.floor(Date.now() / 60000);
  const k = kunci + ':' + ip + ':' + slot;
  const n = (_hits.get(k) || 0) + 1;
  _hits.set(k, n);
  if (_hits.size > 8000) for (const x of _hits.keys()) if (!x.endsWith(':' + slot)) _hits.delete(x);
  return n > maks;
}
function _originOk(request) {
  const asal = request.headers.get('Origin') || '';
  if (!asal) return (request.headers.get('Sec-Fetch-Site') || '') === 'same-origin';
  try { const h = new URL(asal).host;
    return h === 'fluentf.cv' || h.endsWith('.fluentf.cv') || h.endsWith('.pages.dev');
  } catch (e) { return false; }
}
function tokenBaru() {
  const b = new Uint8Array(18); crypto.getRandomValues(b);
  return [...b].map(x => x.toString(36).padStart(2, '0')).join('');
}
async function hashToken(tok) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('galeri-hapus:' + tok));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
}
async function cookieEditValid(request, env) {
  if (!env.EDIT_PASSWORD) return false;
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.EDIT_PASSWORD),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('classf-edit-v1'));
  const tok = [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
  const cookie = (request.headers.get('Cookie') || '').split(';').map(x => x.trim())
    .find(x => x.startsWith('classf_edit='));
  return !!(cookie && cookie.slice(12) === tok);
}
async function bacaIndexLama(kv) {
  try {
    const raw = await kv.get(INDEX);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter(x => x && typeof x.id === 'string') : [];
  } catch (e) { return []; }
}
async function daftarKunci(kv, prefix) {
  const out = [];
  let cursor;
  do {
    const r = await kv.list({ prefix, cursor, limit: 1000 });
    for (const k of r.keys) out.push(k);
    cursor = r.list_complete ? undefined : r.cursor;
  } while (cursor);
  return out;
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
const idValid = id => /^[a-z0-9]{8,40}$/.test(id);
const kunciBagian = (id, n) => PREFIX_BAGIAN + id + ':' + String(n).padStart(6, '0');

async function metaItem(kv, id) {
  const r = await kv.getWithMetadata(PREFIX_ITEM + id, 'arrayBuffer');
  if (r && r.metadata) return { meta: r.metadata, nilai: r.value };
  return null;
}

// Sajikan rentang [awal, akhir] dari file berpotongan sebagai stream;
// hanya potongan yang dibutuhkan yang diambil (seek video tetap ringan).
function sajikanBerpotongan(kv, id, meta, awal, akhir, headers, adaRange) {
  const ukuranBagian = meta.ukuranBagian;
  let n = Math.floor(awal / ukuranBagian);
  const nAkhir = Math.floor(akhir / ukuranBagian);
  const stream = new ReadableStream({
    async pull(controller) {
      if (n > nAkhir) { controller.close(); return; }
      const buf = await kv.get(kunciBagian(id, n), 'arrayBuffer');
      if (!buf) { controller.error(new Error('Potongan file hilang.')); return; }
      const mulai = n === Math.floor(awal / ukuranBagian) ? awal - n * ukuranBagian : 0;
      const selesai = n === nAkhir ? akhir - n * ukuranBagian + 1 : buf.byteLength;
      n++;
      controller.enqueue(new Uint8Array(buf.slice(mulai, selesai)));
    }
  });
  headers['Content-Length'] = String(akhir - awal + 1);
  if (adaRange) {
    headers['Content-Range'] = 'bytes ' + awal + '-' + akhir + '/' + meta.ukuran;
    return new Response(stream, { status: 206, headers });
  }
  return new Response(stream, { headers });
}

export async function onRequest(context) {
  const { request, env } = context;
  const kv = env.CLASSF_KV;
  const url = new URL(request.url);
  const id = url.searchParams.get('id') || '';

  if (request.method === 'GET' && id) {
    if (!kv) return json(503, { error: 'Galeri belum diaktifkan.' });
    if (!idValid(id)) return json(400, { error: 'id tidak valid.' });
    const item = await metaItem(kv, id);
    let meta, bufUtuh = null;
    if (item) { meta = item.meta; bufUtuh = item.nilai; }
    else {
      const lama = (await bacaIndexLama(kv)).find(f => f.id === id);
      if (!lama) return json(404, { error: 'Foto/video tidak ditemukan.' });
      meta = lama;
      bufUtuh = await kv.get(PREFIX_LAMA + id, 'arrayBuffer');
      if (!bufUtuh) return json(404, { error: 'Foto/video tidak ditemukan.' });
    }
    const unduh = url.searchParams.get('unduh') === '1';
    const ext = { 'image/jpeg': 'jpg', 'video/mp4': 'mp4', 'video/x-m4v': 'mp4',
      'video/quicktime': 'mov', 'video/3gpp': '3gp', 'video/webm': 'webm' }[meta.mime] ||
      (meta.jenis === 'video' ? 'mp4' : 'jpg');
    let namaFile = String(meta.nama || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim();
    if (!namaFile) namaFile = 'class-f-' + (meta.jenis === 'video' ? 'video' : 'foto');
    if (!new RegExp('\\.' + ext + '$', 'i').test(namaFile))
      namaFile = namaFile.replace(/\.[a-z0-9]{2,5}$/i, '') + '.' + ext;
    const headers = {
      'Content-Type': meta.mime || 'image/jpeg',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Accept-Ranges': 'bytes',
      'Content-Disposition': unduh
        ? 'attachment; filename="' + namaFile.replace(/"/g, '') + '"; filename*=UTF-8\'\'' + encodeURIComponent(namaFile)
        : 'inline'
    };
    const total = meta.ukuran || (bufUtuh ? bufUtuh.byteLength : 0);
    const range = request.headers.get('Range') || '';
    const m = range.match(/^bytes=(\d*)-(\d*)$/);
    let awal = 0, akhir = total - 1, adaRange = false;
    if (m && (m[1] !== '' || m[2] !== '')) {
      adaRange = true;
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
    }
    if (meta.bagian > 1)
      return sajikanBerpotongan(kv, id, meta, awal, akhir, headers, adaRange);
    if (!bufUtuh) return json(404, { error: 'Foto/video tidak ditemukan.' });
    if (adaRange) {
      const potong = bufUtuh.slice(awal, akhir + 1);
      headers['Content-Range'] = 'bytes ' + awal + '-' + akhir + '/' + total;
      headers['Content-Length'] = String(potong.byteLength);
      return new Response(potong, { status: 206, headers });
    }
    headers['Content-Length'] = String(total);
    return new Response(bufUtuh, { headers });
  }

  if (request.method === 'GET') {
    if (!kv) return json(200, { configured: false, photos: [] });
    const kunci = await daftarKunci(kv, PREFIX_ITEM);
    const items = kunci
      .filter(k => k.metadata)
      .map(k => ({ id: k.name.slice(PREFIX_ITEM.length), ...k.metadata }));
    const sudahAda = new Set(items.map(f => f.id));
    for (const f of await bacaIndexLama(kv)) if (!sudahAda.has(f.id)) items.push(f);
    items.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    return json(200, {
      configured: true,
      photos: items.map(f => ({
        id: f.id, ts: f.ts || 0, nama: String(f.nama || '').slice(0, 120),
        jenis: f.jenis || jenisDariMime(f.mime), mime: f.mime || 'image/jpeg',
        ukuran: f.ukuran || 0
      }))
    });
  }

  if (!kv) return json(503, { error: 'Galeri belum diaktifkan: KV binding CLASSF_KV belum dipasang di Cloudflare.' });

  if (request.method === 'POST') {
    if (!_originOk(request)) return json(403, { error: 'Origin tidak diizinkan.' });
    const aksi = url.searchParams.get('aksi') || '';
    if (_rate(request, aksi === 'bagian' ? 'galeri-bagian' : 'galeri-unggah',
        aksi === 'bagian' ? 600 : 120))
      return json(429, { error: 'Terlalu banyak unggahan, tunggu sebentar.' });

    if (aksi === 'mulai') {
      const mime = (url.searchParams.get('mime') || '').toLowerCase();
      const ukuran = parseInt(url.searchParams.get('ukuran') || '0', 10);
      const bagian = parseInt(url.searchParams.get('bagian') || '0', 10);
      const ukuranBagian = parseInt(url.searchParams.get('ukuranBagian') || '0', 10);
      if (mime !== 'image/jpeg' && !MIME_VIDEO[mime])
        return json(400, { error: 'Format tidak didukung. Pakai foto, MP4, WebM, atau MOV.' });
      if (!(ukuran > 0) || ukuran > MAKS_FILE_BYTE || !(bagian >= 1) ||
          !(ukuranBagian > 0) || ukuranBagian > MAKS_BAGIAN_BYTE ||
          bagian !== Math.ceil(ukuran / ukuranBagian))
        return json(400, { error: 'Ukuran file tidak valid.' });
      const sesi = {
        id: idBaru(), ts: Date.now(), tokenHapus: tokenBaru(),
        nama: String(url.searchParams.get('nama') || '').slice(0, 120),
        jenis: jenisDariMime(mime), mime, ukuran, bagian, ukuranBagian
      };
      await kv.put(PREFIX_SESI + sesi.id, JSON.stringify(sesi), { expirationTtl: 86400 });
      return json(200, { ok: true, id: sesi.id });
    }

    if (aksi === 'bagian') {
      if (!idValid(id)) return json(400, { error: 'id tidak valid.' });
      const n = parseInt(url.searchParams.get('n') || '-1', 10);
      const sesiRaw = await kv.get(PREFIX_SESI + id);
      if (!sesiRaw) return json(404, { error: 'Sesi unggah tidak ditemukan, coba lagi.' });
      const sesi = JSON.parse(sesiRaw);
      if (!(n >= 0) || n >= sesi.bagian) return json(400, { error: 'Nomor potongan tidak valid.' });
      const harap = n === sesi.bagian - 1
        ? sesi.ukuran - n * sesi.ukuranBagian : sesi.ukuranBagian;
      if (Number(request.headers.get('Content-Length') || 0) > harap)
        return json(400, { error: 'Ukuran potongan tidak cocok, coba lagi.' });
      const buf = await request.arrayBuffer();
      if (buf.byteLength !== harap)
        return json(400, { error: 'Ukuran potongan tidak cocok, coba lagi.' });
      if (n === 0 && !validasi(new Uint8Array(buf.slice(0, 1024)), sesi.mime)) {
        await kv.delete(PREFIX_SESI + id);
        return json(400, { error: sesi.jenis === 'video'
          ? 'Format video tidak didukung. Pakai MP4, WebM, atau MOV.' : 'Bukan file JPEG.' });
      }
      await kv.put(kunciBagian(id, n), buf);
      return json(200, { ok: true, n });
    }

    if (aksi === 'selesai') {
      if (!idValid(id)) return json(400, { error: 'id tidak valid.' });
      const sesiRaw = await kv.get(PREFIX_SESI + id);
      if (!sesiRaw) return json(404, { error: 'Sesi unggah tidak ditemukan, coba lagi.' });
      const sesi = JSON.parse(sesiRaw);
      const ada = await daftarKunci(kv, PREFIX_BAGIAN + id + ':');
      if (ada.length < sesi.bagian)
        return json(400, { error: 'Potongan belum lengkap (' + ada.length + '/' + sesi.bagian + '), coba lagi.' });
      const meta = {
        ts: sesi.ts, nama: sesi.nama, jenis: sesi.jenis, mime: sesi.mime,
        ukuran: sesi.ukuran, bagian: sesi.bagian, ukuranBagian: sesi.ukuranBagian,
        hapusHash: sesi.tokenHapus ? await hashToken(sesi.tokenHapus) : ''
      };
      await kv.put(PREFIX_ITEM + id, 'chunk', { metadata: meta });
      await kv.delete(PREFIX_SESI + id);
      const { hapusHash, ...metaPublik } = meta;
      return json(200, { ok: true, photo: { id, ...metaPublik }, tokenHapus: sesi.tokenHapus || '' });
    }

    // Unggah sekali jalan (file <= 24 MiB) + format lama JSON dataURL.
    const tipe = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    let bytes, mime, nama;
    if (tipe === 'image/jpeg' || MIME_VIDEO[tipe]) {
      mime = tipe;
      nama = url.searchParams.get('nama') || '';
      if (Number(request.headers.get('Content-Length') || 0) > MAKS_SEKALI_BYTE)
        return json(413, { error: 'File besar, unggah per potongan.' });
      bytes = new Uint8Array(await request.arrayBuffer());
    } else {
      if (Number(request.headers.get('Content-Length') || 0) > 36 * 1024 * 1024)
        return json(413, { error: 'File besar, unggah per potongan.' });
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
    if (bytes.length > MAKS_SEKALI_BYTE)
      return json(413, { error: 'File besar, unggah per potongan.' });
    if (!validasi(bytes, mime))
      return json(400, { error: jenis === 'video' ? 'Format video tidak didukung. Pakai MP4, WebM, atau MOV.' : 'Bukan file JPEG.' });
    const itemId = idBaru();
    const tokenHapus = tokenBaru();
    const meta = {
      ts: Date.now(), nama: String(nama || '').slice(0, 120),
      jenis, mime, ukuran: bytes.length, bagian: 1,
      hapusHash: await hashToken(tokenHapus)
    };
    await kv.put(PREFIX_ITEM + itemId,
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      { metadata: meta });
    const { hapusHash, ...metaPublik } = meta;
    return json(200, { ok: true, photo: { id: itemId, ...metaPublik }, tokenHapus });
  }

  if (request.method === 'DELETE') {
    if (!_originOk(request)) return json(403, { error: 'Origin tidak diizinkan.' });
    if (_rate(request, 'galeri-hapus', 15))
      return json(429, { error: 'Terlalu banyak penghapusan, tunggu sebentar.' });
    if (!idValid(id)) return json(400, { error: 'id tidak valid.' });
    const item = await metaItem(kv, id);
    const lamaArr = await bacaIndexLama(kv);
    const lamaItem = lamaArr.find(f => f.id === id);
    if (!item && !lamaItem) return json(404, { error: 'Foto/video tidak ditemukan.' });
    const meta = item ? item.meta : lamaItem;
    // Item baru: hanya pengunggah (token di perangkatnya) atau panel edit.
    // Item lama (sebelum token): tetap bisa dihapus seperti sebelumnya,
    // tapi masuk trash 7 hari sehingga bisa dipulihkan bila iseng.
    if (meta && meta.hapusHash) {
      const tok = request.headers.get('X-Token-Hapus') || '';
      const boleh = (tok && (await hashToken(tok)) === meta.hapusHash) ||
        (await cookieEditValid(request, env));
      if (!boleh)
        return json(403, { error: 'Foto/video ini hanya bisa dihapus dari perangkat pengunggahnya.' });
    }
    // Soft-delete: simpan salinan/meta ke trash TTL 7 hari dulu.
    try {
      const trashMeta = { ...meta, tsHapus: Date.now(), lama: !item };
      if (item && !(meta.bagian > 1) && item.nilai)
        await kv.put('galeri:trash:' + id, item.nilai,
          { expirationTtl: 7 * 24 * 3600, metadata: trashMeta });
      else if (!item) {
        const bufLama = await kv.get(PREFIX_LAMA + id, 'arrayBuffer');
        if (bufLama) await kv.put('galeri:trash:' + id, bufLama,
          { expirationTtl: 7 * 24 * 3600, metadata: trashMeta });
      } else
        await kv.put('galeri:trash:' + id, 'chunk',
          { expirationTtl: 7 * 24 * 3600, metadata: trashMeta });
    } catch (e) {}
    const bagian = meta && meta.bagian > 1 ? [] : await daftarKunci(kv, PREFIX_BAGIAN + id + ':');
    await Promise.all([
      kv.delete(PREFIX_ITEM + id),
      kv.delete(PREFIX_LAMA + id),
      kv.delete(PREFIX_SESI + id),
      ...bagian.map(k => kv.delete(k.name))
    ]);
    if (lamaArr.some(f => f.id === id))
      await kv.put(INDEX, JSON.stringify(lamaArr.filter(f => f.id !== id)));
    return json(200, { ok: true });
  }

  return json(405, { error: 'method' });
}
