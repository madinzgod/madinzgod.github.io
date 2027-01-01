import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import dns from 'node:dns/promises';
import { handle } from './src/handler.js';

export function connect(host, port, { tls: useTls = false, servername, timeoutMs = 6000 } = {}) {
  return new Promise((resolve, reject) => {
    const sock = useTls
      ? tls.connect({ host, port, servername: servername || host, rejectUnauthorized: false })
      : net.connect({ host, port });
    let settled = false;
    const queue = [];
    const waiters = [];
    let ended = false;
    sock.on('data', chunk => {
      const u = new Uint8Array(chunk);
      if (waiters.length) waiters.shift()(u); else queue.push(u);
    });
    sock.on('end', () => { ended = true; while (waiters.length) waiters.shift()(new Uint8Array(0)); });
    sock.on('error', e => {
      if (!settled) { settled = true; reject(e); }
      ended = true;
      while (waiters.length) waiters.shift()(new Uint8Array(0));
    });
    sock.setTimeout(timeoutMs, () => {
      if (!settled) { settled = true; sock.destroy(); reject(new Error('timeout')); }
    });
    sock.on(useTls ? 'secureConnect' : 'connect', () => {
      if (settled) return;
      settled = true; sock.setTimeout(0);
      resolve({
        write(data) { return new Promise(res => sock.write(data, res)); },
        read(readTimeoutMs) {
          if (queue.length) return Promise.resolve(queue.shift());
          if (ended) return Promise.resolve(new Uint8Array(0));
          return new Promise((res, rej) => {
            const t = setTimeout(() => rej(new Error('timeout')), readTimeoutMs);
            waiters.push(v => { clearTimeout(t); res(v); });
          });
        },
        close() { sock.destroy(); },
      });
    });
  });
}

export async function resolveHost(host) {
  const records = await dns.lookup(host, { all: true });
  return records.map(r => r.address);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT || 8788);
  const server = http.createServer(async (req, res) => {
    const url = `http://${req.headers.host}${req.url}`;
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const request = new Request(url, {
      method: req.method,
      headers: req.headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
    });
    const response = await handle(request, connect, resolveHost, req.socket.remoteAddress);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  server.listen(port, () => console.log(`cek-proxy lokal: http://127.0.0.1:${port}`));
}
