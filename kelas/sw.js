/* Service worker PWA v12 (splash tanpa lagu).
   - Halaman: network-first (selalu versi terbaru), cadangan cache, terakhir
     halaman offline bawaan — tidak pernah mengembalikan respons kosong
     (penyebab ERR_FAILED saat refresh).
   - Foto/video galeri (/api/galeri?id=...): cache-first, isinya tidak pernah
     berubah, jadi refresh tidak mengunduh ulang semua foto.
   - Request Range (putar/seek video) dan daftar /api/: tidak dicegat.
   - Splash .b64: cache-first.
   Kalau file splash diganti, naikkan nomor versi CACHE ini (dan nama cache
   di index.html) supaya cache lama dibuang. */
const CACHE='kelas-f-v12';
self.addEventListener('install',e=>{
  e.waitUntil(caches.open(CACHE).then(c=>c.addAll([
    new URL('./',self.registration.scope).href,
    new URL('manifest.webmanifest',self.registration.scope).href,
    new URL('icon.svg',self.registration.scope).href,
  ]).catch(()=>{})).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',e=>{e.waitUntil(
 caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k))))
 .then(()=>self.clients.claim()))});

function simpanCache(request,res){
  if(res&&res.ok&&res.status===200){
    const copy=res.clone();
    caches.open(CACHE).then(c=>c.put(request,copy)).catch(()=>{});
  }
  return res;
}
const HALAMAN_OFFLINE='<!doctype html><html lang="id"><head><meta charset="utf-8">'+
 '<meta name="viewport" content="width=device-width,initial-scale=1">'+
 '<title>Class F — Fantastic</title></head>'+
 '<body style="font-family:system-ui,sans-serif;background:#fff6e5;color:#141414;'+
 'display:grid;place-items:center;min-height:100dvh;margin:0;text-align:center;padding:24px">'+
 '<div><h1>Class F — Fantastic</h1><p>Koneksi lagi bermasalah.</p>'+
 '<button onclick="location.reload()" style="font-size:18px;font-weight:800;'+
 'padding:12px 22px;border:3px solid #141414;background:#ffd93d;cursor:pointer">'+
 'Coba Lagi</button></div></body></html>';

self.addEventListener('fetch',e=>{
  if(e.request.method==='DELETE'){
    const u=new URL(e.request.url);
    if(u.pathname.endsWith('/api/galeri')&&u.searchParams.has('id')){
      const id=u.searchParams.get('id');
      e.waitUntil(caches.open(CACHE).then(async c=>{
        const reqs=await c.keys();
        await Promise.all(reqs.filter(r=>r.url.includes('id='+encodeURIComponent(id))).map(r=>c.delete(r)));
      }).catch(()=>{}));
    }
    return;
  }
  if(e.request.method!=='GET')return;
  const url=new URL(e.request.url);
  if(url.origin!==location.origin)return;
  if(url.pathname.startsWith('/_vercel/'))return;
  if(e.request.headers.has('range'))return; // video: biar browser langsung

  // Daftar API & data dinamis: selalu dari jaringan, tanpa cache SW.
  if(url.pathname.startsWith('/api/')&&!url.searchParams.has('id'))return;

  // Foto/video galeri + splash: cache-first (isi tidak pernah berubah).
  const abadi=(url.pathname.endsWith('/api/galeri')&&url.searchParams.has('id'))||
    /\/splash-(portrait|landscape)-\d+\.b64$/.test(url.pathname);
  if(abadi){
    e.respondWith(caches.match(e.request).then(hit=>hit||
      fetch(e.request).then(res=>simpanCache(e.request,res))));
    return;
  }

  const isPage=e.request.mode==='navigate'||url.pathname.endsWith('/')||
    url.pathname.endsWith('.html');
  if(isPage){
    e.respondWith(
      fetch(new Request(e.request.url,{cache:'no-store',credentials:'same-origin'}))
        .then(res=>simpanCache(e.request,res))
        .catch(async()=>{
          const cache=await caches.open(CACHE);
          return (await cache.match(e.request,{ignoreSearch:true}))||
            (await cache.match(new URL('./',self.registration.scope),{ignoreSearch:true}))||
            new Response(HALAMAN_OFFLINE,{headers:{'Content-Type':'text/html; charset=utf-8'}});
        }));
    return;
  }

  // Aset statis lain (ikon, manifest): cache-first, perbarui di belakang.
  e.respondWith(caches.match(e.request).then(hit=>{
    const jaringan=fetch(e.request).then(res=>simpanCache(e.request,res)).catch(()=>hit);
    return hit||jaringan;
  }));
});
