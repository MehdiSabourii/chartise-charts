import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { timingSafeEqual } from 'node:crypto';
import { HttpError, token, validToken } from './store.mjs';

const API='/api/chart';
const MAX_BODY=1024*1024;
function equal(a,b) {
  const x=Buffer.from(a??''),y=Buffer.from(b??'');
  return x.length===y.length && timingSafeEqual(x,y);
}
function cookies(req) {
  const result=new Map();
  for(const part of (req.headers.cookie??'').split(';')) {
    const i=part.indexOf('='); if(i<1)continue;
    const k=part.slice(0,i).trim(),v=part.slice(i+1).trim();
    if(result.has(k)) result.set(k,''); else result.set(k,v);
  }
  return result;
}
async function jsonBody(req) {
  if(req.headers['content-type']?.split(';')[0]?.trim()!=='application/json') throw new HttpError(415,'JSON_REQUIRED');
  if(Number(req.headers['content-length'])>MAX_BODY) {req.resume();throw new HttpError(413,'BODY_TOO_LARGE');}
  const chunks=[];let n=0;
  // Stream size is bounded for chunked requests as well as Content-Length requests.
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    n+=chunk.length;
    if(n>MAX_BODY){req.resume();throw new HttpError(413,'BODY_TOO_LARGE');}
    chunks.push(chunk);
  }
  try {
    const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if(!data || typeof data!=='object' || Array.isArray(data))throw new Error();
    return data;
  }catch{throw new HttpError(400,'INVALID_JSON');}
}
export function createChartServer({store,market,paper,chartOrigin,tradeOrigin,issuerSecret,clientSecret,fetcher=fetch,allowInsecureLoopback=false}) {
  for(const value of [chartOrigin,tradeOrigin]) {
    const u=new URL(value);
    if(u.origin!==value || !(u.protocol==='https:' || allowInsecureLoopback&&u.protocol==='http:'&&['127.0.0.1','localhost'].includes(u.hostname)))throw new Error('Invalid configured origin');
  }
  if(!validToken(issuerSecret)||!validToken(clientSecret)||issuerSecret===clientSecret)throw new Error('Two distinct 32-byte SSO secrets are required');
  const secure=chartOrigin.startsWith('https:');
  const sessionCookie=secure?'__Host-chartise_session':'chartise_test_session';
  const flowCookie=secure?'__Host-chartise_flow':'chartise_test_flow';
  const cookie=(name,value,age)=>`${name}=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${secure?'; Secure':''}`;
  function base(res) {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Pragma','no-cache');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'");
  }
  function send(res,status,value) {base(res);res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));}
  function redirect(res,url) {base(res);res.writeHead(303,{Location:url});res.end();}
  function origin(req) {if(req.headers.origin!==chartOrigin)throw new HttpError(403,'ORIGIN_REJECTED');}
  const sessionCache=new Map(), limits=new Map();
  function limit(key,cap,windowMs=60000) {
    const now=Date.now(); let row=limits.get(key);
    if(!row||row.until<=now){
      if(limits.size>10000)for(const [k,v] of limits)if(v.until<=now)limits.delete(k);
      if(limits.size>15000&&!limits.has(key))throw new HttpError(503,'SERVER_BUSY');
      row={until:now+windowMs,count:0};limits.set(key,row);
    }
    if(++row.count>cap)throw new HttpError(429,'RATE_LIMITED');
  }

  async function checkSession(req) {
    const secret=cookies(req).get(sessionCookie);
    const s=store.session(secret);
    if(!s)throw new HttpError(401,'SIGN_IN_REQUIRED');
    // Ask the platform on every mutation and at most every 20 seconds for reads.
    const cacheKey=s.user_id+'\0'+s.platform_session;
    let validUntil=sessionCache.get(cacheKey);
    if(req.method!=='GET'||!validUntil||validUntil<=Date.now()) {
      let r;
      try {
        r=await fetcher(tradeOrigin+'/api/v1/chart-sso',{method:'POST',headers:{authorization:'Bearer '+clientSecret,'content-type':'application/json'},body:JSON.stringify({userId:s.user_id,sessionId:s.platform_session}),redirect:'error',signal:AbortSignal.timeout(6000)});
      }catch{throw new HttpError(503,'IDENTITY_UNAVAILABLE');}
      if(r.status===401 || r.status===403) {
        store.revoke(secret);sessionCache.delete(cacheKey);throw new HttpError(401,'SESSION_REVOKED');
      }
      if(!r.ok)throw new HttpError(503,'IDENTITY_UNAVAILABLE');
      const body=await r.json().catch(()=>null);
      if(body?.valid!==true) {store.revoke(secret);sessionCache.delete(cacheKey);throw new HttpError(401,'SESSION_REVOKED');}
      if(sessionCache.size>=5000) for(const [k,v] of sessionCache) if(v<=Date.now())sessionCache.delete(k);
      if(sessionCache.size<5000)sessionCache.set(cacheKey,Date.now()+20000);
    }
    return s;
  }
  const server=createServer(async(req,res)=>{
    try {
      const url=new URL(req.url??'/',chartOrigin),p=url.pathname,m=req.method;
      if(p===API+'/health'&&m==='GET')return send(res,200,{ok:true});
      if(!p.startsWith(API+'/'))throw new HttpError(404,'NOT_FOUND');
      if(p===API+'/internal/sso/complete'&&m==='POST') {
        if(!equal(req.headers.authorization,'Bearer '+issuerSecret))throw new HttpError(401,'UNAUTHORIZED');
        const b=await jsonBody(req);store.completeFlow(b.state,b.userId,b.sessionId,b.completionCode);
        return send(res,200,{ok:true});
      }
      if(p===API+'/auth/start'&&m==='POST') {
        origin(req);
        const remoteIp = req.socket.remoteAddress || '';
        const isTrustedPeer = /^(::1|127\.|::ffff:127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(remoteIp);
        const trustProxy = process.env.CHART_TRUST_PROXY === 'true' && isTrustedPeer;
        const rawFwd = trustProxy && typeof req.headers['x-forwarded-for'] === 'string' ? req.headers['x-forwarded-for'].split(',')[0].trim() : '';
        const clientIp = isIP(rawFwd) > 0 ? rawFwd : (isIP(remoteIp) > 0 ? remoteIp : 'unknown');
        limit('sso-start:' + clientIp, 120);
        const browser=token(),state=store.beginFlow(browser);
        const u=new URL('/api/v1/chart-sso',tradeOrigin);u.searchParams.set('state',state);
        res.setHeader('Set-Cookie',cookie(flowCookie,browser,300));
        return send(res,200,{url:u.href});
      }
      if(p===API+'/auth/callback'&&m==='GET') {
        const c=cookies(req);
        try {
          const secret=store.consumeFlow(url.searchParams.get('state'),c.get(flowCookie),url.searchParams.get('code'),c.get(sessionCookie));
          res.setHeader('Set-Cookie',[cookie(flowCookie,'',0),cookie(sessionCookie,secret,43200)]);
          return redirect(res,chartOrigin+'/?account=connected');
        }catch(e) {
          res.setHeader('Set-Cookie',cookie(flowCookie,'',0));
          return redirect(res,chartOrigin+'/?account=failed');
        }
      }
      if(p===API+'/auth/logout'&&m==='POST') {
        origin(req);
        const secret=cookies(req).get(sessionCookie),s=store.session(secret);
        if(s && req.headers['x-chart-account']!==s.user_id)throw new HttpError(409,'ACCOUNT_CHANGED');
        store.revoke(secret);
        res.setHeader('Set-Cookie',cookie(sessionCookie,'',0));
        return send(res,200,{ok:true});
      }
      if(!['GET','POST','PUT','DELETE','PATCH'].includes(m??''))throw new HttpError(405,'METHOD_NOT_ALLOWED');
      if(m!=='GET')origin(req);
      const s=await checkSession(req);
      if(p===API+'/session'&&m==='GET')return send(res,200,{userId:s.user_id});
      // Protect account switches across tabs: never apply an old in-memory document to a new login.
      if(req.headers['x-chart-account']!==s.user_id)throw new HttpError(409,'ACCOUNT_CHANGED');
      const user=s.user_id;
      limit('user:'+user,180);
      if(p===API+'/paper'&&m==='GET'&&paper)return send(res,200,await paper.read(user));
      if(p===API+'/paper'&&m==='POST'&&paper){limit('paper:'+user,30);return send(res,200,await paper.command(user,await jsonBody(req)));}
      if(p===API+'/cloud'&&m==='GET')return send(res,200,{items:store.listCloud(user)});
      if(p===API+'/cloud'&&m==='PUT') {
        const b=await jsonBody(req);
        return send(res,200,store.saveCloud(user,b.key,b.value,b.version));
      }
      if(p===API+'/alerts'&&m==='GET')return send(res,200,{items:store.listAlerts(user)});
      if(p===API+'/alerts'&&m==='POST') {
        const b=await jsonBody(req);
        let catalog;try{catalog=await market.catalog();}catch{throw new HttpError(503,'MARKET_UNAVAILABLE');}
        if(typeof b.symbol!=='string'||!catalog.has(b.symbol))throw new HttpError(400,'UNKNOWN_SYMBOL');
        const alert=store.createAlert(user,b);
        return send(res,201,{alert});
      }
      const match=p.match(/^\/api\/chart\/alerts\/([A-Za-z0-9_-]{43})(?:\/(read))?$/);
      if(match) {
        const [,id,action]=match;
        const changed=m==='PATCH'&&action==='read'?store.readAlert(user,id):m==='PATCH'&&!action?store.cancelAlert(user,id):m==='DELETE'&&!action?store.deleteAlert(user,id):null;
        if(changed===null)throw new HttpError(405,'METHOD_NOT_ALLOWED');
        if(!changed)throw new HttpError(404,'ALERT_NOT_FOUND_OR_STATE_CHANGED');
        return send(res,200,{ok:true});
      }
      throw new HttpError(404,'NOT_FOUND');
    }catch(error) {
      if(res.headersSent){res.end();return;}
      if(error instanceof HttpError)send(res,error.status,{error:error.code});
      else {console.error('Chart API failure:',error?.code??'INTERNAL');send(res,500,{error:'INTERNAL'});}
    }
  });
  server.requestTimeout=15000;server.headersTimeout=10000;server.keepAliveTimeout=5000;
  return server;
}
