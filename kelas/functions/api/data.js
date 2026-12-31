// Panel edit fluentf.cv — Cloudflare Pages Function.
// Data disimpan di Workers KV binding CLASSF_KV, password secret EDIT_PASSWORD.
const KEY = 'classf-data.json';
async function hmac(pw) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), {name:'HMAC',hash:'SHA-256'}, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('classf-edit-v1'));
  return [...new Uint8Array(sig)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
function eq(a,b){ a=String(a||''); b=String(b||''); if(a.length!==b.length) return false; let d=0; for(let i=0;i<a.length;i++) d|=a.charCodeAt(i)^b.charCodeAt(i); return d===0; }
function json(status,obj,extra={}){ return new Response(JSON.stringify(obj),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store',...extra}}); }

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
  let body={}; try{ body=await request.json(); }catch(e){}
  const tok = await hmac(pw);
  const cookie = (request.headers.get('Cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('classf_edit='));
  const authed = (body.password && eq(body.password,pw)) || (cookie && eq(cookie.slice(12),tok));
  const cookieSesi='classf_edit='+tok+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000; Expires='+new Date(Date.now()+2592000*1000).toUTCString();
  if(body.action==='login'){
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
  await kv.put(KEY, str);
  return json(200,{ok:true});
}
