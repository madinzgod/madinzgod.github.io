// Panel edit fluentf.cv — Cloudflare Pages Function.
// Data disimpan di Workers KV binding CLASSF_KV, password secret EDIT_PASSWORD.
const KEY = 'classf-data.json';
async function hmac(pw) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), {name:'HMAC',hash:'SHA-256'}, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('classf-edit-v1'));
  return [...new Uint8Array(sig)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
function eq(a,b){ a=String(a||''); b=String(b||''); if(a.length!==b.length) return false; let d=0; for(let i=0;i<a.length;i++) d|=a.charCodeAt(i)^b.charCodeAt(i); return d===0; }
function json(status,obj,extra={}){ return new Response(JSON.stringify(obj),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}}); }
// --- hardening audit 2 Jan 2027: origin + rate limit memori isolate ---
const _hits = new Map();
function _rate(request, kunci, maks, jendelaMs) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const slot = Math.floor(Date.now() / jendelaMs);
  const k = kunci + ':' + ip + ':' + slot;
  const n = (_hits.get(k) || 0) + 1;
  _hits.set(k, n);
  if (_hits.size > 8000) for (const x of _hits.keys()) if (!x.endsWith(':' + slot)) _hits.delete(x);
  return n > maks;
}
function _originOk(request, ekstra) {
  const host = new URL(request.url).host;
  const asal = request.headers.get('Origin') || '';
  if (asal) {
    try { const h = new URL(asal).host;
      return h === host || h.endsWith('.fluentf.cv') || h === 'fluentf.cv' ||
        (ekstra || []).includes(h);
    } catch (e) { return false; }
  }
  const sfs = request.headers.get('Sec-Fetch-Site') || '';
  return sfs === 'same-origin' || sfs === 'same-site';
}
async function _bacaJson(request, maks) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > maks) return { terlaluBesar: true };
  const teks = await request.text();
  if (teks.length > maks) return { terlaluBesar: true };
  try { return { body: JSON.parse(teks || '{}') }; } catch (e) { return { body: {} }; }
}


export async function onRequest(context){
  const {request, env} = context;
  const pw = env.EDIT_PASSWORD, kv = env.CLASSF_KV;
  if(request.method==='GET'){
    if(!kv) return json(200,{data:null,configured:false});
    try{
      const raw = await kv.get(KEY);
      return json(200,{data: raw?JSON.parse(raw):null, configured:true});
    }catch(e){ return json(200,{data:null,configured:true,error:String(e.message||e)}); }
  }
  if(request.method!=='POST') return json(405,{error:'method'});
  if(!pw || !kv) return json(503,{error:'Panel belum diaktifkan: secret EDIT_PASSWORD / KV binding CLASSF_KV belum dipasang di Cloudflare.'});
  if(!_originOk(request)) return json(403,{error:'Origin tidak diizinkan.'});
  const _b = await _bacaJson(request, 300000);
  if(_b.terlaluBesar) return json(413,{error:'Data terlalu besar.'});
  let body=_b.body||{};
  const tok = await hmac(pw);
  const cookie = (request.headers.get('Cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('classf_edit='));
  const authed = !!(cookie && eq(cookie.slice(12),tok));
  const cookieSesi='classf_edit='+tok+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000; Expires='+new Date(Date.now()+2592000*1000).toUTCString();
  if(body.action==='login'){
    if(_rate(request,'edit-login',10,10*60*1000)) return json(429,{error:'Terlalu banyak percobaan login, tunggu 10 menit.'});
    if(!eq(body.password||'',pw)) return json(401,{error:'Password salah.'});
    return json(200,{ok:true},{'Set-Cookie':cookieSesi});
  }
  if(!authed) return json(401,{error:'Login dulu.'});
  if(body.action==='me') return json(200,{ok:true,authed:true},{'Set-Cookie':cookieSesi});
  if(body.action==='logout') return json(200,{ok:true},{'Set-Cookie':'classf_edit=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT'});
  if(body.action!=='save' || !body.data || typeof body.data!=='object') return json(400,{error:'Data tidak valid.'});
  if(Array.isArray(body.data)) return json(400,{error:'Data tidak valid.'});
  if('anggota' in body.data && (!Array.isArray(body.data.anggota) || !body.data.anggota.length ||
      body.data.anggota.some(n=>typeof n!=='string'||!n.trim())))
    return json(400,{error:'Daftar anggota tidak boleh kosong.'});
  for(const k of ['jadwal','pengumuman','kalender','linkPenting','koordinator','struktur','panelBaru','menuBaru'])
    if(k in body.data && typeof body.data[k]!=='object') return json(400,{error:'Data '+k+' tidak valid.'});
  const str = JSON.stringify(body.data);
  if(str.length>200000) return json(413,{error:'Data terlalu besar.'});
  // Backup versi sebelumnya (rollback bila ada yang iseng menimpa isi).
  try{ const lama = await kv.get(KEY);
    if(lama) await kv.put('classf-data:backup:'+Date.now(), lama, {expirationTtl:30*24*3600});
  }catch(e){}
  await kv.put(KEY, str);
  return json(200,{ok:true});
}
