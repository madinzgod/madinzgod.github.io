/* Service worker PWA v7: HTML selalu ambil versi terbaru (no-store, lewati cache HTTP GitHub Pages max-age=600), cache hanya cadangan offline.
   Pengecualian: video splash (splash-*.b64, 2-3 MB) cache-first supaya tidak diunduh ulang tiap kunjungan.
   Kalau file splash diganti, naikkan nomor versi CACHE ini (dan nama cache di index.html) supaya cache lama dibuang. */
const CACHE='kelas-f-v9';
self.addEventListener('install',e=>{self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(
 caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k))))
 .then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
 if(e.request.method!=='GET')return;
 const url=new URL(e.request.url);
 if(url.origin!==location.origin)return;
 if(url.pathname.startsWith('/_vercel/'))return;
 if(/\/splash-(portrait|landscape)-\d+\.b64$/.test(url.pathname)||/\/splash-lagu\.b64$/.test(url.pathname)){
  e.respondWith(caches.match(e.request).then(hit=>hit||fetch(e.request).then(res=>{
    if(res.ok){const copy=res.clone();caches.open(CACHE).then(c=>c.put(e.request,copy)).catch(()=>{});}
    return res;
  })));
  return;
 }
 const isPage=e.request.mode==='navigate'||url.pathname.endsWith('/')||url.pathname.endsWith('.html');
 const req=isPage?new Request(e.request.url,{cache:'no-store',credentials:'same-origin'}):e.request;
 e.respondWith(fetch(req).then(res=>{
   if(res.ok){
     const copy=res.clone();
     caches.open(CACHE).then(c=>c.put(e.request,copy)).catch(()=>{});
   }
   return res;
 }).catch(()=>caches.match(e.request).then(r=>r||caches.match(new URL('./',self.registration.scope)))));
});
