// Analytics pengunjung fluentf.cv — Cloudflare Pages Function.
// Catat IP, lokasi akurat kota/wilayah dari Cloudflare (request.cf),
// jenis perangkat, OS, browser, halaman.
// Dashboard HANYA untuk pemilik: password terpisah secret ANALYTICS_PASSWORD
// (bukan password panel edit yang diketahui teman), cookie sesi classf_analytics.
// Tanpa secret ANALYTICS_PASSWORD, dashboard terkunci total (503).
// POST /api/analytics {path, ref, layar}  -> catat kunjungan
// POST /api/analytics {action:'login',password} -> login analytics
// POST /api/analytics {action:'logout'}   -> kunci analytics
// GET  /api/analytics                     -> ringkasan + daftar terbaru (login analytics)
// DELETE /api/analytics                   -> kosongkan data (login analytics)
const PREFIX = 'analytics:visit:';
const PREFIX_EVENT = 'analytics:event:';
const MAKS_DAFTAR = 1000;          // kunjungan terbaru yang diringkas
const TTL = 90 * 24 * 3600;        // data disimpan 90 hari

function json(status, obj, extra = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', ...extra }
  });
}
// --- hardening audit 2 Jan 2027: origin + rate limit memori isolate ---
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
function _originOk(request, ekstra) {
  const host = new URL(request.url).host;
  const asal = request.headers.get('Origin') || '';
  if (asal) {
    try { const h = new URL(asal).host;
      return h === host || h.endsWith('.fluentf.cv') || h === 'fluentf.cv' ||
        (ekstra || []).includes(h);
    } catch (e) { return false; }
  }
  const sfs = request.headers.get('Sec-Fetch-Site') || '';
  return sfs === 'same-origin' || sfs === 'same-site';
}
async function _bacaJson(request, maks) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > maks) return { terlaluBesar: true };
  const teks = await request.text();
  if (teks.length > maks) return { terlaluBesar: true };
  try { return { body: JSON.parse(teks || '{}') }; } catch (e) { return { body: {} }; }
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
async function sudahLogin(request, env) {
  if (!env.ANALYTICS_PASSWORD) return false;
  const tok = await hmac(env.ANALYTICS_PASSWORD);
  const cookie = (request.headers.get('Cookie') || '').split(';').map(s => s.trim()).find(s => s.startsWith('classf_analytics='));
  return !!(cookie && eq(cookie.slice(17), tok));
}
function cookieSesi(tok) {
  return 'classf_analytics=' + tok + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000; Expires=' + new Date(Date.now() + 2592000 * 1000).toUTCString();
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
    // Login/logout analytics (password terpisah dari panel edit)
    if (!_originOk(request)) return json(403, { error: 'Origin tidak diizinkan.' });
    const _b = await _bacaJson(request, 16384);
    if (_b.terlaluBesar) return json(413, { error: 'Payload terlalu besar.' });
    let awal = _b.body || null;
    if (awal && (awal.action === 'login' || awal.action === 'logout')) {
      if (awal.action === 'logout')
        return json(200, { ok: true }, { 'Set-Cookie': 'classf_analytics=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT' });
      if (!env.ANALYTICS_PASSWORD)
        return json(503, { error: 'Password analytics belum dipasang.', configured: false });
      if (_rate(request, 'analytics-login', 10, 10 * 60 * 1000))
        return json(429, { error: 'Terlalu banyak percobaan login, tunggu 10 menit.' });
      if (!eq(awal.password || '', env.ANALYTICS_PASSWORD))
        return json(401, { error: 'Password analytics salah.' });
      return json(200, { ok: true }, { 'Set-Cookie': cookieSesi(await hmac(env.ANALYTICS_PASSWORD)) });
    }
    if (!kv) return json(200, { ok: false, configured: false });
    const ua = request.headers.get('User-Agent') || '';
    if (/bot|crawl|spider|slurp|headless|lighthouse|pingdom|uptime/i.test(ua))
      return json(200, { ok: true, dilewati: 'bot' });
    let body = awal || {};
    // Rem banjir KV: maks 90 catatan/menit/IP (klik+menu+durasi legit jauh
    // di bawah itu). Ini bukan batch KV yang ditunda user; detail tetap sama.
    if (_rate(request, 'analytics-catat', 90, 60000))
      return json(429, { ok: false, error: 'Terlalu banyak catatan.' });
    const path = potong(body.path || '/', 80);
    if (!/^\/[a-z0-9\-/]*$/i.test(path) || path.startsWith('/edit') || path.startsWith('/analytics') || path.startsWith('/api') || path.startsWith('/bounty-'))
      return json(200, { ok: true, dilewati: 'path' });
    if (['durasi','klik','error','salin','klikKanan','splash'].includes(body.action)) {
      const ev = { ts: Date.now(), ip: potong(request.headers.get('CF-Connecting-IP') || '', 45),
        jenisEvent: body.action, path, menu: potong(body.menu || '', 40),
        label: potong(body.label || '', 80),
        durasiDetik: Math.max(0, Math.min(86400, Math.round(Number(body.durasi) || 0))),
        scrollPersen: Math.max(0, Math.min(100, Math.round(Number(body.scroll) || 0))),
        vid: potong(body.vid || '', 40), sid: potong(body.sid || '', 40),
        tujuan: potong(body.tujuan || '', 80), pesan: potong(body.pesan || '', 160) };
      const acakE = [...crypto.getRandomValues(new Uint8Array(6))].map(b => b.toString(36).padStart(2, '0')).join('');
      await kv.put(PREFIX_EVENT + ev.ts + ':' + acakE, JSON.stringify(ev), { expirationTtl: TTL, metadata: { ts: ev.ts, jenisEvent: ev.jenisEvent } });
      return json(200, { ok: true });
    }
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
      kodePos: potong(cf.postalCode || '', 12),
      kodeWilayah: potong(cf.regionCode || '', 8),
      benua: potong(cf.continent || '', 4),
      asn: potong(cf.asn || '', 12),
      colo: potong(cf.colo || '', 8),
      protokol: potong(cf.httpProtocol || '', 12),
      tls: potong(cf.tlsVersion || '', 16),
      rtt: potong(cf.clientTcpRtt || '', 8),
      bahasa: potong((request.headers.get('Accept-Language') || '').split(',')[0], 20),
      ua: potong(ua, 220),
      model: potong((request.headers.get('Sec-CH-UA-Model') || '').replace(/"/g, ''), 40),
      platform: potong((request.headers.get('Sec-CH-UA-Platform') || '').replace(/"/g, ''), 30),
      layar: potong(body.layar || '', 12),
      viewport: potong(body.viewport || '', 12),
      dpr: potong(body.dpr || '', 6),
      sentuh: potong(body.sentuh || '', 4),
      bahasaBrowser: potong(body.bahasa || '', 20),
      zonaBrowser: potong(body.zona || '', 40),
      tema: potong(body.tema || '', 10),
      koneksi: potong(body.koneksi || '', 30),
      inti: potong(body.inti || '', 4),
      ram: potong(body.ram || '', 6),
      utm: potong(body.utm || '', 120),
      baterai: potong(body.baterai || '', 30),
      orientasi: potong(body.orientasi || '', 30),
      warna: potong(body.warna || '', 4),
      cookie: potong(body.cookie || '', 4),
      bahasaSemua: potong(body.bahasaSemua || '', 80),
      vendor: potong(body.vendor || '', 40),
      dnt: potong(request.headers.get('DNT') || '', 4),
      secChUa: potong(request.headers.get('Sec-CH-UA') || '', 120),
      pointer: potong(body.pointer || '', 20), hover: potong(body.hover || '', 10),
      gerak: potong(body.gerak || '', 20), gamut: potong(body.gamut || '', 10),
      modeTampil: potong(body.modeTampil || '', 20),
      layarTersedia: potong(body.layarTersedia || '', 12),
      jendelaLuar: potong(body.jendelaLuar || '', 12),
      plugin: potong(body.plugin || '', 4), pdf: potong(body.pdf || '', 4),
      webdriver: potong(body.webdriver || '', 4), suara: potong(body.suara || '', 6),
      penyimpanan: potong(body.penyimpanan || '', 20),
      secFetch: potong([request.headers.get('Sec-Fetch-Mode'), request.headers.get('Sec-Fetch-Site'), request.headers.get('Sec-Fetch-Dest')].filter(Boolean).join('/'), 40),
      encoding: potong(request.headers.get('Accept-Encoding') || '', 60),
      skorBot: potong(cf.botManagement && cf.botManagement.score != null ? cf.botManagement.score : '', 6),
      botTerverifikasi: potong(cf.verifiedBotCategory || '', 40),
      vid: /^[a-z0-9-]{6,40}$/i.test(body.vid || '') ? body.vid : '',
      sid: /^[a-z0-9-]{6,40}$/i.test(body.sid || '') ? body.sid : '',
      sesiKe: potong(body.sesiKe || '', 6), halamanKe: potong(body.halamanKe || '', 6),
      dariHalaman: potong(body.dariHalaman || '', 80),
      navJenis: potong(body.navJenis || '', 20),
      muatMs: potong(body.muatMs || '', 8), ttfbMs: potong(body.ttfbMs || '', 8),
      domMs: potong(body.domMs || '', 8), transferKB: potong(body.transferKB || '', 8),
      gpu: potong(body.gpu || '', 100), audio: potong(body.audio || '', 40),
      refreshHz: potong(body.refreshHz || '', 6),
      izinNotif: potong(body.izinNotif || '', 20), izinLokasi: potong(body.izinLokasi || '', 20),
      izinKamera: potong(body.izinKamera || '', 20), izinMikrofon: potong(body.izinMikrofon || '', 20),
      arsitektur: potong(body.arsitektur || '', 30), bitness: potong(body.bitness || '', 10),
      versiPlatform: potong(body.versiPlatform || '', 30), versiBrowserPenuh: potong(body.versiBrowserPenuh || '', 30),
      formFactor: potong(body.formFactor || '', 40),
      kontras: potong(body.kontras || '', 20), warnaPaksa: potong(body.warnaPaksa || '', 20),
      hdr: potong(body.hdr || '', 10), kalender: potong(body.kalender || '', 30),
      siklusJam: potong(body.siklusJam || '', 10), offsetZona: potong(body.offsetZona || '', 8),
      koneksiJenis: potong(body.koneksiJenis || '', 30), online: potong(body.online || '', 10),
      codec: potong(body.codec || '', 60), penyimpananPakai: potong(body.penyimpananPakai || '', 20),
      path,
      ref: potong(body.ref || '', 200)
    };
    const acak = [...crypto.getRandomValues(new Uint8Array(6))]
      .map(b => b.toString(36).padStart(2, '0')).join('');
    // PENTING: metadata KV maks 1024 byte — data detail penuh jauh lebih besar,
    // jadi metadata hanya penanda kecil dan data penuh disimpan sebagai value.
    // (Sebelumnya metadata=data membuat kunjungan detail gagal tercatat.)
    for (const k of Object.keys(data)) if (data[k] === '' || data[k] == null) delete data[k];
    await kv.put(PREFIX + ts + ':' + acak, JSON.stringify(data), {
      expirationTtl: TTL, metadata: { ts, path }
    });
    return json(200, { ok: true });
  }

  if (request.method === 'GET' || request.method === 'DELETE') {
    if (!env.ANALYTICS_PASSWORD)
      return json(503, { error: 'Password analytics belum dipasang.', configured: false });
    if (!(await sudahLogin(request, env)))
      return json(401, { error: 'Masukkan password analytics dulu.' });
    if (!kv) return json(503, { error: 'KV binding CLASSF_KV belum dipasang.', configured: false });

    const kunci = [];
    let cursor;
    do {
      const r = await kv.list({ prefix: PREFIX, cursor, limit: 1000 });
      for (const k of r.keys) kunci.push(k);
      cursor = r.list_complete ? undefined : r.cursor;
    } while (cursor && kunci.length < 5000);


    const kunciEvent = [];
    { let cur; do { const r = await kv.list({ prefix: PREFIX_EVENT, cursor: cur, limit: 1000 }); for (const k of r.keys) kunciEvent.push(k); cur = r.list_complete ? undefined : r.cursor; } while (cur && kunciEvent.length < 5000); }
    if (request.method === 'DELETE') { for (const k of kunci) await kv.delete(k.name); for (const k of kunciEvent) await kv.delete(k.name); return json(200, { ok: true, dihapus: kunci.length + kunciEvent.length }); }
    const ambilNilai = async (daftar) => {
      const hasil = [];
      for (let i = 0; i < daftar.length; i += 50) {
        const potongDaftar = daftar.slice(i, i + 50);
        const nilai = await Promise.all(potongDaftar.map(async k => {
          try { const v = await kv.get(k.name); if (v) return JSON.parse(v); } catch (e) {}
          return k.metadata || null; // data lama: metadata = data kunjungan
        }));
        hasil.push(...nilai.filter(Boolean));
      }
      return hasil;
    };
    const event = await ambilNilai(kunciEvent.slice(-2000));
    const kunjungan = (await ambilNilai(kunci.slice(-MAKS_DAFTAR)))
      .sort((a, b) => b.ts - a.ts)
      .slice(0, MAKS_DAFTAR);

    const tglWIB = ts => new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
    const hariIni = tglWIB(Date.now());
    const hitung = (fn) => {
      const m = {};
      for (const v of kunjungan) { const k = fn(v); if (!k) continue; m[k] = (m[k] || 0) + 1; }
      return Object.entries(m).sort((a, b) => b[1] - a[1]).map(([nama, jumlah]) => ({ nama, jumlah }));
    };
    return json(200, {
      ok: true, configured: true,
      ringkasan: {
        total: kunjungan.length,
        pengunjungUnik: new Set(kunjungan.map(v => v.ip).filter(Boolean)).size,
        hariIni: kunjungan.filter(v => tglWIB(v.ts) === hariIni).length,
        kemarin: kunjungan.filter(v => tglWIB(v.ts) === tglWIB(Date.now() - 864e5)).length,
        mingguIni: kunjungan.filter(v => v.ts >= Date.now() - 7 * 864e5).length,
        bulanIni: kunjungan.filter(v => v.ts >= Date.now() - 30 * 864e5).length,
        pengunjungBaruHariIni: (() => { const pertama = {}; for (const v of [...kunjungan].reverse()) if (v.ip && !(v.ip in pertama)) pertama[v.ip] = tglWIB(v.ts); return Object.values(pertama).filter(t => t === hariIni).length; })(),
        halamanPerPengunjung: kunjungan.length ? Math.round(kunjungan.length / Math.max(1, new Set(kunjungan.map(v => v.ip).filter(Boolean)).size) * 10) / 10 : 0,
        terakhir: kunjungan.length ? kunjungan[0].ts : 0,
        kotaUnik: new Set(kunjungan.map(v => v.kota).filter(Boolean)).size,
        negaraUnik: new Set(kunjungan.map(v => v.negara).filter(Boolean)).size,
        ispUnik: new Set(kunjungan.map(v => v.isp).filter(Boolean)).size,
        pengunjungKembali: (() => { const m = {}; for (const v of kunjungan) if (v.ip) m[v.ip] = (m[v.ip] || 0) + 1; const ip = Object.keys(m); return ip.length ? Math.round(ip.filter(x => m[x] > 1).length / ip.length * 100) : 0; })(),
        perHari: Array.from({ length: 14 }, (_, i) => { const t = tglWIB(Date.now() - (13 - i) * 864e5); const hari = kunjungan.filter(v => tglWIB(v.ts) === t); return { tanggal: t, jumlah: hari.length, unik: new Set(hari.map(v => v.ip).filter(Boolean)).size }; }),
        perJam: Array.from({ length: 24 }, (_, jam) => ({ jam, jumlah: kunjungan.filter(v => Number(new Date(v.ts).toLocaleString('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', hour12: false })) % 24 === jam).length })),
        negara: hitung(v => v.negara),
        isp: hitung(v => v.isp),
        referrer: hitung(v => { try { return v.ref ? new URL(v.ref).hostname : 'Langsung / tanpa referrer'; } catch (e) { return 'Langsung / tanpa referrer'; } }),
        layar: hitung(v => v.layar),
        bahasa: hitung(v => v.bahasaBrowser || v.bahasa),
        tema: hitung(v => v.tema),
        koneksi: hitung(v => v.koneksi),
        ipTeratas: hitung(v => v.ip),
        zonaBrowser: hitung(v => v.zonaBrowser || v.zona),
        baterai: hitung(v => v.baterai),
        durasiRataRata: (() => { const d = event.filter(e => e.jenisEvent === 'durasi' && e.durasiDetik > 0); return d.length ? Math.round(d.reduce((a, e) => a + e.durasiDetik, 0) / d.length) : 0; })(),
        durasiTotal: event.filter(e => e.jenisEvent === 'durasi').reduce((a, e) => a + (e.durasiDetik || 0), 0),
        durasiPerHalaman: (() => { const m = {}; for (const e of event) if (e.jenisEvent === 'durasi') { m[e.path] = m[e.path] || { total: 0, n: 0 }; m[e.path].total += e.durasiDetik || 0; m[e.path].n++; } return Object.entries(m).map(([nama, x]) => ({ nama, jumlah: Math.round(x.total / x.n) })).sort((a, b) => b.jumlah - a.jumlah); })(),
        klikMenu: (() => { const m = {}; for (const e of event) if (e.jenisEvent === 'klik') { const k = e.menu || e.label; if (!k) continue; m[k] = (m[k] || 0) + 1; } return Object.entries(m).sort((a, b) => b[1] - a[1]).map(([nama, jumlah]) => ({ nama, jumlah })); })(),
        klikLabel: (() => { const m = {}; for (const e of event) if (e.jenisEvent === 'klik' && e.label) m[e.label] = (m[e.label] || 0) + 1; return Object.entries(m).sort((a, b) => b[1] - a[1]).map(([nama, jumlah]) => ({ nama, jumlah })); })(),
        totalKlik: event.filter(e => e.jenisEvent === 'klik').length,
        scrollRataRata: (() => { const d = event.filter(e => e.jenisEvent === 'durasi'); return d.length ? Math.round(d.reduce((a, e) => a + (e.scrollPersen || 0), 0) / d.length) : 0; })(),
        sesiUnik: new Set(kunjungan.map(v => v.sid).filter(Boolean)).size,
        pengunjungIdUnik: new Set(kunjungan.map(v => v.vid).filter(Boolean)).size,
        halamanPerSesi: (() => { const m = {}; for (const v of kunjungan) if (v.sid) m[v.sid] = (m[v.sid] || 0) + 1; const a = Object.values(m); return a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length * 10) / 10 : 0; })(),
        bounce: (() => { const m = {}; for (const v of kunjungan) if (v.sid) m[v.sid] = (m[v.sid] || 0) + 1; const a = Object.values(m); return a.length ? Math.round(a.filter(x => x === 1).length / a.length * 100) : 0; })(),
        masukHalaman: (() => { const per = {}; for (const v of [...kunjungan].reverse()) if (v.sid && !per[v.sid]) per[v.sid] = v.path; const m = {}; for (const p of Object.values(per)) m[p] = (m[p] || 0) + 1; return Object.entries(m).sort((a, b) => b[1] - a[1]).map(([nama, jumlah]) => ({ nama, jumlah })); })(),
        keluarHalaman: (() => { const per = {}; for (const v of kunjungan) if (v.sid && !per[v.sid]) per[v.sid] = v.path; const m = {}; for (const p of Object.values(per)) m[p] = (m[p] || 0) + 1; return Object.entries(m).sort((a, b) => b[1] - a[1]).map(([nama, jumlah]) => ({ nama, jumlah })); })(),
        rute: hitung(v => v.dariHalaman ? v.dariHalaman + ' → ' + v.path : 'Masuk langsung → ' + (v.path || '/')),
        muatRataRata: (() => { const a = kunjungan.map(v => Number(v.muatMs)).filter(x => x > 0); return a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0; })(),
        ttfbRataRata: (() => { const a = kunjungan.map(v => Number(v.ttfbMs)).filter(x => x > 0); return a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0; })(),
        gpu: hitung(v => v.gpu), navJenis: hitung(v => v.navJenis),
        izinNotif: hitung(v => v.izinNotif), codec: hitung(v => v.codec), hdr: hitung(v => v.hdr),
        koneksiJenis: hitung(v => v.koneksiJenis),
        perHariMinggu: (() => { const nama = ['Minggu','Senin','Selasa','Rabu','Kamis','Jumat','Sabtu']; const m = nama.map(n => ({ nama: n, jumlah: 0 })); for (const v of kunjungan) m[new Date(new Date(v.ts).toLocaleString('en-US', { timeZone: 'Asia/Jakarta' })).getDay()].jumlah++; return m; })(),
        jamPuncak: (() => { const a = Array.from({ length: 24 }, (_, jam) => ({ jam, jumlah: kunjungan.filter(v => Number(new Date(v.ts).toLocaleString('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', hour12: false })) % 24 === jam).length })); const t = a.reduce((x, y) => y.jumlah > x.jumlah ? y : x, a[0]); return t && t.jumlah ? String(t.jam).padStart(2, '0') + '.00' : '-'; })(),
        retensi: (() => { const m = {}; for (const v of kunjungan) if (v.ip) { m[v.ip] = m[v.ip] || new Set(); m[v.ip].add(tglWIB(v.ts)); } const a = Object.values(m); return a.length ? Math.round(a.filter(x => x.size > 1).length / a.length * 100) : 0; })(),
        rataHariAktif: (() => { const m = {}; for (const v of kunjungan) if (v.ip) { m[v.ip] = m[v.ip] || new Set(); m[v.ip].add(tglWIB(v.ts)); } const a = Object.values(m); return a.length ? Math.round(a.reduce((x, y) => x + y.size, 0) / a.length * 10) / 10 : 0; })(),
        totalError: event.filter(e => e.jenisEvent === 'error').length,
        errorTeratas: (() => { const m = {}; for (const e of event) if (e.jenisEvent === 'error' && e.pesan) m[e.pesan] = (m[e.pesan] || 0) + 1; return Object.entries(m).sort((a, b) => b[1] - a[1]).map(([nama, jumlah]) => ({ nama, jumlah })); })(),
        klikKeluar: (() => { const m = {}; for (const e of event) if (e.jenisEvent === 'klik' && e.tujuan) m[e.tujuan] = (m[e.tujuan] || 0) + 1; return Object.entries(m).sort((a, b) => b[1] - a[1]).map(([nama, jumlah]) => ({ nama, jumlah })); })(),
        totalUnduh: event.filter(e => e.jenisEvent === 'klik' && /^Unduh:/.test(e.label || '')).length,
        totalSalin: event.filter(e => e.jenisEvent === 'salin').length,
        totalKlikKanan: event.filter(e => e.jenisEvent === 'klikKanan').length,
        splash: (() => { const a = event.filter(e => e.jenisEvent === 'splash'); const m = {}; for (const e of a) if (e.label) m[e.label] = (m[e.label] || 0) + 1; return Object.entries(m).sort((x, y) => y[1] - x[1]).map(([nama, jumlah]) => ({ nama, jumlah })); })(),
        splashSkip: (() => { const a = event.filter(e => e.jenisEvent === 'splash'); return a.length ? Math.round(a.filter(e => e.label !== 'otomatis').length / a.length * 100) : 0; })(),
        orientasi: hitung(v => v.orientasi),
        pointer: hitung(v => v.pointer), modeTampil: hitung(v => v.modeTampil),
        perangkat: hitung(v => v.jenis),
        os: hitung(v => v.os),
        browser: hitung(v => v.browser),
        kota: hitung(v => [v.kota, v.wilayah].filter(Boolean).join(', ')),
        halaman: hitung(v => v.path)
      },
      terbaru: (() => { const hit = {}, pertama = {}, hariAktif = {}, totalIp = {};
        for (const v of kunjungan) if (v.ip) { totalIp[v.ip] = (totalIp[v.ip] || 0) + 1; hariAktif[v.ip] = hariAktif[v.ip] || new Set(); hariAktif[v.ip].add(tglWIB(v.ts)); if (!pertama[v.ip] || v.ts < pertama[v.ip]) pertama[v.ip] = v.ts; }
        const urut = [...kunjungan].reverse().map(v => { hit[v.ip] = (hit[v.ip] || 0) + 1; return { ...v, kunjunganKe: hit[v.ip], totalKunjunganIp: totalIp[v.ip] || 0, hariAktifIp: hariAktif[v.ip] ? hariAktif[v.ip].size : 0, pertamaKali: pertama[v.ip] || 0 }; });
        return urut.reverse().slice(0, 200); })()
    });
  }

  return json(405, { error: 'method' });
}
