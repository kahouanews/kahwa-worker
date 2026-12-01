import {parseAtom} from './atom.mjs';
import {Store} from './store.mjs';
const enc=new TextEncoder();
const LIMIT=65536;
class HttpError extends Error {constructor(status){super();this.status=status;}}
const need=(ok,status=400)=>{if(!ok)throw new HttpError(status);};
const secret=s=>typeof s==='string' && s.length>=32 && s.length<=256 && /^[A-Za-z0-9_-]+$/.test(s) && !/PLACEHOLDER|REPLACE|CHANGE_ME/i.test(s);
export const topicFor=c=>'https://www.youtube.com/xml/feeds/videos.xml?channel_id='+c;
export async function digest(s) {return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',typeof s==='string'?enc.encode(s):s)),n=>n.toString(16).padStart(2,'0')).join('');}
async function equal(a,b) {
  const x=await digest(a),y=await digest(b); let diff=0;
  for(let i=0;i<x.length;i++)diff|=x.charCodeAt(i)^y.charCodeAt(i); return diff===0;
}
function config(env) {
  need(env.NAMESPACE==='kahwa-sports' && env.DB,503);
  let channels,pending;
  try {channels=JSON.parse(env.ALLOWED_CHANNEL_IDS);pending=JSON.parse(env.PENDING_INTENTS||'[]');}catch {throw new HttpError(503);}
  need(Array.isArray(channels) && channels.length>0 && channels.length<=20 && new Set(channels).size===channels.length && channels.every(c=>typeof c==='string' && /^UC[A-Za-z0-9_-]{22}$/.test(c)),503);
  need(Array.isArray(pending) && pending.length<=20 && pending.every(p=>p && typeof p==='object' && typeof p.channel==='string' && channels.includes(p.channel) && ['subscribe','unsubscribe'].includes(p.mode) && Number.isSafeInteger(p.until)) && new Set(pending.map(p=>p.channel)).size===pending.length,503);
  const secrets=[env.CALLBACK_TOKEN,env.HUB_SECRET,env.READ_TOKEN,env.ACK_TOKEN];
  need(secrets.every(secret) && new Set(secrets).size===4,503);
  const policy=env.UNSIGNED_POLICY||'reject'; need(['reject','quarantine'].includes(policy),503);
  return {channels,pending,policy};
}
async function body(req,limit) {
  need(!req.headers.has('content-encoding') || req.headers.get('content-encoding')==='identity',415);
  const length=req.headers.get('content-length');
  if(length!==null) need(/^\d{1,9}$/.test(length) && Number(length)<=limit,413);
  need(req.body,400);
  const reader=req.body.getReader();const chunks=[];let size=0;
  const deadline=Date.now()+5000;
  try {
    while(true) {
      let timer;
      const next=await Promise.race([reader.read(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new HttpError(408)),Math.max(0,deadline-Date.now()));})]).finally(()=>clearTimeout(timer));
      if(next.done)break;
      size+=next.value.length;need(size<=limit,413);chunks.push(next.value);
    }
  } catch(e) {void reader.cancel().catch(()=>{});throw e;} finally {reader.releaseLock();}
  need(length===null || Number(length)===size,400);
  const bytes=new Uint8Array(size);let pos=0;for(const c of chunks){bytes.set(c,pos);pos+=c.length;}return bytes;
}
async function authenticity(req,bytes,env,policy) {
  const sig=req.headers.get('x-hub-signature');
  if(sig===null) {need(policy==='quarantine',401);return 'unverified';}
  const m=/^(sha1|sha256|sha384|sha512)=([a-fA-F0-9]+)$/.exec(sig);need(m,401);
  const alg={sha1:['SHA-1',40],sha256:['SHA-256',64],sha384:['SHA-384',96],sha512:['SHA-512',128]}[m[1]];
  need(m[2].length===alg[1],401);
  const key=await crypto.subtle.importKey('raw',enc.encode(env.HUB_SECRET),{name:'HMAC',hash:alg[0]},false,['verify']);
  const signature=Uint8Array.from(m[2].match(/../g),s=>parseInt(s,16));
  need(await crypto.subtle.verify('HMAC',key,signature,bytes),401);return 'verified';
}
const response=(data,status=200,type='application/json')=>new Response(typeof data==='string'?data:JSON.stringify(data),{status,headers:{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",'Referrer-Policy':'no-referrer'}});
export async function handle(req,env) {
  try {
    const url=new URL(req.url);need(url.protocol==='https:',400);
    need(url.href.length<=4096,414);
    if(url.pathname==='/healthz') {
      need(req.method==='GET' && !url.search,400);
      let databaseReady=false,configurationReady=false;
      try {need(env.NAMESPACE==='kahwa-sports' && env.DB,503);const vRow=await env.DB.prepare('SELECT 1 AS ok FROM capacity WHERE trust=? AND cap=?').bind('verified',1000).first();const uRow=await env.DB.prepare('SELECT 1 AS ok FROM capacity WHERE trust=? AND cap=?').bind('unverified',100).first();databaseReady=!!(vRow&&uRow);}catch {}
      try {config(env);configurationReady=true;}catch {}
      const ready=databaseReady && configurationReady;
      return response({namespace:'kahwa-sports',stage:'isolated-staging',database_ready:databaseReady,configuration_ready:configurationReady,receiving_enabled:ready,publication_authorized:false},ready?200:503);
    }
    const cfg=config(env),store=new Store(env.DB),now=Math.floor(Date.now()/1000);
    if(url.pathname==='/v1/candidates' || url.pathname==='/v1/quarantine') {
      need(req.method==='GET',405);need(!url.search,400);
      need(await equal(req.headers.get('authorization')||'', 'Bearer '+env.READ_TOKEN),401);
      return response({namespace:'kahwa-sports',items:await store.list(url.pathname.endsWith('quarantine')?'unverified':'verified'),publication_authorized:false});
    }
    if(url.pathname==='/v1/ack') {
      need(req.method==='POST',405);need(!url.search,400);
      need(await equal(req.headers.get('authorization')||'','Bearer '+env.ACK_TOKEN),401);
      need((req.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()==='application/json',415);
      let value;try {value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await body(req,256)));}catch(e){if(e instanceof HttpError)throw e;throw new HttpError(400);}
      need(value && Object.keys(value).length===1 && typeof value.id==='string' && /^[a-f0-9]{64}$/.test(value.id),400);
      need(await store.ack(value.id),404);return response({receipt_acked:true,publication_authorized:false});
    }
    const match=/^\/websub\/(UC[A-Za-z0-9_-]{22})\/([A-Za-z0-9_-]{32,256})$/.exec(url.pathname);
    need(match,404);const channel=match[1],topic=topicFor(channel);
    const tokenOk=await equal(match[2],env.CALLBACK_TOKEN);need(cfg.channels.includes(channel)&&tokenOk,404);
    if(req.method==='GET') {
      for(const key of url.searchParams.keys())need(['hub.mode','hub.topic','hub.challenge','hub.lease_seconds','hub.verify_token'].includes(key) && url.searchParams.getAll(key).length===1);
      const mode=url.searchParams.get('hub.mode'),challenge=url.searchParams.get('hub.challenge'),lease=url.searchParams.get('hub.lease_seconds');
      need(['subscribe','unsubscribe'].includes(mode));need(url.searchParams.get('hub.topic')===topic,403);
      const intent=cfg.pending.find(p=>p.channel===channel && p.mode===mode && p.until>now && p.until<=now+3600);need(intent,403);
      need(challenge!==null && /^[\x21-\x7E]{1,512}$/.test(challenge));
      if(mode==='subscribe')need(/^\d{1,7}$/.test(lease||'') && Number(lease)>0 && Number(lease)<=864000);
      await store.verify(channel,topic,mode,mode==='subscribe'?now+Number(lease):now,intent.until);
      return response(challenge,200,'application/octet-stream');
    }
    need(req.method==='POST',405);need(!url.search,400);
    need(['application/atom+xml','application/xml','text/xml'].includes((req.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()),415);
    const sub=await store.subscription(channel);need(sub && sub.mode==='subscribe' && sub.topic===topic && sub.expires>now,403);
    const bytes=await body(req,LIMIT);const trust=await authenticity(req,bytes,env,cfg.policy);
    let entries;try {entries=parseAtom(bytes,channel,topic);}catch {throw new HttpError(400);}
    const rows=await Promise.all(entries.map(async entry=>{
      const revision=await digest(JSON.stringify(entry));
      return {id:await digest(trust+':'+channel+':'+entry.video+':'+revision),namespace:'kahwa-sports',provider:'youtube',
        channel,video:entry.video,revision,trust,received:now,updated:entry.updated,
        untrusted_source_data:entry,publication_authorized:false};
    }));
    await store.put(rows); // Receipt succeeds only after durable transaction commit.
    return response({received:true,trust,publication_authorized:false},202);
  }catch(e){return response({error:e instanceof HttpError?'request rejected':'staging storage or configuration unavailable'},e instanceof HttpError?e.status:503);}
}
export default {fetch:handle};
