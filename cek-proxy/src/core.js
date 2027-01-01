// Cek Proxy core: parser + protocol checks. Socket factory injected by runtime
// (Node net/tls adapter in server.mjs, Cloudflare connect() in worker.js).
// Socket interface: { write(Uint8Array), read(min, timeoutMs)->Uint8Array (may be longer, buffered by caller helper), close() }
// We wrap raw sockets with a buffered reader here.

const enc = new TextEncoder();
const dec = new TextDecoder();

export const CHECK_CONCURRENCY = 50;
export const CHECK_TIMEOUT_MS = 6000;

function b64urlToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function b64ToText(s) { return dec.decode(b64urlToBytes(s.trim())); }
function hexToBytes(s) {
  if (!/^[0-9a-fA-F]+$/.test(s) || s.length % 2) return null;
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
}
function bytesToHex(b) { return [...b].map(x => x.toString(16).padStart(2, '0')).join(''); }

export function maskLine(p) {
  const auth = p.username ? `${p.username}:•••@` : '';
  let s = `${p.type}://${auth}${p.host}:${p.port}`;
  if (p.secret) s += ` secret=${p.secret.slice(0, 4)}•••${p.secret.slice(-2)}`;
  if (p.method) s = `ss://${p.method}:•••@${p.host}:${p.port}`;
  return s;
}

const HOST_RE = /^[a-zA-Z0-9._-]+$/;
function validHostPort(host, port) {
  if (!host || host.length > 253 || !HOST_RE.test(host)) return false;
  if (host.includes('..')) return false;
  const p = Number(port);
  return Number.isInteger(p) && p >= 1 && p <= 65535;
}

// Parse one line. manualType: 'auto'|'mtproto'|'http'|'https'|'socks4'|'socks5'|'ss'
// Returns {type,host,port,username,password,secret,method,raw} or {error}
export function parseProxy(line, manualType = 'auto') {
  const raw = String(line || '').trim();
  if (!raw) return { error: 'kosong' };
  try {
    // MTProto links
    if (/^(https?:\/\/)?t\.me\/proxy\?/i.test(raw) || /^tg:\/\/proxy\?/i.test(raw)) {
      const q = raw.slice(raw.indexOf('?') + 1);
      const params = new URLSearchParams(q);
      const host = params.get('server'), port = params.get('port'), secret = params.get('secret');
      if (!validHostPort(host, port) || !secret) return { error: 'link MTProto tidak lengkap' };
      return { type: 'mtproto', host, port: Number(port), secret: secret.trim(), raw };
    }
    // Shadowsocks SIP002 / legacy
    if (/^ss:\/\//i.test(raw)) {
      let rest = raw.slice(5).split('#')[0];
      const qm = rest.indexOf('?'); if (qm >= 0) rest = rest.slice(0, qm);
      let method, password, hostport;
      if (rest.includes('@')) {
        const at = rest.lastIndexOf('@');
        let userinfo = rest.slice(0, at); hostport = rest.slice(at + 1);
        try { userinfo = decodeURIComponent(userinfo); } catch {}
        if (!userinfo.includes(':')) userinfo = b64ToText(userinfo);
        const c = userinfo.indexOf(':');
        method = userinfo.slice(0, c); password = userinfo.slice(c + 1);
      } else {
        const decoded = b64ToText(rest);
        const m = decoded.match(/^([^:]+):(.+)@(.+):(\d+)$/);
        if (!m) return { error: 'format ss:// tidak dikenali' };
        [, method, password] = m; hostport = `${m[3]}:${m[4]}`;
      }
      const hp = splitHostPort(hostport);
      if (!hp || !method) return { error: 'format ss:// tidak dikenali' };
      return { type: 'ss', host: hp.host, port: hp.port, method, password, raw };
    }
    // scheme://[user:pass@]host:port
    const schemeM = raw.match(/^(https?|socks4a?|socks5h?|mtproto):\/\/(.+)$/i);
    if (schemeM) {
      let type = schemeM[1].toLowerCase();
      if (type === 'socks4a') type = 'socks4';
      if (type === 'socks5h') type = 'socks5';
      let rest = schemeM[2].split(/[/?#]/)[0];
      let username, password;
      if (rest.includes('@')) {
        const at = rest.lastIndexOf('@');
        const ui = rest.slice(0, at); rest = rest.slice(at + 1);
        const c = ui.indexOf(':');
        username = decodeURIComponent(c >= 0 ? ui.slice(0, c) : ui);
        password = c >= 0 ? decodeURIComponent(ui.slice(c + 1)) : '';
      }
      // mtproto://host:port:secret or host:port/secret handled below
      if (type === 'mtproto') {
        const parts = rest.split(':');
        if (parts.length >= 3 && validHostPort(parts[0], parts[1]))
          return { type, host: parts[0], port: Number(parts[1]), secret: parts.slice(2).join(':'), raw };
        return { error: 'format MTProto: host:port:secret' };
      }
      const hp = splitHostPort(rest);
      if (!hp) return { error: 'host:port tidak valid' };
      return { type, host: hp.host, port: hp.port, username, password, raw };
    }
    // user:pass@host:port
    if (raw.includes('@')) {
      const at = raw.lastIndexOf('@');
      const ui = raw.slice(0, at), hp = splitHostPort(raw.slice(at + 1).split(/[/?#]/)[0]);
      const c = ui.indexOf(':');
      if (!hp || c < 0) return { error: 'format user:pass@host:port tidak valid' };
      const type = manualType !== 'auto' ? manualType : 'socks5';
      if (type === 'mtproto' || type === 'ss') return { error: 'format ini bukan MTProto/Shadowsocks' };
      return { type, host: hp.host, port: hp.port, username: ui.slice(0, c), password: ui.slice(c + 1), raw, assumedType: manualType === 'auto' };
    }
    // host:port:secret  (MTProto) — secret hex/base64 panjang
    const parts = raw.split(':');
    if (parts.length === 3 && validHostPort(parts[0], parts[1]) && /^[0-9a-fA-F]{32,}$/.test(parts[2].trim())) {
      return { type: 'mtproto', host: parts[0], port: Number(parts[1]), secret: parts[2].trim(), raw };
    }
    // host:port:user:pass
    if (parts.length === 4 && validHostPort(parts[0], parts[1])) {
      const type = manualType !== 'auto' ? manualType : 'socks5';
      if (type === 'mtproto' || type === 'ss') return { error: 'format ini bukan MTProto/Shadowsocks' };
      return { type, host: parts[0], port: Number(parts[1]), username: parts[2], password: parts[3], raw, assumedType: manualType === 'auto' };
    }
    // host:port polos
    const hp = splitHostPort(raw.split(/[/?#]/)[0]);
    if (hp) {
      if (manualType === 'mtproto') return { error: 'MTProto butuh secret: host:port:secret' };
      if (manualType === 'ss') return { error: 'Shadowsocks butuh format ss://' };
      const type = manualType !== 'auto' ? manualType : 'http';
      return { type, host: hp.host, port: hp.port, raw, assumedType: manualType === 'auto' };
    }
    return { error: 'format tidak dikenali' };
  } catch (e) {
    return { error: 'format tidak dikenali' };
  }
}

function splitHostPort(s) {
  if (!s) return null;
  // [ipv6]:port
  const v6 = s.match(/^\[([0-9a-fA-F:]+)\]:(\d+)$/);
  if (v6) return validHostPort(v6[1], v6[2]) ? { host: v6[1], port: Number(v6[2]) } : null;
  const i = s.lastIndexOf(':');
  if (i <= 0) return null;
  const host = s.slice(0, i), port = s.slice(i + 1);
  return validHostPort(host, port) ? { host, port: Number(port) } : null;
}

// ---- SSRF guard ----
export function isPrivateIP(ip) {
  if (!ip) return true;
  ip = ip.toLowerCase().replace(/^\[|\]$/g, '');
  if (ip.includes(':')) { // IPv6
    if (ip === '::1' || ip === '::') return true;
    if (/^fe[89ab]/.test(ip)) return true; // link-local
    if (/^f[cd]/.test(ip)) return true; // unique local
    if (ip.startsWith('::ffff:')) return isPrivateIP(ip.slice(7));
    if (/^2001:db8/.test(ip)) return true;
    return false;
  }
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some(x => !Number.isInteger(x) || x < 0 || x > 255)) return true;
  const [a, b] = p;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0) return true;
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return true;
  if (a === 203 && b === 0) return true;
  if (a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  return false;
}
export function isIP(host) {
  return /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':');
}
export function blockedHostname(host) {
  const h = host.toLowerCase();
  return h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') ||
    h.endsWith('.lan') || h.endsWith('.home') || h === 'metadata.google.internal';
}

// Buffered reader over raw socket
class Reader {
  constructor(sock) { this.sock = sock; this.buf = new Uint8Array(0); this.eof = false; }
  async fill(timeoutMs) {
    if (this.eof) return false;
    const chunk = await this.sock.read(timeoutMs);
    if (!chunk || chunk.length === 0) { this.eof = true; return false; }
    const nb = new Uint8Array(this.buf.length + chunk.length);
    nb.set(this.buf); nb.set(chunk, this.buf.length);
    this.buf = nb; return true;
  }
  async readExact(n, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (this.buf.length < n) {
      const remain = deadline - Date.now();
      if (remain <= 0) throw new Error('timeout');
      if (!await this.fill(remain)) break;
    }
    const out = this.buf.slice(0, n);
    this.buf = this.buf.slice(out.length);
    return out;
  }
  async readUntil(marker, maxLen, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    const m = enc.encode(marker);
    while (true) {
      outer: for (let i = 0; i + m.length <= this.buf.length; i++) {
        for (let j = 0; j < m.length; j++) if (this.buf[i + j] !== m[j]) continue outer;
        const out = this.buf.slice(0, i + m.length);
        this.buf = this.buf.slice(out.length);
        return out;
      }
      if (this.buf.length > maxLen) { const out = this.buf; this.buf = new Uint8Array(0); return out; }
      const remain = deadline - Date.now();
      if (remain <= 0) throw new Error('timeout');
      if (!await this.fill(remain)) { const out = this.buf; this.buf = new Uint8Array(0); return out; }
    }
  }
  async readSome(timeoutMs) {
    if (this.buf.length) { const o = this.buf; this.buf = new Uint8Array(0); return o; }
    const c = await this.sock.read(timeoutMs);
    return c || new Uint8Array(0);
  }
}

function remaining(deadline) { return Math.max(1, deadline - Date.now()); }

// connect(host, port, {tls, servername, timeoutMs}) -> socket ; resolveHost(host)->[ips] (optional, for SSRF check)
export async function checkProxy(p, connect, resolveHost) {
  const started = Date.now();
  const deadline = started + CHECK_TIMEOUT_MS;
  const base = { type: p.type, host: p.host, port: p.port, label: maskLine(p), assumedType: !!p.assumedType };
  const done = (status, reason, extra = {}) => ({ ...base, status, reason, latencyMs: Date.now() - started, ...extra });
  try {
    if (blockedHostname(p.host)) return done('blocked', 'host lokal/internal diblokir');
    if (isIP(p.host)) {
      if (isPrivateIP(p.host)) return done('blocked', 'IP private/lokal diblokir');
    } else if (resolveHost) {
      let ips = [];
      try { ips = await resolveHost(p.host); } catch {}
      if (ips.length && ips.every(isPrivateIP)) return done('blocked', 'domain mengarah ke IP private');
      if (ips.some(isPrivateIP)) return done('blocked', 'domain mengarah ke IP private');
    }
    switch (p.type) {
      case 'http': return await checkHttp(p, connect, deadline, done, false);
      case 'https': return await checkHttp(p, connect, deadline, done, true);
      case 'socks5': return await checkSocks5(p, connect, deadline, done);
      case 'socks4': return await checkSocks4(p, connect, deadline, done);
      case 'mtproto': return await checkMtproto(p, connect, deadline, done);
      case 'ss': return await checkTcpOnly(p, connect, deadline, done, 'port terbuka (Shadowsocks belum dibuktikan penuh)');
      default: return done('error', 'tipe tidak didukung');
    }
  } catch (e) {
    const msg = String(e && e.message || e);
    if (/timeout/i.test(msg)) return done('dead', 'timeout, tidak merespons');
    if (/ECONNREFUSED|refused/i.test(msg)) return done('dead', 'koneksi ditolak (port tertutup)');
    if (/ENOTFOUND|getaddrinfo|dns/i.test(msg)) return done('dead', 'domain tidak ditemukan');
    if (/ECONNRESET|reset|closed|eof/i.test(msg)) return done('dead', 'koneksi diputus server');
    return done('dead', 'gagal konek');
  }
}

async function open(p, connect, deadline, tls = false) {
  return connect(p.host, p.port, { tls, servername: p.host, timeoutMs: remaining(deadline) });
}

async function checkTcpOnly(p, connect, deadline, done, reason) {
  const sock = await open(p, connect, deadline);
  try { return done('port-open', reason); } finally { sock.close(); }
}

async function checkHttp(p, connect, deadline, done, tlsToProxy) {
  let sock;
  try {
    sock = await open(p, connect, deadline, tlsToProxy);
  } catch (e) {
    if (tlsToProxy) {
      // Maybe it's a plain HTTP proxy that supports CONNECT (often labelled "HTTPS")
      try { return await checkHttpConnect(p, connect, deadline, done); }
      catch { throw e; }
    }
    throw e;
  }
  const r = new Reader(sock);
  try {
    let req = 'GET http://example.com/ HTTP/1.1\r\nHost: example.com\r\nUser-Agent: CekProxy/1.0\r\nConnection: close\r\n';
    if (p.username) req += 'Proxy-Authorization: Basic ' + btoa(`${p.username}:${p.password || ''}`) + '\r\n';
    req += '\r\n';
    await sock.write(enc.encode(req));
    const head = dec.decode(await r.readUntil('\r\n\r\n', 8192, remaining(deadline)));
    const m = head.match(/^HTTP\/\d\.\d\s+(\d{3})/);
    if (!m) return done('port-open', 'port terbuka, tapi bukan HTTP proxy');
    const code = Number(m[1]);
    if (code === 407) return done('auth', 'HTTP proxy hidup, butuh username/password (407)');
    if (code >= 200 && code < 400) return done('active', `HTTP proxy jalan (respons ${code})`);
    // Some proxies reject plain GET but allow CONNECT
    try { return await checkHttpConnect(p, connect, deadline, done); }
    catch { return done('port-open', `port terbuka, HTTP proxy menolak (respons ${code})`); }
  } finally { sock.close(); }
}

async function checkHttpConnect(p, connect, deadline, done) {
  const sock = await open(p, connect, deadline, false);
  const r = new Reader(sock);
  try {
    let req = 'CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\nConnection: close\r\n';
    if (p.username) req += 'Proxy-Authorization: Basic ' + btoa(`${p.username}:${p.password || ''}`) + '\r\n';
    req += '\r\n';
    await sock.write(enc.encode(req));
    const head = dec.decode(await r.readUntil('\r\n\r\n', 8192, remaining(deadline)));
    const m = head.match(/^HTTP\/\d\.\d\s+(\d{3})/);
    if (!m) return done('port-open', 'port terbuka, tapi bukan HTTP proxy');
    const code = Number(m[1]);
    if (code === 407) return done('auth', 'proxy hidup, butuh username/password (407)');
    if (code >= 200 && code < 300) return done('active', 'proxy jalan, CONNECT HTTPS berhasil');
    return done('port-open', `port terbuka, CONNECT ditolak (${code})`);
  } finally { sock.close(); }
}

async function checkSocks5(p, connect, deadline, done) {
  const sock = await open(p, connect, deadline);
  const r = new Reader(sock);
  try {
    const methods = p.username ? [0x00, 0x02] : [0x00];
    await sock.write(new Uint8Array([0x05, methods.length, ...methods]));
    const greet = await r.readExact(2, remaining(deadline));
    if (greet.length < 2 || greet[0] !== 0x05) return done('port-open', 'port terbuka, tapi bukan SOCKS5');
    if (greet[1] === 0xff) return done('auth', 'SOCKS5 hidup, metode auth tidak diterima');
    if (greet[1] === 0x02) {
      const u = enc.encode(p.username || ''), pw = enc.encode(p.password || '');
      await sock.write(new Uint8Array([0x01, u.length, ...u, pw.length, ...pw]));
      const ar = await r.readExact(2, remaining(deadline));
      if (ar.length < 2 || ar[1] !== 0x00) return done('auth', 'SOCKS5 hidup, username/password ditolak');
    } else if (greet[1] !== 0x00) {
      return done('port-open', 'port terbuka, SOCKS5 minta metode auth lain');
    }
    // CONNECT example.com:443 (domain)
    const dom = enc.encode('example.com');
    await sock.write(new Uint8Array([0x05, 0x01, 0x00, 0x03, dom.length, ...dom, 0x01, 0xbb]));
    const rep = await r.readExact(4, remaining(deadline));
    if (rep.length < 4 || rep[0] !== 0x05) return done('port-open', 'port terbuka, respons SOCKS5 tidak valid');
    if (rep[1] !== 0x00) return done('port-open', `SOCKS5 hidup, tapi koneksi keluar gagal (kode ${rep[1]})`);
    return done('active', 'SOCKS5 jalan, koneksi keluar berhasil');
  } finally { sock.close(); }
}

async function checkSocks4(p, connect, deadline, done) {
  const sock = await open(p, connect, deadline);
  const r = new Reader(sock);
  try {
    const user = enc.encode(p.username || 'cekproxy');
    // SOCKS4a: IP 0.0.0.1 + domain example.com
    const dom = enc.encode('example.com');
    await sock.write(new Uint8Array([0x04, 0x01, 0x01, 0xbb, 0, 0, 0, 1, ...user, 0x00, ...dom, 0x00]));
    const rep = await r.readExact(8, remaining(deadline));
    if (rep.length < 2 || rep[0] !== 0x00) return done('port-open', 'port terbuka, tapi bukan SOCKS4');
    if (rep[1] === 0x5a) return done('active', 'SOCKS4 jalan, koneksi keluar berhasil');
    if (rep[1] === 0x5b) return done('port-open', 'SOCKS4 hidup, tapi koneksi keluar ditolak');
    if (rep[1] === 0x5c || rep[1] === 0x5d) return done('auth', 'SOCKS4 hidup, butuh ident/auth');
    return done('port-open', `port terbuka, respons SOCKS4 kode ${rep[1]}`);
  } finally { sock.close(); }
}

// ---- MTProto (obfuscated2 + req_pq_multi) ----
async function sha256(bytes) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}
async function aesCtr(keyBytes, ivBytes, data, counterStartBlock = 0) {
  // WebCrypto AES-CTR counter is 128-bit big-endian; advance by blocks already consumed.
  const counter = new Uint8Array(ivBytes);
  let carry = counterStartBlock;
  for (let i = 15; i >= 0 && carry; i--) {
    const v = counter[i] + (carry & 0xff);
    counter[i] = v & 0xff;
    carry = (carry >> 8) + (v >> 8);
  }
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-CTR' }, false, ['encrypt', 'decrypt']);
  const out = await crypto.subtle.encrypt({ name: 'AES-CTR', counter, length: 128 }, key, data);
  return new Uint8Array(out);
}

function parseMtprotoSecret(secret) {
  let s = secret.trim();
  let bytes = hexToBytes(s);
  if (!bytes) { try { bytes = b64urlToBytes(s); } catch { return null; } }
  if (bytes.length === 16) return { kind: 'plain', key: bytes };
  if (bytes.length === 17 && bytes[0] === 0xdd) return { kind: 'dd', key: bytes.slice(1) };
  if (bytes.length >= 18 && bytes[0] === 0xee) {
    return { kind: 'ee', key: bytes.slice(1, 17), domain: dec.decode(bytes.slice(17)) };
  }
  if (bytes.length > 16) return { kind: 'plain', key: bytes.slice(0, 16) };
  return null;
}

async function checkMtproto(p, connect, deadline, done) {
  const sec = parseMtprotoSecret(p.secret || '');
  if (!sec) return done('error', 'secret MTProto tidak valid');
  if (sec.kind === 'ee') {
    // Fake-TLS: prove TLS endpoint answers a ClientHello with the SNI domain.
    // Full fake-TLS HMAC verification is not claimed.
    try {
      const sock = await open(p, connect, deadline, true);
      sock.close();
      return done('port-open', `port terbuka + TLS merespons (fake-TLS ${sec.domain || ''}), secret belum dibuktikan penuh`);
    } catch (e) {
      const msg = String(e && e.message || e);
      if (/timeout/i.test(msg)) return done('dead', 'timeout, tidak merespons');
      if (/refused/i.test(msg)) return done('dead', 'koneksi ditolak (port tertutup)');
      return done('port-open', 'port terbuka, tapi TLS fake-TLS gagal');
    }
  }
  const sock = await open(p, connect, deadline);
  const r = new Reader(sock);
  try {
    // Build obfuscated2 init
    let init;
    while (true) {
      init = crypto.getRandomValues(new Uint8Array(64));
      const first4 = bytesToHex(init.slice(0, 4));
      if (init[0] === 0xef) continue;
      if (['44414548', '504f5354', '47455420', 'ee' + 'ee' + 'ee' + 'ee', 'dddddddd', '02010304'].includes(first4)) continue;
      if (init[4] === 0 && init[5] === 0 && init[6] === 0 && init[7] === 0) continue;
      break;
    }
    const tag = sec.kind === 'dd' ? [0xdd, 0xdd, 0xdd, 0xdd] : [0xee, 0xee, 0xee, 0xee];
    init.set(tag, 56);
    init[60] = 2; init[61] = 0; // dc_id 2
    const encKeyPart = init.slice(8, 40), encIv = init.slice(40, 56);
    const encKey = await sha256(concat(encKeyPart, sec.key));
    const encryptedInit = await aesCtr(encKey, encIv, init, 0);
    const wireInit = new Uint8Array(init);
    wireInit.set(encryptedInit.slice(56, 64), 56);

    // Decrypt stream: key/iv from reversed init[8:56]
    const rev = init.slice(8, 56).reverse();
    const decKey = await sha256(concat(rev.slice(0, 32), sec.key));
    const decIv = rev.slice(32, 48);

    // req_pq_multi unencrypted message
    const nonce = crypto.getRandomValues(new Uint8Array(16));
    const body = new Uint8Array(4 + 16);
    body.set([0xf1, 0x8e, 0x7e, 0xbe], 0); // 0xbe7e8ef1 LE
    body.set(nonce, 4);
    const msg = new Uint8Array(8 + 8 + 4 + body.length);
    const nowSec = Math.floor(Date.now() / 1000);
    const dv = new DataView(msg.buffer);
    dv.setBigUint64(8, BigInt(nowSec) << 32n, true);
    dv.setInt32(16, body.length, true);
    msg.set(body, 20);
    let payload = msg;
    if (sec.kind === 'dd') {
      const padLen = Math.floor(Math.random() * 32);
      payload = concat(msg, crypto.getRandomValues(new Uint8Array(padLen)));
    }
    const frame = new Uint8Array(4 + payload.length);
    new DataView(frame.buffer).setInt32(0, payload.length, true);
    frame.set(payload, 4);
    // Encrypt frame continuing CTR stream after 64 init bytes (4 blocks)
    const encFrame = await aesCtr(encKey, encIv, frame, 4);
    await sock.write(concat(wireInit, encFrame));

    // Read response frame (decrypt stream from block 0)
    const headEnc = await r.readExact(4, remaining(deadline));
    if (headEnc.length < 4) return done('port-open', 'port terbuka, MTProto tidak membalas (secret mungkin salah)');
    const head = await aesCtr(decKey, decIv, headEnc, 0);
    const respLen = new DataView(head.buffer, head.byteOffset).getInt32(0, true);
    if (respLen <= 0 || respLen > 65536) return done('port-open', 'port terbuka, balasan bukan MTProto (secret mungkin salah)');
    const respEnc = await r.readExact(respLen, remaining(deadline));
    if (respEnc.length < respLen) return done('port-open', 'port terbuka, balasan MTProto terpotong');
    // Decrypt continuing after 4 head bytes: CTR block offset handling via decrypting head+resp together
    const full = await aesCtr(decKey, decIv, concat(headEnc, respEnc), 0);
    const resp = full.slice(4);
    // Unencrypted message: auth_key_id(8)=0, msg_id(8), len(4), resPQ
    if (resp.length < 20 + 4 + 16) return done('port-open', 'port terbuka, balasan MTProto tidak valid');
    const ctor = new DataView(resp.buffer, resp.byteOffset).getUint32(20, true);
    if (ctor !== 0x05162463) return done('port-open', 'port terbuka, balasan bukan resPQ MTProto');
    const respNonce = resp.slice(24, 40);
    if (!respNonce.every((v, i) => v === nonce[i])) return done('port-open', 'port terbuka, nonce MTProto tidak cocok');
    return done('active', 'MTProto asli jalan (handshake req_pq dibalas resPQ, secret cocok)');
  } finally { sock.close(); }
}

function concat(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a); out.set(b, a.length);
  return out;
}

export async function checkMany(lines, manualType, connect, resolveHost) {
  // Tanpa batas total: semua baris dicek. Konkurensi dibatasi hanya agar
  // socket server tidak jebol; antrean jalan terus sampai habis.
  const items = lines.map(line => ({ line, p: parseProxy(line, manualType) }));
  const results = new Array(items.length);
  const cache = new Map(); // baris identik cukup dicek sekali
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      const { line, p } = items[i];
      if (p.error) {
        results[i] = { type: manualType === 'auto' ? '?' : manualType, host: '', port: 0, label: '(format salah)', status: 'error', reason: p.error, latencyMs: 0 };
      } else {
        const key = manualType + '\\n' + line;
        if (!cache.has(key)) cache.set(key, checkProxy(p, connect, resolveHost));
        results[i] = { ...(await cache.get(key)) };
      }
      results[i].index = i;
    }
  }
  await Promise.all(Array.from({ length: Math.min(CHECK_CONCURRENCY, items.length) }, worker));
  return results;
}
