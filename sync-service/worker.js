export {Community} from './community.js';
import { DurableObject } from 'cloudflare:workers';

const limit = 1500000;
const respond = (body, status = 200) => Response.json(body, {status});

export class PlannerAccount extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS planner (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL)');
  }

  async credentials(mode, password, plannerKey) {
    // Each normalized username has its own object. Serialize creation and rate-limit verification.
    return this.ctx.blockConcurrencyWhile(async () => {
      const storage = this.ctx.storage;
      const record = await storage.get('credentials');
      if (mode === 'register' && record) return {status:409};
      if (mode === 'login' && !record) return {status:401};
      const failures = await storage.get('failures');
      if (failures?.count >= 8 && failures.until > Date.now()) return {status:429};
      const salt = record?.salt || crypto.getRandomValues(new Uint8Array(16));
      const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
      const wrappingKey = await crypto.subtle.deriveKey({name:'PBKDF2', salt, iterations:100000, hash:'SHA-256'},
        material, {name:'AES-GCM', length:256}, false, ['encrypt','decrypt']);
      if (mode === 'register') {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const encrypted = await crypto.subtle.encrypt({name:'AES-GCM', iv}, wrappingKey, new TextEncoder().encode(plannerKey));
        await storage.put('credentials', {salt, iv, encrypted});
        return {status:201};
      }
      try {
        const key = await crypto.subtle.decrypt({name:'AES-GCM', iv:record.iv}, wrappingKey, record.encrypted);
        await storage.delete('failures');
        return {status:200, key:new TextDecoder().decode(key)};
      } catch {
        const windowOpen = failures?.until > Date.now();
        await storage.put('failures', {count:windowOpen ? failures.count + 1 : 1,
          until:windowOpen ? failures.until : Date.now() + 300000});
        return {status:401};
      }
    });
  }

  exists() { return Boolean(this.sql.exec('SELECT 1 FROM planner LIMIT 1').toArray().length); }
  async phoneAccount(candidate) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const key=await this.ctx.storage.get('phoneKey');
      if(key) return key;
      await this.ctx.storage.put('phoneKey',candidate);
      return candidate;
    });
  }
  read() {
    const [row] = this.sql.exec('SELECT revision, data FROM planner WHERE id=1').toArray();
    return row && {revision: row.revision, data: JSON.parse(row.data)};
  }

  write(revision, data, create) {
    const [current] = this.sql.exec('SELECT revision FROM planner WHERE id=1').toArray();
    if (!current && !create) return 401;
    if ((current?.revision ?? 0) !== revision) return 409;
    this.sql.exec('INSERT OR REPLACE INTO planner VALUES (1, ?, ?)', revision + 1, JSON.stringify(data));
    return 200;
  }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    if (!env.ALLOWED_ORIGIN || origin !== env.ALLOWED_ORIGIN) return new Response(null, {status: 403});
    const headers = {
      'Access-Control-Allow-Origin': origin, 'Vary': 'Origin',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS', 'Cache-Control': 'no-store'
    };
    if (new URL(request.url).pathname === '/live' && request.headers.get('Upgrade')?.toLowerCase()==='websocket') {
      return env.COMMUNITY.get(env.COMMUNITY.idFromName('social')).fetch(request);
    }
    if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers});
    let response;
    try { response = await handle(request, env); }
    catch { response = respond({error:'Sync service unavailable'}, 503); }
    for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
    return response;
  }
};

async function handle(request, env) {
  const path = new URL(request.url).pathname;
  const social = env.COMMUNITY.get(env.COMMUNITY.idFromName('social'));
  if (path === '/capabilities') return respond({social:true, habitsVersion:2, groups:true, ownerViews:true, firebase: env.FIREBASE_API_KEY && env.FIREBASE_PROJECT_ID ?
    {apiKey:env.FIREBASE_API_KEY,projectId:env.FIREBASE_PROJECT_ID,authDomain:env.FIREBASE_PROJECT_ID+'.firebaseapp.com'} : null});
  if (path === '/profile' && request.method === 'GET') {
    const profile=await social.profile(new URL(request.url).searchParams.get('id')||'');
    return respond(profile||{},profile?200:404);
  }
  if (path==='/phone' && request.method==='POST') {
    if(!env.FIREBASE_API_KEY || !env.FIREBASE_PROJECT_ID) return respond({},503);
    const {token,data}=await request.json();
    if(typeof token!=='string'||!Array.isArray(data?.lists)||JSON.stringify(data).length>limit) return respond({},400);
    const response=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key='+encodeURIComponent(env.FIREBASE_API_KEY),{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken:token})});
    if(!response.ok)return respond({},401);
    const user=(await response.json()).users?.[0];
    // accounts:lookup has verified this ID token. Bind only a recent phone-provider sign-in.
    const payload=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
    const claims=JSON.parse(atob(payload));
    if(!user?.phoneNumber || !user.localId || user.disabled ||
      claims.aud!==env.FIREBASE_PROJECT_ID || claims.firebase?.sign_in_provider!=='phone' ||
      claims.sub!==user.localId || Date.now()/1000-claims.auth_time>600) return respond({},401);
    const record=env.ACCOUNTS.get(env.ACCOUNTS.idFromName('phone:'+env.FIREBASE_PROJECT_ID+':'+user.localId));
    const key=await record.phoneAccount(crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-',''));
    const account=await accountFor(env,key);
    if(!(await account.exists())) await account.write(0,data,true);
    return respond({key});
  }
  if (path==='/social' && request.method==='POST') {
    const key=request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if(!key || !(await (await accountFor(env,key)).exists()))return respond({},401);
    const raw=await request.text();if(raw.length>limit)return respond({},413);
    const body=JSON.parse(raw);
    const identity=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key)))).join('.');
    const result=await social.command(identity,body);
    if(result.ok && ['habit','habitAccept','habitStop','habitCadence'].includes(body.op)) await social.schedule();
    return respond(result.ok?result.value:{error:result.error},result.status||200);
  }
  if (path === '/auth') {
    if (request.method === 'GET') return respond({passwords:true});
    if (request.method !== 'POST') return respond({}, 405);
    const raw = await request.text();
    if (raw.length > 2048) return respond({}, 413);
    let body;
    try { body = JSON.parse(raw); } catch { return respond({}, 400); }
    const username = String(body?.username || '').trim().toLowerCase();
    if (!/^[a-z0-9_-]{3,32}$/.test(username) || typeof body.password !== 'string' ||
        body.password.length < 12 || body.password.length > 128 ||
        !['register','login'].includes(body.mode)) return respond({}, 400);
    const key = request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if (body.mode === 'register') {
      if (!key) return respond({}, 401);
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)));
      const planner = env.ACCOUNTS.get(env.ACCOUNTS.idFromName(Array.from(digest).join('.')));
      if (!(await planner.read())) return respond({}, 401);
    }
    const identity = env.ACCOUNTS.get(env.ACCOUNTS.idFromName('user:' + username));
    const result = await identity.credentials(body.mode, body.password, key);
    return respond({key:result.key}, result.status);
  }
  if (path !== '/planner') return respond({}, 404);
  const create = request.method === 'POST';
  if (!['POST','PUT','GET'].includes(request.method)) return respond({}, 405);
  const key = create ? Array.from(crypto.getRandomValues(new Uint8Array(32)), n =>
    n.toString(16).padStart(2, '0')).join('') : request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!key) return respond({}, 401);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  const id = Array.from(new Uint8Array(hash)).join('.');
  const account = env.ACCOUNTS.get(env.ACCOUNTS.idFromName(id));
  if (request.method === 'GET') {
    const saved = await account.read();
    return saved ? respond(saved) : respond({}, 401);
  }
  if (Number(request.headers.get('Content-Length')) > limit) return respond({}, 413);
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > limit) return respond({}, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return respond({}, 400); }
  if (!Number.isSafeInteger(body?.revision) || !body.data?.lists?.length ||
      !Array.isArray(body.data.lists) || !Array.isArray(body.data.history)) return respond({}, 400);
  const status = await account.write(body.revision, body.data, create);
  return respond(status === 200 ? {revision: body.revision + 1, ...(create && {key})} : {}, status);
}

async function accountFor(env,key) {
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
  return env.ACCOUNTS.get(env.ACCOUNTS.idFromName(Array.from(new Uint8Array(hash)).join('.')));
}
