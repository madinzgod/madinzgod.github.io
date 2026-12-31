const crypto = require('crypto');
const PATH = 'classf-data.json';
function token(pw){ return crypto.createHmac('sha256', pw).update('classf-edit-v1').digest('hex'); }
function eq(a,b){ const x=Buffer.from(String(a||'')), y=Buffer.from(String(b||'')); return x.length===y.length && crypto.timingSafeEqual(x,y); }
async function blobList(tok){
  const r = await fetch('https://blob.vercel-storage.com/?prefix='+encodeURIComponent(PATH)+'&limit=10',
    {headers:{Authorization:'Bearer '+tok,'x-api-version':'10'}});
  if(!r.ok) throw new Error('blob list '+r.status);
  const j = await r.json();
  return (j.blobs||[]).find(b=>b.pathname===PATH) || null;
}
module.exports = async (req,res)=>{
  res.setHeader('Cache-Control','no-store');
  const pw = process.env.EDIT_PASSWORD, tok = process.env.BLOB_READ_WRITE_TOKEN;
  if(req.method==='GET'){
    if(!tok) return res.status(200).json({data:null,configured:false});
    try{
      const b = await blobList(tok);
      if(!b) return res.status(200).json({data:null,configured:true});
      const r = await fetch(b.url+'?t='+Date.now());
      if(!r.ok) return res.status(200).json({data:null,configured:true});
      return res.status(200).json({data:await r.json(),configured:true});
    }catch(e){ return res.status(200).json({data:null,configured:true,error:String(e.message||e)}); }
  }
  if(req.method!=='POST') return res.status(405).json({error:'method'});
  if(!pw || !tok) return res.status(503).json({error:'Panel belum diaktifkan: env EDIT_PASSWORD / Blob store belum dipasang di Vercel.'});
  let body = req.body;
  if(typeof body==='string'){ try{body=JSON.parse(body)}catch(e){body={}} }
  body = body||{};
  const cookie = (req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('classf_edit='));
  const authed = (body.password && eq(body.password,pw)) || (cookie && eq(cookie.slice(12), token(pw)));
  const cookieSesi='classf_edit='+token(pw)+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000; Expires='+new Date(Date.now()+2592000*1000).toUTCString();
  if(body.action==='login'){
    if(!eq(body.password||'',pw)) return res.status(401).json({error:'Password salah.'});
    res.setHeader('Set-Cookie',cookieSesi);
    return res.status(200).json({ok:true});
  }
  if(!authed) return res.status(401).json({error:'Login dulu.'});
  if(body.action==='me'){ /* sesi masih valid: perpanjang 30 hari lagi */
    res.setHeader('Set-Cookie',cookieSesi);
    return res.status(200).json({ok:true,authed:true});
  }
  if(body.action==='logout'){
    res.setHeader('Set-Cookie','classf_edit=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT');
    return res.status(200).json({ok:true});
  }
  if(body.action!=='save' || !body.data || typeof body.data!=='object')
    return res.status(400).json({error:'Data tidak valid.'});
  const json = JSON.stringify(body.data);
  if(json.length>200000) return res.status(413).json({error:'Data terlalu besar.'});
  const r = await fetch('https://blob.vercel-storage.com/?pathname='+encodeURIComponent(PATH),{
    method:'PUT',
    headers:{Authorization:'Bearer '+tok,'x-api-version':'10','access':'public',
      'x-content-type':'application/json','x-add-random-suffix':'0','x-allow-overwrite':'1','x-cache-control-max-age':'0'},
    body:json});
  if(!r.ok) return res.status(502).json({error:'Gagal simpan ke storage ('+r.status+').'});
  return res.status(200).json({ok:true});
};
