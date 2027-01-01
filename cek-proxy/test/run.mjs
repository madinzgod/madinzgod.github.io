import net from 'node:net';
import crypto from 'node:crypto';
import { parseProxy, checkProxy, isPrivateIP } from '../src/core.js';
import { HTML } from '../src/html.js';
import { connect } from '../server.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' — ' + extra : '')); cond ? pass++ : fail++; };

// Parser
const cases = [
  ['https://t.me/proxy?server=a.com&port=443&secret=ee1234', 'mtproto', 'a.com', 443],
  ['tg://proxy?server=b.com&port=8443&secret=dd1234', 'mtproto', 'b.com', 8443],
  ['c.com:443:0123456789abcdef0123456789abcdef', 'mtproto', 'c.com', 443],
  ['http://1.2.3.4:3128', 'http', '1.2.3.4', 3128],
  ['https://user:pass@1.2.3.4:8443', 'https', '1.2.3.4', 8443],
  ['socks5://user:pass@1.2.3.4:1080', 'socks5', '1.2.3.4', 1080],
  ['socks4://1.2.3.4:1080', 'socks4', '1.2.3.4', 1080],
  ['user:pass@1.2.3.4:1080', 'socks5', '1.2.3.4', 1080],
  ['1.2.3.4:1080:user:pass', 'socks5', '1.2.3.4', 1080],
  ['1.2.3.4:8080', 'http', '1.2.3.4', 8080],
  ['ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ@1.2.3.4:8388#x', 'ss', '1.2.3.4', 8388],
  ['ss://' + Buffer.from('aes-256-gcm:password@5.6.7.8:8388').toString('base64'), 'ss', '5.6.7.8', 8388],
];
for (const [line, type, host, port] of cases) {
  const p = parseProxy(line);
  ok('parse ' + line.slice(0, 44), p.type === type && p.host === host && p.port === port, JSON.stringify(p.error || p.type));
}
ok('parse sampah ditolak', !!parseProxy('halo dunia').error);
ok('manual socks5 host:port', parseProxy('1.2.3.4:1080', 'socks5').type === 'socks5');
ok('private IP terdeteksi', isPrivateIP('127.0.0.1') && isPrivateIP('192.168.1.1') && isPrivateIP('169.254.169.254') && !isPrivateIP('8.8.8.8'));

// Extract dari file .txt campur (ambil fungsi dari HTML)
const fnText = HTML.match(/function extractProxies[\s\S]*?\n}\nfunction guessType/)[0].replace(/\nfunction guessType$/, '');
const extractProxies = eval('(' + fnText.replace('function extractProxies', 'function') + ')');
const sampleTxt = `# list proxy gw
1. https://t.me/proxy?server=a.com&port=443&secret=eeaaaa
2) socks5://user:pass@1.2.3.4:1080
http://5.6.7.8:3128, 9.9.9.9:8080
socks5://user:pass@1.2.3.4:1080
baris sampah bukan proxy
b.com:443:0123456789abcdef0123456789abcdef
10.0.0.1:1080:user:pass
ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ@1.2.3.4:8388#nama
// komentar lain
"tg://proxy?server=c.com&port=8443&secret=ddbbbb"`;
const extracted = extractProxies(sampleTxt);
ok('extract file campur = 8 unik', extracted.length === 8, extracted.join(' | '));

// Fake servers (bind 127.0.0.1 tapi checker memblokir private -> pakai connect wrapper yang mengabaikan host tujuan? 
// checkProxy memblokir IP private sebelum connect, jadi untuk tes lokal pakai hostname publik palsu + connect yang redirect ke 127.0.0.1)
function localConnect(portMap) {
  return (host, port, opts) => connect('127.0.0.1', portMap[port] || port, opts);
}
async function serve(handler) {
  const srv = net.createServer(handler);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { srv, port: srv.address().port };
}

// HTTP proxy fake
const httpFake = await serve(sock => {
  sock.once('data', d => {
    const req = d.toString();
    if (req.startsWith('GET http://example.com/')) sock.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok');
    else sock.end('HTTP/1.1 400 Bad\r\n\r\n');
  });
});
let r = await checkProxy(parseProxy('http://proxy.test:3128'), localConnect({ 3128: httpFake.port }), async () => ['8.8.8.8']);
ok('HTTP proxy aktif', r.status === 'active', r.reason);

// SOCKS5 fake with auth
const socks5Fake = await serve(sock => {
  let stage = 0;
  sock.on('data', d => {
    if (stage === 0) { stage = 1; sock.write(Buffer.from([0x05, 0x02])); }
    else if (stage === 1) { stage = 2; sock.write(Buffer.from([0x01, d[1] === 4 ? 0x00 : 0x01])); }
    else { sock.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 1, 2, 3, 4, 0x01, 0xbb])); }
  });
});
r = await checkProxy(parseProxy('socks5://user:pass@proxy.test:1080'), localConnect({ 1080: socks5Fake.port }), async () => ['8.8.8.8']);
ok('SOCKS5+auth aktif', r.status === 'active', r.reason);

// SOCKS4 fake
const socks4Fake = await serve(sock => {
  sock.once('data', () => sock.write(Buffer.from([0x00, 0x5a, 0x01, 0xbb, 1, 2, 3, 4])));
});
r = await checkProxy(parseProxy('socks4://proxy.test:1081'), localConnect({ 1081: socks4Fake.port }), async () => ['8.8.8.8']);
ok('SOCKS4 aktif', r.status === 'active', r.reason);

// MTProto fake server (obfuscated2 server side + resPQ)
const secret = Buffer.from('0123456789abcdef0123456789abcdef', 'hex');
function aesCtr(key, iv, data) {
  const c = crypto.createCipheriv('aes-256-ctr', key, iv);
  return Buffer.concat([c.update(data), c.final()]);
}
const mtFake = await serve(sock => {
  let buf = Buffer.alloc(0), initDone = false, decStream, encStream;
  sock.on('data', d => {
    buf = Buffer.concat([buf, d]);
    if (!initDone) {
      if (buf.length < 64) return;
      const init = buf.subarray(0, 64); buf = buf.subarray(64);
      // client->server key
      const decKey = crypto.createHash('sha256').update(Buffer.concat([init.subarray(8, 40), secret])).digest();
      decStream = crypto.createDecipheriv('aes-256-ctr', decKey, init.subarray(40, 56));
      decStream.update(Buffer.alloc(64)); // skip init bytes in stream
      // server->client: reversed init[8:56]
      const rev = Buffer.from(init.subarray(8, 56)).reverse();
      const encKey = crypto.createHash('sha256').update(Buffer.concat([rev.subarray(0, 32), secret])).digest();
      encStream = crypto.createCipheriv('aes-256-ctr', encKey, rev.subarray(32, 48));
      initDone = true;
    }
    if (buf.length < 4) return;
    const plain = decStream.update(buf); buf = Buffer.alloc(0);
    const frameLen = plain.readInt32LE(0);
    if (frameLen < 40 || frameLen > 4096 || plain.length < 4 + frameLen) { sock.destroy(); return; }
    const msg = plain.subarray(4, 4 + frameLen);
    const ctor = msg.readUInt32LE(20);
    if (ctor !== 0xbe7e8ef1) { sock.destroy(); return; }
    const nonce = msg.subarray(24, 40);
    const body = Buffer.concat([
      Buffer.from([0x63, 0x24, 0x16, 0x05]), // resPQ 0x05162463 LE
      nonce, crypto.randomBytes(16),
      Buffer.from([4, 0x17, 0x01, 0x00, 0x01]), // pq bytes (len-prefixed-ish)
      Buffer.from([0x1c, 0xb5, 0xc4, 0x15]), // vector ctor
      Buffer.from([1, 0, 0, 0]), crypto.randomBytes(8),
    ]);
    const respMsg = Buffer.alloc(20 + body.length);
    respMsg.writeBigUInt64LE(BigInt(Math.floor(Date.now() / 1000)) << 32n, 8);
    respMsg.writeInt32LE(body.length, 16);
    body.copy(respMsg, 20);
    const frame = Buffer.alloc(4 + respMsg.length);
    frame.writeInt32LE(respMsg.length, 0);
    respMsg.copy(frame, 4);
    sock.write(encStream.update(frame));
  });
});
r = await checkProxy(
  parseProxy('https://t.me/proxy?server=proxy.test&port=443&secret=' + secret.toString('hex')),
  localConnect({ 443: mtFake.port }), async () => ['8.8.8.8']);
ok('MTProto plain handshake aktif', r.status === 'active', r.reason);

r = await checkProxy(
  parseProxy('https://t.me/proxy?server=proxy.test&port=443&secret=ffffffffffffffffffffffffffffffff'),
  localConnect({ 443: mtFake.port }), async () => ['8.8.8.8']);
ok('MTProto secret salah bukan aktif', r.status !== 'active', r.status + ' ' + r.reason);

// Mati: port tertutup
r = await checkProxy(parseProxy('http://proxy.test:59999'), localConnect({}), async () => ['8.8.8.8']);
ok('proxy mati terdeteksi', r.status === 'dead', r.reason);

// Private diblokir
r = await checkProxy(parseProxy('http://127.0.0.1:3128'), connect, null);
ok('127.0.0.1 diblokir', r.status === 'blocked', r.reason);
r = await checkProxy(parseProxy('http://169.254.169.254:80'), connect, null);
ok('metadata IP diblokir', r.status === 'blocked', r.reason);

for (const s of [httpFake, socks5Fake, socks4Fake, mtFake]) s.srv.close();
console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
