import fs from 'node:fs';
// Bundle core+html+handler+worker into one paste-deployable Worker file.
const read = p => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const strip = (code, dropImports = true) => code
  .replace(/^import[\s\S]*?;\n/gm, '')
  .replace(/^export (const|function|async function|class)/gm, '$1')
  .replace(/^export \{[^}]*\};?\n/gm, '');
const html = strip(read('./src/html.js'));
const core = strip(read('./src/core.js'));
const handler = strip(read('./src/handler.js'));
const worker = read('./worker.js')
  .replace(/^import[\s\S]*?;\n/gm, '')
  .replace('function connect(', 'function cfConnectSocket(')
  .replace('socket = cfConnect(', 'socket = connect(')
  .replace('handle(request, connect,', 'handle(request, cfConnectSocket,');
const out = `// Cek Proxy — Telegram Mini App (single-file Cloudflare Worker)\nimport { connect } from 'cloudflare:sockets';\n\n${html}\n${core}\n${handler}\n${worker}`;
fs.mkdirSync(new URL('./dist/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('./dist/worker.js', import.meta.url), out);
console.log('dist/worker.js', out.length, 'bytes');
