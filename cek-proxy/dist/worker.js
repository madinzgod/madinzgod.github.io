// Cek Proxy — Telegram Mini App (single-file Cloudflare Worker)
import { connect } from 'cloudflare:sockets';

const HTML = `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Cek Proxy — Aktif atau Mati?</title>
<meta name="description" content="Cek proxy MTProto, HTTP, HTTPS, SOCKS4, SOCKS5, Shadowsocks: aktif atau mati, langsung dari Telegram.">
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<style>
:root{
  --bg:var(--tg-theme-bg-color,#0f1115); --card:var(--tg-theme-secondary-bg-color,#1a1d24);
  --text:var(--tg-theme-text-color,#f2f3f5); --hint:var(--tg-theme-hint-color,#9aa0aa);
  --accent:var(--tg-theme-button-color,#2ea6ff); --accent-text:var(--tg-theme-button-text-color,#fff);
  --ok:#2ecc71; --dead:#ff5c5c; --warn:#ffb020; --line:rgba(127,127,127,.25);
}
*{box-sizing:border-box} body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--text)}
.wrap{max-width:640px;margin:0 auto;padding:16px 14px calc(96px + env(safe-area-inset-bottom))}
h1{font-size:24px;margin:6px 0 2px;letter-spacing:-.02em}
.sub{color:var(--hint);font-size:14px;margin:0 0 14px;line-height:1.45}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px;margin-bottom:12px}
label{font-size:13px;font-weight:600;display:block;margin-bottom:8px}
textarea{width:100%;min-height:150px;resize:vertical;border:1px solid var(--line);border-radius:12px;background:var(--bg);color:var(--text);padding:12px;font:13px/1.55 ui-monospace,Menlo,Consolas,monospace}
textarea:focus{outline:2px solid var(--accent);border-color:transparent}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
select{background:var(--bg);color:var(--text);border:1px solid var(--line);border-radius:10px;padding:10px;font-size:14px;flex:1;min-width:150px}
button{border:0;border-radius:12px;padding:12px 16px;font-size:15px;font-weight:700;cursor:pointer}
.btn-main{background:var(--accent);color:var(--accent-text);flex:1;min-width:160px}
.btn-main:disabled{opacity:.55}
.btn-ghost{background:transparent;color:var(--accent);border:1px solid var(--line);font-weight:600;padding:10px 12px;font-size:13px}
.chips{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}
.chip{font-size:12px;padding:6px 10px;border-radius:999px;border:1px solid var(--line);background:transparent;color:var(--hint);font-weight:600}
.hint{font-size:12px;color:var(--hint);margin-top:8px;line-height:1.5}
.summary{display:none;gap:8px;flex-wrap:wrap;margin-bottom:12px}
.stat{flex:1;min-width:90px;text-align:center;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 4px}
.stat b{font-size:20px;display:block}.stat span{font-size:11px;color:var(--hint);text-transform:uppercase;letter-spacing:.06em}
.toolbar{display:none;gap:8px;flex-wrap:wrap;margin-bottom:12px}
.toolbar label{display:flex;align-items:center;gap:6px;font-size:13px;margin:0;padding:10px 12px;border:1px solid var(--line);border-radius:12px;cursor:pointer}
.result{content-visibility:auto;contain-intrinsic-size:auto 72px;background:var(--card);border:1px solid var(--line);border-left:5px solid var(--hint);border-radius:14px;padding:12px 14px;margin-bottom:8px}
.result.active{border-left-color:var(--ok)} .result.dead,.result.error,.result.blocked{border-left-color:var(--dead)}
.result.port-open,.result.auth{border-left-color:var(--warn)}
.r-top{display:flex;justify-content:space-between;gap:10px;align-items:baseline}
.r-label{font:600 13px ui-monospace,Menlo,Consolas,monospace;word-break:break-all}
.badge{font-size:11px;font-weight:800;padding:4px 8px;border-radius:999px;white-space:nowrap;text-transform:uppercase;letter-spacing:.04em}
.b-active{background:rgba(46,204,113,.16);color:var(--ok)} .b-dead,.b-error,.b-blocked{background:rgba(255,92,92,.16);color:var(--dead)}
.b-port-open,.b-auth{background:rgba(255,176,32,.16);color:var(--warn)}
.r-meta{font-size:12.5px;color:var(--hint);margin-top:5px;line-height:1.5}
.progress{display:none;height:8px;background:var(--card);border:1px solid var(--line);border-radius:999px;overflow:hidden;margin-bottom:12px}
.progress i{display:block;height:100%;width:0;background:var(--accent);border-radius:999px;transition:width .25s}
@keyframes slide{from{margin-left:0}to{margin-left:65%}}
@media (prefers-reduced-motion:reduce){.progress i{animation:none;width:100%}}
.toast{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(22px + env(safe-area-inset-bottom));background:var(--text);color:var(--bg);padding:10px 16px;border-radius:999px;font-size:13px;font-weight:600;opacity:0;pointer-events:none;transition:opacity .2s;z-index:9}
.toast.show{opacity:1}
footer{color:var(--hint);font-size:12px;line-height:1.6;text-align:center;margin-top:18px}
</style>
</head>
<body>
<div class="wrap">
  <h1>🔌 Cek Proxy</h1>
  <p class="sub">Tempel proxy-nya, tekan cek. Ketahuan mana yang <b>aktif</b>, mana yang <b>mati</b>. Semua jenis: MTProto, HTTP, HTTPS, SOCKS4, SOCKS5, Shadowsocks.</p>

  <div class="card">
    <label for="input">Daftar proxy (satu per baris, tanpa batas jumlah)</label>
    <textarea id="input" placeholder="https://t.me/proxy?server=...&amp;port=443&amp;secret=...&#10;socks5://1.2.3.4:1080&#10;http://user:pass@1.2.3.4:3128&#10;1.2.3.4:8080" spellcheck="false" autocapitalize="off"></textarea>
    <div class="chips" id="chips"></div>
    <div class="row" style="margin-top:12px">
      <button class="btn-ghost" id="pickFile" type="button">📁 Pilih file .txt / .csv / .json / .log</button>
      <input type="file" id="file" accept=".txt,.csv,.json,.log,text/plain,text/csv,application/json" multiple hidden>
    </div>
    <div class="hint" id="fileInfo">Punya list proxy bentuk file? Pilih filenya, berapa pun ukurannya dan berapa pun jumlah proxy-nya. Isinya dibaca bertahap di HP kamu dan proxy-nya diekstrak otomatis. File tidak diunggah ke server.</div>
    <div class="hint" id="detectInfo" style="font-weight:600"></div>
    <div class="hint">Format bebas: link t.me/proxy, tg://proxy, host:port:secret, scheme://user:pass@host:port, user:pass@host:port, host:port:user:pass, ss://… Daftar kamu tidak disimpan di server.</div>
  </div>

  <div class="card">
    <label for="type">Tipe proxy</label>
    <div class="row">
      <select id="type">
        <option value="auto">Otomatis dari format</option>
        <option value="mtproto">MTProto Telegram</option>
        <option value="http">HTTP</option>
        <option value="https">HTTPS</option>
        <option value="socks5">SOCKS5</option>
        <option value="socks4">SOCKS4</option>
        <option value="ss">Shadowsocks</option>
      </select>
      <button class="btn-main" id="check">Cek Sekarang</button>
    </div>
    <div class="hint">Tipe manual dipakai untuk baris yang formatnya ambigu (mis. host:port polos). Baris ber-skema tetap mengikuti skemanya.</div>
  </div>

  <div class="progress" id="progress"><i id="progressBar"></i></div>
  <div class="row" id="progressRow" style="display:none;margin-bottom:12px">
    <span class="hint" id="progressText" style="margin:0;flex:1"></span>
    <button class="btn-ghost" id="stopCheck" type="button">⏹ Berhenti</button>
  </div>
  <div class="summary" id="summary"></div>
  <div class="toolbar" id="toolbar">
    <label><input type="checkbox" id="onlyActive"> Hanya yang aktif</label>
    <button class="btn-ghost" id="copyActive">📋 Salin yang aktif</button>
    <button class="btn-ghost" id="removeDead">🗑 Hapus yang mati</button>
    <button class="btn-ghost" id="recheck">↻ Cek ulang</button>
    <button class="btn-ghost" id="dlActive">⬇ Unduh aktif (.txt)</button>
    <button class="btn-ghost" id="dlAll">⬇ Unduh semua hasil (.txt)</button>
  </div>
  <div id="results"></div>
  <footer>Cek dari server, jadi hasil bisa beda dengan jaringan kamu.<br>Proxy publik itu tidak aman buat login/data penting.</footer>
</div>
<div class="toast" id="toast"></div>
<script>
const tg = window.Telegram && window.Telegram.WebApp;
if (tg) { tg.ready(); tg.expand(); }
const $ = id => document.getElementById(id);
const input = $('input'), typeSel = $('type');
try { input.value = localStorage.getItem('cekproxy-input') || ''; } catch(e) {}
input.addEventListener('input', () => { try { localStorage.setItem('cekproxy-input', input.value); } catch(e) {} });

const examples = [
  ['MTProto','https://t.me/proxy?server=contoh.com&port=443&secret=ee00000000000000000000000000000000636f6e746f682e636f6d'],
  ['SOCKS5','socks5://1.2.3.4:1080'],
  ['HTTP + login','http://user:pass@1.2.3.4:3128'],
  ['Shadowsocks','ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ@1.2.3.4:8388'],
];
for (const [name, ex] of examples) {
  const b = document.createElement('button'); b.className='chip'; b.textContent='+ '+name;
  b.onclick = () => { input.value = (input.value.trim() ? input.value.trim()+'\\n' : '') + ex; input.dispatchEvent(new Event('input')); };
  $('chips').appendChild(b);
}


// ---- Ekstrak proxy dari teks campur / file ----
function extractProxies(text){
  const found = [];
  const seen = new Set();
  const push = v => { v = v.trim().replace(/[),.;\\]]+$/,''); if (v && !seen.has(v)) { seen.add(v); found.push(v); } };
  // Link MTProto & skema lengkap dulu (agar tidak dobel kena pola ip:port)
  const patterns = [
    /https?:\\/\\/t\\.me\\/proxy\\?[^\\s"'<>\\]]+/gi,
    /tg:\\/\\/proxy\\?[^\\s"'<>\\]]+/gi,
    /\\bss:\\/\\/[^\\s"'<>\\]]+/gi,
    /\\b(?:https?|socks4a?|socks5h?):\\/\\/[^\\s"'<>\\]]+/gi,
  ];
  let rest = text;
  for (const re of patterns) {
    for (const m of text.matchAll(re)) push(m[0]);
    rest = rest.replace(re, ' ');
  }
  // Sisa: per token/baris, bersihkan nomor & komentar
  for (let line of rest.split(/\\r?\\n/)) {
    line = line.replace(/^\\s*(?:#|\\/\\/).*/,'').replace(/^\\s*\\d+\\s*[.)\\-:]\\s+/,'').trim();
    if (!line) continue;
    for (let tok of line.split(/[\\s,;|]+/)) {
      tok = tok.replace(/^["'(\\[]+|["')\\]]+$/g,'').trim();
      if (!tok) continue;
      if (/^[^\\s@]+:[^\\s@]+@[a-zA-Z0-9._-]+:\\d{1,5}$/.test(tok)) push(tok);              // user:pass@host:port
      else if (/^[a-zA-Z0-9._-]+:\\d{1,5}:[0-9a-fA-F]{32,}$/.test(tok)) push(tok);          // host:port:secret MTProto
      else if (/^[a-zA-Z0-9._-]+:\\d{1,5}:[^\\s:]+:[^\\s:]+$/.test(tok)) push(tok);           // host:port:user:pass
      else if (/^(?:\\d{1,3}\\.){3}\\d{1,3}:\\d{1,5}$/.test(tok)) push(tok);                   // ip:port
      else if (/^[a-zA-Z0-9-]+(?:\\.[a-zA-Z0-9-]+)+:\\d{1,5}$/.test(tok)) push(tok);         // domain:port
    }
  }
  return found;
}
// Ekstraktor streaming: file sebesar apa pun dibaca per potongan,
// tidak dimuat sekaligus, deduplikasi jalan terus.
function createProxyExtractor(){
  const seen = new Set();
  const found = [];
  let buffer = '';
  const absorb = text => {
    for (const v of extractProxies(text)) {
      if (!seen.has(v)) { seen.add(v); found.push(v); }
    }
  };
  return {
    found,
    add(text){
      buffer += text;
      while (buffer.length > 262144) {
        let cut = buffer.lastIndexOf('\\n', 262144);
        if (cut >= 65536) {
          absorb(buffer.slice(0, cut));
          buffer = buffer.slice(cut + 1);
        } else {
          // Baris raksasa tanpa newline: proses dengan overlap agar
          // token yang kepotong di batas potongan tetap ketemu utuh.
          absorb(buffer.slice(0, 262144));
          buffer = buffer.slice(262144 - 8192);
        }
      }
    },
    finish(){ absorb(buffer); buffer = ''; return found; }
  };
}
function guessType(v){
  if (/t\\.me\\/proxy|tg:\\/\\/proxy/i.test(v)) return 'mtproto';
  if (/^ss:\\/\\//i.test(v)) return 'ss';
  const m = v.match(/^(https?|socks4a?|socks5h?):\\/\\//i);
  if (m) return m[1].toLowerCase().replace('socks4a','socks4').replace('socks5h','socks5');
  if (/^[a-zA-Z0-9._-]+:\\d{1,5}:[0-9a-fA-F]{32,}$/.test(v)) return 'mtproto';
  return 'lainnya';
}
function updateDetect(){
  const ls = lines();
  const el = $('detectInfo');
  if (!ls.length) { el.textContent=''; return; }
  const counts = {};
  for (const v of ls) counts[guessType(v)] = (counts[guessType(v)]||0)+1;
  const parts = Object.entries(counts).map(([k,n])=>k.toUpperCase()+' '+n).join(' · ');
  el.textContent = 'Terdeteksi '+ls.length+' proxy: '+parts;
}
let detectTimer = 0;
input.addEventListener('input', () => { clearTimeout(detectTimer); detectTimer = setTimeout(updateDetect, 200); });

$('pickFile').onclick = () => $('file').click();
$('file').onchange = async () => {
  const files = [...$('file').files];
  if (!files.length) return;
  const extractor = createProxyExtractor();
  try {
    for (const f of files) {
      let read = 0;
      if (f.stream) {
        const reader = f.stream().getReader();
        const decoder = new TextDecoder();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          read += value.byteLength;
          extractor.add(decoder.decode(value, { stream: true }));
          $('fileInfo').textContent = 'Membaca "' + f.name + '": ' + (read/1048576).toFixed(1) + ' MB, ' + extractor.found.length + ' proxy ketemu sejauh ini…';
          await new Promise(r => setTimeout(r, 0)); // beri napas ke UI
        }
        extractor.add(decoder.decode());
      } else {
        extractor.add(await f.text());
      }
    }
    const extracted = extractor.finish();
    if (!extracted.length) { toast('Tidak ada proxy ketemu di file itu'); return; }
    input.value = extracted.join('\\n');
    input.dispatchEvent(new Event('input'));
    $('fileInfo').textContent = files.length + ' file dibaca: ' + extracted.length + ' proxy unik terdeteksi. Tinggal tekan Cek, semuanya dicek sampai habis.';
    toast(extracted.length + ' proxy terdeteksi');
  } catch(e) { toast('Gagal membaca file'); }
  $('file').value = '';
};

let lastLines = [], lastResults = [], stopFlag = false;
const statusText = {active:'Aktif', dead:'Mati', 'port-open':'Port terbuka', auth:'Butuh login', error:'Format salah', blocked:'Diblokir'};

function toast(msg){ const t=$('toast'); t.textContent=msg; t.classList.add('show'); setTimeout(()=>t.classList.remove('show'),2200); }
function lines(){ return input.value.split('\\n').map(s=>s.trim()).filter(Boolean); }

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function fetchBatch(chunk){
  // Coba lagi otomatis kalau server antre / jaringan putus sesaat,
  // supaya list besar tidak berhenti di tengah.
  for (let attempt = 0; ; attempt++) {
    if (stopFlag) return null;
    try {
      const res = await fetch('/api/check', {method:'POST', headers:{'content-type':'application/json'},
        body: JSON.stringify({proxies: chunk, type: typeSel.value})});
      const data = await res.json().catch(() => ({}));
      if (res.ok) return data.results;
      if (res.status !== 429 && res.status < 500) throw new Error(data.error || 'Server error');
      const wait = Math.min(30, Math.max(2, data.retryAfter || 2 * (attempt + 1)));
      $('progressText').textContent = 'Server lagi antre, lanjut otomatis dalam ' + wait + ' detik… (' + lastResults.length + ' sudah dicek)';
      await sleep(wait * 1000);
    } catch(e) {
      if (attempt >= 8) throw e;
      $('progressText').textContent = 'Koneksi putus sesaat, mencoba lagi otomatis… (' + lastResults.length + ' sudah dicek)';
      await sleep(Math.min(15000, 1000 * (attempt + 1)));
    }
  }
}

async function doCheck(){
  const ls = lines();
  if (!ls.length) { toast('Tempel dulu proxy-nya'); input.focus(); return; }
  lastLines = ls; lastResults = []; stopFlag = false;
  $('check').disabled = true; $('check').textContent = 'Mengecek…';
  $('progress').style.display = 'block';
  $('progressRow').style.display = 'flex';
  $('results').innerHTML = '';
  renderSummary();
  if (tg && tg.MainButton) tg.MainButton.showProgress();
  const CHUNK = 100; // batch internal saja, totalnya tanpa batas
  try {
    for (let start = 0; start < ls.length; start += CHUNK) {
      if (stopFlag) { toast('Dihentikan, hasil sebagian ditampilkan'); break; }
      const chunk = ls.slice(start, start + CHUNK);
      $('progressText').textContent = 'Mengecek ' + Math.min(start + chunk.length, ls.length) + ' dari ' + ls.length + ' proxy…';
      $('progressBar').style.width = Math.round(start / ls.length * 100) + '%';
      const results = await fetchBatch(chunk);
      if (!results) { toast('Dihentikan, hasil sebagian ditampilkan'); break; }
      for (const r of results) { r.index += start; lastResults.push(r); }
      appendResults(results);
      renderSummary();
    }
    $('progressBar').style.width = '100%';
    $('progressText').textContent = 'Selesai: ' + lastResults.length + ' proxy dicek.';
    const aktif = lastResults.filter(r=>r.status==='active').length;
    if (tg && tg.HapticFeedback) tg.HapticFeedback.notificationOccurred(aktif ? 'success' : 'warning');
  } catch(e) {
    toast('Gagal: ' + e.message);
  } finally {
    $('check').disabled = false; $('check').textContent = 'Cek Sekarang';
    setTimeout(()=>{ $('progress').style.display='none'; $('progressRow').style.display='none'; }, 600);
    if (tg && tg.MainButton) tg.MainButton.hideProgress();
  }
}

function renderSummary(){
  const counts = {active:0, dead:0, other:0};
  for (const r of lastResults) counts[r.status==='active'?'active':(r.status==='dead'||r.status==='error')?'dead':'other']++;
  $('summary').style.display = 'flex';
  $('summary').innerHTML =
    '<div class="stat"><b>'+counts.active+'</b><span>Aktif</span></div>' +
    '<div class="stat"><b>'+counts.dead+'</b><span>Mati</span></div>' +
    '<div class="stat"><b>'+counts.other+'</b><span>Lainnya</span></div>' +
    '<div class="stat"><b>'+lastResults.length+'</b><span>Total</span></div>';
  $('toolbar').style.display = 'flex';
}

function resultEl(r){
  const d = document.createElement('div');
  d.className = 'result ' + r.status;
  const lat = r.latencyMs ? ' · ' + r.latencyMs + ' ms' : '';
  const assumed = r.assumedType ? ' · tipe ditebak dari format' : '';
  d.innerHTML = '<div class="r-top"><span class="r-label"></span><span class="badge b-'+r.status+'">'+(statusText[r.status]||r.status)+'</span></div>' +
    '<div class="r-meta"></div>';
  d.querySelector('.r-label').textContent = r.label;
  d.querySelector('.r-meta').textContent = r.type.toUpperCase() + lat + ' — ' + r.reason + assumed;
  return d;
}

// Hasil ditambah per batch, tidak dirender ulang semua, jadi list
// ribuan tetap ringan. content-visibility menjaga scroll tetap mulus.
function appendResults(results){
  const only = $('onlyActive').checked;
  const frag = document.createDocumentFragment();
  for (const r of results) {
    if (only && r.status !== 'active') continue;
    frag.appendChild(resultEl(r));
  }
  $('results').appendChild(frag);
}

async function render(){
  renderSummary();
  const only = $('onlyActive').checked;
  const box = $('results');
  box.innerHTML = '';
  const rows = lastResults.filter(r => !only || r.status === 'active');
  for (let i = 0; i < rows.length; i += 200) {
    const frag = document.createDocumentFragment();
    for (const r of rows.slice(i, i + 200)) frag.appendChild(resultEl(r));
    box.appendChild(frag);
    if (i + 200 < rows.length) await new Promise(r => requestAnimationFrame(r));
  }
  if (!box.children.length) box.innerHTML = '<div class="card" style="text-align:center;color:var(--hint)">Tidak ada yang aktif. Coba daftar lain.</div>';
}

$('check').onclick = doCheck;
$('stopCheck').onclick = () => { stopFlag = true; };
function downloadTxt(name, content){
  const blob = new Blob([content], {type:'text/plain;charset=utf-8'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href), 2000);
}
$('dlActive').onclick = () => {
  const aktif = lastResults.filter(r=>r.status==='active').map(r=>lastLines[r.index]);
  if (!aktif.length) { toast('Belum ada yang aktif'); return; }
  downloadTxt('proxy-aktif.txt', aktif.join('\\n') + '\\n');
  toast(aktif.length+' proxy aktif diunduh');
};
$('dlAll').onclick = () => {
  if (!lastResults.length) { toast('Belum ada hasil'); return; }
  const rows = lastResults.map(r => (statusText[r.status]||r.status).toUpperCase() + '\\t' + r.type + '\\t' + (r.latencyMs||0) + 'ms\\t' + lastLines[r.index] + '\\t' + r.reason);
  downloadTxt('hasil-cek-proxy.txt', rows.join('\\n') + '\\n');
};
updateDetect();
$('recheck').onclick = doCheck;
$('onlyActive').onchange = render;
$('copyActive').onclick = async () => {
  const aktif = lastResults.filter(r=>r.status==='active').map(r=>lastLines[r.index]);
  if (!aktif.length) { toast('Belum ada yang aktif'); return; }
  try { await navigator.clipboard.writeText(aktif.join('\\n')); toast(aktif.length+' proxy aktif tersalin'); }
  catch(e) { toast('Gagal menyalin'); }
};
$('removeDead').onclick = () => {
  const keep = lastResults.filter(r=>r.status==='active'||r.status==='port-open'||r.status==='auth').map(r=>lastLines[r.index]);
  input.value = keep.join('\\n');
  input.dispatchEvent(new Event('input'));
  toast('Yang mati dibuang, sisa '+keep.length);
};
if (tg && tg.MainButton) {
  tg.MainButton.setText('Cek Proxy');
  tg.MainButton.show();
  tg.MainButton.onClick(doCheck);
}
</script>
</body>
</html>`;

// Cek Proxy core: parser + protocol checks. Socket factory injected by runtime
// (Node net/tls adapter in server.mjs, Cloudflare connect() in worker.js).
// Socket interface: { write(Uint8Array), read(min, timeoutMs)->Uint8Array (may be longer, buffered by caller helper), close() }
// We wrap raw sockets with a buffered reader here.

const enc = new TextEncoder();
const dec = new TextDecoder();

const CHECK_CONCURRENCY = 50;
const CHECK_TIMEOUT_MS = 6000;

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

function maskLine(p) {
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
function parseProxy(line, manualType = 'auto') {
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
function isPrivateIP(ip) {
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
function isIP(host) {
  return /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':');
}
function blockedHostname(host) {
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
async function checkProxy(p, connect, resolveHost) {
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

async function checkMany(lines, manualType, connect, resolveHost) {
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


// Anti-abuse dasar saja, bukan batas pemakaian: frontend mengirim batch
// internal 100 proxy dan mengantre otomatis, jadi list ribuan pun jalan
// terus. Kuota per IP dibuat longgar (300 batch / 30.000 proxy per menit)
// dan frontend mencoba lagi otomatis kalau kena 429.
const buckets = new Map(); // ip -> {start, requests, proxies}
function rateLimited(ip, proxyCount) {
  const now = Date.now();
  let b = buckets.get(ip);
  if (!b || now - b.start >= 60000) {
    b = { start: now, requests: 0, proxies: 0 };
    buckets.set(ip, b);
  }
  b.requests++;
  b.proxies += proxyCount;
  if (buckets.size > 5000) buckets.clear();
  const limited = b.requests > 300 || b.proxies > 30000;
  return limited ? Math.max(1, Math.ceil((b.start + 60000 - now) / 1000)) : 0;
}

async function handle(request, connect, resolveHost, clientIp) {
  const url = new URL(request.url);
  if (url.pathname === '/' || url.pathname === '/index.html') {
    return new Response(HTML, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-cache',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      },
    });
  }
  if (url.pathname === '/api/health') {
    return Response.json({ ok: true, service: 'cek-proxy' });
  }
  if (url.pathname === '/api/check') {
    if (request.method !== 'POST') return Response.json({ error: 'Method tidak didukung' }, { status: 405 });
    let body;
    try { body = await request.json(); } catch { return Response.json({ error: 'Body tidak valid' }, { status: 400 }); }
    const proxies = Array.isArray(body.proxies) ? body.proxies.filter(x => typeof x === 'string' && x.trim()) : [];
    if (!proxies.length) return Response.json({ error: 'Daftar proxy kosong' }, { status: 400 });
    const retryAfter = rateLimited(clientIp || 'unknown', proxies.length);
    if (retryAfter) {
      return Response.json(
        { error: 'Server lagi antre, mencoba lagi otomatis', retryAfter },
        { status: 429, headers: { 'retry-after': String(retryAfter) } },
      );
    }
    const type = ['auto', 'mtproto', 'http', 'https', 'socks4', 'socks5', 'ss'].includes(body.type) ? body.type : 'auto';
    // Semua proxy di request ini dicek, berapa pun jumlahnya. Frontend
    // memecah list besar jadi batch internal dan mengantre sampai habis.
    const results = await checkMany(proxies.map(p => p.trim()), type, connect, resolveHost);
    return Response.json({ results }, { headers: { 'cache-control': 'no-store' } });
  }
  return new Response('Tidak ditemukan', { status: 404 });
}


function cfConnectSocket(host, port, { tls = false, servername, timeoutMs = 6000 } = {}) {
  return new Promise((resolve, reject) => {
    let socket;
    try {
      socket = connect(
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
    return handle(request, cfConnectSocket, resolveHost, ip);
  },
};
