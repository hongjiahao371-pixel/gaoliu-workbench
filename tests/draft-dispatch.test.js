'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { once } = require('node:events');
const { createRequire } = require('node:module');
const PF = require('../platform');

function sample(id = 'a', platform = 'toutiao') {
  return { id, platform, delivery:'draft', title:'草稿测试 ' + id, body:'测试正文', rich:true, bodyHtml:'<p>测试正文</p>' };
}

// 启动实际 HTTP 处理程序。磁盘、标签页及其回执全部隔离，实际草稿按钮另由浏览器测试覆盖。
async function start(t, { settings = {}, tasks = [] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gl-draft-'));
  const data = path.join(root, 'data');
  fs.mkdirSync(data);
  const store = path.join(data, 'store.json');
  const disk = () => JSON.parse(fs.readFileSync(store, 'utf8')).tasks;
  fs.writeFileSync(store, JSON.stringify({ docs:[], tasks, settings:{ allowPublish:true,autoOpenOnPush:false, ...settings } }));
  fs.writeFileSync(path.join(data, 'rules.json'), JSON.stringify({ toutiao:{ publish:['#publish'] } }));
  const server = http.createServer();
  const calls = [], unexpected = [];
  const editor = {
    empty:true, fingerprint:['测试正文',[],1234], readback:{ verified:true }, save:{ state:'waiting', clicked:true },
    check:{ state:'saved', reason:'平台已保存草稿' }
  };
  t.after(() => {
    editor.resume?.();
    server.closeAllConnections();
    server.close();
    fs.rmSync(root, { recursive:true, force:true });
    assert.deepEqual(unexpected, [], '测试期间不应进入发布流程、打开新页面或执行未模拟的操作');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  const base = 'http://127.0.0.1:' + port;
  const tab = (key, id = 'tab-' + key) => ({ id, url:PF.pBy(key).url });
  const pages = [tab('toutiao'), tab('baijiahao'), tab('bilibili')];
  const record = (page, action) => {
    const platform = PF.matchPlatform(page.url)?.key;
    const task = disk().find(t => t.platform === platform);
    calls.push({ action, page:page.id, status:task?.status, note:task?.note });
  };
  class CDP {
    async reachable() { return true; }
    async pages() { return pages; }
    async findPage(test) { return pages.find(test) || null; }
    async activate(id) { record(pages.find(p => p.id === id), 'activate'); return true; }
    async openTab(url) { if (editor.newTab) return editor.newTab(url); unexpected.push('openTab'); }
    async evaluate(page, expr) {
      if (expr === 'scrape') return editor.scrape?.(page) || null;
      if (expr === 'fields') return {};
      if (expr === 'performance.timeOrigin') return 1234;
      if (expr.startsWith('location.origin==="https://mp.toutiao.com"')) return 1234;
      if (expr.startsWith('window.__glMediaPool') || expr.startsWith('window["__glChunkTmp"]')) {
        if (expr.startsWith('window.__glMediaPool[')) {
          record(page,'media');
          await editor.onMedia?.();
        }
        return true;
      }
      if (expr.startsWith('(function editorIdentity(')) return editor.fingerprint;
      record(page, expr);
      switch (expr) {
        case 'guard': return editor.probe?.(page) || { empty:editor.empty, reason:editor.empty ? '' : '原稿未清空' };
        case 'baseline': return { state:'ready', clicked:false, id:'session-' + page.id };
        case 'dispose': return null;
        case 'fill':
          if (editor.fillFailure) return { bodyWritten:false, titleWritten:false, reason:'正文未核对' };
          return { titleWritten:true, bodyWritten:true, filled:2, detail:['已填入编辑器'],url:page.url,identity:editor.fingerprint };
        case 'readback': return editor.readbacks?.shift() || editor.readback;
        case 'save':
          if (editor.pause) await new Promise(resolve => { editor.resume = resolve; });
          if (editor.saveTimeout) throw new Error('CDP 命令超时: Runtime.evaluate');
          if (editor.disconnect) throw new Error('模拟保存时断开');
          return editor.onSave?.() || editor.save;
        case 'check': return editor.onCheck?.() || editor.check;
        default:
          unexpected.push(String(expr).slice(0, 70));
          throw new Error('未模拟操作');
      }
    }
  }
  const app = path.join(__dirname, '..', 'app.js');
  const loadApp = createRequire(app);
  const mocks = {
    './storage':{...loadApp('./storage'),save(file,value) {
      if(file===store && editor.interrupt && value.tasks[0]?.status==='draft_saved') {
        editor.interrupt=false;
        throw new Error('synthetic private path');
      }
      return loadApp('./storage').save(file,value);
    }},
    './cdp':{ CDP },
    './draft_guard':{ guardExpr:() => 'guard' },
    './drafts':{ draftExpr:(key, phase, base) => {
      if (phase !== 'baseline' && base?.id !== 'session-tab-' + key) unexpected.push('草稿会话错配 ' + phase);
      return phase;
    } },
    './platform':{ ...PF, scrapeExpr:() => 'scrape', editorCheckExpr:() => 'fields',
      fillExpr:(task,rule,origin) => { editor.fillOrigin = origin; return 'fill'; }, readbackExpr:() => 'readback' },
    http:{ createServer(handler) {
      server.on('request', handler);
      return { on() {}, listen() {} };
    }}
  };
  // 模拟回执超时时同步推进时钟，不实际等待平台轮询。
  let now = Date.now();
  class FastClock extends Date { static now() { return now; } }
  vm.runInNewContext(fs.readFileSync(app, 'utf8'), {
    __dirname:root, process:{ env:{ HOST:'127.0.0.1', PORT:String(port), NO_BROWSER:'1',GL_TEST_OPEN:'1' }, on() {} },
    Buffer, URL, console, Date:FastClock,
    setTimeout(fn, ms) { now += ms || 1; queueMicrotask(fn); }, clearTimeout() {},
    require(name) { return mocks[name] || loadApp(name); }
  });
  async function api(route, payload, status = 200) {
    const r = await fetch(base + '/api/' + route, payload === undefined ? {} : {
      method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(payload)
    });
    const result = await r.json();
    assert.equal(r.status, status, route + ' ' + JSON.stringify(result));
    return result;
  }
  const actions = key => calls.filter(c => !key || c.page === 'tab-' + key).map(c => c.action);
  return { api, disk, editor, calls, actions, pages, tab, data,base };
}

test('仅存草稿无需开启一键发布，先落盘待核对再写入，同一页面明确回执后才算保存', async t => {
  const { api, disk, calls, actions } = await start(t, { settings:{ allowPublish:false } });
  const r = await api('tasks', { tasks:[sample()] });
  assert.equal(r.tasks[0].status, 'draft_saved');
  assert.equal(r.results.a.ok, true);
  assert.equal(disk()[0].status, 'draft_saved');
  assert.equal(disk()[0].delivery, 'draft');
  assert.equal(disk()[0].publishedAt, undefined);
  const order = actions();
  assert.ok(order.indexOf('baseline') >= 0 && order.indexOf('baseline') < order.indexOf('fill'));
  assert.ok(order.indexOf('readback') > order.indexOf('fill') && order.indexOf('readback') < order.indexOf('save'));
  assert.ok(order.indexOf('check') > order.indexOf('save'));
  assert.equal(order.filter(a => a === 'save').length, 1);
  assert.ok(calls.every(c => c.page === 'tab-toutiao'));
  assert.ok(order.includes('dispose'));
  assert.equal(calls.find(c => c.action === 'fill').status, 'draft_unknown');
  assert.equal(calls.find(c => c.action === 'save').status, 'draft_unknown');
  await api('tasks', { tasks:[sample()] }, 409);
  await api('tasks', { retryId:'a', tasksRevision:r.tasksRevision }, 409);
  const marked = await api('task-status', { id:'a', status:'done', tasksRevision:r.tasksRevision });
  assert.equal(disk()[0].status, 'done');
  await api('task-status', { id:'a', status:'undo', tasksRevision:marked.tasksRevision });
  assert.equal(disk()[0].status, 'draft_saved');
});

test('平台已自动存好时无需再点击草稿按钮，台账保留手动发布状态', async t => {
  const { api, disk, editor } = await start(t);
  editor.save = { state:'saved', clicked:false, reason:'平台已自动保存' };
  await api('tasks', { tasks:[sample()] });
  assert.equal(disk()[0].status, 'draft_saved');
  await api('task-status', { id:'a', status:'unverify', tasksRevision:(await api('tasks')).tasksRevision }, 409);
  await api('publish', { id:'a', confirm:true }, 409);
  assert.equal((await api('publish/batch', { ids:['a'], confirm:true })).results[0].ok, false);
  assert.equal(disk()[0].status, 'draft_saved');
});

test('人工核实可撤销，保留原始存稿记录，不伪造平台回执或触发发布', async t => {
  const { api, editor, disk, actions } = await start(t);
  editor.check = { state:'failed', reason:'存稿结果未知' };
  const initial = await api('tasks', { tasks:[sample()] });
  const before = actions();
  const original = disk()[0];
  assert.equal(original.status, 'draft_unknown');
  const mark = (status,rev,http=200) => api('task-status',{ id:'a',status,tasksRevision:rev },http);
  const verified = await mark('verified', initial.tasksRevision);
  assert.ok(verified.tasksRevision && verified.tasksRevision !== initial.tasksRevision);
  const manual = disk()[0];
  assert.equal(manual.status, 'draft_saved');
  assert.ok(manual.manualDraftAt);
  assert.equal(manual.draftSavedAt, undefined);
  assert.equal(manual.note, original.note);
  await mark('unverify', initial.tasksRevision, 409);
  await mark('verified', verified.tasksRevision, 409);
  await api('publish', { id:'a',confirm:true }, 409);
  const done = await mark('done', verified.tasksRevision);
  assert.equal(disk()[0].previousStatus, 'draft_saved');
  const undo = await mark('undo', done.tasksRevision);
  assert.equal(disk()[0].manualDraftAt, manual.manualDraftAt);
  const restored = await mark('unverify', undo.tasksRevision);
  assert.deepEqual({ ...disk()[0],updatedAt:original.updatedAt }, original);
  assert.equal((await api('tasks')).tasksRevision, restored.tasksRevision);
  assert.deepEqual(actions(), before);
});

for (const status of ['draft_unknown','draft_saved']) {
  test(status+' 有同篇存稿记录时重试旧待办也要明确确认原稿编号', async t=>{
    const original = { ...sample('A'),status:'pending',note:'上次失败' };
    const tasks = [{ ...original,id:'B',status }, original];
    const {api,disk,actions} = await start(t,{tasks});
    const retry = { retryId:'A',tasksRevision:(await api('tasks')).tasksRevision };
    await api('tasks',retry,409);
    await api('tasks/start',{...retry,confirmedCopies:['A']},409);
    assert.deepEqual(disk(),tasks);
    assert.deepEqual(actions(),[]);
    const r=await api('tasks',{...retry,confirmedCopies:['B']});
    assert.equal(r.results.A.ok,true);
    assert.deepEqual(disk().map(t=>[t.id,t.status]),[['A','draft_saved'],['B',status]]);
    assert.equal(actions().filter(a=>a==='fill').length,1);
  });

  test(status + ' 同文重建须携带本次台账版本和原稿编号，确认一次只生效一次', async t => {
    const prior = { ...sample(), status };
    const { api, disk, actions } = await start(t, { tasks:[prior] });
    const copy = { ...sample(), id:'copy', manualDraftAt:42, previousStatus:'done', publishedAt:42 };
    const { tasksRevision } = await api('tasks');
    const payload = { tasks:[copy], confirmedCopies:['a'] };
    await api('tasks', { tasks:[copy] }, 409);
    await api('tasks/start', payload, 409);
    await api('tasks', { ...payload, tasksRevision, confirmedCopies:['other'] }, 409);
    assert.deepEqual(disk(), [prior]);
    assert.deepEqual(actions(), []);
    const accepted = await api('tasks', { ...payload, tasksRevision });
    assert.equal(accepted.tasks[0].status, 'draft_saved');
    for (const field of ['manualDraftAt','publishedAt','previousStatus'])
      assert.equal(accepted.tasks[0][field], undefined);
    const replay = { tasks:[{ ...copy,id:'again' }], confirmedCopies:['a'] };
    await api('tasks', { ...replay, tasksRevision }, 409);
    await api('tasks', { ...replay, tasksRevision:accepted.tasksRevision }, 409);
    assert.equal(actions().filter(a=>a==='fill').length,1);
    assert.equal(actions().filter(a=>a==='save').length,1);
    const changed = { ...copy,id:'edit',bodyHtml:'<p>改过的正文</p>' };
    await api('tasks', { tasks:[changed],tasksRevision:accepted.tasksRevision });
    assert.deepEqual(disk().map(t=>t.id), ['edit','copy','a']);
  });
}

test('历史待办未指定推送方式，平台改为草稿后禁止重试时静默转为存稿',async t=>{
  const legacy = { ...sample(), status:'pending',note:'上次未打开编辑器' };
  delete legacy.delivery;
  const {api,disk,actions}=await start(t,{tasks:[legacy],settings:{deliveryModes:{toutiao:'draft'}}});
  const {tasksRevision}=await api('tasks');
  await api('tasks',{retryId:'a',tasksRevision},409);
  assert.deepEqual(disk(),[legacy]);
  assert.deepEqual(actions(),[]);
});

test('同一正文图在新请求中使用内联格式时也要匹配已有存稿',async t=>{
  const old = { ...sample(), status:'draft_saved',bodyHtml:'<p>测试正文</p><img src="/api/media/old.jpg">' };
  const {api,actions,disk,data}=await start(t,{tasks:[old]});
  fs.mkdirSync(path.join(data,'media'),{recursive:true});
  const picture = Buffer.from([255,216,255,217]);
  fs.writeFileSync(path.join(data,'media','old.jpg'),picture);
  const copy = { ...old,id:'copy',bodyHtml:old.bodyHtml.replace('/api/media/old.jpg','data:image/jpeg;base64,'+picture.toString('base64')) };
  const conflict=await api('tasks',{tasks:[copy]},409);
  assert.deepEqual(conflict.duplicateDrafts,[old.id]);
  assert.equal(conflict.tasksRevision,(await api('tasks')).tasksRevision);
  assert.deepEqual(actions(),[]);
  assert.deepEqual(disk(),[old]);
});

test('存稿回执落盘异常时保留已存状态，剩余任务终止且不重放',async t=>{
  const {api,editor,disk,actions}=await start(t);
  editor.interrupt=true;
  const {jobId}=await api('tasks/start',{tasks:[sample(),sample('b','baijiahao')]});
  const {job,tasks}=await api('push-progress?jobId='+jobId);
  assert.equal(job.status,'failed');
  assert.doesNotMatch(job.error,/private path/);
  assert.deepEqual(job.items.map(x=>x.step),['已中断','未执行']);
  assert.equal(tasks[0].status,'draft_saved');
  assert.match(tasks[1].note,/已中断/);
  assert.deepEqual(disk(),tasks);
  assert.deepEqual(actions('baijiahao'),[]);
  assert.equal(actions('toutiao').filter(a=>a==='save').length,1);
});

test('混合队列逐平台区分草稿、只填入和未指定模式的旧客户端', async t => {
  const { api, actions, disk } = await start(t);
  const legacy = sample('c', 'bilibili');
  delete legacy.delivery;
  const tasks = [sample(), { ...sample('b','baijiahao'), delivery:'fill' }, legacy];
  await api('tasks', { tasks:[sample(),sample('d')] }, 400);
  assert.deepEqual(disk(), []);
  const { jobId } = await api('tasks/start', { tasks });
  const { job } = await api('push-progress?jobId=' + jobId);
  assert.equal(job.status, 'done');
  assert.equal(job.done, 3);
  assert.deepEqual(disk().map(t => t.status), ['draft_saved','filled','filled']);
  assert.deepEqual(actions('baijiahao'), ['fill']);
  assert.deepEqual(actions('bilibili'), ['fill']);
  assert.equal(actions('toutiao').filter(a => a === 'save').length, 1);
});

test('只开模拟页时正式任务和补填均不写入，自检不能伪装正式平台',async t=>{
  const {api,pages,base,disk,calls}=await start(t);
  const url=base+'/__demo?platform=toutiao';
  pages.splice(0,pages.length,{id:'demo',url});
  assert.deepEqual((await api('status')).platformTabs,[]);
  const first=await api('tasks',{tasks:[sample()]});
  assert.equal(first.tasks[0].status,'pending');
  const fill=await api('tasks',{tasks:[{...sample('f'),delivery:'fill'}]});
  await api('syncnow',{});
  assert.equal((await api('fill-pending',{tasksRevision:fill.tasksRevision})).filled,0);
  const {revision}=await api('store');
  await api('store',{revision,settings:{urls:{toutiao:url}}});
  await api('tasks',{tasks:[sample('b')],autoOpen:true});
  assert.ok(disk().every(t=>t.status==='pending'));
  assert.deepEqual(calls,[]);
});

test('正式账号不继承演示昵称、作品及粉丝，后续自检也不能覆盖已同步的正式账号',async t=>{
  const {api,pages,base,editor,tab}=await start(t);
  const demo={id:'demo',url:base+'/__demo?platform=toutiao'};
  editor.scrape=page=>page.id==='demo'
    ? {url:page.url,account:'自检演示',followers:'999',works:[{title:'本机固定样稿'}]}
    : {url:page.url,loggedIn:true};
  const sync=async()=> (await api('syncnow',{})).accounts.toutiao;
  pages.splice(0,pages.length,demo);
  assert.equal((await sync()).demo,true);
  pages[0]=tab('toutiao');
  const real=await sync();
  assert.equal(real.demo,false);
  assert.equal(real.followers,'');
  assert.equal(real.account,'');
  assert.deepEqual(real.works,[]);
  pages[0]=demo;
  assert.deepEqual(await sync(),real);
  pages.length=0;
  assert.deepEqual((await api('demo/cleanup',{})).accounts.toutiao,real);
});

test('微信超时页让同会话旧昵称失效，重新扫码后只同步新会话，不把旧统计带过去',async t=>{
  const {api,pages,editor} = await start(t);
  const home=token=>({id:'home'+token,url:'https://mp.weixin.qq.com/cgi-bin/home?token='+token});
  const stale={id:'expired',url:'https://mp.weixin.qq.com/cgi-bin/appmsg?action=edit&token=101'};
  pages.splice(0,pages.length,home(101));
  const sync=async()=> (await api('syncnow',{})).accounts.wechat;
  editor.scrape=page=>{
    if(page===stale) return vm.runInNewContext(PF.scrapeExpr(PF.pBy('wechat')),{
      document:{body:{innerText:'登录超时， 请重新登录\n关于腾讯 服务协议'},querySelector:()=>null},
      location:new URL(page.url),URL
    });
    return {url:page.url,loggedIn:true,account:page.id==='home101'?'过期账号':'新账号',
      followers:page.id==='home101'?'888':''};
  };
  assert.equal((await sync()).account,'过期账号');
  pages.push(stale);
  const expired=await sync();
  assert.equal(expired.loginExpired,true);
  assert.equal(expired.loggedIn,false);
  assert.equal(expired.account,'');
  assert.equal((await api('accounts/check',{})).states.wechat.status,'not_logged_in');
  editor.newTab=url=>{assert.equal(url,'https://mp.weixin.qq.com/');return 'login';};
  assert.equal((await api('open?platform=wechat')).opened,'https://mp.weixin.qq.com/');
  pages.pop();
  assert.equal((await sync()).loginExpired,true);
  pages.push(home(202));
  const current=await sync();
  assert.equal(current.loggedIn,true);
  assert.equal(current.account,'新账号');
  assert.equal(current.followers,'');
  assert.ok(!current.loginExpired && !current.url);
  pages.unshift(stale);
  assert.equal((await sync()).account,'新账号');
});

test('混合标签时正式稿件只使用平台页，自动打开后也拒绝导航到模拟页',async t=>{
  const {api,pages,base,editor,calls,actions}=await start(t);
  const demo={id:'demo',url:base+'/__demo?platform=toutiao'};
  pages.unshift(demo);
  const result=await api('tasks',{tasks:[sample()]});
  assert.equal(result.tasks[0].status,'draft_saved');
  pages.splice(0,pages.length);
  editor.newTab=()=>{pages.push(demo);return demo.id;};
  const second=await api('tasks',{tasks:[sample('b')],autoOpen:true});
  assert.equal(second.tasks[0].status,'pending');
  assert.equal(actions().filter(a=>a==='save').length,1);
  assert.ok(calls.every(c=>c.page==='tab-toutiao'));
});

test('仅填入也按原任务定位，关页、换稿、原址重载均不猜另一页',async t=>{
  const {api,pages,tab,editor,calls}=await start(t);
  const fill=id=>api('tasks',{tasks:[{...sample(id),delivery:'fill'}]});
  await fill('a');
  pages.unshift(tab('toutiao','other'));
  await fill('b');
  await api('task-focus',{id:'a'});
  await api('task-focus',{id:'b'});
  editor.fingerprint=['换稿',[],1234];
  await api('task-focus',{id:'a'},409);
  editor.fingerprint=['测试正文',[],5678];
  await api('task-focus',{id:'a'},409);
  pages.splice(1,1);
  editor.fingerprint=['测试正文',[],1234];
  await api('task-focus',{id:'a'},409);
  assert.deepEqual(calls.filter(c=>c.action==='activate').map(c=>c.page),['tab-toutiao','other']);
});

test('目标页已有内容时不覆盖，不会因后台同步而重新填入草稿', async t => {
  const { api, disk, editor, actions } = await start(t);
  editor.empty = false;
  await api('tasks', { tasks:[sample()] });
  assert.equal(disk()[0].status, 'pending');
  assert.ok(disk()[0].note);
  editor.empty = true;
  await api('syncnow', {});
  assert.ok(!actions().includes('fill'));
  assert.ok(!actions().includes('save'));
});

test('编辑器已写入但随后回读正文不一致时，不点击存草稿，保留人工核对状态', async t => {
  const { api, disk, actions, editor } = await start(t);
  editor.readback = { verified:false, reason:'同名稿件正文已变化' };
  await api('tasks', { tasks:[sample()] });
  assert.equal(disk()[0].status, 'draft_unknown');
  assert.ok(disk()[0].note);
  assert.ok(!actions().includes('save'));
  const {tasksRevision} = await api('tasks');
  await api('tasks', { retryId:'a', tasksRevision }, 409);
  const marked = await api('task-status', { id:'a', status:'done', tasksRevision });
  const restored = await api('task-status', { id:'a', status:'undo', tasksRevision:marked.tasksRevision });
  assert.equal(disk()[0].status, 'draft_unknown');
  assert.equal((await api('fill-pending', { tasksRevision:restored.tasksRevision })).attempted, 0);
});

for (const [name, response] of [
  ['保存草稿需要扫码', { save:{ state:'manual', reason:'需要扫码验证' } }],
  ['请求后连接中断', { disconnect:true }],
  ['平台明确保存失败', { check:{ state:'failed', reason:'草稿保存失败' } }],
  ['没有新的保存回执', { check:{ state:'waiting', reason:'仍未收到回执' } }]
]) {
  test(name + '，只尝试保存一次，禁止重复填入及单项或批量发布', async t => {
    const { api, disk, editor, actions } = await start(t);
    Object.assign(editor, response);
    await api('tasks', { tasks:[sample()] });
    assert.equal(disk()[0].status, 'draft_unknown');
    assert.ok(disk()[0].note);
    assert.equal(disk()[0].publishedAt, undefined);
    await api('publish', { id:'a', confirm:true }, 409);
    const batch = await api('publish/batch', { ids:['a'], confirm:true });
    assert.equal(batch.results[0].ok, false);
    await api('syncnow', {});
    await api('tasks', { retryId:'a', tasksRevision:(await api('tasks')).tasksRevision }, 409);
    assert.equal(actions().filter(a => a === 'fill').length, 1);
    assert.equal(actions().filter(a => a === 'save').length, 1);
  });
}

test('重启或还原备份后的历史进度提示改为已中断，保留状态并阻止自动重推', async t => {
  const tasks = [
    { ...sample(), status:'draft_unknown', updatedAt:1234, note:'正在写入平台，保存结果待核对，请勿重复推送' },
    { ...sample('b','baijiahao'), status:'pending', note:'任务已接收，如中断请先核对平台再手动重试' },
    { ...sample('c'), status:'draft_unknown', note:'请检查封面' }
  ];
  const { api, actions, disk } = await start(t, { tasks });
  const loaded = (await api('tasks')).tasks;
  assert.match(loaded[0].note, /已中断.*勿重复推送/);
  assert.match(loaded[1].note, /已中断.*手动重试/);
  assert.deepEqual(loaded.map((t,i) => i<2 ? {...t,note:tasks[i].note} : t), tasks);
  const { store, revision, tasksRevision } = await api('store');
  assert.deepEqual(store.tasks, loaded);
  assert.deepEqual(disk(), tasks);
  await api('syncnow', {});
  await api('tasks', { retryId:'a', tasksRevision:(await api('tasks')).tasksRevision }, 409);
  await api('backup/import', { docs:[], tasks, revision },409);
  const restored = await api('backup/import', { docs:[], tasks, revision, tasksRevision });
  assert.deepEqual(restored.store.tasks, loaded);
  await api('syncnow', {});
  assert.deepEqual(disk(), loaded);
  assert.equal(actions().includes('fill'), false);
});

test('草稿保存中保持编辑器锁，完成后可切回原标签；原标签关闭时不会跳到同平台另一稿件', async t => {
  const { api, disk, editor, pages, tab, calls } = await start(t);
  editor.pause = true;
  const { jobId } = await api('tasks/start', { tasks:[sample()] });
  assert.equal(disk()[0].status, 'draft_unknown');
  assert.match((await api('tasks')).tasks[0].note, /^正在写入平台/);
  assert.equal((await api('status')).busy, true);
  await api('tasks', { tasks:[sample('b')] }, 409);
  await api('task-status', { id:'a', status:'done', tasksRevision:(await api('tasks')).tasksRevision }, 409);
  editor.resume();
  assert.equal((await api('push-progress?jobId=' + jobId)).job.status, 'done');
  pages.unshift(tab('toutiao','other'));
  const initialCalls = calls.length;
  assert.equal((await api('task-focus', { id:'a' })).ok, true);
  const index = pages.findIndex(p => p.id === 'tab-toutiao');
  const opened = [];
  editor.newTab = url => { opened.push(url); pages.push({ id:'draft-list', url }); return 'draft-list'; };
  pages[index].url += '?article=other';
  assert.equal((await api('task-focus', { id:'a' })).draftList, true);
  pages[index].url = tab('baijiahao').url;
  assert.equal((await api('task-focus', { id:'a' })).draftList, true);
  pages.splice(index, 1);
  assert.equal((await api('task-focus', { id:'a' })).draftList, true);
  assert.deepEqual(opened, ['https://mp.toutiao.com/profile_v4/manage/draft']);
  assert.deepEqual(calls.slice(initialCalls).filter(c => c.action === 'activate').map(c => c.page), ['tab-toutiao','draft-list','draft-list']);
});

test('同一网址的编辑器已更换文章，原稿定位退回该平台列表',async t=>{
  const {api,editor,pages,calls,disk}=await start(t);
  pages[0].url='https://mp.toutiao.com/profile_v4/graphic/publish';
  editor.fingerprint=['测试正文',['https://example.invalid/one']];
  await api('tasks',{tasks:[sample()]});
  assert.equal(disk()[0].status,'draft_saved');
  assert.equal((await api('task-focus',{id:'a'})).draftList,undefined);
  const opened=[], n=calls.length;
  editor.newTab=url=>{opened.push(url);return 'list';};
  for (const proof of [['不同正文',editor.fingerprint[1]],['测试正文',['https://example.invalid/two']],null]) {
    editor.fingerprint=proof;
    assert.equal((await api('task-focus',{id:'a'})).draftList,true);
  }
  assert.deepEqual(opened,Array(3).fill('https://mp.toutiao.com/profile_v4/manage/draft'));
  assert.ok(!calls.slice(n).some(c=>['activate','save','fill'].includes(c.action)));
  assert.ok(!JSON.stringify(disk()).includes('mp.toutiao.com'));
});

test('重启后仅打开原平台受支持的草稿列表，公众号无会话或多账号时拒绝猜测',async t=>{
  const tasks = ['wechat','xiaoheihe','baijiahao','bilibili'].map(key=>({
    ...sample(key,key),status:key==='xiaoheihe'?'done':'draft_unknown'
  }));
  const {api,pages,editor,actions,disk}=await start(t,{tasks});
  const opened=[];
  editor.newTab=url=>{opened.push(url);return 'list';};
  await api('task-focus',{id:'bilibili'},409);
  await api('task-focus',{id:'wechat'},409);
  pages.push({id:'wx1',url:'https://mp.weixin.qq.com/cgi-bin/home?token=111'},
    {id:'wx2',url:'https://mp.weixin.qq.com/cgi-bin/home?token=222'});
  await api('task-focus',{id:'wechat'},409);
  assert.deepEqual(opened,[]);
  pages.pop();
  const wx=await api('task-focus',{id:'wechat'});
  assert.equal(wx.draftList,true);
  assert.ok(!JSON.stringify(wx).includes('111'));
  assert.equal((await api('task-focus',{id:'xiaoheihe'})).draftList,true);
  assert.equal((await api('task-focus',{id:'baijiahao'})).management,true);
  assert.deepEqual(opened,[
    'https://mp.weixin.qq.com/cgi-bin/appmsg?begin=0&count=10&type=77&action=list_card&token=111&lang=zh_CN',
    'https://creator.xiaoheihe.cn/creator/drafts',
    'https://baijiahao.baidu.com/builder/rc/content'
  ]);
  assert.deepEqual(actions(),[]);
  assert.deepEqual(disk(),tasks);
});

test('收到保存提示后原稿被平台或人工改动，二次回读应降级为待核对', async t => {
  const { api, actions, editor, disk } = await start(t);
  editor.readbacks = [{ verified:true }, { verified:false, reason:'正文被修改' }];
  const r = await api('tasks', { tasks:[sample()] });
  assert.ok(actions().lastIndexOf('readback') > actions().indexOf('check'));
  assert.equal(disk()[0].status, 'draft_unknown');
  assert.equal(disk()[0].draftSavedAt, undefined);
  assert.equal(r.results.a.ok, false);
  assert.ok(disk()[0].note);
  assert.equal(actions().filter(a => a === 'save').length, 1);
});

for (const delivery of ['draft', 'fill']) {
  test('同一标签被后续任务复用，旧稿不能激活新稿 ' + delivery, async t => {
    const { api, disk, calls, editor } = await start(t);
    await api('tasks', { tasks:[sample()] });
    assert.equal(disk()[0].status, 'draft_saved');
    await api('tasks', { tasks:[{ ...sample('b'), delivery }] });
    assert.equal(disk()[0].status, delivery === 'draft' ? 'draft_saved' : 'filled');
    const opened = [];
    const initialCalls = calls.length;
    editor.newTab = url => { opened.push(url); return 'draft-list'; };
    assert.equal((await api('task-focus', { id:'a' })).draftList, true);
    assert.deepEqual(opened, ['https://mp.toutiao.com/profile_v4/manage/draft']);
    assert.ok(!calls.slice(initialCalls).some(c => c.action === 'activate'));
    if (delivery === 'draft') assert.equal((await api('task-focus', { id:'b' })).ok, true);
  });
}

test('即使旧记录显示已填入，任务或平台指定草稿时也不能触发发布', async t => {
  const old = { ...sample('old'), status:'filled', delivery:'fill' };
  const { api } = await start(t, { tasks:[{ ...sample(), status:'filled' }, old] });
  await api('publish', { id:'a', confirm:true }, 409);
  const { revision } = await api('store');
  await api('store', { revision, settings:{ deliveryModes:{ toutiao:'draft' } } });
  await api('publish', { id:'old', confirm:true }, 409);
  const r = await api('publish/batch', { ids:['a','old'], confirm:true });
  assert.deepEqual(r.results.map(x => x.ok), [false,false]);
});

test('旧备份中的待处理草稿即使没有失败备注也禁止后台重填', async t => {
  const initial = { ...sample(), createdAt:Date.now(), status:'pending', note:'' };
  const { api, disk, actions } = await start(t, { tasks:[initial] });
  await api('syncnow', {});
  assert.deepEqual(actions(), []);
  assert.equal(disk()[0].status, 'pending');
});

function pendingFill() {
  return { ...sample(), delivery:'fill', createdAt:Date.now(), status:'pending', note:'' };
}

test('恢复备份中无备注的待补填任务，台账保留但即使有空编辑器也不自动写入',async t=>{
  const { api,disk,actions }=await start(t);
  const {revision,tasksRevision}=await api('store');
  const restored=await api('backup/import',{docs:[],tasks:[pendingFill()],revision,tasksRevision});
  assert.match(restored.store.tasks[0].note,/来自备份/);
  await api('syncnow',{});
  assert.deepEqual(actions(),[]);
  assert.deepEqual(disk(),restored.store.tasks);
});

test('后台补填和批量补填都保留旧稿，后台遇阻后不循环，显式仅填入仍可操作', async t => {
  const { api, disk, actions, editor } = await start(t, { tasks:[pendingFill()] });
  editor.empty = false;
  await api('syncnow', {});
  assert.deepEqual(actions(), ['guard']);
  assert.match(disk()[0].note, /原稿未清空/);
  const batch = await api('fill-pending', { tasksRevision:(await api('tasks')).tasksRevision });
  assert.equal(batch.attempted, 1);
  assert.equal(batch.filled, 0);
  editor.empty = true;
  await api('syncnow', {});
  assert.deepEqual(actions(), ['guard','guard']);
  editor.empty = false;
  const explicit = await api('tasks', { retryId:'a',tasksRevision:batch.tasksRevision });
  assert.equal(explicit.tasks[0].status,'filled');
  assert.equal(editor.fillOrigin,undefined);
  assert.deepEqual(actions(), ['guard','guard','fill']);
});

test('准备配图期间恢复了旧稿，补填写入前再检查且不重试', async t => {
  const task = { ...pendingFill(), bodyHtml:'<p>测试正文</p><img src="/api/media/demo.jpg">' };
  const { api, disk, editor, data, actions } = await start(t, { tasks:[task] });
  fs.mkdirSync(path.join(data,'media'),{recursive:true});
  fs.writeFileSync(path.join(data,'media','demo.jpg'), Buffer.from([255,216,255,217]));
  editor.onMedia = () => { editor.empty = false; };
  await api('syncnow', {});
  assert.match(disk()[0].note,/原稿未清空/);
  assert.equal(disk()[0].status,'pending');
  await api('syncnow', {});
  assert.deepEqual(actions(), ['guard','guard','media','guard']);
});

for (const background of [true,false]) {
  test((background ? '后台' : '批量') + '仅向空白编辑页补填，先持久化防重标记，保留封面且不点击存稿',async t=>{
    const task = { ...pendingFill(),coverFile:'keep.png' };
    const { api, disk, editor, actions, calls } = await start(t,{tasks:[task],settings:{autoFill:background}});
    if (background) await api('syncnow',{});
    else {
      const {tasksRevision} = await api('tasks');
      const batch = await api('fill-pending',{tasksRevision});
      assert.equal(batch.filled,1);
      assert.equal(batch.attempted,1);
      assert.notEqual(batch.tasksRevision,tasksRevision);
    }
    assert.equal(disk()[0].status,'filled');
    assert.match(disk()[0].note,/未操作封面/);
    assert.equal(editor.fillOrigin,1234);
    assert.deepEqual(actions(),['guard','guard','guard','fill']);
    assert.match(calls.at(-1).note,/任务已接收/);
  });
}

test('草稿模式编辑器填入不完整时不再尝试存草稿，避免生成半篇稿件', async t => {
  const { api, actions, editor, disk } = await start(t);
  editor.fillFailure = true;
  await api('tasks', { tasks:[sample()] });
  assert.equal(disk()[0].status, 'draft_unknown');
  assert.equal(actions().filter(a => a === 'fill').length, 1);
  assert.ok(!actions().includes('save'));
});

test('动态平台不接受文章草稿任务，拒绝请求时不修改台账', async t => {
  const { api, disk, calls } = await start(t);
  await api('tasks', { tasks:[sample('x','weibo')] }, 400);
  assert.deepEqual(disk(), []);
  assert.deepEqual(calls, []);
});

test('新建页自动恢复已有稿件时保留旧稿，后续平台仍能继续',async t=>{
  const { api, disk, editor, pages, actions }=await start(t);
  pages.unshift({id:'old-yidian',url:'https://mp.yidianzixun.com/#/Writing/articleEditor'});
  editor.newTab = url => {pages.unshift({id:'new-yidian',url});return 'new-yidian';};
  let reads=0;
  editor.probe = pg => {
    if(!pg.id.endsWith('yidian'))return {empty:true};
    if(pg.id==='new-yidian' && !reads++)return {empty:true};
    return {empty:false,reason:'平台正文已有内容或状态不明，已停止以免覆盖原稿'};
  };
  await api('tasks',{tasks:[sample('a','yidian'),sample('b','toutiao')],autoOpen:true});
  assert.equal(reads,2);
  assert.equal(disk()[0].status,'pending');
  assert.match(disk()[0].note,/恢复了旧稿/);
  assert.equal(disk()[1].status,'draft_saved');
  assert.equal(actions().filter(x=>x==='fill').length,1);
});

test('原标签在聚焦前恢复旧稿时，上传图片和写入前即停止',async t=>{
  const {api,editor,actions,disk}=await start(t);
  let n=0;
  editor.probe=()=>({empty:!n++,reason:'平台正文已有内容'});
  await api('tasks',{tasks:[sample()]});
  assert.deepEqual(actions(),['guard','guard']);
  assert.equal(disk()[0].status,'pending');
});

test('封面缺失时保留草稿回执，突出待核对项，不触发重推', async t => {
  const { api, editor, disk, actions } = await start(t);
  for (const layoutWarning of ['', '加粗保留 2/3']) {
    editor.readbacks = [{verified:true}, {verified:true}, {verified:true,layoutWarning}];
    const task = {...sample(layoutWarning ? 'c' : 'b'),coverFile:'missing.png'};
    await api('tasks', {tasks:[task]});
    const result = disk()[0];
    assert.equal(result.status, 'draft_saved');
    assert.match(result.note,layoutWarning ? /^排版和封面待核对，加粗保留 2\/3/ : /^封面待核对/);
    assert.match(result.note,/封面文件已缺失/);
    await api('tasks',{retryId:task.id,tasksRevision:(await api('tasks')).tasksRevision},409);
  }
  assert.equal(actions().filter(a=>a==='save').length,2);
});

test('百家号只在尚未点击且缓存空闲后继续，等待期间改稿就停止', async t => {
  const { api, editor, disk } = await start(t);
  let clicks=0, busy=true, waiting=false;
  editor.onSave=()=>{
    if (busy) return {state:'waiting',clicked:false,awaitingIdle:true};
    clicks++;
    return {state:'waiting',clicked:true};
  };
  editor.onCheck=()=>{
    if (busy) { busy=false; return {state:'waiting',clicked:false}; }
    if (!waiting) { waiting=true; return {state:'waiting',clicked:true}; }
    return {state:'saved',clicked:true};
  };
  await api('tasks',{tasks:[sample('b','baijiahao')]});
  assert.equal(disk()[0].status,'draft_saved');
  assert.equal(clicks,1);
  busy=true;
  editor.readbacks=[{verified:true},{verified:false}];
  await api('tasks',{tasks:[sample('c','baijiahao')]});
  assert.equal(disk()[0].status,'draft_unknown');
  assert.equal(clicks,1);
});

test('草稿需有平台回执才标记保存，同时保留最终排版提示', async t => {
  const { api, editor, disk, actions } = await start(t);
  editor.readbacks = [{ verified:true }, { verified:true, layoutWarning:'加粗保留 2/3' }];
  await api('tasks', { tasks:[sample()] });
  assert.equal(disk()[0].status, 'draft_saved');
  assert.match(disk()[0].note, /^排版待核对，加粗保留 2\/3/);
  assert.equal(actions().filter(a => a === 'save').length, 1);
  await api('publish', { id:'a', confirm:true }, 409);
});

test('知乎慢回执仅发一次保存动作，未分配编号不能确认标题',async t=>{
  const {api,disk,editor,pages,tab,actions}=await start(t);
  pages.push(tab('zhihu'));
  let polls=0;
  editor.onCheck=()=>++polls===24 ? {state:'saved'} : {state:'waiting'};
  await api('tasks',{tasks:[sample('a','zhihu')]});
  assert.equal(disk()[0].status,'draft_unknown');
  assert.match(disk()[0].note,/未核实云端标题/);
  assert.equal(actions().filter(x=>x==='save').length,1);
  assert.equal(polls,24);
});
test('知乎没有回执且原标签关闭时只去文章草稿列表，不写入或重推',async t=>{
  const {api,disk,editor,pages,tab,actions}=await start(t);
  pages.push(tab('zhihu'));
  editor.check={state:'waiting'};
  await api('tasks',{tasks:[sample('a','zhihu')]});
  assert.equal(disk()[0].status,'draft_unknown');
  assert.match(disk()[0].note,/「文章」列表/);
  pages.pop();
  const opened=[];
  editor.newTab=url=>{opened.push(url);return 'list'};
  assert.equal((await api('task-focus',{id:'a'})).draftList,true);
  assert.deepEqual(opened,['https://www.zhihu.com/creator/manage/creation/draft?type=article']);
  assert.equal(actions().filter(x=>x==='fill').length,1);
  assert.equal(actions().filter(x=>x==='save').length,1);
  assert.equal(disk()[0].status,'draft_unknown');
});

test('推送只同步本批台账，手工修改或过期版本退回完整快照，旧客户端兼容',async t=>{
  const history=Array.from({length:104},(_,i)=>({...sample('past'+i),status:'draft_saved',body:'文'.repeat(24000)}));
  const {api,disk}=await start(t,{tasks:history});
  const before=await api('status');
  const first=await api('tasks/start',{tasks:[sample()],tasksRevision:before.tasksRevision,incrementalTasks:true});
  assert.equal(first.since,before.tasksRevision);
  assert.equal(first.tasks,undefined);
  assert.deepEqual(first.changedTasks.map(t=>t.id),['a']);
  const endpoint='push-progress?jobId='+first.jobId;
  const delta=await api(endpoint+'&since='+first.tasksRevision);
  assert.equal(delta.job.status,'done');
  assert.ok(delta.job.items[0].finishedAt>=delta.job.items[0].startedAt);
  assert.ok(delta.job.items[0].stepAt<=delta.job.items[0].finishedAt);
  assert.ok(delta.job.items[0].lastStep);
  assert.ok(delta.serverTime>=delta.job.finishedAt);
  assert.ok(Buffer.byteLength(JSON.stringify(delta))<4000);
  assert.deepEqual(delta.changedTasks.concat(history),disk());
  const copy=await api('tasks?since='+before.tasksRevision);
  assert.deepEqual(copy.changedTasks,delta.changedTasks);
  assert.deepEqual((await api('tasks?since='+copy.tasksRevision)).changedTasks,[]);
  assert.equal((await api(endpoint+'&summary=1')).tasks,undefined);
  assert.deepEqual((await api(endpoint)).tasks,disk());
  await api('task-status',{id:'past0',status:'done',tasksRevision:copy.tasksRevision});
  const refresh=await api(endpoint+'&since='+copy.tasksRevision);
  assert.equal(refresh.changedTasks,undefined);
  assert.deepEqual(refresh.tasks,disk());
});

test('配图准备可跳过当前站，等待在途传输结束后继续，禁止错站、重复、迟到的操作',async t=>{
  const {api,disk,editor,data,actions}=await start(t);
  fs.mkdirSync(path.join(data,'media'),{recursive:true});
  for(const n of [1,2])fs.writeFileSync(path.join(data,'media',n+'.jpg'),Buffer.from([255,216,255,217]));
  const first={...sample(),bodyHtml:'<p>测试正文</p><img src="/api/media/1.jpg"><img src="/api/media/2.jpg">'};
  editor.onMedia=()=>new Promise(resolve=>{editor.resume=resolve;});
  const {jobId}=await api('tasks/start',{tasks:[first,sample('b','baijiahao')]});
  const progress=async()=> (await api('push-progress?jobId='+jobId)).job;
  const [current,next]=(await progress()).items;
  assert.equal(current.canSkip,true);
  assert.match(current.step,/传输配图 0\/2/);
  assert.equal(next.state,'queued');
  await api('tasks/skip',{jobId,id:'b'},409);
  await api('tasks/skip',{jobId:'old',id:'a'},409);
  await api('tasks/skip',{jobId,id:'a'});
  await api('tasks/skip',{jobId,id:'a'},409);
  assert.equal((await progress()).items[0].skipRequested,true);
  assert.equal((await api('status')).busy,true);
  assert.deepEqual(actions('baijiahao'),[]);
  editor.resume();
  const final=await progress();
  assert.deepEqual(final.items.map(x=>x.state),['skipped','done']);
  assert.equal(final.okCount,1);
  assert.equal(actions('toutiao').filter(a=>a==='media').length,1);
  assert.ok(!actions('toutiao').some(a=>['fill','save'].includes(a)));
  assert.equal(actions('baijiahao').filter(a=>a==='save').length,1);
  assert.deepEqual(disk().map(t=>t.status),['pending','draft_saved']);
  assert.match(disk()[0].note,/已按要求跳过本站/);
  await api('tasks/skip',{jobId,id:'a'},409);
  await api('syncnow',{});
  assert.equal(actions('toutiao').includes('fill'),false);
});

test('已写入后拒绝跳过，存稿超时保持未确认并保留最后进度，不再次点击',async t=>{
  const {api,editor,actions,disk}=await start(t);
  editor.pause=true;
  const {jobId}=await api('tasks/start',{tasks:[sample(),sample('b','baijiahao')]});
  await api('tasks/skip',{jobId,id:'a'},409);
  editor.pause=false;editor.saveTimeout=true;editor.resume();
  const {job}=await api('push-progress?jobId='+jobId);
  assert.equal(job.items[0].outcome,'draft_unknown');
  assert.match(job.items[0].detail,/远程浏览器响应超时.*核对/);
  assert.match(job.items[0].lastStep,/保存状态/);
  assert.equal(actions('toutiao').filter(a=>a==='save').length,1);
  await api('tasks/start',{retryId:'a',tasksRevision:(await api('status')).tasksRevision},409);
  assert.equal(disk()[0].status,'draft_unknown');
});

test('配图传输出现超时立即停止本站，标明序号并继续下一站',async t=>{
  const {api,editor,data,actions}=await start(t);
  fs.mkdirSync(path.join(data,'media'),{recursive:true});
  for(const n of [1,2])fs.writeFileSync(path.join(data,'media',n+'.jpg'),Buffer.from([255,216,255,217]));
  editor.onMedia=()=>{throw Error('CDP 命令超时: Runtime.evaluate');};
  const first={...sample(),bodyHtml:'<img src="/api/media/1.jpg"><img src="/api/media/2.jpg">'};
  const {jobId}=await api('tasks/start',{tasks:[first,sample('b','baijiahao')]});
  const {job}=await api('push-progress?jobId='+jobId);
  assert.deepEqual(job.items.map(x=>x.outcome),['pending','draft_saved']);
  assert.match(job.items[0].detail,/第 1\/2 张配图.*超时.*未写入/);
  assert.equal(actions('toutiao').filter(a=>a==='media').length,1);
  assert.equal(actions('toutiao').includes('fill'),false);
});
