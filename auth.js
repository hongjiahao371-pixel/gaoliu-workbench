'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const scrypt = require('node:util').promisify(crypto.scrypt);
const {load,save,invalid} = require('./storage');

const MINUTE = 60000, DAY = 1440 * MINUTE;
const digest = text => crypto.createHash('sha256').update(text).digest('hex');
const fresh = () => crypto.randomBytes(32).toString('base64url');
const equal = (a,b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length &&
  /^[0-9a-f]{64}$/.test(a) && /^[0-9a-f]{64}$/.test(b) &&
  crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
const str = s => typeof s === 'string' ? s : '';
function displayName(value, fallback) {
  const name = str(value).trim() || fallback;
  if (Array.from(name).length > 24 || /[\x00-\x1f\x7f]/.test(name)) throw invalid('昵称最多 24 个字符');
  return name;
}
function checkPassword(s) {
  if (typeof s !== 'string' || Array.from(s).length < 12 || Array.from(s).length > 128 || !s.trim()) {
    throw invalid('密码长度应为 12 至 128 个字符');
  }
}
async function derive(password, salt) {
  const buf = await scrypt(password, Buffer.from(salt,'hex'), 32, {N:65536, r:8, p:2, maxmem:96*1024*1024});
  return buf.toString('hex');
}
function originInfo(req) {
  const agent = req.headers['user-agent'] || '';
  const browser = /Edg[\w]*\//.test(agent) ? 'Edge' : /Firefox|FxiOS/.test(agent) ? 'Firefox' :
      /Chrome|CriOS/.test(agent) ? 'Chrome' : /Safari/.test(agent) ? 'Safari' : '其他客户端';
  const os = /iPhone|iPad/.test(agent) ? 'iOS' : /Android/.test(agent) ? 'Android' :
      /Macintosh/.test(agent) ? 'macOS' : /Windows/.test(agent) ? 'Windows' : /Linux/.test(agent) ? 'Linux' : '';
  return {device: [os,browser].filter(Boolean).join(' · '), ip:(req.socket.remoteAddress || '本机').replace(/^::ffff:/,'')};
}
function cookie(req,res,token,remember) {
  const secure = req.socket.encrypted || (req.headers.origin || '').toLowerCase() === 'https://' + req.headers.host.toLowerCase();
  res.setHeader('Set-Cookie', 'gl_session=' + token + '; Path=/; HttpOnly; SameSite=Strict' +
    (secure ? '; Secure' : '') + (!token ? '; Max-Age=0' : remember ? '; Max-Age=2592000' : ''));
}
function files(data) {
  const dir = path.join(data,'access');
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  return {identity:path.join(dir,'identity.json'),events:path.join(dir,'events.json')};
}
function append(file, event) {
  const entries = load(file,[]);
  save(file,[{at:Date.now(), ...event}, ...entries.slice(0,399)]);
}

// 初始化只能在 NAS 管理终端发起。凭据库与业务数据、备份及导入逻辑完全分离。
function issueSetupKey(data, reset) {
  const f=files(data);
  const prior=load(f.identity,null);
  if (!reset && prior?.user) throw invalid('已设置管理员。如需恢复，请使用 reset --confirm');
  if (reset && !prior?.user) throw invalid('尚未设置管理员，请使用 init');
  const key=crypto.randomBytes(18).toString('base64url');
  save(f.identity,{version:1,challenge:digest(key),expiresAt:Date.now()+7*DAY,sessions:[]});
  append(f.events,{device:'NAS 管理终端',ip:'本机',action:reset?'管理员恢复 · 撤销全部会话':'生成管理员初始化码',ok:true});
  return key;
}
function createAuth({data, enabled=true}) {
  if (!enabled) return {enabled:false,session:()=>({id:'test'}), audit(){}, user:()=>undefined};
  const f=files(data);
  // 每次读取小型身份文件，终端重置、撤销、改密无需重启，也不依赖进程内会话缓存。
  function read() {
    const db=load(f.identity,null);
    if (db && (db.version!==1 || !Array.isArray(db.sessions) || !(db.challenge || db.user))) throw invalid('管理员数据需要检查',503);
    return db;
  }
  function audit(req,action,ok=true) {
    try {append(f.events,{...originInfo(req), action, ok:!!ok});}
    catch {console.error('[稿流] 操作日志写入失败，请检查 data/access 目录');}
  }
  function session(req,touch=false,db=read()) {
    if (!db?.user) return null;
    const match=/(?:^|;\s*)gl_session=([a-zA-Z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie || '');
    if (!match) return null;
    const key=digest(match[1]), now=Date.now();
    const s=db.sessions.find(x=>x.expiresAt>now && equal(x.hash,key));
    if (!s) return null;
    if (touch && now - s.lastSeen >= 5*MINUTE) {
      s.lastSeen=now;
      db.sessions=db.sessions.filter(x=>x.expiresAt>now);
      save(f.identity,db);
    }
    return s;
  }
  function issue(req,res,db,remember) {
    const token=fresh(), now=Date.now(), prev=session(req,false,db);
    const entry={id:crypto.randomUUID(),hash:digest(token), ...originInfo(req),remember,
      createdAt:now,lastSeen:now,expiresAt:now+(remember ? 30*DAY : 12*60*MINUTE)};
    db.sessions=[entry, ...db.sessions.filter(x=>x.expiresAt>now && x.id!==prev?.id).slice(0,19)];
    save(f.identity,db);
    cookie(req,res,token,remember);
  }
  const failures=new Map();
  let deriving=0;
  async function guarded(req,action,fn) {
    const ip=originInfo(req).ip, now=Date.now();
    for (const [k,x] of failures) if (x.until<=now) failures.delete(k);
    if (failures.get(ip)?.n>=8) throw invalid('尝试次数过多，请稍后再试（最多等待 10 分钟）',429);
    if (deriving>=2) throw invalid('正在处理其他登录请求，请稍后再试',429);
    deriving++;
    try {
      await fn();
      failures.delete(ip);
      audit(req,action);
      return {ok:true};
    } catch(e) {
      if (e.statusCode===401 || e.statusCode===403) {
        if (failures.size>=1024) failures.delete(failures.keys().next().value);
        const x=failures.get(ip)||{n:0,until:now+10*MINUTE};
        x.n++; failures.set(ip,x);
        audit(req,action,false);
      }
      throw e;
    } finally { deriving--; }
  }
  async function route(req,res,p,b) {
    const db=read(), current=session(req,false,db);
    if (p==='state' && req.method==='GET') return {ok:true,initialized:!!db?.user,authenticated:!!current};
    if (p==='me' && req.method==='GET' && current) {
      const sessions=db.sessions.filter(x=>x.expiresAt>Date.now()).map(({id,device,ip,createdAt,lastSeen,expiresAt})=>
        ({id,device,ip,createdAt,lastSeen,expiresAt,current:id===current.id}));
      return {ok:true,enabled:true,user:db.user,sessions,events:load(f.events,[])};
    }
    if (req.method!=='POST') throw invalid('请先登录',401);
    if (!b || typeof b!=='object' || Array.isArray(b)) throw invalid('请求格式无效');
    if (p==='setup') return guarded(req,'创建管理员',async()=>{
      if (db?.user) throw invalid('管理员已创建，请直接登录',409);
      if (!db?.challenge || !equal(digest(str(b.setupKey).trim()),db.challenge) || db.expiresAt<=Date.now())
        throw invalid('初始化码无效或已过期，请核对或在 NAS 重新生成',403);
      const username=str(b.username).trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,31}$/.test(username)) throw invalid('请填写 3 至 32 位有效用户名');
      const nickname=displayName(b.nickname,username.slice(0,24));
      checkPassword(b.password);
      const salt=crypto.randomBytes(16).toString('hex');
      const passwordHash=await derive(b.password,salt);
      const latest=read();
      if (!latest || latest.challenge!==db.challenge || latest.expiresAt<=Date.now()) throw invalid('初始化状态已更新，请刷新',409);
      issue(req,res,{version:1,user:{username,nickname,avatar:0,draftScope:crypto.randomUUID()},salt,passwordHash,sessions:[]},b.remember===true);
    });
    if (p==='login') return guarded(req,'登录工作台',async()=>{
      if (!db?.user) throw invalid('请先初始化管理员',409);
      const hash=await derive(str(b.password),db.salt);
      if (!equal(hash,db.passwordHash) || str(b.username).trim().toLowerCase()!==db.user.username.toLowerCase())
        throw invalid('用户名或密码不正确',401);
      const latest=read();
      if (latest?.passwordHash!==db.passwordHash) throw invalid('登录凭据已更新，请重试',409);
      issue(req,res,latest,b.remember===true);
    });
    if (!current) throw invalid('请先登录',401);
    if (p==='password') return guarded(req,'修改密码并退出其他设备',async()=>{
      checkPassword(b.newPassword);
      if (!equal(await derive(str(b.currentPassword),db.salt),db.passwordHash)) throw invalid('当前密码不正确',403);
      if (b.newPassword===b.currentPassword) throw invalid('新密码不能与当前密码相同');
      const salt=crypto.randomBytes(16).toString('hex'), passwordHash=await derive(b.newPassword,salt);
      const latest=read();
      if (!session(req,false,latest) || latest.passwordHash!==db.passwordHash) throw invalid('登录已失效，请重新登录',401);
      issue(req,res,{...latest,salt,passwordHash,sessions:[]},current.remember);
    });
    let action;
    if (p==='profile') {
      if (!Number.isInteger(b.avatar)||b.avatar<0||b.avatar>5) throw invalid('请选择有效头像');
      db.user={...db.user,nickname:displayName(b.nickname,db.user.username.slice(0,24)),avatar:b.avatar};
      action='更新个人资料';
    } else if (p==='logout') {
      db.sessions=db.sessions.filter(x=>x.id!==current.id);
      action='退出登录';
    } else if (p==='revoke') {
      if (b.others===true) db.sessions=[current];
      else {
        if (!db.sessions.some(x=>x.id===b.id && x.id!==current.id)) throw invalid('设备已退出或为当前设备',409);
        db.sessions=db.sessions.filter(x=>x.id!==b.id);
      }
      action=b.others===true?'退出其他设备':'撤销设备登录';
    } else throw invalid('没有此操作',404);
    save(f.identity,db);
    if (p==='logout') cookie(req,res,'',false);
    audit(req,action);
    return {ok:true};
  }
  return {enabled:true,session,route,audit,user:()=>read()?.user};
}
module.exports={createAuth,issueSetupKey};
