--cdd7158a8c3db9191dea05e22db2e8c5b580505d15044f24653cbfeac0b8
Content-Disposition: form-data; name="atom.mjs"; filename="atom.mjs"
Content-Type: application/javascript+module

// Conservative, bounded XML subset, not a general XML implementation.
// Never fetches entities, URLs, schemas or source-provided instructions.
const A = 'http://www.w3.org/2005/Atom';
const Y = 'http://www.youtube.com/xml/schemas/2015';
const M = 'http://search.yahoo.com/mrss/';
const fail = () => { throw new Error('invalid Atom'); };
function entities(s) {
  return s.replace(/&([^;]*);|&/g, (whole, e) => {
    const named = {amp:'&', lt:'<', gt:'>', quot:'"', apos:"'"};
    if (Object.hasOwn(named, e)) return named[e];
    if (!/^#(?:[0-9]{1,7}|x[0-9a-fA-F]{1,6})$/.test(e || '')) return fail();
    const n = e[1] === 'x' ? parseInt(e.slice(2),16) : Number(e.slice(1));
    if (!(n===9 || n===10 || n===13 || n>=32 && n<=0xD7FF || n>=0xE000 && n<=0xFFFD || n>=0x10000 && n<=0x10FFFF)) fail();
    return String.fromCodePoint(n);
  });
}
function xml(s) {
  if (s.length > 65536 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(s)) fail();
  s = s.replace(/^\uFEFF/, '').replace(/^<\?xml version="1\.0"(?: encoding="UTF-8")?\s*\?>/i,'');
  const root = {children:[], ns:Object.assign(Object.create(null), {xml:'http://www.w3.org/XML/1998/namespace'}), text:''};
  const stack=[root]; let pos=0, nodes=0;
  const name='[A-Za-z_][A-Za-z0-9_.-]*(?::[A-Za-z_][A-Za-z0-9_.-]*)?';
  function expand(q,ns,attr=false) {
    const parts=q.split(':');
    if (parts.length===2) { if (!ns[parts[0]]) fail(); return ns[parts[0]]+'|'+parts[1]; }
    return (attr?'':(ns['']||''))+'|'+q;
  }
  while (pos<s.length) {
    const top=stack.at(-1);
    if (s.startsWith('<!--',pos)) {
      const end=s.indexOf('-->',pos+4); if(end<0 || s.slice(pos+4,end).includes('--')) fail(); pos=end+3; continue;
    }
    if (s.startsWith('<![CDATA[',pos)) {
      const end=s.indexOf(']]>',pos+9); if(end<0 || stack.length===1) fail(); top.text+=s.slice(pos+9,end); pos=end+3; continue;
    }
    if (s[pos]!=='<') {
      let end=s.indexOf('<',pos); if(end<0) end=s.length;
      const t=s.slice(pos,end); if(t.includes(']]>')) fail();
      if(stack.length===1 && t.trim()) fail(); top.text+=entities(t); pos=end; continue;
    }
    if (s.startsWith('</',pos)) {
      const m=s.slice(pos).match(new RegExp('^</('+name+')\\s*>'));
      if(!m || stack.length===1 || top.q!==m[1]) fail(); stack.pop(); pos+=m[0].length; continue;
    }
    const m=s.slice(pos).match(new RegExp('^<('+name+')'));
    if(!m || ++nodes>1024 || stack.length>16) fail();
    let p=pos+m[0].length; const attrs=[]; let closed=false;
    while(true) {
      const rest=s.slice(p); const finish=rest.match(/^\s*(\/?>)/);
      if(finish) {p+=finish[0].length; closed=finish[1]==='/>'; break;}
      const am=rest.match(new RegExp('^\\s+('+name+')\\s*=\\s*(?:"([^"<]*)"|\'([^\'<]*)\')'));
      if(!am || attrs.length>=32 || attrs.some(a=>a[0]===am[1])) fail();
      attrs.push([am[1],entities(am[2]??am[3])]); p+=am[0].length;
    }
    const ns=Object.assign(Object.create(null),top.ns);
    for(const [k,v] of attrs) if(k==='xmlns' || k.startsWith('xmlns:')) {
      const prefix=k==='xmlns'?'':k.slice(6);
      if(prefix==='xmlns' || prefix==='xml' && v!=='http://www.w3.org/XML/1998/namespace' || prefix && !v || v==='http://www.w3.org/2000/xmlns/' || prefix!=='xml' && v==='http://www.w3.org/XML/1998/namespace') fail();
      ns[prefix]=v;
    }
    const node={q:m[1], name:expand(m[1],ns), ns, attrs:Object.create(null), children:[], text:''};
    for(const [k,v] of attrs) if(k!=='xmlns' && !k.startsWith('xmlns:')) {
      const key=expand(k,ns,true); if(Object.hasOwn(node.attrs,key)) fail(); node.attrs[key]=v;
    }
    top.children.push(node); if(!closed) stack.push(node); pos=p;
  }
  if(stack.length!==1 || root.children.length!==1) fail(); return root.children[0];
}
const children=(n,ns,k)=>n.children.filter(c=>c.name===ns+'|'+k);
function one(n,ns,k,optional=false) {const v=children(n,ns,k); if(v.length!==1) {if(optional && !v.length)return null; fail();} return v[0];}
function text(n,max) {if(n.children.length || n.text.length>max) fail(); return n.text.trim();}
function stamp(s) {
  const m=/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.\d{1,9})?(?:Z|([+-])(\d\d):(\d\d))$/.exec(s);
  if(!m || !Number.isFinite(Date.parse(s))) fail();
  const [year,month,day,hour,minute,second]=m.slice(1,7).map(Number);
  const leap=year%4===0 && (year%100!==0 || year%400===0);
  const days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
  if(month<1 || month>12 || day<1 || day>days[month-1] || hour>23 || minute>59 || second>59 || m[7] && (Number(m[8])>23 || Number(m[9])>59)) fail();
  return s;
}

export function parseAtom(bytes, channel, topic) {
  const feed=xml(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  if(feed.name!==A+'|feed') fail();
  const self=children(feed,A,'link').filter(n=>n.attrs['|rel']==='self');
  if(self.length!==1 || self[0].attrs['|href']!==topic) fail();
  // No deletion semantics guessed. Explicit tombstones are rejected.
  if(feed.children.some(n=>n.name==='http://purl.org/atompub/tombstones/1.0|deleted-entry')) fail();
  const entries=children(feed,A,'entry'); if(!entries.length || entries.length>10) fail();
  return entries.map(e=>{
    const video=text(one(e,Y,'videoId'),11), cid=text(one(e,Y,'channelId'),24);
    if(!/^[A-Za-z0-9_-]{11}$/.test(video) || cid!==channel || text(one(e,A,'id'),100)!=='yt:video:'+video) fail();
    const title=text(one(e,A,'title'),4096);
    const groups=children(e,M,'group'); if(groups.length>1) fail();
    const d=groups.length ? one(groups[0],M,'description',true) : null;
    return {channel, video, title, description:d?text(d,8192):null,
      published:stamp(text(one(e,A,'published'),50)), updated:stamp(text(one(e,A,'updated'),50)),
      source_url:'https://www.youtube.com/watch?v='+video};
  });
}

--cdd7158a8c3db9191dea05e22db2e8c5b580505d15044f24653cbfeac0b8
Content-Disposition: form-data; name="store.mjs"; filename="store.mjs"
Content-Type: application/javascript+module

export class Store {
  constructor(db) { this.db=db; }
  async subscription(channel) {return this.db.prepare('SELECT * FROM subscriptions WHERE channel=?').bind(channel).first();}
  async verify(channel,topic,mode,expires,intentUntil) {
    await this.db.prepare('INSERT INTO subscriptions(channel,topic,mode,expires,intent_until) VALUES(?,?,?,?,?) ON CONFLICT(channel) DO UPDATE SET topic=excluded.topic,mode=excluded.mode,expires=excluded.expires,intent_until=excluded.intent_until WHERE subscriptions.intent_until<excluded.intent_until').bind(channel,topic,mode,expires,intentUntil).run();
  }
  async put(rows) {
    // D1 batch is transactional: failure rolls back the entire delivery.
    await this.db.batch(rows.map(r=>this.db.prepare('INSERT INTO inbox(id,channel,video,revision,trust,received,updated,payload) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING').bind(r.id,r.channel,r.video,r.revision,r.trust,r.received,r.updated,JSON.stringify(r))));
  }
  async list(trust) {
    const result=await this.db.prepare('SELECT payload FROM inbox WHERE trust=? AND acked=0 ORDER BY received,id LIMIT 20').bind(trust).all();
    return result.results.map(r=>JSON.parse(r.payload));
  }
  async ack(id) {
    // Idempotent receipt only, not a publication result or permission.
    return this.db.prepare('UPDATE inbox SET acked=1 WHERE id=? RETURNING id').bind(id).first();
  }
}

--cdd7158a8c3db9191dea05e22db2e8c5b580505d15044f24653cbfeac0b8
Content-Disposition: form-data; name="worker.mjs"; filename="worker.mjs"
Content-Type: application/javascript+module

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
  need(Array.isArray(pending) && pending.length<=20 && new Set(pending.map(p=>p.channel)).size===pending.length && pending.every(p=>channels.includes(p.channel) && ['subscribe','unsubscribe'].includes(p.mode) && Number.isSafeInteger(p.until)),503);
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
      try {need(env.NAMESPACE==='kahwa-sports' && env.DB,503);const row=await env.DB.prepare('SELECT COUNT(*) AS n FROM capacity WHERE (trust=? AND cap=1000) OR (trust=? AND cap=100)').bind('verified','unverified').first();databaseReady=Number(row?.n)===2;}catch {}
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
      need(req.headers.get('content-type')==='application/json',415);
      let value;try {value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await body(req,256)));}catch(e){if(e instanceof HttpError)throw e;throw new HttpError(400);}
      need(value && Object.keys(value).length===1 && typeof value.id==='string' && /^[a-f0-9]{64}$/.test(value.id),400);
      need(await store.ack(value.id),404);return response({receipt_acked:true,publication_authorized:false});
    }
    const match=/^\/websub\/(UC[A-Za-z0-9_-]{22})\/([A-Za-z0-9_-]{32,256})$/.exec(url.pathname);
    need(match,404);const channel=match[1],topic=topicFor(channel);
    need(cfg.channels.includes(channel),404);need(await equal(match[2],env.CALLBACK_TOKEN),404);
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

--cdd7158a8c3db9191dea05e22db2e8c5b580505d15044f24653cbfeac0b8--
