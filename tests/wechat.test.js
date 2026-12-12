'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const PF = require('../platform');
const IMP = require('../importer');
const app = require.resolve('../app');
const requireApp = require('node:module').createRequire(app);
const editor = 'https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit_v2&action=edit&token=101';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const invalid = { base_resp: { ret: -1, err_msg: 'invalid args' } };
const success = { base_resp: { ret: 0 }, cdn_url: 'https://cdn.example/image.png' };
const rect = () => ({ width: 300, height: 50 });

// 装载真实服务函数，但限于临时数据目录、模拟编辑器及内存 HTTP 响应。没有端口或外部连接。
function fixture(t, opt = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gl-wechat-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const calls = { session: 0, upload: 0, clear: 0, fill: 0 };
  const page = { id: 'editor', url: opt.url || editor };
  const title = { tagName: 'INPUT', value: '样例稿', getBoundingClientRect: rect, contains: el => el === title };
  const body = {
    isContentEditable: true, innerText: '样例正文', getBoundingClientRect: rect, contains: el => el === body,
    querySelectorAll: () => (opt.images || [success.cdn_url]).map(src => ({
      getAttribute: name => name === 'src' ? src : '', classList: { contains: () => false },
      complete: true, naturalWidth: 100
    }))
  };
  const document = { querySelectorAll(sel) {
    if (sel === '#title') return [title];
    if (sel === '[contenteditable="true"]') return opt.noBody ? [title] : [body];
    return [];
  }};
  const browser = vm.createContext({ window:{} });
  class CDP {
    async pages() { return [page]; }
    async command() {
      calls.session++;
      return { cookies: [{ name: 'test', value: 'test' }] };
    }
    async evaluate(pg, expr) {
      if (expr.includes('function inspect(')) return vm.runInNewContext(expr, { document, location: { href: calls.upload && opt.navigatedTo || page.url }, URL });
      if (expr.includes('wx.commonData')) return { token: '101', href: page.url, ticket: String(calls.session) };
      if (expr.includes('var titleCE=')) { calls.clear++; return {}; }
      if (expr.includes('var T=')) {
        calls.fill++;
        return { filled: 2, bodyWritten: !opt.titleOnly, titleWritten: true, detail: [] };
      }
      if (expr.includes('__glMediaPool') || expr.includes('__glChunkTmp')) return vm.runInContext(expr, browser);
      throw new Error('模拟浏览器遇到未知操作');
    }
  }
  const context = vm.createContext({
    __dirname: dir, process: { env: { NO_BROWSER: '1' }, on() {} }, console, Buffer, URL, Blob, FormData, AbortController,
    setTimeout(fn, ms) { if (ms < 10000) queueMicrotask(fn); }, clearTimeout() {},
    require(name) {
      if (name === 'http') return { createServer: () => ({ on() {}, listen() {} }) };
      if (name === './cdp') return { CDP };
      return requireApp(name);
    },
    async fetch(url) {
      calls.upload++;
      return Response.json(opt.reply ? opt.reply(new URL(url), calls.upload) : success);
    }
  });
  vm.runInContext(fs.readFileSync(app, 'utf8'), context);
  const media = IMP.saveMediaBuffer(path.join(dir, 'data'), png, 'image/png');
  const task = { platform: 'wechat', title: title.value, body: body.innerText, rich: true, bodyHtml: '<p>样例正文</p><img src="' + media.url + '">' };
  return { calls, page, task, context, dir, browser, fill: () => context.fillOne(task) };
}

test('平台识别仅依据域名及具体路径，保留子域名和本机自检页', () => {
  for (const p of PF.PLATFORMS) assert.equal(PF.matchPlatform(p.url)?.key, p.key);
  assert.equal(PF.matchPlatform('http://127.0.0.1:8787/__demo?platform=wechat').key, 'wechat');
  assert.equal(PF.matchPlatform('https://juejin.cn/pins/1').key, 'juejin_pins');
  assert.equal(PF.matchPlatform('https://juejin.cn/pinsfoo').key, 'juejin');
  assert.equal(PF.matchPlatform('https://example.test/?next=' + editor), null);
  assert.equal(PF.matchPlatform('https://mp.weixin.qq.com.example.test/'), null);
});

test('发布标题预检要求非空、一致，拒绝缺失、前缀和包含关系', () => {
  function check(value, title = '样例稿') {
    const document = { querySelectorAll: () => value == null ? [] : [{ value, getBoundingClientRect: rect }] };
    return vm.runInNewContext(PF.precheckExpr({ editorTitle: ['input'] }, title), { document }).match;
  }
  for (const v of [null, '', '样例', '样例稿（第二版）']) assert.equal(check(v), false);
  assert.equal(check('', ''), false);
  assert.equal(check(' 样例稿 '), true);
});

test('只有标题框、无可用正文时，在上传、清空及封面操作前停止', async t => {
  const f = fixture(t, { noBody: true });
  f.task.coverFile = 'cover.png';
  const result = await f.fill();
  assert.equal(result.ok, false);
  assert.match(result.reason, /编辑器未就绪/);
  assert.deepEqual(f.calls, { session: 0, upload: 0, clear: 0, fill: 0 });
});

test('16 张图均返回 invalid args 时整批有界重试，原编辑器保持不变', async t => {
  const f = fixture(t, { reply: () => invalid });
  f.task.bodyHtml = Array.from({ length: 16 }, (_, i) =>
    '<img src="data:image/png;base64,' + Buffer.concat([png, Buffer.from([i])]).toString('base64') + '">').join('');
  const result = await f.fill();
  assert.equal(result.ok, false);
  assert.match(result.reason, /0\/16.*invalid args/);
  assert.equal(f.calls.session, 2);
  assert.ok(f.calls.upload < 16);
  assert.equal(f.calls.clear + f.calls.fill, 0);
});

test('拒绝旧会话后重读；同图多次出现只上传一次，按出现次数核对', async t => {
  const f = fixture(t, { images: [success.cdn_url, success.cdn_url], reply: url => url.searchParams.get('ticket') === '1' ? invalid : success });
  f.task.bodyHtml += f.task.bodyHtml;
  const result = await f.fill();
  assert.equal(result.ok, true, result.reason);
  assert.match(result.detail, /核对 2 张/);
  assert.deepEqual(f.calls, { session: 2, upload: 2, clear: 1, fill: 1 });
});

test('图片丢失、仍为临时链接时，不得把标题或正文的成功当作推送成功', async t => {
  for (const images of [[], ['data:image/png;base64,AA=='], ['blob:placeholder']]) {
    const f = fixture(t, { images });
    const result = await f.fill();
    assert.equal(result.ok, false);
    assert.match(result.reason, /配图校验失败.*0\/1/);
  }
});

test('只写入标题不能放行；缺失本地图片也不会清空编辑器', async t => {
  const f = fixture(t, { titleOnly: true });
  assert.match((await f.fill()).reason, /标题或正文写入失败/);
  const g = fixture(t);
  g.task.bodyHtml = '<img src="/api/media/missing.jpg">';
  assert.match((await g.fill()).reason, /本地图片缺失/);
  assert.equal(g.calls.clear, 0);
});

test('无配图的微信文章仍核对标题和正文，无需上传会话', async t => {
  for (const rich of [true, false]) {
    const f = fixture(t, { images: [] });
    f.task.rich = rich;
    f.task.bodyHtml = rich ? '<p>样例正文</p>' : '';
    const result = await f.fill();
    assert.equal(result.ok, true, result.reason);
    assert.deepEqual(f.calls, { session:0, upload:0, clear:1, fill:1 });
  }
});

test('上传中切换同账号另一篇草稿时，保留目标编辑器内容', async t => {
  const f = fixture(t, { navigatedTo: editor + '&appmsgid=222' });
  const result = await f.fill();
  assert.equal(result.ok, false);
  assert.match(result.reason, /编辑页已变更/);
  assert.equal(f.calls.upload, 1);
  assert.equal(f.calls.clear + f.calls.fill, 0);
});

test('部分图片已上传时，粘贴回退仍须核对全部正文配图', async t => {
  for (const restored of [true, false]) {
    const f = fixture(t, {
      images: [success.cdn_url, restored ? 'https://cdn.example/two.png' : 'blob:pending'],
      reply: (url, n) => n === 1 ? success : invalid
    });
    const second = IMP.saveMediaBuffer(path.join(f.dir,'data'), Buffer.concat([png, Buffer.from([2])]), 'image/png');
    f.task.bodyHtml += "<img src = '" + second.url + "'>";
    const result = await f.fill();
    assert.equal(result.ok, restored);
    assert.equal(f.calls.session, 2);
    assert.equal(f.calls.upload, 3);
    assert.match(f.browser.window.__glMediaPool[second.url], /^data:image\/png;base64,/);
    if (restored) assert.match(result.detail, /核对 2 张/);
    else assert.match(result.reason, /配图校验失败.*1\/2/);
  }
});
