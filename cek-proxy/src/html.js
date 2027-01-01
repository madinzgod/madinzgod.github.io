export const HTML = `<!doctype html>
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
