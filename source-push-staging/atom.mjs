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
