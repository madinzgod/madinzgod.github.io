import { HTML } from '../src/html.js';
import { handle } from '../src/handler.js';
import { checkMany } from '../src/core.js';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' — ' + extra : '')); cond ? pass++ : fail++; };

// UI tidak boleh menyebut batas maksimal apa pun
ok('UI tanpa kata maks/Maks', !/maks/i.test(HTML));
ok('UI tanpa batas 500/2 MB', !/maks 500|2 MB/i.test(HTML));

// Ambil extractProxies + createProxyExtractor dari HTML persis seperti di browser
const fnText = HTML.match(/function extractProxies[\s\S]*?\n}\nfunction guessType/)[0].replace(/\nfunction guessType$/, '');
const { extractProxies, createProxyExtractor } = eval('(() => { ' + fnText + '; return { extractProxies, createProxyExtractor }; })()');

// File .txt besar >2 MB, 5000 baris campuran + duplikat + sampah
const lines = [];
for (let i = 0; i < 5000; i++) {
  const ip = `45.${(i >> 8) & 255}.${i & 255}.7`;
  if (i % 5 === 0) lines.push(`${i + 1}. socks5://user:pass@${ip}:1080`);
  else if (i % 5 === 1) lines.push(`http://${ip}:3128, komentar sampah ${'x'.repeat(1200)}`);
  else if (i % 5 === 2) lines.push(`https://t.me/proxy?server=host${i}.example.com&port=443&secret=${'ab'.repeat(16)}`);
  else if (i % 5 === 3) lines.push(`${ip}:8080`);
  else lines.push(`baris sampah bukan proxy ${i} ${'y'.repeat(1200)}`);
  if (i % 100 === 0) lines.push('socks5://user:pass@45.0.0.7:1080'); // duplikat
}
const bigTxt = lines.join('\n');
ok('file contoh >2 MB', Buffer.byteLength(bigTxt) > 2 * 1024 * 1024, (Buffer.byteLength(bigTxt) / 1048576).toFixed(2) + ' MB');

// Streaming per potongan 64 KB seperti File.stream() di browser
const extractor = createProxyExtractor();
const bytes = new TextEncoder().encode(bigTxt);
const decoder = new TextDecoder();
for (let off = 0; off < bytes.length; off += 65536) {
  extractor.add(decoder.decode(bytes.subarray(off, off + 65536), { stream: true }));
}
extractor.add(decoder.decode());
const streamed = extractor.finish();
const whole = extractProxies(bigTxt);
ok('streaming menemukan semua proxy unik', streamed.length === whole.length && streamed.length >= 4000,
  `streaming=${streamed.length} utuh=${whole.length}`);

// Backend: 600 proxy sekaligus dalam satu request diterima semua (blocked = cepat)
const blocked600 = Array.from({ length: 600 }, (_, i) => `http://10.${(i >> 8) & 255}.${i & 255}.1:3128`);
let connectCalls = 0;
const fakeConnect = async () => { connectCalls++; throw new Error('tidak boleh connect ke private'); };
const res = await handle(new Request('https://x/api/check', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ proxies: blocked600, type: 'auto' }),
}), fakeConnect, async () => [], '203.0.113.9');
const data = await res.json();
ok('API terima 600 proxy sekaligus', res.status === 200 && data.results.length === 600, `status=${res.status} hasil=${data.results?.length}`);
ok('semua private diblokir tanpa connect', data.results.every(r => r.status === 'blocked') && connectCalls === 0);

// Batch berurutan ala frontend: 5000 proxy dalam 50 batch x 100, tanpa kena rate limit
let total = 0, limited = 0;
for (let b = 0; b < 50; b++) {
  const batch = Array.from({ length: 100 }, (_, i) => `socks5://172.16.${b}.${i + 1}:1080`);
  const r = await handle(new Request('https://x/api/check', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ proxies: batch, type: 'auto' }),
  }), fakeConnect, async () => [], '203.0.113.10');
  if (r.status === 429) limited++;
  else total += (await r.json()).results.length;
}
ok('50 batch berurutan (5000 proxy) tanpa rate limit', total === 5000 && limited === 0, `total=${total} kena429=${limited}`);

// checkMany tidak memotong list
const many = await checkMany(blocked600.concat(blocked600), 'auto', fakeConnect, async () => []);
ok('checkMany proses 1200 baris utuh', many.length === 1200 && many[1199].index === 1199);

console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
