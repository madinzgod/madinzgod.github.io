# Cek Proxy — Telegram Mini App

Web checker proxy semua jenis: MTProto Telegram, HTTP, HTTPS, SOCKS4, SOCKS5,
Shadowsocks (port saja, dilabeli jujur). Tempel banyak proxy sekaligus atau
pilih file list `.txt/.csv/.json/.log` berapa pun ukurannya (dibaca bertahap/streaming di browser, tidak diunggah), tanpa batas jumlah proxy,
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

Tanpa batas total: frontend mengantre batch internal 100 proxy sampai list
habis dan mencoba lagi otomatis kalau server antre. Anti-abuse dasar:
timeout 6 detik, kuota longgar 300 batch / 30.000 proxy per menit per IP,
target IP private/localhost/metadata diblokir,
daftar proxy/secret/password tidak disimpan atau di-log, hasil menampilkan
secret/password termask.
