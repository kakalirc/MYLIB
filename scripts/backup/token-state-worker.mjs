// Dedicated narrow token state service. Never accepts plaintext OAuth tokens,
// grants no Cloudflare API access, and exposes exactly one encrypted KV value.
const NAME='mylib-onedrive-refresh-v1';
const MAGIC='MYLIBB01';
const MAX=64*1024;
const response=(body,status)=>new Response(body,{status,headers:{'Cache-Control':'no-store','Content-Type':'application/octet-stream','X-Content-Type-Options':'nosniff'}});
async function authorized(req,env) {
  const expected=env.MYLIB_STATE_TOKEN;
  const actual=req.headers.get('Authorization')||'';
  if(!/^[a-f0-9]{64}$/i.test(expected||'')||!/^Bearer [a-f0-9]{64}$/i.test(actual))return false;
  const enc=new TextEncoder();
  const a=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(actual.slice(7))));
  const b=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(expected)));
  let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];
  return diff===0;
}
export default {
  async fetch(req,env) {
    if(new URL(req.url).pathname!=='/v1/refresh')return response(null,404);
    if(!env.BACKUP_TOKEN_STATE||!await authorized(req,env))return response(null,401);
    if(req.method==='GET') {
      const bytes=await env.BACKUP_TOKEN_STATE.get(NAME,'arrayBuffer');
      return bytes?response(bytes,200):response(null,404);
    }
    if(req.method!=='PUT')return response(null,405);
    const size=Number(req.headers.get('content-length')||0);
    if(size>MAX||req.headers.get('content-type')!=='application/octet-stream'||!req.body)return response(null,400);
    const reader=req.body.getReader(),chunks=[];let length=0;
    try{
      for(;;){
        const {value,done}=await reader.read();
        if(done)break;
        length+=value.byteLength;
        if(length>MAX){await reader.cancel();return response(null,413)}
        chunks.push(value);
      }
    } finally{reader.releaseLock()}
    const bytes=new Uint8Array(length);let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
    if(length<36||new TextDecoder().decode(bytes.subarray(0,8))!==MAGIC)return response(null,400);
    await env.BACKUP_TOKEN_STATE.put(NAME,bytes.buffer);
    return response(null,204);
  }
};
