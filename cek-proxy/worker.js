import { connect as cfConnect } from 'cloudflare:sockets';
import { handle } from './src/handler.js';

function connect(host, port, { tls = false, servername, timeoutMs = 6000 } = {}) {
  return new Promise((resolve, reject) => {
    let socket;
    try {
      socket = cfConnect(
        { hostname: host, port },
        { secureTransport: tls ? 'on' : 'off', allowHalfOpen: false }
      );
    } catch (e) { reject(e); return; }
    const writer = socket.writable.getWriter();
    const reader = socket.readable.getReader();
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) { settled = true; try { socket.close(); } catch {} reject(new Error('timeout')); }
    }, timeoutMs);
    socket.opened.then(() => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      resolve({
        async write(data) { await writer.write(data); },
        async read(readTimeoutMs) {
          let t;
          const timeout = new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout')), readTimeoutMs); });
          try {
            const { value, done } = await Promise.race([reader.read(), timeout]);
            clearTimeout(t);
            return done ? new Uint8Array(0) : value;
          } catch (e) { clearTimeout(t); throw e; }
        },
        close() { try { reader.cancel(); } catch {} try { writer.close(); } catch {} try { socket.close(); } catch {} },
      });
    }).catch(e => {
      if (!settled) { settled = true; clearTimeout(timer); reject(e); }
    });
  });
}

async function resolveHost(host) {
  const ips = [];
  for (const type of ['A', 'AAAA']) {
    try {
      const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, {
        headers: { accept: 'application/dns-json' },
      });
      const data = await res.json();
      for (const ans of data.Answer || []) {
        if (ans.type === 1 || ans.type === 28) ips.push(ans.data);
      }
    } catch {}
  }
  return ips;
}

export default {
  fetch(request) {
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    return handle(request, connect, resolveHost, ip);
  },
};
