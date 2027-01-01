// Serbaguna — download video dari sosmed/situs apa pun. Cloudflare Pages Function.
// GET  /api/unduh?url=<link>            -> {ok,platform,judul,thumbnail,media:[{label,url,jenis}]}
// GET  /api/unduh?file=<url>&nama=<n>   -> stream file media sebagai attachment
// GET  /api/unduh?thumb=<url>           -> proxy thumbnail
// Extractor umum: tidak terbatas daftar sosmed. Link publik apa pun dibaca,
// media dicari dari og:video/twitter:player, JSON-LD, <video>/<source>,
// JSON halaman (video_url, playable_url, playAddr, stream_url, dll),
// oEmbed discovery, iframe embed, sampai URL media langsung (mp4/webm/m3u8/dll).
// Platform besar (TikTok/IG/FB/X/YouTube/Reddit) tetap punya jalur khususnya.
// Host privat/localhost diblokir (anti-SSRF); proksi hanya melayani file media.

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const UA_BOT = 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)';
const UA_MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 ' +
  '(KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const EKST_VIDEO = /\.(mp4|webm|mov|m4v|mkv|avi|3gp)(\?|#|$)/i;
const EKST_STREAM = /\.(m3u8|mpd)(\?|#|$)/i;
const EKST_AUDIO = /\.(mp3|m4a|aac|ogg|opus|wav)(\?|#|$)/i;
const EKST_GAMBAR = /\.(jpe?g|png|webp|gif|avif)(\?|#|$)/i;

function json(status, obj) {
  return new Response(JSON.stringify(obj), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff' }
  });
}
// Rate limit memori isolate (rem banjir; pemakaian normal tidak terasa).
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
// Fetch dengan timeout + redirect manual tervalidasi host publik tiap hop
// (anti SSRF via redirect ke alamat privat).
async function fetchAman(url, opts, maksHop) {
  let kini = url;
  for (let hop = 0; hop <= (maksHop == null ? 5 : maksHop); hop++) {
    if (!urlPublik(kini)) throw new Error('host tidak publik');
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 15000);
    let r;
    try {
      r = await fetch(kini, { ...(opts || {}), redirect: 'manual', signal: ctrl.signal });
    } finally { clearTimeout(t); }
    if ([301, 302, 303, 307, 308].includes(r.status)) {
      const loc = r.headers.get('Location');
      if (!loc) return r;
      try { await r.body && r.body.cancel(); } catch (e) {}
      kini = new URL(loc, kini).href;
      continue;
    }
    return r;
  }
  throw new Error('terlalu banyak redirect');
}
async function bacaTeksCap(r, maks) {
  if (!r.body) return (await r.text()).slice(0, maks);
  const reader = r.body.getReader();
  const dec = new TextDecoder('utf-8', { fatal: false });
  let out = '', total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    out += dec.decode(value, { stream: true });
    if (total > maks) { try { await reader.cancel(); } catch (e) {} break; }
  }
  return out.slice(0, maks);
}
// --- anti-SSRF: hanya host publik ---
function hostPublik(host) {
  host = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') ||
      host.endsWith('.local') || host.endsWith('.internal') ||
      host.endsWith('.lan') || host.endsWith('.home') || host.endsWith('.corp') ||
      host.endsWith('.onion')) return false;
  if (!host.includes('.') && !host.includes(':')) return false; // nama tunggal = jaringan lokal
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 169 && b === 254) return false;                 // link-local / metadata
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && (b === 168 || b === 0)) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;       // CGNAT
    if (a === 198 && (b === 18 || b === 19)) return false;
    return true;
  }
  if (host.includes(':')) { // IPv6: hanya global unicast 2000::/3
    if (host === '::1' || host.startsWith('fe8') || host.startsWith('fe9') ||
        host.startsWith('fea') || host.startsWith('feb') ||
        host.startsWith('fc') || host.startsWith('fd') || host.startsWith('ff')) return false;
    return /^[23]/.test(host);
  }
  return true;
}
function urlPublik(s) {
  try {
    const u = new URL(s);
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || !hostPublik(u.hostname)) return null;
    return u;
  } catch (e) { return null; }
}
const NAMA_PLATFORM = [
  [/tiktok|douyin/, 'TikTok'], [/instagram/, 'Instagram'], [/facebook|fb\.watch|^fb\./, 'Facebook'],
  [/twitter|^x\.com$|\.x\.com$/, 'X'], [/youtube|youtu\.be/, 'YouTube'], [/threads/, 'Threads'],
  [/pinterest|pin\.it/, 'Pinterest'], [/reddit|redd\.it/, 'Reddit'], [/snapchat/, 'Snapchat'],
  [/vimeo/, 'Vimeo'], [/dailymotion|dai\.ly/, 'Dailymotion'], [/twitch/, 'Twitch'],
  [/linkedin/, 'LinkedIn'], [/tumblr/, 'Tumblr'], [/bilibili|b23\.tv/, 'Bilibili'],
  [/kwai|kuaishou/, 'Kwai'], [/likee/, 'Likee'], [/snackvideo/, 'SnackVideo'],
  [/lemon8/, 'Lemon8'], [/bsky\.app|bluesky/, 'Bluesky'], [/mastodon/, 'Mastodon'],
  [/t\.me|telegram/, 'Telegram'], [/vk\.com|vkvideo/, 'VK'], [/streamable/, 'Streamable'],
  [/rumble/, 'Rumble'], [/bitchute/, 'BitChute'], [/odysee/, 'Odysee'],
  [/twitch/, 'Twitch'], [/kick\.com/, 'Kick'], [/trovo/, 'Trovo'],
  [/weibo/, 'Weibo'], [/xiaohongshu|xhslink/, 'Xiaohongshu'], [/capcut/, 'CapCut'],
  [/soundcloud/, 'SoundCloud'], [/spotify/, 'Spotify'], [/imgur/, 'Imgur'],
  [/gfycat/, 'Gfycat'], [/tenor/, 'Tenor'], [/giphy/, 'GIPHY']
];
function platformDari(host) {
  host = String(host || '').toLowerCase();
  for (const [pola, nama] of NAMA_PLATFORM) if (pola.test(host)) return nama;
  const inti = host.replace(/^www\./, '').split('.')[0] || 'Sosmed';
  return inti.charAt(0).toUpperCase() + inti.slice(1);
}
function decodeEnt(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}
function bersihUrl(s, base) {
  if (!s) return '';
  s = decodeEnt(String(s))
    .replace(/\\u002[fF]/g, '/').replace(/\\\//g, '/')
    .replace(/\\u0026/g, '&').replace(/\\u003[dD]/g, '=')
    .replace(/\\u0022/g, '"').trim();
  if (s.startsWith('//')) s = 'https:' + s;
  try {
    const u = base ? new URL(s, base) : new URL(s);
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || !hostPublik(u.hostname)) return '';
    return u.href;
  } catch (e) { return ''; }
}
function meta(html, nama) {
  const pola = [
    new RegExp('<meta[^>]+(?:property|name)=["\']' + nama + '["\'][^>]+content=["\']([^"\']+)["\']', 'i'),
    new RegExp('<meta[^>]+content=["\']([^"\']+)["\'][^>]+(?:property|name)=["\']' + nama + '["\']', 'i')
  ];
  for (const p of pola) { const m = html.match(p); if (m) return decodeEnt(m[1]); }
  return '';
}
function ambilSemua(html, pola, base) {
  const out = []; let m;
  const re = new RegExp(pola.source, pola.flags.includes('g') ? pola.flags : pola.flags + 'g');
  while ((m = re.exec(html)) && out.length < 60) { const u = bersihUrl(m[1], base); if (u) out.push(u); }
  return out;
}
async function ambilHalaman(url, ua) {
  const r = await fetchAman(url, {
    headers: {
      'User-Agent': ua || UA,
      'Accept': 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
      'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8'
    }
  });
  const teks = await bacaTeksCap(r, 5000000);
  return { status: r.status, urlAkhir: r.url || url, html: teks };
}

// --- X/Twitter: API embed publik (syndication) ---
async function dariX(url) {
  const m = url.pathname.match(/status(?:es)?\/(\d+)/);
  if (!m) return null;
  const id = m[1];
  const token = ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
  const r = await fetchAman('https://cdn.syndication.twimg.com/tweet-result?id=' + id +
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
  const r = await fetchAman('https://www.youtube.com/youtubei/v1/player?key=AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8', {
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
  const r = await fetchAman(bersih + '.json?raw_json=1', { headers: { 'User-Agent': UA } });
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

function labelMedia(url, jenis) {
  const res = url.match(/(2160|1440|1080|720|540|480|360|240)p?\b/i);
  const akhiran = res ? ' · ' + res[1] + 'p' : '';
  if (EKST_STREAM.test(url)) return 'Streaming (HLS/DASH)' + akhiran;
  if (jenis === 'audio' || EKST_AUDIO.test(url)) return 'Audio saja';
  const ext = (url.match(EKST_VIDEO) || [])[1];
  return 'Video ' + (ext ? ext.toUpperCase() : 'MP4') + akhiran;
}

// Extractor umum: bekerja untuk sosmed/situs apa pun.
function ekstrakUmum(html, platform, base) {
  const media = [];
  const tambah = (label, url, jenis) => {
    url = bersihUrl(url, base);
    if (!url) return;
    if (/doubleclick|googlesyndication|\/ads?\//i.test(url)) return;
    const kunci = url.split('#')[0];
    if (media.some(x => x.url.split('#')[0] === kunci)) return;
    media.push({ label: label || labelMedia(url, jenis), url, jenis: jenis || (EKST_AUDIO.test(url) ? 'audio' : 'video') });
  };
  if (platform === 'TikTok') {
    // Kualitas asli tertinggi: urutkan bitrateInfo dari bitrate terbesar.
    const varian = [];
    for (const m of html.matchAll(/"Bitrate"\s*:\s*(\d+)[\s\S]{0,600}?"UrlList"\s*:\s*\[([^\]]+)\]/g)) {
      const urls = [...m[2].matchAll(/"([^"]+)"/g)].map(x => bersihUrl(x[1], base)).filter(Boolean);
      const dekat = html.slice(m.index, m.index + 900);
      const w = Number((dekat.match(/"Width"\s*:\s*(\d+)/) || [])[1] || 0);
      const h = Number((dekat.match(/"Height"\s*:\s*(\d+)/) || [])[1] || 0);
      if (urls.length) varian.push({ bitrate: Number(m[1]), url: urls[0], w, h });
    }
    varian.sort((a, b) => b.bitrate - a.bitrate || (b.w * b.h) - (a.w * a.h));
    const unik = varian.filter((v, i) => varian.findIndex(x => x.url.split('file_id=')[1] === v.url.split('file_id=')[1]) === i);
    unik.slice(0, 3).forEach((v, i) => tambah(
      'Video MP4 tanpa watermark' + (i === 0 ? ' · kualitas tertinggi' : ' · kualitas ' + (i + 1)) +
      (v.w ? ' · ' + v.w + 'x' + v.h : '') + ' · ' + Math.round(v.bitrate / 1000) + ' kbps', v.url));
    const aweme = [];
    for (const blok of html.matchAll(/"UrlList"\s*:\s*\[([^\]]+)\]/g))
      for (const m of blok[1].matchAll(/"([^"]+)"/g)) {
        const u = bersihUrl(m[1], base);
        if (u && u.includes('/aweme/v1/play/') && !aweme.some(x => x.split('file_id=')[1] === u.split('file_id=')[1])) aweme.push(u);
      }
    if (!unik.length) aweme.slice(0, 3).forEach((u, i) => tambah('Video MP4 tanpa watermark' + (aweme.length > 1 ? ' · kualitas ' + (i + 1) : ''), u));
    if (!aweme.length && !unik.length)
      for (const u of ambilSemua(html, /"playAddr"\s*:\s*"([^"]+)"/, base).slice(0, 1)) tambah('Video MP4 (tanpa watermark)', u);
    for (const u of ambilSemua(html, /"playUrl"\s*:\s*"([^"]+)"/, base).slice(0, 1)) tambah('Audio saja (MP3)', u, 'audio');
  }
  if (platform === 'Facebook') {
    for (const u of ambilSemua(html, /"browser_native_hd_url"\s*:\s*"([^"]+)"/, base)) tambah('Video MP4 · HD', u);
    for (const u of ambilSemua(html, /"playable_url_quality_hd"\s*:\s*"([^"]+)"/, base)) tambah('Video MP4 · HD', u);
    for (const u of ambilSemua(html, /"browser_native_sd_url"\s*:\s*"([^"]+)"/, base)) tambah('Video MP4 · SD', u);
  }
  // 0) video_versions (Instagram/Threads): ambil resolusi asli terbesar,
  // og:video sering versi burik/kompres.
  const versi = [];
  for (const m of html.matchAll(/\{[^{}]*"width"\s*:\s*(\d+)[^{}]*"height"\s*:\s*(\d+)[^{}]*"url"\s*:\s*"([^"]+)"[^{}]*\}/g)) {
    const u = bersihUrl(m[3], base);
    if (u && (EKST_VIDEO.test(u) || /\.mp4|video/i.test(u))) versi.push({ w: +m[1], h: +m[2], url: u });
  }
  for (const m of html.matchAll(/\{[^{}]*"url"\s*:\s*"([^"]+)"[^{}]*"width"\s*:\s*(\d+)[^{}]*"height"\s*:\s*(\d+)[^{}]*\}/g)) {
    const u = bersihUrl(m[1], base);
    if (u && (EKST_VIDEO.test(u) || /\.mp4|video/i.test(u))) versi.push({ w: +m[2], h: +m[3], url: u });
  }
  versi.sort((a, b) => (b.w * b.h) - (a.w * a.h));
  const versiUnik = versi.filter((v, i) => versi.findIndex(x => x.w === v.w && x.h === v.h) === i);
  versiUnik.slice(0, 3).forEach((v, i) => tambah(
    'Video MP4' + (i === 0 ? ' · kualitas tertinggi' : '') + ' · ' + v.w + 'x' + v.h, v.url));
  const sudahTertinggi = media.some(m => /kualitas tertinggi/.test(m.label));
  if (!sudahTertinggi) {
  // 1) Metadata standar (og:video, twitter:player) — dipakai hampir semua sosmed
  for (const nama of ['og:video:secure_url', 'og:video:url', 'og:video', 'twitter:player:stream'])
    tambah(null, meta(html, nama));
  // 2) Kunci JSON umum di halaman
  const KUNCI = 'video_url|videoUrl|playable_url|playableUrl|video_src|videoSrc|contentUrl|content_url|' +
    'download_url|downloadUrl|media_url|mediaUrl|file_url|fileUrl|stream_url|streamUrl|hls_url|hlsUrl|' +
    'playback_url|playbackUrl|mp4_url|mp4Url|video_file|videoFile|source_url|sourceUrl|play_addr|playAddr';
  for (const u of ambilSemua(html, new RegExp('"(?:' + KUNCI + ')"\\s*:\\s*"([^"]+)"'), base))
    if (EKST_VIDEO.test(u) || EKST_STREAM.test(u) || /\/video|\.mp4|play/i.test(u)) tambah(null, u);
  // play_addr: {url_list:[...]} ala TikTok/Douyin/Kwai
  for (const blok of html.matchAll(/"(?:url_list|UrlList)"\s*:\s*\[([^\]]+)\]/g))
    for (const m of blok[1].matchAll(/"([^"]+)"/g)) {
      const u = bersihUrl(m[1], base);
      if (u && (EKST_VIDEO.test(u) || u.includes('/play'))) tambah(null, u);
    }
  // 3) Tag <video>/<source> dan atribut data-*
  for (const u of ambilSemua(html, /<(?:video|source)[^>]+src=["']([^"']+)["']/i, base)) tambah(null, u);
  for (const u of ambilSemua(html, /data-(?:video|src|url|file|stream)[^=]*=["']([^"']+\.(?:mp4|webm|mov|m3u8)[^"']*)["']/i, base)) tambah(null, u);
  // 4) Cadangan: URL media apa pun di halaman (mp4/webm/mov/m3u8/mp3)
  if (media.length < 4) {
    for (const u of ambilSemua(html, /"(https?:\\?\/\\?\/[^"]+\.(?:mp4|webm|mov|m4v|m3u8|mpd)(?:\?[^"]*)?)"/i, base)) {
      if (/thumb|poster|sprite|avatar|preview[-_]?image/i.test(u)) continue;
      tambah(null, u);
      if (media.length >= 8) break;
    }
  }
  }
  // Audio hanya kalau belum ada video, atau memang ada kunci audio eksplisit
  if (!media.some(m => m.jenis === 'audio'))
    for (const u of ambilSemua(html, /"(?:audio_url|audioUrl|music_url|mp3_url)"\s*:\s*"([^"]+)"/, base).slice(0, 1))
      tambah('Audio saja', u, 'audio');
  // Video dulu, streaming belakangan, audio terakhir
  const skor = m => EKST_STREAM.test(m.url) ? 1 : (m.jenis === 'audio' ? 2 : 0);
  const mutu = m => {
    const teks = m.label + ' ' + m.url;
    const dim = teks.match(/(\d{3,4})x(\d{3,4})/);
    if (dim) return Number(dim[1]) * Number(dim[2]);
    const res = teks.match(/(2160|1440|1080|720|540|480|360|240)p?\b/i);
    if (res) return Number(res[1]) * Number(res[1]);
    if (/kualitas tertinggi|\bHD\b/i.test(teks)) return 1080 * 1080;
    if (/\bSD\b/i.test(teks)) return 480 * 480;
    const kbps = teks.match(/(\d+)\s*kbps/i);
    return kbps ? Number(kbps[1]) * 100 : 0;
  };
  return media.sort((a, b) => skor(a) - skor(b) || mutu(b) - mutu(a)).slice(0, 8);
}

function judulThumb(html, platform, base) {
  let judul = meta(html, 'og:title') || meta(html, 'twitter:title') || '';
  let thumbnail = bersihUrl(meta(html, 'og:image') || meta(html, 'twitter:image') ||
    meta(html, 'og:image:secure_url'), base);
  if (platform === 'TikTok') {
    const unesc = x => { try { return JSON.parse('"' + x + '"'); } catch (e) { return x; } };
    const desc = [...html.matchAll(/"desc"\s*:\s*"([^"]+)"/g)].map(m => unesc(m[1])).find(x => x.trim());
    if (desc) judul = desc;
    const cover = html.match(/"(?:cover|dynamicCover)"\s*:\s*"([^"]+)"/);
    if (cover) thumbnail = bersihUrl(cover[1], base) || thumbnail;
  }
  if (!judul) judul = decodeEnt(((html.match(/<title[^>]*>([^<]+)<\/title>/i) || [])[1] || '').trim());
  return { judul, thumbnail };
}

// oEmbed discovery + iframe embed: jalur umum Vimeo/Dailymotion/Streamable/dll
async function dariEmbed(html, platform, base) {
  const kandidat = [];
  const oe = html.match(/<link[^>]+type=["']application\/json\+oembed["'][^>]+href=["']([^"']+)["']/i) ||
             html.match(/<link[^>]+href=["']([^"']+)["'][^>]+type=["']application\/json\+oembed["']/i);
  if (oe) {
    const oeUrl = bersihUrl(oe[1], base);
    if (oeUrl) {
      const r = await fetchAman(oeUrl, { headers: { 'User-Agent': UA } }).catch(() => null);
      if (r && r.ok) {
        const d = await r.json().catch(() => ({}));
        const iframe = String(d.html || '').match(/src=["']([^"']+)["']/i);
        if (iframe) kandidat.push(bersihUrl(iframe[1], base));
        if (d.url && (EKST_VIDEO.test(d.url) || EKST_STREAM.test(d.url)))
          return { judul: d.title || '', thumbnail: bersihUrl(d.thumbnail_url, base),
                   media: [{ label: labelMedia(d.url), url: bersihUrl(d.url, base), jenis: 'video' }] };
        var judulOE = d.title || '', thumbOE = bersihUrl(d.thumbnail_url, base);
      }
    }
  }
  for (const u of ambilSemua(html, /<iframe[^>]+src=["']([^"']+)["']/i, base))
    if (/embed|player|video/i.test(u)) kandidat.push(u);
  for (const k of kandidat.filter(Boolean).slice(0, 3)) {
    if (!urlPublik(k)) continue;
    const hal = await ambilHalaman(k).catch(() => null);
    if (!hal) continue;
    const media = ekstrakUmum(hal.html, platform, hal.urlAkhir);
    if (media.length) {
      const jt = judulThumb(hal.html, platform, hal.urlAkhir);
      return { judul: (typeof judulOE !== 'undefined' && judulOE) || jt.judul,
               thumbnail: (typeof thumbOE !== 'undefined' && thumbOE) || jt.thumbnail, media };
    }
  }
  return null;
}

// --- Instagram: banyak jalur, karena IG sering memberi login wall acak ---
// Bentuk URL (reel/reels/p/tv) x UA pratinjau (bot WA/Telegram/Discord/FB
// biasanya diberi og:video), halaman embed, lalu API media publik.
async function dariInstagramApi(kode) {
  const abjad = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let id = 0n;
  for (const c of kode) { const i = abjad.indexOf(c); if (i < 0) return null; id = id * 64n + BigInt(i); }
  const r = await fetchAman('https://www.instagram.com/api/v1/media/' + id.toString() + '/info/', {
    headers: { 'User-Agent': UA_MOBILE, 'X-IG-App-ID': '936619743392459' }
  }).catch(() => null);
  if (!r || !r.ok) return null;
  const d = await r.json().catch(() => ({}));
  const item = (d.items || [])[0] || {};
  const versi = (item.video_versions || []).filter(v => v.url)
    .sort((a, b) => ((b.width||0)*(b.height||0)) - ((a.width||0)*(a.height||0)));
  if (versi.length) {
    const kandidat = ((item.image_versions2 || {}).candidates || []);
    return {
      judul: ((item.caption || {}).text || 'Video Instagram').slice(0, 140),
      thumbnail: (kandidat[0] || {}).url || '',
      media: versi.slice(0, 4).map((v, i) => ({
        label: 'Video MP4' + (i === 0 ? ' · kualitas tertinggi' : '') + (v.width ? ' · ' + v.width + 'x' + v.height : ''),
        url: v.url, jenis: 'video'
      }))
    };
  }
  for (const anak of (item.carousel_media || [])) {
    const v = (anak.video_versions || []).filter(x => x.url)
      .sort((a, b) => ((b.width||0)*(b.height||0)) - ((a.width||0)*(a.height||0)))[0];
    if (v) return { judul: 'Video Instagram', thumbnail: '',
      media: [{ label: 'Video MP4 · kualitas tertinggi' + (v.width ? ' · ' + v.width + 'x' + v.height : ''), url: v.url, jenis: 'video' }] };
  }
  return null;
}

async function dariInstagram(url) {
  const m = url.pathname.match(/\/(?:p|reel|reels|tv)\/([\w-]+)/);
  if (!m) return null;
  const kode = m[1];
  const UA_PRATINJAU = [
    'WhatsApp/2.23.20.0',
    'TelegramBot (like TwitterBot)',
    'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
    UA_BOT,
    'Twitterbot/1.0'
  ];
  let judul = '', thumbnail = '';
  const cobaHtml = async (u, ua) => {
    const hal = await ambilHalaman(u, ua).catch(() => null);
    if (!hal) return null;
    const media = ekstrakUmum(hal.html, 'Instagram', hal.urlAkhir);
    const jt = judulThumb(hal.html, 'Instagram', hal.urlAkhir);
    if (jt.judul && !judul) judul = jt.judul;
    if (jt.thumbnail && !thumbnail) thumbnail = jt.thumbnail;
    return media.length ? { judul: jt.judul || judul, thumbnail: jt.thumbnail || thumbnail, media } : null;
  };
  // 0) API media dulu: video_versions = resolusi asli tertinggi, og:video sering burik
  const apiDulu = await dariInstagramApi(kode).catch(() => null);
  if (apiDulu) return apiDulu;
  // 1) URL asli + bentuk lain, UA pratinjau dulu (paling sering diberi og:video)
  const bentuk = [url.href,
    'https://www.instagram.com/reel/' + kode + '/',
    'https://www.instagram.com/p/' + kode + '/',
    'https://www.instagram.com/reels/' + kode + '/'];
  for (const ua of UA_PRATINJAU) {
    const h = await cobaHtml(bentuk[0], ua);
    if (h) return h;
  }
  for (const u of bentuk.slice(1)) {
    const h = await cobaHtml(u, UA_PRATINJAU[0]) || await cobaHtml(u, UA_BOT);
    if (h) return h;
  }
  // 2) Halaman embed
  for (const u of ['https://www.instagram.com/p/' + kode + '/embed/captioned/',
                   'https://www.instagram.com/p/' + kode + '/embed/',
                   'https://www.instagram.com/reel/' + kode + '/embed/']) {
    const h = await cobaHtml(u, UA) || await cobaHtml(u, UA_MOBILE);
    if (h) return h;
  }
  // 3) API media publik (sudah dicoba di awal, coba lagi)
  const apiLagi = await dariInstagramApi(kode).catch(() => null);
  if (apiLagi) return apiLagi;
  if (false) try {
    const abjad = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    let id = 0n;
    for (const c of kode) id = id * 64n + BigInt(abjad.indexOf(c));
    const r = await fetchAman('https://www.instagram.com/api/v1/media/' + id.toString() + '/info/', {
      headers: { 'User-Agent': UA_MOBILE, 'X-IG-App-ID': '936619743392459' }
    }).catch(() => null);
    if (r && r.ok) {
      const d = await r.json().catch(() => ({}));
      const item = (d.items || [])[0] || {};
      const versi = (item.video_versions || []).filter(v => v.url)
        .sort((a, b) => ((b.width||0)*(b.height||0)) - ((a.width||0)*(a.height||0)));
      if (versi.length) {
        const kandidat = ((item.image_versions2 || {}).candidates || []);
        return {
          judul: ((item.caption || {}).text || judul || 'Video Instagram').slice(0, 140),
          thumbnail: thumbnail || (kandidat[0] || {}).url || '',
          media: versi.slice(0, 4).map((v, i) => ({
            label: 'Video MP4' + (i === 0 ? ' · kualitas tertinggi' : '') + (v.width ? ' · ' + v.width + 'x' + v.height : ''),
            url: v.url, jenis: 'video'
          }))
        };
      }
      // carousel: cari video di dalamnya
      for (const anak of (item.carousel_media || [])) {
        const v = (anak.video_versions || [])[0];
        if (v && v.url) return { judul: judul || 'Video Instagram', thumbnail,
          media: [{ label: 'Video MP4', url: v.url, jenis: 'video' }] };
      }
    }
  } catch (e) {}
  // 4) ?__a=1 (format lama, kadang masih hidup)
  const h = await cobaHtml('https://www.instagram.com/p/' + kode + '/?__a=1&__d=dis', UA);
  if (h) return h;
  return judul || thumbnail ? { judul, thumbnail, media: [] } : null;
}

async function selesaikan(link) {
  const url = urlPublik(link);
  if (!url) return json(400, { ok: false, error: 'Linknya tidak valid. Tempel link video yang benar.' });
  const platform = platformDari(url.hostname);
  try {
    // Link file media langsung
    if (EKST_VIDEO.test(url.pathname) || EKST_STREAM.test(url.pathname) || EKST_AUDIO.test(url.pathname)) {
      const nama = decodeURIComponent(url.pathname.split('/').pop() || 'video');
      return json(200, { ok: true, platform, judul: nama, thumbnail: '',
        media: [{ label: labelMedia(url.href), url: url.href,
                  jenis: EKST_AUDIO.test(url.pathname) ? 'audio' : 'video' }] });
    }
    let hasil = null;
    if (platform === 'X') hasil = await dariX(url).catch(() => null);
    else if (platform === 'YouTube') hasil = await dariYouTube(url).catch(() => null);
    else if (platform === 'Reddit') hasil = await dariReddit(url).catch(() => null);
    else if (platform === 'Instagram') hasil = await dariInstagram(url).catch(() => null);
    if (!hasil || !hasil.media.length) {
      // Coba beberapa identitas browser: sebagian sosmed hanya memberi
      // og:video ke bot pratinjau, sebagian hanya ke browser biasa/HP.
      let terbaik = null;
      for (const ua of [UA, UA_BOT, UA_MOBILE]) {
        const hal = await ambilHalaman(url.href, ua).catch(() => null);
        if (!hal) continue;
        const media = ekstrakUmum(hal.html, platform, hal.urlAkhir);
        const jt = judulThumb(hal.html, platform, hal.urlAkhir);
        if (!terbaik) terbaik = { ...jt, media, html: hal.html, urlAkhir: hal.urlAkhir };
        if (media.length) { terbaik = { ...jt, media, html: hal.html, urlAkhir: hal.urlAkhir }; break; }
        if (jt.judul && !terbaik.judul) terbaik.judul = jt.judul;
        if (jt.thumbnail && !terbaik.thumbnail) terbaik.thumbnail = jt.thumbnail;
      }
      hasil = terbaik || { judul: '', thumbnail: '', media: [] };
      if (!hasil.media.length && platform === 'Instagram') {
        const m = (hasil.urlAkhir || url.href).match(/\/(?:p|reel|reels|tv)\/([\w-]+)/);
        if (m) {
          const emb = await ambilHalaman('https://www.instagram.com/p/' + m[1] + '/embed/captioned/').catch(() => null);
          if (emb) {
            hasil.media = ekstrakUmum(emb.html, platform, emb.urlAkhir);
            if (!hasil.thumbnail) hasil.thumbnail = bersihUrl(meta(emb.html, 'og:image'), emb.urlAkhir);
          }
        }
      }
      if (!hasil.media.length && hasil.html) {
        const emb = await dariEmbed(hasil.html, platform, hasil.urlAkhir).catch(() => null);
        if (emb && emb.media.length) {
          hasil.media = emb.media;
          hasil.judul = emb.judul || hasil.judul;
          hasil.thumbnail = hasil.thumbnail || emb.thumbnail;
        }
      }
      if (!hasil.media.length && platform === 'TikTok') {
        const oe = await fetchAman('https://www.tiktok.com/oembed?url=' + encodeURIComponent(hasil.urlAkhir || url.href),
          { headers: { 'User-Agent': UA } }).catch(() => null);
        if (oe && oe.ok) {
          const d = await oe.json().catch(() => ({}));
          hasil.judul = hasil.judul || d.title || '';
          hasil.thumbnail = hasil.thumbnail || d.thumbnail_url || '';
        }
      }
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
  const url = urlPublik(target);
  if (!url) return json(403, { ok: false, error: 'URL itu tidak boleh diunduh lewat sini.' });
  const headers = { 'User-Agent': UA,
    'Referer': /tiktok/i.test(url.hostname) ? 'https://www.tiktok.com/' : url.origin + '/' };
  const range = request.headers.get('Range');
  if (range) headers['Range'] = range;
  let r;
  try { r = await fetchAman(url.href, { headers }); }
  catch (e) {
    // CDN memblokir IP server: browser pengunjung ambil file aslinya langsung
    if (namaFile) return Response.redirect(url.href, 302);
    return json(502, { ok: false, error: 'File gagal diambil. Coba lagi.' });
  }
  if (!r.ok && r.status !== 206) {
    if (namaFile && (r.status === 403 || r.status === 401)) return Response.redirect(url.href, 302);
    return json(502, { ok: false, error: 'File gagal diambil (' + r.status + '). Link videonya mungkin sudah kedaluwarsa, ambil ulang.' });
  }
  const ct = (r.headers.get('Content-Type') || '').toLowerCase();
  // Sebagian CDN memblokir IP server dan membalas halaman HTML:
  // alihkan browser pengunjung langsung ke file-nya (IP pengunjung lolos).
  if (namaFile && ct.includes('text/html')) return Response.redirect(url.href, 302);
  // Proksi hanya untuk file media, bukan halaman web apa pun.
  if (ct.includes('text/') || ct.includes('application/json') || ct.includes('application/xml'))
    return json(403, { ok: false, error: 'URL itu bukan file media.' });
  const mediaCt = /^(video|audio|image)\//.test(ct) || ct.includes('mpegurl') ||
    ct.includes('dash+xml') || ct.includes('octet-stream');
  const mediaExt = EKST_VIDEO.test(url.pathname) || EKST_STREAM.test(url.pathname) ||
    EKST_AUDIO.test(url.pathname) || EKST_GAMBAR.test(url.pathname);
  if (!mediaCt && !mediaExt) return json(403, { ok: false, error: 'URL itu bukan file media.' });
  if (!namaFile && !ct.startsWith('image/') && !EKST_GAMBAR.test(url.pathname))
    return json(403, { ok: false, error: 'URL itu bukan gambar.' });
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
    if (_rate(request, 'unduh-resolve', 30))
      return json(429, { ok: false, error: 'Terlalu banyak permintaan, tunggu sebentar.' });
    if (Number(request.headers.get('Content-Length') || 0) > 8192)
      return json(413, { ok: false, error: 'Payload terlalu besar.' });
    let body = {};
    try { body = await request.json(); } catch (e) {}
    return selesaikan(String(body.url || '').slice(0, 2048));
  }
  if (request.method !== 'GET' && request.method !== 'HEAD')
    return json(405, { ok: false, error: 'method' });
  const file = u.searchParams.get('file');
  if (file) {
    if (_rate(request, 'unduh-file', 120))
      return json(429, { ok: false, error: 'Terlalu banyak unduhan, tunggu sebentar.' });
    return proksi(request, file, u.searchParams.get('nama') || 'video.mp4');
  }
  const thumb = u.searchParams.get('thumb');
  if (thumb) return proksi(request, thumb, '');
  const link = u.searchParams.get('url');
  if (link) {
    if (_rate(request, 'unduh-resolve', 30))
      return json(429, { ok: false, error: 'Terlalu banyak permintaan, tunggu sebentar.' });
    return selesaikan(link.slice(0, 2048));
  }
  return json(200, { ok: true, layanan: 'unduh-video-semua-sosmed' });
}
