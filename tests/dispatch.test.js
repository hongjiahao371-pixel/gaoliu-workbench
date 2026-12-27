'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { once } = require('node:events');
const PF = require('../platform');

const sample = (id = 'a') => ({ id, platform:'toutiao', title:'回归用例', body:'临时模拟正文', createdAt:Date.now() });

// 真 HTTP 请求、临时文件和实际 API 处理程序。模拟 CDP 和发布按钮，不启动浏览器、不访问创作平台。
async function start(t, settings = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gl-dispatch-'));
  const data = path.join(root, 'data');
  fs.mkdirSync(data);
  for (const file of fs.readdirSync(path.join(__dirname, '..'))) {
    if (file.endsWith('.js')) fs.copyFileSync(path.join(__dirname, '..', file), path.join(root, file));
  }
  const store = path.join(data, 'store.json');
  const disk = () => JSON.parse(fs.readFileSync(store, 'utf8'));
  fs.writeFileSync(store, JSON.stringify({ docs:[], tasks:[], settings:{ allowPublish:true, ...settings } }));
  fs.writeFileSync(path.join(data, 'rules.json'), JSON.stringify({ toutiao:{ publish:['#demo-only'] } }));
  const server = http.createServer();
  const editor = { title:sample().title, readback:{verified:true}, writes:0, clicks:0, statusAtClick:[], before:'', after:'' };
  t.after(() => {
    editor.resume?.();
    server.closeAllConnections();
    server.close();
    fs.rmSync(root, { recursive:true, force:true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port, base = 'http://127.0.0.1:' + port;
  const page = { id:'isolated', url:PF.pBy('toutiao').url };
  class CDP {
    async reachable() { return true; }
    async pages() { return [page]; }
    async setFileInputFiles() {
      editor.preview = editor.nextPreview;
      return {ok:true};
    }
    async evaluate(pg, expr) {
      if (expr.includes('var CFG=')) return null;
      if (expr.includes('var titleCE=')) return {};
      if (expr.startsWith('(function editorIdentity(')) return [sample().body,[],1234];
      if (expr.includes('function inspectCover(')) {
        const visible=editor.preview?[editor.preview]:[];
        return {doc:1234,path:pg.url,sources:visible,visible};
      }
      if (expr.includes('function openToutiaoCover(')) return {ok:true};
      if (expr.startsWith('(function(didOk)')) return {done:true};
      if (expr.includes('var T=')) {
        if (expr.includes('"checkOnly":true')) return editor.readback;
        editor.writes++;
        if (editor.formatFailure) return { bodyWritten:false, titleWritten:false, reason:editor.formatFailure };
        if (editor.paused) await new Promise(resolve => { editor.resume = resolve; });
        if (editor.fail) throw new Error('模拟编辑器断开');
        return { titleWritten:true, bodyWritten:true, filled:2, detail:['模拟写入'],url:pg.url,identity:[sample().body,[],1234] };
      }
      const document = {
        body:{ innerText:expr === PF.PAGE_BASELINE_EXPR ? editor.before : editor.after },
        querySelectorAll() {
          return editor.title == null ? [] : [{ value:editor.title, getBoundingClientRect:() => ({ width:100, height:30 }) }];
        },
        querySelector(selector) {
          if (selector !== '#demo-only') return null;
          return { getAttribute() {}, scrollIntoView() {}, click() {
            editor.clicks++;
            editor.statusAtClick.push(disk().tasks[0].status);
          }};
        }
      };
      return vm.runInNewContext(expr, { document, location:new URL(page.url), window:{} });
    }
  }
  const app = path.join(root, 'app.js');
  const fromRoot = createRequire(app);
  vm.runInNewContext(fs.readFileSync(app, 'utf8'), {
    __dirname:root, process:{ env:{ HOST:'127.0.0.1', PORT:String(port), NO_BROWSER:'1',GL_TEST_OPEN:'1' }, on() {} },
    console, Buffer, URL, setTimeout(fn) { queueMicrotask(fn); }, clearTimeout() {},
    require(name) {
      if (name === './cdp') return { CDP };
      if (name === 'http') return { createServer(handler) {
        server.on('request', handler);
        return { on() {}, listen() {} };
      }};
      return fromRoot(name);
    }
  });
  async function api(route, payload, status = 200) {
    const r = await fetch(base + '/api/' + route, payload === undefined ? {} : {
      method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(payload)
    });
    const result = await r.json();
    assert.equal(r.status, status, route + ' ' + JSON.stringify(result));
    return result;
  }
  return { api, data, disk, editor, page };
}

test('后台推送与同步推送、重填、清空、导入、变更状态、发布互斥', async t => {
  const { api, editor, disk } = await start(t);
  editor.paused = true;
  const { jobId } = await api('tasks/start', { tasks:[sample()] });
  assert.equal((await api('status')).busy, true);
  const { revision, tasksRevision } = await api('store');
  assert.equal(disk().tasks[0].status, 'pending');
  await Promise.all([
    api('tasks', { tasks:[sample('b')] }, 409), api('tasks/start', { tasks:[sample('c')] }, 409),
    api('fill-pending', { tasksRevision }, 409), api('tasks/clear', { tasksRevision }, 409), api('demo/cleanup', {}, 409),
    api('task-status', { id:'a', status:'done', tasksRevision }, 409), api('backup/import', { revision, docs:[] }, 409),
    api('publish', { id:'a', confirm:true }, 409)
  ]);
  assert.equal(editor.writes, 1);
  assert.equal(disk().tasks.length, 1);
  editor.resume();
  const { job, tasks } = await api('push-progress?jobId=' + jobId);
  assert.equal(job.status, 'done');
  assert.equal(job.okCount, 1);
  assert.equal(tasks[0].status, 'filled');
  assert.equal((await api('status')).busy, false);
  await api('tasks', { tasks:[sample()] }, 409);
  await api('tasks', { tasks:[sample('d'), sample('e')] }, 400);
  assert.equal(editor.writes, 1);
});

test('推送失败不自动重填，手动重试复用编号并重置失败状态，较旧任务不覆盖新稿', async t => {
  const { api, editor, disk } = await start(t);
  editor.fail = true;
  const first = await api('tasks', { tasks:[sample()] });
  assert.equal(first.results.a.ok, false);
  assert.equal(first.tasks[0].status, 'pending');
  assert.match(first.tasks[0].note, /模拟编辑器断开/);
  editor.fail = false;
  await api('syncnow', {});
  assert.equal(editor.writes, 1);
  const retried = await api('tasks', { retryId:'a', tasksRevision:first.tasksRevision });
  assert.equal(retried.tasks.length, 1);
  assert.equal(retried.tasks[0].status, 'filled');
  assert.ok(retried.tasks[0].filledAt);
  editor.fail = true;
  const again = await api('tasks', { retryId:'a', tasksRevision:retried.tasksRevision });
  assert.equal(again.tasks[0].status, 'pending');
  assert.ok(!again.tasks[0].filledAt);
  editor.fail = false;
  const { tasksRevision } = await api('tasks', { tasks:[sample('b')] });
  assert.equal((await api('fill-pending', { tasksRevision })).attempted, 0);
  assert.deepEqual(disk().tasks.map(t => t.status), ['filled','pending']);
  assert.equal(editor.writes, 4);
});

for (const mode of ['指定文件缺失','未显示新预览','已核对后又换图']) {
  test(mode+' 时保留已填入结果，但单篇和整批发布都不能点击',async t=>{
    const {api,editor,data,disk}=await start(t);
    const coverFile='selected.jpg';
    if (mode!=='指定文件缺失') {
      fs.mkdirSync(path.join(data,'covers'),{recursive:true});
      fs.writeFileSync(path.join(data,'covers',coverFile),'sample');
    }
    if (mode==='已核对后又换图') editor.nextPreview='/confirmed.jpg';
    const r=await api('tasks',{tasks:[{...sample(),coverFile,coverVerified:true}]});
    assert.equal(r.tasks[0].status,'filled');
    assert.equal(r.tasks[0].coverVerified,mode==='已核对后又换图');
    editor.preview='/other.jpg';
    const one=await api('publish',{id:'a',confirm:true});
    assert.equal(one.ok,false);
    assert.match(one.error,/封面/);
    const batch=await api('publish/batch',{ids:['a'],confirm:true},409);
    assert.match(batch.error,/封面/);
    assert.equal(disk().tasks[0].status,'filled');
    assert.equal(editor.clicks,0);
  });
}

test('指定封面复核仍一致，才允许继续模拟发布流程',async t=>{
  const {api,editor,data}=await start(t);
  fs.mkdirSync(path.join(data,'covers'),{recursive:true});
  fs.writeFileSync(path.join(data,'covers','selected.jpg'),'sample');
  editor.nextPreview='/confirmed.jpg';
  await api('tasks',{tasks:[{...sample(),coverFile:'selected.jpg'}]});
  const r=await api('publish/batch',{ids:['a'],confirm:true});
  assert.ok(r.results[0].ok);
  assert.equal(editor.clicks,1);
});

test('正式编辑页被换成自检页后，不把模拟页当作待发布稿件',async t=>{
  const {api,page,editor}=await start(t);
  await api('tasks',{tasks:[sample()]});
  page.url='http://127.0.0.1:8790/__demo?platform=toutiao';
  assert.equal((await api('publish',{id:'a',confirm:true})).ok,false);
  assert.equal(editor.clicks,0);
});

test('关闭发布、缺确认、标题空缺或不一致，均不能触发模拟按钮', async t => {
  const { api, editor, disk } = await start(t, { allowPublish:false });
  await api('tasks', { tasks:[sample()] });
  await api('publish', { id:'a', confirm:true }, 403);
  const { revision } = await api('store');
  await api('store', { settings:{ allowPublish:true }, revision });
  await api('publish', { id:'a' }, 400);
  for (editor.title of [null, '', '回归', '回归用例改']) {
    const r = await api('publish', { id:'a', confirm:true });
    assert.equal(r.ok, false);
    assert.match(r.result.reason, /标题/);
    assert.equal(disk().tasks[0].status, 'filled');
  }
  assert.equal(editor.clicks, 0);
});

test('点击前先落盘待核对，待审核不算发布，批量去重且阻止再次发布、重填', async t => {
  const { api, editor, disk } = await start(t);
  await api('tasks', { tasks:[sample()] });
  editor.after = '提交成功，审核中';
  const r = await api('publish/batch', { ids:['a','a'], confirm:true });
  assert.equal(r.results.length, 1);
  assert.deepEqual(editor.statusAtClick, ['publish_unknown']);
  assert.equal(r.results[0].confirmed, false);
  assert.equal(disk().tasks[0].status, 'publish_unknown');
  assert.ok(!disk().tasks[0].publishedAt);
  await api('publish', { id:'a', confirm:true }, 409);
  const { tasksRevision } = await api('tasks');
  await api('tasks', { retryId:'a', tasksRevision }, 409);
  const marked = await api('task-status', { id:'a', status:'done', tasksRevision });
  const restored = await api('task-status', { id:'a', status:'undo', tasksRevision:marked.tasksRevision });
  assert.equal(disk().tasks[0].status, 'publish_unknown');
  assert.equal((await api('fill-pending', { tasksRevision:restored.tasksRevision })).attempted, 0);
  assert.equal(editor.writes + editor.clicks, 2);
});

test('仅明确新增的成功信号可标记已发布，不接受冲突信号、跳转后的旧提示', async t => {
  const { api, editor, disk } = await start(t);
  await api('tasks', { tasks:[sample()] });
  editor.after = '发布成功';
  assert.equal((await api('publish', { id:'a', confirm:true })).result.confirmed, true);
  assert.equal(disk().tasks[0].status, 'published');
  await api('tasks', { retryId:'a', tasksRevision:(await api('tasks')).tasksRevision }, 409);
  await api('publish', { id:'a', confirm:true }, 409);
  await api('tasks', { tasks:[sample('b')] });
  editor.after = '发布成功 发布失败';
  assert.equal((await api('publish', { id:'b', confirm:true })).result.confirmed, false);
  const expr = PF.pageStateExpr('https://example.test/old', { okSeen:['发布成功'], badSeen:[] });
  const document = { body:{ innerText:'发布成功 已发表 已发布 操作成功 发布中' }, querySelector:() => null };
  assert.equal(vm.runInNewContext(expr, { document, location:{ href:'https://example.test/new' }, window:{} }).successText, '');
});

test('缺失或过期的台账版本不能重试、补填、标记或覆盖后续任务', async t => {
  const { api, disk, editor } = await start(t);
  const old = await api('tasks');
  const live = await api('tasks', { tasks:[sample()], tasksRevision:old.tasksRevision });
  assert.ok(live.tasksRevision && live.tasksRevision !== old.tasksRevision);
  for (const tasksRevision of [undefined, old.tasksRevision]) {
    for (const route of ['tasks', 'tasks/start'])
      await api(route, { retryId:'a', tasksRevision }, 409);
    await api('task-status', { id:'a', status:'done', tasksRevision }, 409);
    await api('fill-pending', { tasksRevision }, 409);
    await api('tasks/clear', { tasksRevision }, 409);
  }
  await api('tasks/start', { tasks:[sample('b')], tasksRevision:old.tasksRevision }, 409);
  assert.deepEqual(disk().tasks, live.tasks);
  assert.equal((await api('tasks')).tasksRevision, live.tasksRevision);
  assert.equal(editor.writes, 1);
  assert.equal(editor.clicks, 0);
});

test('过期台账不能清空，正常清空前留存可恢复快照', async t => {
  const { api, disk, data } = await start(t);
  const old = await api('tasks');
  await api('tasks', { tasks:[sample()] });
  await api('tasks/clear', { tasksRevision:old.tasksRevision }, 409);
  assert.equal(disk().tasks.length, 1);
  const current = await api('tasks');
  const cleared = await api('tasks/clear', { tasksRevision:current.tasksRevision });
  assert.deepEqual(cleared.tasks, []);
  assert.ok(cleared.tasksRevision && cleared.tasksRevision !== current.tasksRevision);
  assert.equal((await api('tasks')).tasksRevision,cleared.tasksRevision);
  assert.deepEqual(disk().tasks, []);
  const backups = path.join(data, 'backups');
  const name = fs.readdirSync(backups).find(f => f.startsWith('pre_restore_'));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(backups,name),'utf8')).tasks, current.tasks);
});

test('自检清理不按文稿标题误删台账', async t => {
  const { api, disk } = await start(t);
  await api('tasks', { tasks:[{ ...sample(), docTitle:'视频生产链路自检报告' }] });
  await api('demo/cleanup', {});
  assert.equal(disk().tasks[0].id, 'a');
});

test('排版丢失保留待处理状态，不能误发或自动重填', async t => {
  const { api, editor, disk } = await start(t);
  editor.formatFailure = '加粗保留 0/1';
  const result = await api('tasks', { tasks:[{ ...sample(), rich:true, bodyHtml:'<p><strong>临时模拟正文</strong></p>' }] });
  assert.equal(result.results.a.ok, false);
  assert.match(result.results.a.reason, /核对未通过.*加粗/);
  assert.equal(disk().tasks[0].status, 'pending');
  await api('publish', { id:'a', confirm:true }, 409);
  await api('syncnow', {});
  assert.equal(editor.writes, 1);
  assert.equal(editor.clicks, 0);
});

test('发布前只读复核正文，同标题但排版丢失或回读异常均不得点击', async t => {
  const { api, editor } = await start(t);
  await api('tasks', { tasks:[{ ...sample(), rich:true, bodyHtml:'<p>临时模拟正文</p>' }] });
  for (editor.readback of [null, {}, { verified:false, reason:'配图丢失' }]) {
    const r = await api('publish', { id:'a', confirm:true });
    assert.equal(r.ok, false);
    assert.match(r.result.reason, /阻止发布/);
  }
  assert.equal(editor.clicks, 0);
  editor.readback = { verified:true };
  await api('publish', { id:'a', confirm:true });
  assert.equal(editor.clicks, 1);
  assert.equal(editor.writes, 1);
});

test('本地 Markdown 图片不可在平台解析，填入前提醒', async t => {
  const { api, editor } = await start(t);
  const r = await api('tasks', { tasks:[{ ...sample(), platform:'juejin', markdown:true, body:'![本地配图](/api/media/image.jpg)' }] });
  assert.match(r.results.a.reason, /Markdown 配图使用本地路径/);
  assert.equal(editor.writes + editor.clicks, 0);
});

test('历史纯文本任务同名但内容不符时，单篇和批量均不点击发布',async t=>{
  const { api, editor, disk } = await start(t);
  await api('tasks',{tasks:[sample('plain')]});
  editor.readback={verified:false,reason:'纯文本与原稿不一致'};
  const r=await api('publish',{id:'plain',confirm:true});
  assert.equal(r.ok,false);
  assert.match(r.result.reason,/纯文本与原稿不一致/);
  const b=await api('publish/batch',{ids:['plain'],confirm:true});
  assert.equal(b.results[0].ok,false);
  assert.equal(editor.clicks,0);
  assert.equal(disk().tasks[0].status,'filled');
});
