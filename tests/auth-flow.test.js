'use strict';
// Temporary loopback-only workbench. Never open platform pages or copy real account data.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const credentials = () => ({ username:'test_editor', password:randomBytes(18).toString('hex') });
const original = { id:'preserved', title:'临时测试稿', raw:'本地保留的正文' };

async function isolated(t) {
  const source = path.join(__dirname, '..');
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'gaoliu-auth-'));
  const data = path.join(cwd, 'data');
  let child, base;
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const done = once(child, 'exit');
    child.kill();
    await done;
  }
  t.after(async () => { await stop(); fs.rmSync(cwd, {recursive:true,force:true}); });
  for (const file of fs.readdirSync(source).filter(n => /\.(?:js|html)$/.test(n))) {
    fs.copyFileSync(path.join(source, file), path.join(cwd, file));
  }
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data,'store.json'), JSON.stringify({
    docs:[original], tasks:[{id:'local', platform:'wechat', title:'离线稿件', status:'draft_saved', delivery:'draft'}],
    settings:{allowPublish:false, restoreTabs:false, autoFill:false}
  }));
  const env = { ...process.env, GL_REQUIRE_AUTH:'1', NO_BROWSER:'1', HOST:'127.0.0.1',
    CDP_PORT:'1', VNC_PORT:'0', AUTH_PASSWORD:'', VNC_PASSWORD:'', DOCKER_MODE:'0' };
  function cli(...args) {
    return spawnSync(process.execPath, ['auth-cli.js', ...args], {cwd, env, encoding:'utf8', timeout:10000});
  }
  async function start() {
    const listener = net.createServer().listen(0, env.HOST);
    await once(listener, 'listening');
    const port = String(listener.address().port);
    await new Promise(resolve => listener.close(resolve));
    base = 'http://' + env.HOST + ':' + port;
    child = spawn(process.execPath, ['app.js'], {cwd, env:{ ...env, PORT:port }, stdio:'ignore'});
    for (let i=0; i<140; i++) {
      if (child.exitCode !== null || child.signalCode !== null) assert.fail('临时服务启动失败');
      const ready = await fetch(base+'/api/auth/state', {signal:AbortSignal.timeout(1500)}).catch(()=>null);
      if (ready) { await ready.text(); assert.equal(ready.status,200); return; }
      await delay(50);
    }
    assert.fail('临时服务启动超时');
  }
  async function request(route, cookie='', payload, extra={}) {
    const headers = {'User-Agent':'Chrome/130.0 test-client', ...extra};
    const options = {headers, redirect:'error', signal:AbortSignal.timeout(15000)};
    if (cookie) headers.Cookie=cookie;
    if (payload !== undefined) {
      headers['Content-Type']='application/json';
      options.method='POST';
      options.body=JSON.stringify(payload);
    }
    const response = await fetch(base + route, options);
    const set = response.headers.get('set-cookie') || '';
    const body = route.startsWith('/api/') ? await response.json() : await response.text();
    return { status:response.status, body, set, cookie:set.split(';')[0] };
  }
  async function api(name, cookie, payload, expected=200) {
    const result = await request('/api/'+name, cookie, payload);
    assert.equal(result.status, expected, name);
    assert.equal(result.body.ok, expected===200, name);
    return result.body;
  }
  async function signIn(payload, remember=false) {
    const route = payload.setupKey ? '/api/auth/setup' : '/api/auth/login';
    const result = await request(route, '', {...payload, remember});
    assert.equal(result.status, 200, route);
    assert.equal(result.body.ok, true);
    assert.match(result.set, /HttpOnly/i);
    assert.match(result.set, /SameSite=(Strict|Lax)/i);
    if (remember) assert.match(result.set, /Max-Age=2592000/i);
    else assert.doesNotMatch(result.set, /Max-Age=|Expires=/i);
    assert.ok(result.cookie);
    return result.cookie;
  }
  const init = cli('init');
  assert.equal(init.status,0,'生成首次初始化码');
  const setupKey = init.stdout.trim();
  assert.ok(setupKey.length>=16);
  assert.ok(!fs.readFileSync(path.join(data,'access','identity.json'),'utf8').includes(setupKey));
  await start();
  return {data, cli, start, stop, api, request, setupKey, signIn};
}

test('匿名只能看到登录页和初始化状态，跨站请求无效，管理员只能创建一次',async t=>{
  const {api,request,signIn,setupKey} = await isolated(t);
  const state = await api('auth/state');
  assert.equal(state.initialized,false);
  assert.equal(state.authenticated,false);
  assert.ok(!JSON.stringify(state).includes(setupKey));
  const home = await request('/');
  assert.equal(home.status,200);
  assert.match(home.body,/登录/);
  assert.ok(!home.body.includes(setupKey) && !home.body.includes('id="btnVnc"'));
  for (const route of ['store','accounts','tasks','rules','backups','status','auth/me']) {
    await api(route,'',undefined,401);
  }
  await api('store','',{docs:[]},401);
  const creds = credentials();
  const payload = {...creds,setupKey};
  const denied = await request('/api/auth/setup','',payload,{Origin:'https://example.invalid'});
  assert.equal(denied.status,403);
  for (const invalid of [{setupKey:'irrelevant'}, {username:'空 格'}, {password:'short'}]) {
    const result = await request('/api/auth/setup','',{...payload,...invalid});
    assert.ok(result.status>=400 && !result.body.ok && !result.cookie);
  }
  assert.equal((await api('auth/state')).initialized,false);
  const cookie = await signIn(payload);
  assert.equal((await api('auth/state')).initialized,true);
  assert.equal((await api('auth/state',cookie)).authenticated,true);
  const repeated = await request('/api/auth/setup','',payload);
  assert.ok(repeated.status>=400 && !repeated.body.ok && !repeated.cookie);
  assert.deepEqual((await api('store',cookie)).store.docs,[original]);
  const blocked = await request('/api/auth/logout',cookie,{}, {Origin:'https://example.invalid'});
  assert.equal(blocked.status,403);
  assert.ok((await api('auth/me',cookie)).enabled);
});

test('设备列表、指定撤销、退出其他设备和主动退出在服务端生效', async t=>{
  const {api,signIn,setupKey} = await isolated(t);
  const creds = credentials();
  const one = await signIn({...creds,setupKey});
  const two = await signIn(creds,true);
  assert.notEqual(one,two);
  const me = await api('auth/me',one);
  assert.equal(me.sessions.length,2);
  const current = me.sessions.find(s=>s.current);
  const other = me.sessions.find(s=>!s.current);
  assert.ok(current && other && current.id!==other.id);
  for (const s of me.sessions) {
    assert.ok(s.device && s.ip && s.createdAt>0 && s.lastSeen>=s.createdAt);
    const expected = (s.current?12:30*24)*3600000;
    assert.ok(Math.abs(s.expiresAt-s.createdAt-expected)<3000);
  }
  await api('auth/revoke',one,{id:other.id});
  await api('store',two,undefined,401);
  const three = await signIn(creds);
  await api('auth/revoke',one,{others:true});
  await api('auth/me',three,undefined,401);
  assert.equal((await api('auth/me',one)).sessions.length,1);
  await api('auth/logout',one,{});
  await api('auth/me',one,undefined,401);
  assert.equal((await api('auth/state',one)).authenticated,false);
});

test('改密必须核对当前密码，轮换本机会话并撤销其他设备', async t=>{
  const {api,request,signIn,setupKey} = await isolated(t);
  const creds=credentials(), next=credentials();
  const one=await signIn({...creds,setupKey});
  const two=await signIn(creds,true);
  for (const change of [
    {currentPassword:next.password,newPassword:next.password},
    {currentPassword:creds.password,newPassword:'short'}
  ]) {
    const denied=await request('/api/auth/password',one,change);
    assert.ok(denied.status>=400 && !denied.body.ok);
  }
  await api('auth/me',two);
  const changed=await request('/api/auth/password',one,{currentPassword:creds.password,newPassword:next.password});
  assert.ok(changed.body.ok && changed.cookie && changed.cookie!==one);
  await api('auth/me',one,undefined,401);
  await api('auth/me',two,undefined,401);
  await api('auth/me',changed.cookie);
  await api('auth/login','',creds,401);
  await signIn(next);
});

test('资料、操作日志与已记住的设备可跨重启，初始化码、密码及会话凭据不进入日志或稿件备份',async t=>{
  const {api,signIn,setupKey,start,stop,data}=await isolated(t);
  const creds=credentials(), invalid=credentials();
  const cookie=await signIn({...creds,setupKey},true);
  await api('auth/login','',{username:'unknown_local_name',password:invalid.password},401);
  const profile={nickname:'稿件管理员',avatar:4};
  await api('auth/profile',cookie,{...profile,avatar:6},400);
  await api('auth/profile',cookie,{...profile,nickname:'测'.repeat(25)},400);
  await api('auth/profile',cookie,profile);
  const before = await api('auth/me',cookie);
  const {tasksRevision}=await api('tasks',cookie);
  const marked=await api('task-status',cookie,{id:'local',status:'done',tasksRevision});
  await api('backups/now',cookie,{});
  await stop(); await start();
  const me = await api('auth/me',cookie);
  assert.equal(me.user.username,creds.username);
  assert.equal(me.user.nickname,profile.nickname);
  assert.equal(me.user.avatar,profile.avatar);
  assert.ok(me.events.length>before.events.length);
  assert.ok(me.events.some(e=>e.ok===false && /登录/.test(e.action)));
  assert.ok(me.events.some(e=>e.ok && /标记|已发|台账/.test(e.action)));
  assert.ok(me.events.every(e=>e.at>0 && e.device && e.ip));
  const snapshot=await api('store',cookie);
  assert.equal(snapshot.store.tasks[0].status,'done');
  assert.notEqual(snapshot.tasksRevision,marked.tasksRevision);
  await api('task-status',cookie,{id:'local',status:'undo',tasksRevision:marked.tasksRevision},409);
  assert.equal((await api('tasks',cookie)).tasks[0].status,'done');
  const dump=JSON.stringify([me,snapshot])+fs.readdirSync(path.join(data,'backups')).map(file=>
    fs.readFileSync(path.join(data,'backups',file),'utf8')).join('');
  const identity = fs.readFileSync(path.join(data,'access','identity.json'),'utf8');
  assert.ok(!dump.includes(JSON.parse(identity).passwordHash));
  for (const secret of [setupKey,creds.password,invalid.password,'unknown_local_name',cookie.split('=')[1]]) {
    assert.ok(!dump.includes(secret) && !identity.includes(secret),'记录或接口含有未脱敏的测试值');
  }
});

test('本地管理员恢复须明确确认，重置使旧会话失效并保留稿件与日志',async t=>{
  const {api,cli,start,stop,request,signIn,setupKey}=await isolated(t);
  const creds=credentials(), cookie=await signIn({...creds,setupKey},true);
  const {tasksRevision}=await api('tasks',cookie);
  await api('task-status',cookie,{id:'local',status:'done',tasksRevision});
  await stop();
  assert.notEqual(cli('init').status,0);
  assert.notEqual(cli('reset').status,0);
  const reset=cli('reset','--confirm');
  assert.equal(reset.status,0);
  const newKey=reset.stdout.trim();
  assert.ok(newKey.length>=16 && newKey!==setupKey);
  await start();
  await api('auth/me',cookie,undefined,401);
  assert.equal((await api('auth/state')).initialized,false);
  const denied=await request('/api/auth/setup','',{...creds,setupKey});
  assert.ok(denied.status>=400 && !denied.body.ok);
  const newCookie=await signIn({...credentials(),setupKey:newKey});
  assert.deepEqual((await api('store',newCookie)).store.docs,[original]);
  const me=await api('auth/me',newCookie);
  assert.ok(me.events.some(e=>e.ok && /标记|已发|台账/.test(e.action)));
});

test('首次设置并发双击仅创建一个管理员会话',async t=>{
  const {request,setupKey,api}=await isolated(t);
  const payload={ ...credentials(), setupKey };
  const replies=await Promise.all([request('/api/auth/setup','',payload),request('/api/auth/setup','',payload)]);
  const accepted=replies.filter(r=>r.body.ok);
  assert.equal(accepted.length,1);
  assert.equal((await api('auth/me',accepted[0].cookie)).sessions.length,1);
});

test('临时服务对重复的无效登录限速，返回结果不签发会话',async t=>{
  const {request,setupKey,signIn,api}=await isolated(t);
  const cookie=await signIn({...credentials(),setupKey});
  const invalid={username:'test_editor',password:'fixed-invalid-fixture'};
  for (let i=0;i<9;i++) {
    const response=await request('/api/auth/login','',invalid);
    assert.equal(response.status,i===8?429:401);
    assert.ok(!response.body.ok && !response.cookie);
  }
  assert.equal((await api('auth/me',cookie)).sessions.length,1);
});
