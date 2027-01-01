# Cek Proxy — Telegram Mini App

Web checker proxy semua jenis: MTProto Telegram, HTTP, HTTPS, SOCKS4, SOCKS5,
Shadowsocks (port saja, dilabeli jujur). Tempel banyak proxy sekaligus atau
pilih file list `.txt/.csv/.json/.log` (dibaca di browser, tidak diunggah),
ekstrak + deduplikasi otomatis, cek bertahap dengan progress dan tombol
berhenti, salin/unduh yang aktif sebagai `.txt`.

## Deploy (Cloudflare Worker, gratis)

Cara tercepat: buka dash.cloudflare.com → Workers & Pages → Create → Worker,
nama `cek-proxy`, lalu Edit code dan paste seluruh isi `dist/worker.js`,
Deploy. URL `https://cek-proxy.<subdomain>.workers.dev` adalah URL Mini App.

Atau dari CLI: `npx wrangler deploy` (memakai `wrangler.toml` + `worker.js`).

## Pasang ke bot Telegram

BotFather → bot kamu → Bot Settings → Menu Button → isi URL Worker di atas.
Atau lewat Bot API `setChatMenuButton` dengan `web_app.url` = URL Worker.

## Lokal

`node server.mjs` lalu buka http://127.0.0.1:8788
Tes: `node test/run.mjs` · Build single-file: `node build.mjs`

## Keamanan

Maks 50 proxy per request (frontend memotong per 25), timeout 6 detik,
rate limit 20 request/menit/IP, target IP private/localhost/metadata diblokir,
daftar proxy/secret/password tidak disimpan atau di-log, hasil menampilkan
secret/password termask.
