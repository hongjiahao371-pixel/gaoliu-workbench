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
  fs.writeFileSync(store, JSON.stringify({ docs:[], tasks, settings:{ allowPublish:true, ...settings } }));
  fs.writeFileSync(path.join(data, 'rules.json'), JSON.stringify({ toutiao:{ publish:['#publish'] } }));
  const server = http.createServer();
  const calls = [], unexpected = [];
  const editor = {
    empty:true, readback:{ verified:true }, save:{ state:'waiting', clicked:true },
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
  const tab = (key, id = 'tab-' + key) => ({ id, url:base + '/__demo?platform=' + key });
  const pages = [tab('toutiao'), tab('baijiahao'), tab('bilibili')];
  const record = (page, action) => {
    const platform = PF.matchPlatform(page.url)?.key;
    calls.push({ action, page:page.id, status:disk().find(t => t.platform === platform)?.status });
  };
  class CDP {
    async reachable() { return true; }
    async pages() { return pages; }
    async findPage(test) { return pages.find(test) || null; }
    async activate(id) { record(pages.find(p => p.id === id), 'activate'); return true; }
    async openTab(url) { if (editor.newTab) return editor.newTab(url); unexpected.push('openTab'); }
    async evaluate(page, expr) {
      if (expr === 'scrape') return null;
      if (expr === 'fields') return {};
      record(page, expr);
      switch (expr) {
        case 'guard': return editor.probe?.(page) || { empty:editor.empty, reason:editor.empty ? '' : '原稿未清空' };
        case 'baseline': return { state:'ready', clicked:false, id:'session-' + page.id };
        case 'dispose': return null;
        case 'fill':
          if (editor.fillFailure) return { bodyWritten:false, titleWritten:false, reason:'正文未核对' };
          return { titleWritten:true, bodyWritten:true, filled:2, detail:['已填入编辑器'] };
        case 'readback': return editor.readbacks?.shift() || editor.readback;
        case 'save':
          if (editor.pause) await new Promise(resolve => { editor.resume = resolve; });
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
    './cdp':{ CDP },
    './draft_guard':{ guardExpr:() => 'guard' },
    './drafts':{ draftExpr:(key, phase, base) => {
      if (phase !== 'baseline' && base?.id !== 'session-tab-' + key) unexpected.push('草稿会话错配 ' + phase);
      return phase;
    } },
    './platform':{ ...PF, scrapeExpr:() => 'scrape', editorCheckExpr:() => 'fields',
      fillExpr:() => 'fill', readbackExpr:() => 'readback' },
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
  return { api, disk, editor, calls, actions, pages, tab };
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
  await api('tasks', { retryId:'a' }, 409);
  await api('task-status', { id:'a', status:'done' });
  assert.equal(disk()[0].status, 'done');
  await api('task-status', { id:'a', status:'undo' });
  assert.equal(disk()[0].status, 'draft_saved');
});

test('平台已自动存好时无需再点击草稿按钮，台账保留手动发布状态', async t => {
  const { api, disk, editor } = await start(t);
  editor.save = { state:'saved', clicked:false, reason:'平台已自动保存' };
  await api('tasks', { tasks:[sample()] });
  assert.equal(disk()[0].status, 'draft_saved');
  await api('publish', { id:'a', confirm:true }, 409);
  assert.equal((await api('publish/batch', { ids:['a'], confirm:true })).results[0].ok, false);
  assert.equal(disk()[0].status, 'draft_saved');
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
  await api('tasks', { retryId:'a' }, 409);
  await api('task-status', { id:'a', status:'done' });
  await api('task-status', { id:'a', status:'undo' });
  assert.equal(disk()[0].status, 'draft_unknown');
  assert.equal((await api('fill-pending', {})).attempted, 0);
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
    await api('tasks', { retryId:'a' }, 409);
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
  const { store, revision } = await api('store');
  assert.deepEqual(store.tasks, loaded);
  assert.deepEqual(disk(), tasks);
  await api('syncnow', {});
  await api('tasks', { retryId:'a' }, 409);
  const restored = await api('backup/import', { docs:[], tasks, revision });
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
  await api('task-status', { id:'a', status:'done' }, 409);
  editor.resume();
  assert.equal((await api('push-progress?jobId=' + jobId)).job.status, 'done');
  pages.unshift(tab('toutiao','other'));
  assert.equal((await api('task-focus', { id:'a' })).ok, true);
  const index = pages.findIndex(p => p.id === 'tab-toutiao');
  pages[index].url = tab('baijiahao').url;
  await api('task-focus', { id:'a' }, 409);
  pages.splice(index, 1);
  await api('task-focus', { id:'a' }, 409);
  assert.deepEqual(calls.filter(c => c.action === 'activate').map(c => c.page), ['tab-toutiao']);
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
    const { api, disk, calls } = await start(t);
    await api('tasks', { tasks:[sample()] });
    assert.equal(disk()[0].status, 'draft_saved');
    await api('tasks', { tasks:[{ ...sample('b'), delivery }] });
    assert.equal(disk()[0].status, delivery === 'draft' ? 'draft_saved' : 'filled');
    await api('task-focus', { id:'a' }, 409);
    assert.ok(!calls.some(c => c.action === 'activate'));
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
  await api('tasks',{tasks:[sample('a','yidian'),sample('b','toutiao')]});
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
    editor.readbacks = [{verified:true}, {verified:true,layoutWarning}];
    const task = {...sample(layoutWarning ? 'c' : 'b'),coverFile:'missing.png'};
    await api('tasks', {tasks:[task]});
    const result = disk()[0];
    assert.equal(result.status, 'draft_saved');
    assert.match(result.note,layoutWarning ? /^排版和封面待核对，加粗保留 2\/3/ : /^封面待核对/);
    assert.match(result.note,/封面文件已缺失/);
    await api('tasks',{retryId:task.id},409);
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

test('知乎慢回执只查一次保存动作，不凭编辑地址判定成功',async t=>{
  const {api,disk,editor,pages,tab,actions}=await start(t);
  pages.push(tab('zhihu'));
  let polls=0;
  editor.onCheck=()=>++polls===24 ? {state:'saved'} : {state:'waiting'};
  await api('tasks',{tasks:[sample('a','zhihu')]});
  assert.equal(disk()[0].status,'draft_saved');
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
