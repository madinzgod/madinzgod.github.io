// Serbaguna — download video sosmed. Cloudflare Pages Function.
// GET  /api/unduh?url=<link>            -> {ok,platform,judul,thumbnail,media:[{label,url,jenis}]}
// GET  /api/unduh?file=<url>&nama=<n>   -> stream file sebagai attachment (hanya CDN sosmed)
// GET  /api/unduh?thumb=<url>           -> proxy thumbnail (hanya CDN sosmed)
// Hanya link publik TikTok/Instagram/Facebook/X/YouTube/Threads/Pinterest/
// Reddit/Snapchat. Tanpa API key pihak ketiga: halaman publik dibaca server,
// URL media diekstrak dari metadata/JSON yang memang dikirim ke browser.

const HOST_LINK = [
  'tiktok.com', 'instagram.com', 'facebook.com', 'fb.watch', 'fb.com',
  'twitter.com', 'x.com', 'youtube.com', 'youtu.be', 'threads.net',
  'threads.com', 'pinterest.com', 'pin.it', 'reddit.com', 'redd.it',
  'snapchat.com'
];
const HOST_CDN = [
  'tiktokcdn.com', 'tiktokcdn-us.com', 'tiktokcdn-eu.com', 'tiktokv.com', 'muscdn.com', 'tiktok.com',
  'byteoversea.com', 'akamaized.net', 'fbcdn.net', 'cdninstagram.com',
  'twimg.com', 'googlevideo.com', 'pinimg.com', 'redditmedia.com',
  'redd.it', 'snapchat.com', 'sc-cdn.net', 'ytimg.com', 'ggpht.com'
];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function json(status, obj) {
  return new Response(JSON.stringify(obj), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  });
}
function hostCocok(host, daftar) {
  host = String(host || '').toLowerCase();
  return daftar.some(d => host === d || host.endsWith('.' + d));
}
function platformDari(host) {
  host = host.toLowerCase();
  if (host.includes('tiktok')) return 'TikTok';
  if (host.includes('instagram')) return 'Instagram';
  if (host.includes('facebook') || host.includes('fb.')) return 'Facebook';
  if (host.includes('twitter') || host === 'x.com' || host.endsWith('.x.com')) return 'X';
  if (host.includes('youtube') || host.includes('youtu.be')) return 'YouTube';
  if (host.includes('threads')) return 'Threads';
  if (host.includes('pinterest') || host.includes('pin.it')) return 'Pinterest';
  if (host.includes('reddit') || host.includes('redd.it')) return 'Reddit';
  if (host.includes('snapchat')) return 'Snapchat';
  return 'Sosmed';
}
function bersihUrl(s) {
  if (!s) return '';
  s = String(s)
    .replace(/\\u002[fF]/g, '/').replace(/\\\//g, '/')
    .replace(/\\u0026/g, '&').replace(/&amp;/g, '&')
    .replace(/\\u003[dD]/g, '=').trim();
  return /^https:\/\//i.test(s) ? s : '';
}
function meta(html, nama) {
  const pola = [
    new RegExp('<meta[^>]+(?:property|name)=["\']' + nama + '["\'][^>]+content=["\']([^"\']+)["\']', 'i'),
    new RegExp('<meta[^>]+content=["\']([^"\']+)["\'][^>]+(?:property|name)=["\']' + nama + '["\']', 'i')
  ];
  for (const p of pola) { const m = html.match(p); if (m) return bersihUrl(m[1]) || m[1]; }
  return '';
}
function ambilSemua(html, pola) {
  const out = []; let m;
  const re = new RegExp(pola.source, pola.flags.includes('g') ? pola.flags : pola.flags + 'g');
  while ((m = re.exec(html)) && out.length < 40) { const u = bersihUrl(m[1]); if (u) out.push(u); }
  return out;
}
async function ambilHalaman(url) {
  const r = await fetch(url, {
    headers: {
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
      'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8'
    },
    redirect: 'follow'
  });
  const teks = await r.text();
  return { status: r.status, urlAkhir: r.url || url, html: teks.slice(0, 4000000) };
}

// --- X/Twitter: API embed publik (syndication) ---
async function dariX(url) {
  const m = url.pathname.match(/status(?:es)?\/(\d+)/);
  if (!m) return null;
  const id = m[1];
  const token = ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
  const r = await fetch('https://cdn.syndication.twimg.com/tweet-result?id=' + id +
    '&lang=id&token=' + token, { headers: { 'User-Agent': UA } });
  if (!r.ok) return null;
  const d = await r.json();
  const media = [];
  let thumbnail = '';
  for (const md of (d.mediaDetails || [])) {
    if (md.media_url_https && !thumbnail) thumbnail = md.media_url_https;
    const varian = ((md.video_info || {}).variants || [])
      .filter(v => v.content_type === 'video/mp4' && v.url)
      .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
    varian.forEach((v, i) => media.push({
      label: 'Video MP4' + (v.bitrate ? ' · ' + Math.round(v.bitrate / 1000) + ' kbps' : '') +
        (i === 0 ? ' (terbaik)' : ''),
      url: v.url, jenis: 'video'
    }));
  }
  if (!media.length) return null;
  return { judul: (d.text || 'Video X').slice(0, 140), thumbnail, media };
}

// --- YouTube: innertube player (klien Android), format muxed ada suaranya ---
async function dariYouTube(url) {
  let id = url.searchParams.get('v') || '';
  if (!id) { const m = url.pathname.match(/\/(?:shorts|live|embed|v)\/([\w-]{6,})/); if (m) id = m[1]; }
  if (!id && url.hostname.includes('youtu.be')) id = url.pathname.slice(1);
  if (!id) return null;
  const r = await fetch('https://www.youtube.com/youtubei/v1/player?key=AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'com.google.android.youtube/19.09.37 (Linux; U; Android 11) gzip' },
    body: JSON.stringify({
      videoId: id,
      context: { client: { clientName: 'ANDROID', clientVersion: '19.09.37', androidSdkVersion: 30, hl: 'id', gl: 'ID' } }
    })
  });
  if (!r.ok) return null;
  const d = await r.json();
  const format = ((d.streamingData || {}).formats || []).filter(f => f.url);
  if (!format.length) return null;
  const media = format
    .sort((a, b) => (b.height || 0) - (a.height || 0))
    .map(f => ({
      label: 'Video MP4' + (f.height ? ' · ' + f.height + 'p' : '') + ' (ada suara)',
      url: f.url, jenis: 'video'
    }));
  const thumbs = (((d.videoDetails || {}).thumbnail || {}).thumbnails || []);
  return {
    judul: (d.videoDetails || {}).title || 'Video YouTube',
    thumbnail: thumbs.length ? thumbs[thumbs.length - 1].url : '',
    media
  };
}

// --- Reddit: .json publik ---
async function dariReddit(url) {
  const bersih = url.origin + url.pathname.replace(/\/$/, '');
  const r = await fetch(bersih + '.json?raw_json=1', { headers: { 'User-Agent': UA } });
  if (!r.ok) return null;
  const d = await r.json();
  const post = d && d[0] && d[0].data && d[0].data.children &&
    d[0].data.children[0] && d[0].data.children[0].data;
  if (!post) return null;
  const rv = (post.secure_media || {}).reddit_video || (post.media || {}).reddit_video;
  if (!rv || !rv.fallback_url) return null;
  return {
    judul: post.title || 'Video Reddit',
    thumbnail: /^https:\/\//.test(post.thumbnail || '') ? post.thumbnail : '',
    media: [{ label: 'Video MP4' + (rv.height ? ' · ' + rv.height + 'p' : '') + ' (tanpa suara)',
      url: rv.fallback_url, jenis: 'video' }]
  };
}

function ekstrakUmum(html, platform) {
  const media = [];
  const tambah = (label, url, jenis) => {
    url = bersihUrl(url);
    if (url && !media.some(x => x.url === url)) media.push({ label, url, jenis: jenis || 'video' });
  };
  if (platform === 'TikTok') {
    // URL /aweme/v1/play/ bisa diunduh langsung; playAddr CDN butuh cookie sesi
    const aweme = [];
    for (const blok of html.matchAll(/"UrlList"\s*:\s*\[([^\]]+)\]/g))
      for (const m of blok[1].matchAll(/"([^"]+)"/g)) {
        const u = bersihUrl(m[1]);
        if (u && u.includes('/aweme/v1/play/') && !aweme.some(x => x.split('file_id=')[1] === u.split('file_id=')[1])) aweme.push(u);
      }
    aweme.slice(0, 3).forEach((u, i) => tambah('Video MP4 tanpa watermark' + (aweme.length > 1 ? ' · kualitas ' + (i + 1) : ''), u));
    if (!aweme.length)
      for (const u of ambilSemua(html, /"playAddr"\s*:\s*"([^"]+)"/).slice(0, 1)) tambah('Video MP4 (tanpa watermark)', u);
    for (const u of ambilSemua(html, /"playUrl"\s*:\s*"([^"]+)"/).slice(0, 1)) tambah('Audio saja (MP3)', u, 'audio');
  }
  if (platform === 'Instagram' || platform === 'Threads') {
    for (const u of ambilSemua(html, /"video_url"\s*:\s*"([^"]+)"/)) tambah('Video MP4', u);
    for (const u of ambilSemua(html, /"videoUrl"\s*:\s*"([^"]+)"/)) tambah('Video MP4', u);
  }
  if (platform === 'Facebook') {
    for (const u of ambilSemua(html, /"browser_native_hd_url"\s*:\s*"([^"]+)"/)) tambah('Video MP4 · HD', u);
    for (const u of ambilSemua(html, /"playable_url_quality_hd"\s*:\s*"([^"]+)"/)) tambah('Video MP4 · HD', u);
    for (const u of ambilSemua(html, /"browser_native_sd_url"\s*:\s*"([^"]+)"/)) tambah('Video MP4 · SD', u);
    for (const u of ambilSemua(html, /"playable_url"\s*:\s*"([^"]+)"/)) tambah('Video MP4', u);
  }
  tambah('Video MP4', meta(html, 'og:video:secure_url'));
  tambah('Video MP4', meta(html, 'og:video:url'));
  tambah('Video MP4', meta(html, 'og:video'));
  tambah('Video MP4', meta(html, 'twitter:player:stream'));
  for (const u of ambilSemua(html, /"contentUrl"\s*:\s*"([^"]+\.mp4[^"]*)"/)) tambah('Video MP4', u);
  if (!media.length) {
    // cadangan: URL .mp4 CDN apa pun di halaman
    for (const u of ambilSemua(html, /"(https:\\?\/\\?\/[^"]+\.mp4[^"]*)"/)) {
      try { if (hostCocok(new URL(u).hostname, HOST_CDN)) tambah('Video MP4', u); } catch (e) {}
      if (media.length >= 4) break;
    }
  }
  return media.slice(0, 8);
}

async function selesaikan(link) {
  let url;
  try { url = new URL(link); } catch (e) { return json(400, { ok: false, error: 'Linknya tidak valid. Tempel link video yang benar.' }); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    return json(400, { ok: false, error: 'Linknya tidak valid.' });
  if (!hostCocok(url.hostname, HOST_LINK))
    return json(400, { ok: false, error: 'Link itu bukan dari sosmed yang didukung. Coba link TikTok, Instagram, Facebook, X, YouTube, Threads, Pinterest, Reddit, atau Snapchat.' });
  const platform = platformDari(url.hostname);
  try {
    let hasil = null;
    if (platform === 'X') hasil = await dariX(url).catch(() => null);
    else if (platform === 'YouTube') hasil = await dariYouTube(url).catch(() => null);
    else if (platform === 'Reddit') hasil = await dariReddit(url).catch(() => null);
    if (!hasil || !hasil.media.length) {
      const hal = await ambilHalaman(url.href);
      let media = ekstrakUmum(hal.html, platform);
      let judul = meta(hal.html, 'og:title') || meta(hal.html, 'twitter:title') || '';
      let thumbnail = meta(hal.html, 'og:image') || meta(hal.html, 'twitter:image') || '';
      if (platform === 'TikTok') {
        const unesc = x => { try { return JSON.parse('"' + x + '"'); } catch (e) { return x; } };
        const desc = [...hal.html.matchAll(/"desc"\s*:\s*"([^"]+)"/g)].map(m => unesc(m[1])).find(x => x.trim());
        if (desc) judul = desc;
        const cover = hal.html.match(/"(?:cover|dynamicCover)"\s*:\s*"([^"]+)"/);
        if (cover) thumbnail = bersihUrl(cover[1]);
      }
      if (!judul) judul = ((hal.html.match(/<title[^>]*>([^<]+)<\/title>/i) || [])[1] || '').trim();
      if (!media.length && platform === 'Instagram') {
        const m = hal.urlAkhir.match(/\/(?:p|reel|reels|tv)\/([\w-]+)/);
        if (m) {
          const emb = await ambilHalaman('https://www.instagram.com/p/' + m[1] + '/embed/captioned/');
          media = ekstrakUmum(emb.html, platform);
          if (!thumbnail) thumbnail = meta(emb.html, 'og:image');
        }
      }
      if (!media.length && platform === 'TikTok') {
        // kadang halaman utama kosong; oEmbed memastikan videonya ada
        const oe = await fetch('https://www.tiktok.com/oembed?url=' + encodeURIComponent(hal.urlAkhir),
          { headers: { 'User-Agent': UA } }).catch(() => null);
        if (oe && oe.ok) {
          const d = await oe.json().catch(() => ({}));
          judul = judul || d.title || '';
          thumbnail = thumbnail || d.thumbnail_url || '';
        }
      }
      hasil = { judul, thumbnail, media };
    }
    if (!hasil.media.length)
      return json(404, { ok: false, error: 'Videonya tidak ketemu. Pastikan postingannya publik (bukan privat/teman saja), lalu coba lagi.' });
    return json(200, {
      ok: true, platform,
      judul: String(hasil.judul || ('Video ' + platform)).replace(/\s+/g, ' ').slice(0, 160),
      thumbnail: bersihUrl(hasil.thumbnail),
      media: hasil.media
    });
  } catch (e) {
    return json(502, { ok: false, error: 'Gagal mengambil video dari ' + platform + '. Coba lagi sebentar lagi.' });
  }
}

async function proksi(request, target, namaFile) {
  let url;
  try { url = new URL(target); } catch (e) { return json(400, { ok: false, error: 'URL tidak valid.' }); }
  if (url.protocol !== 'https:' || !hostCocok(url.hostname, HOST_CDN))
    return json(403, { ok: false, error: 'URL itu tidak boleh diunduh lewat sini.' });
  const headers = { 'User-Agent': UA, 'Referer': 'https://www.tiktok.com/' };
  const range = request.headers.get('Range');
  if (range) headers['Range'] = range;
  const r = await fetch(url.href, { headers, redirect: 'follow' });
  if (!r.ok && r.status !== 206) return json(502, { ok: false, error: 'File gagal diambil (' + r.status + '). Link videonya mungkin sudah kedaluwarsa, ambil ulang.' });
  // TikTok kadang memblokir IP server dan membalas halaman HTML:
  // alihkan browser pengunjung langsung ke file-nya (IP pengunjung lolos).
  if (namaFile && (r.headers.get('Content-Type') || '').includes('text/html'))
    return Response.redirect(url.href, 302);
  const keluar = new Headers();
  keluar.set('Content-Type', r.headers.get('Content-Type') || 'application/octet-stream');
  const len = r.headers.get('Content-Length'); if (len) keluar.set('Content-Length', len);
  const cr = r.headers.get('Content-Range'); if (cr) keluar.set('Content-Range', cr);
  keluar.set('Accept-Ranges', 'bytes');
  if (namaFile) {
    const aman = namaFile.replace(/[^\w\- .]+/g, '').trim().slice(0, 80) || 'video';
    keluar.set('Content-Disposition', 'attachment; filename="' + aman + '"');
  }
  keluar.set('Cache-Control', namaFile ? 'no-store' : 'public, max-age=86400');
  return new Response(r.body, { status: r.status, headers: keluar });
}

export async function onRequest(context) {
  const { request } = context;
  const u = new URL(request.url);
  if (request.method === 'POST') {
    let body = {};
    try { body = await request.json(); } catch (e) {}
    return selesaikan(String(body.url || ''));
  }
  const file = u.searchParams.get('file');
  if (file) return proksi(request, file, u.searchParams.get('nama') || 'video.mp4');
  const thumb = u.searchParams.get('thumb');
  if (thumb) return proksi(request, thumb, '');
  const link = u.searchParams.get('url');
  if (link) return selesaikan(link);
  return json(200, { ok: true, layanan: 'unduh-video-sosmed' });
}
