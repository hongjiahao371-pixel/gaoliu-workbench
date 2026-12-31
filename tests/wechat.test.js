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
    async pages() { return opt.pages || [page]; }
    async openTab(url) { return opt.openTab(url); }
    async command() {
      calls.session++;
      return { cookies: [{ name: 'test', value: 'test' }] };
    }
    async evaluate(pg, expr) {
      if (expr.includes('function checkEmpty(')) return {empty:true};
      if (expr.includes('function inspect(')) return vm.runInNewContext(expr, { document, location: { href: calls.upload && opt.navigatedTo || pg.url }, URL });
      if (expr.includes('wx.commonData')) return { token: '101', href: page.url, ticket: String(calls.session) };
      if (expr.includes('var titleCE=')) { calls.clear++; return {}; }
      if (expr.includes('var T=')) {
        calls.fill++;
        if (opt.onFill) return opt.onFill(expr);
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

test('公众号选择唯一同名封面，不猜测首图，预览未更新时保留待核对', async t => {
  const f = fixture(t);
  const filePath = path.join(f.dir, 'cover.png');
  fs.writeFileSync(filePath,png);
  const cdp = vm.runInContext('cdp', f.context);
  for (const scenario of ['wrong','duplicate','changed','unchanged','sticky','empty','blob','hidden','ok']) {
    const clicks = [];
    let phase = 'closed', items = [], backgroundImage = 'url(old)';
    function item(name) {
      return {
        className:'', click(){ clicks.push(name); this.className='selected'; },
        querySelector(s) {
          if (s.includes('img-title')) return {getAttribute:()=>'',innerText:name};
          if (s.includes('img-thumb')) return {style:{backgroundImage:'url(thumb)'}};
          return null;
        }
      };
    }
    const dialog = {
      getBoundingClientRect:()=>({width:460,height:370}),
      querySelectorAll(s) {
        if (s.includes('picker__item')) {
          if (scenario === 'changed' && clicks.length) return [items[0]];
          return items;
        }
        if (!s.includes('button')) return [];
        const next = phase==='picker';
        return [{innerText:next?'下一步':'确认',getBoundingClientRect:rect,click(){
          clicks.push(next?'next':'confirm');
          phase=next||scenario==='sticky'?'crop':'closed';
          if (!next && scenario!=='unchanged') backgroundImage=
            scenario==='empty' ? 'url("")' : scenario==='blob' ? 'url("blob:temporary")' : 'url("https://cdn.example/new.jpg")';
        }}];
      }
    };
    const document = {
      querySelector:()=>({style:{backgroundImage},offsetWidth:scenario==='hidden'?0:235,offsetHeight:100}),
      querySelectorAll:s=>s==='.weui-desktop-dialog' && phase!=='closed' ? [dialog] : []
    };
    cdp.evaluate = async (_,expr) => {
      new vm.Script(expr);
      if (expr.includes('a.js_imagedialog')) {phase='picker'; return {ok:true};}
      return vm.runInNewContext(expr,{document});
    };
    cdp.setFileInputFiles = async (_,sel,files) => {
      const name = path.basename(files[0]);
      items=[item('old-'+name)];
      if(scenario!=='wrong')items.push(item(name));
      if(scenario==='duplicate')items.push(item(name));
      return {ok:true};
    };
    const result = await f.context.uploadCoverForPlatform(f.page,'wechat',{filePath},{});
    assert.equal(result.ok,scenario==='ok',scenario);
    assert.ok(!clicks.some(c=>c.startsWith('old-')));
    if(['wrong','duplicate'].includes(scenario)) assert.deepEqual(clicks,[]);
    if(scenario==='changed') assert.equal(clicks.length,1);
    if(['unchanged','sticky','empty','blob','hidden','ok'].includes(scenario)) assert.deepEqual(clicks.slice(1),['next','confirm']);
  }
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

test('历史微信稿在推送副本中兼容渐变，区分图床成功和编辑器拦截', async t => {
  const f = fixture(t,{ onFill(expr) {
    assert.doesNotMatch(expr, /linear-gradient\(/);
    assert.match(expr, /background-color:rgb\(209, 250, 229\)/);
    return { wechatBlocked:true, reason:'微信“内容结构检测”暂停了粘贴' };
  }});
  const original = f.task.bodyHtml = f.task.bodyHtml.replace('样例正文',
    '<strong style="background-image:linear-gradient(rgba(0, 0, 0, 0) 50%, rgb(209, 250, 229) 50%)">样例正文</strong>');
  const r = await f.fill();
  assert.equal(r.ok,false);
  assert.match(r.reason,/内容结构检测.*图床 1\/1/);
  assert.doesNotMatch(r.reason,/排版核对未通过/);
  assert.equal(f.task.bodyHtml,original);
  assert.equal(f.calls.fill,1);
});

test('公众号正文未通过时区分配图与封面，不误报封面已上传', async t => {
  const f = fixture(t, {onFill:() => ({reason:'公众号正文未通过核对，未填写标题。代码块内容或缩进已变化'})});
  f.task.coverFile = 'test.png';
  const r = await f.fill();
  assert.equal(r.ok,false);
  assert.match(r.reason,/未填写标题.*封面尚未上传.*微信配图.*图床 1\/1/);
  assert.equal(f.calls.fill,1);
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

const home = token => ({ id:'home'+token, url:'https://mp.weixin.qq.com/cgi-bin/home?t=home/index&token='+token });
test('微信重新登录后不沿用旧会话的编辑器，即使旧页面排在前面', async t => {
  const old = {id:'previous',url:editor};
  const current = {id:'active',url:editor.replace('101','202')};
  const pages = [old,home(202)];
  const {context,task} = fixture(t,{pages});
  const pick = () => context.pageFor(task.platform,true,true);
  assert.equal((await pick()).id,'home202');
  pages.push(current);
  assert.equal((await pick()).id,'active');
  pages.push(home(101));
  await assert.rejects(pick(), /多个.*会话/);
  pages.splice(1,1);
  pages.pop();
  await assert.rejects(pick(), /多个.*会话/);
});
test('微信草稿只认本次会话的图文编辑器，不能写入登录页或错误重定向', async t => {
  for (const [url,msg] of [['https://mp.weixin.qq.com/',/登录/],[editor,/会话/]]) {
    const pages=[home(202)];
    const f=fixture(t,{pages, openTab(link) {
      assert.equal(new URL(link).searchParams.get('token'),'202');
      pages.unshift({id:'next',url});
      return 'next';
    }});
    await assert.rejects(f.context.selectDraftEditor(f.task,pages[0],PF.pBy('wechat'),true,()=>{}),msg);
    assert.equal(f.calls.upload+f.calls.fill,0);
  }
});

// 微信会保留带 token 的编辑页地址，仅将页面替换为超时提示。
const expiredText = '登录超时， 请重新登录\n关于腾讯 服务协议 规则中心 开放社区 侵权投诉\n\nCopyright © 2012-2026 Tencent. All Rights Reserved.';
function wechatTimeoutFixture(t, { fromHome = false, article = false } = {}) {
  const initial = fromHome ? home(101) : { id:'old-editor', url:editor+'&isNew=1&type=77&createType=0&lang=zh_CN' };
  const pages = [initial], opened = [];
  const f = fixture(t, { pages, openTab(url) {
    const next = { id:'new-'+opened.length, url };
    opened.push(next);
    pages.unshift(next);
    return next.id;
  }});
  const client = vm.runInContext('cdp',f.context);
  const evaluate = client.evaluate.bind(client);
  client.reachable = async () => true;
  const scrape = PF.scrapeExpr(PF.pBy('wechat'));
  const title = { tagName:'INPUT', value:'登录超时， 请重新登录', getBoundingClientRect:rect, contains:el=>el===title };
  const body = { tagName:'DIV', isContentEditable:true, innerText:expiredText, getBoundingClientRect:rect,
    contains:el=>el===body, querySelectorAll:()=>[] };
  const counts = { inspections:0, guards:0 };
  client.evaluate = async (pg,expr) => {
    if (expr.includes('function checkEmpty(')) counts.guards++;
    if (expr.includes('function inspect(')) counts.inspections++;
    else if (expr!==scrape) return evaluate(pg,expr);
    const location = new URL(pg.url);
    const isHome = location.pathname==='/cgi-bin/home';
    const document = {
      readyState:'complete', body:{innerText:isHome ? '公众号首页' : expiredText},
      querySelectorAll(sel) {
        if (isHome && sel==='.weui-desktop-account__nickname') return [{innerText:'示例号'+pg.id}];
        if (!article) return [];
        if (sel.includes('#title')) return [title];
        if (sel==='[contenteditable="true"]') return [body];
        return [];
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    };
    return vm.runInNewContext(expr,{document,location,URL});
  };
  const select = () => f.context.selectDraftEditor({...f.task,delivery:'draft'},initial,PF.pBy('wechat'),true,()=>{});
  return {...f,initial,pages,opened,counts,select};
}

test('微信带会话参数的登录超时页在控件检查阶段即可识别，正常标题或正文中的相同文字不拦截',async t=>{
  for (const article of [false,true]) {
    const f = wechatTimeoutFixture(t,{article});
    const state = await f.context.inspectWechatEditor(f.initial,PF.pBy('wechat'));
    assert.equal(state.ready,article);
    assert.equal(!!state.loginExpired,!article);
  }
});

test('微信公众号已有页和新建页显示登录超时均立即停止，不重复开页、不上传或写入',async t=>{
  for (const fromHome of [false,true]) {
    const f = wechatTimeoutFixture(t,{fromHome});
    await assert.rejects(f.select,/登录已超时.*未写入/);
    assert.equal(f.opened.length,fromHome?1:0);
    if (fromHome) assert.equal(new URL(f.opened[0].url).searchParams.get('token'),'101');
    assert.equal(f.counts.inspections,1,'明确超时提示不应继续轮询编辑器');
    assert.equal(f.counts.guards,0);
    assert.deepEqual(f.calls,{session:0,upload:0,clear:0,fill:0});
  }
});

test('微信公众号普通填入遇到登录超时也不上传图片或打开其他编辑页',async t=>{
  const f = wechatTimeoutFixture(t);
  const result = await f.fill();
  assert.equal(result.ok,false);
  assert.match(result.reason,/登录已超时/);
  assert.equal(f.opened.length,0);
  assert.equal(f.counts.inspections,1);
  assert.deepEqual(f.calls,{session:0,upload:0,clear:0,fill:0});
});

test('微信公众号已确认登录超时的旧首页和编辑页不阻碍重新登录，但两个有效首页仍须停止',async t=>{
  const f = wechatTimeoutFixture(t);
  f.pages.push(home(101));
  await assert.rejects(f.select,/登录已超时.*未写入/);
  f.pages.push(home(202));
  const pick = () => f.context.pageFor('wechat',true,true);
  assert.equal((await pick()).id,'home202');
  f.pages.push(home(303));
  await assert.rejects(pick(),/多个.*会话/);
  assert.equal(f.opened.length,0);
  assert.deepEqual(f.calls,{session:0,upload:0,clear:0,fill:0});
});

test('微信账号同步时登录超时页优先于同会话的旧昵称，重新扫码后显示新会话',async t=>{
  const f = wechatTimeoutFixture(t);
  const sync = async () => {
    await f.context.syncAll();
    return f.context.publicAccounts().wechat;
  };
  f.pages.unshift(home(101));
  const expired = await sync();
  assert.equal(expired.loginExpired,true);
  assert.equal(expired.loggedIn,false);
  assert.equal(expired.account,'');
  await assert.rejects(f.context.pageFor('wechat',true,true),/登录已超时/);
  f.pages.push(home(202));
  const fresh = await sync();
  assert.equal(fresh.loggedIn,true);
  assert.equal(!!fresh.loginExpired,false);
  assert.equal(fresh.account,'示例号home202');
  assert.equal((await f.context.pageFor('wechat',true,true)).id,'home202');
  assert.equal(f.opened.length,0);
});

test('微信新草稿回执丢失，须草稿箱同编号同标题且正文复核通过，不重复保存',async t=>{
  const f=fixture(t);
  const page={id:'ours',url:'https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit&action=edit&type=77&appmsgid=725&token=101&lang=zh_CN'};
  const task={...f.task,title:'存稿测试 1215',delivery:'draft',id:'one'};
  const draftTabs=vm.runInContext('draftTabs',f.context);
  draftTabs.set(task.id,{id:page.id,task});
  const client=vm.runInContext('cdp',f.context);
  for(const scenario of ['ok','wrong-id','spacing','wrong-title','edited','navigated','error','no-id','old-draft','active']){
    let list=null,save=0,reads=0,opened=0,closed=0;
    client.pages=async()=>[page,...(list?[list]:[])];
    client.browserCommand=async(method,options)=>{
      assert.equal(method,'Target.createTarget');
      assert.equal(options.background,true);
      assert.equal(new URL(options.url).searchParams.get('action'),'list_card');
      opened++;
      list={id:'draft-list',url:options.url};
      return {targetId:list.id};
    };
    client.closeTab=async id=>{assert.equal(id,'draft-list');closed++;};
    client.evaluate=async(pg,expr)=>{
      if(pg.id==='draft-list'){
        if(expr.includes('document.visibilityState'))return scenario!=='active';
        const title={getBoundingClientRect:rect,innerText:scenario==='wrong-title'?'同名的另一篇':task.title.replace(' ',scenario==='spacing'?'  ':'\xa0')};
        const card={getAttribute:()=>scenario==='wrong-id'?'726':'725',getBoundingClientRect:rect,querySelector:()=>title};
        const document={readyState:'complete',querySelectorAll:()=>[card]};
        return vm.runInNewContext(expr,{document,location:{href:scenario==='navigated'?pg.url+'#other':pg.url}});
      }
      if(expr.includes('function fillInEditor('))return {verified:++reads===1||scenario!=='edited'};
      if(expr.includes('"phase":"save"'))save++;
      if(scenario==='error'&&opened)return {state:'failed',reason:'保存失败'};
      return {state:'waiting',clicked:true,wechatCreated:!['no-id','old-draft'].includes(scenario)};
    };
    const result=await f.context.savePlatformDraft(task,page,PF.pBy('wechat'),{id:'draft'},()=>{});
    assert.equal(save,1,scenario);
    assert.equal(result.ok,['ok','active'].includes(scenario),scenario);
    assert.equal(opened,['no-id','old-draft'].includes(scenario)?0:1,scenario);
    assert.equal(closed,scenario==='active'?0:opened,scenario);
  }
});

test('微信按正文记录本次原件，保留重复引用及外链空位，不使用上传完成顺序',async t=>{
  const f=fixture(t);
  const other=IMP.saveMediaBuffer(path.join(f.dir,'data'),Buffer.concat([png,Buffer.from('b')]),'image/png');
  const src=f.task.bodyHtml.match(/src="([^"]+)"/)[1];
  const list=[other.url,src,other.url,'https://example.invalid/other.png'];
  const prepared=await f.context.prepareWechatHtml(f.page,list.map(url=>'<img src="'+url+'">').join(''));
  assert.equal(f.calls.upload,2);
  assert.deepEqual(Array.from(prepared.ordered,item=>item?.src??null),[...list.slice(0,3),null]);
  assert.notEqual(prepared.ordered[0].hash,prepared.ordered[1].hash);
  assert.equal(prepared.ordered[0].hash,prepared.ordered[2].hash);
});

const WX=require('../wechat_images');
const remoteUrl='https://mmbiz.qpic.cn/sz_mmbiz_png/test/640?wx_fmt=png&from=appmsg';
function pictureSession(pg,bytes=png,opts={}) {
  return async run=>run(async(method,params)=>{
    if(method==='Page.enable')return {};
    if(method==='Page.getResourceTree')return {frameTree:{frame:{id:'f',url:opts.route||pg.url},
      resources:[{type:'Image',url:remoteUrl,contentSize:bytes.length,...opts.resource}]}};
    if(method==='Page.getResourceContent'){
      assert.equal(params.url,remoteUrl);
      assert.equal(params.frameId,'f');
      return {content:bytes.toString('base64'),base64Encoded:true};
    }
    if(method==='Page.createIsolatedWorld')return {executionContextId:5};
    if(method==='Runtime.callFunctionOn'){
      assert.equal(params.executionContextId,5);
      assert.equal(params.functionDeclaration,WX.samePixels.toString());
      assert.deepEqual(params.arguments.map(a=>a.value),[png.toString('base64'),bytes.toString('base64'),1,1]);
      return {result:{value:opts.same===true}};
    }
    throw Error('unexpected call');
  });
}

test('微信只信任当前页面已加载的响应，缓存缺失、同尺寸换图及动态内容不降级猜测',async()=>{
  const page={url:editor},picture={url:remoteUrl,w:1,h:1};
  const original={src:'s',hash:WX.digest(png)}, local=()=>({buf:png});
  const check=(bytes,opts={},images=[picture],inputs=[original],resolve=local)=>WX.verifyWechatImages({
    session:(_,run)=>pictureSession(page,bytes,opts)(run)
  },page,inputs,images,resolve);
  const other=Buffer.concat([png,Buffer.from('other')]);
  assert.equal(await check(png),true);
  assert.equal(await check(other),false);
  assert.equal(await check(other,{same:true}),true);
  assert.equal(await check(Buffer.concat([png,Buffer.from('acTL')]),{same:true}),false);
  assert.equal(await check(png,{},[picture,picture],[original,original]),true);
  assert.equal(await check(png,{},[picture,picture],[original,{src:'b',hash:WX.digest(other)}]),false);
  assert.equal(await check(png,{},[picture,picture]),false);
  assert.equal(await check(png,{},[null]),false);
  assert.equal(await check(png,{},[{...picture,w:0}]),false);
  assert.equal(await check(png,{},[{...picture,h:-1}]),false);
  assert.equal(await check(png,{},[picture],[null]),false);
  assert.equal(await check(png,{},[picture],[original],()=>({buf:other})),false);
  assert.equal(await check(png,{route:editor+'#new'}),false);
  for(const resource of [{type:'Other'},{contentSize:99999999},{failed:true},{canceled:true},{url:'https://example.org'}])
    assert.equal(await check(png,{resource}),false);
  const evil=remoteUrl.replace('.cn/', '.cn.example.org/');
  assert.equal(await check(png,{resource:{url:evil}},[{...picture,url:evil}]),false);
  assert.equal(await WX.verifyWechatImages({session:async()=>{throw Error('timeout')}},page,[original],[picture],local),false);
});

test('微信成功回执和逐图、逐段复读缺一不可，缓存失败或比较期间换图不重存',async t=>{
  const f=fixture(t);
  const page={id:'wechat',url:editor};
  const task={...f.task,delivery:'draft',id:'case'};
  vm.runInContext('draftTabs',f.context).set(task.id,{id:page.id,task});
  const client=vm.runInContext('cdp',f.context);
  client.pages=async()=>[page];
  const inputs=[{src:task.bodyHtml.match(/src="([^"]+)"/)[1],hash:WX.digest(png)}];
  for(const scenario of ['ok','timeout','changed','edited','missing','other-warning','no-receipt','misread']){
    let saves=0, reads=0, compares=0;
    client.session=async(_,run)=>{
      compares++;
      if(scenario==='timeout')throw Error('timeout');
      return pictureSession(page)(run);
    };
    client.evaluate=async(pg,expr)=>{
      if(expr.includes('"phase":"save"')){
        saves++;
        return scenario==='no-receipt'?{state:'failed',reason:'存稿失败'}:{state:'saved',reason:'已保存'};
      }
      assert.match(expr,/function fillInEditor/);
      if(!expr.includes('"wechatImages":true'))return {verified:true,layoutWarning:'2 张图经平台转存，请核对图片内容和顺序'};
      ++reads;
      const changed=scenario==='changed'&&reads===2;
      return {verified:scenario!=='misread'&&!(scenario==='edited'&&reads===2),
        wechatImages:scenario==='missing'?[null]:[{url:remoteUrl+(changed?'&other=2':''),w:1,h:1}],
        layoutWarning:scenario==='other-warning'?'其他样式提醒':''};
    };
    const r=await f.context.savePlatformDraft(task,page,PF.pBy('wechat'),{id:'bound'},()=>{},task,inputs);
    assert.equal(saves,1,scenario);
    assert.equal(r.ok,!['no-receipt','edited','misread'].includes(scenario),scenario);
    assert.equal(compares,['missing','misread','no-receipt'].includes(scenario)?0:1,scenario);
    if(scenario==='ok'){
      assert.match(r.detail,/；微信配图内容及顺序已核对$/);
      assert.equal(r.layoutWarning,'');
      assert.equal(reads,2);
    } else if(scenario==='other-warning')assert.equal(r.layoutWarning,'其他样式提醒');
    else if(r.ok){
      assert.equal(r.layoutWarning,'');
      assert.match(r.imageWarning,/未能确认微信配图/);
      assert.doesNotMatch(r.detail,/微信配图内容及顺序已核对/);
    }
  }
});
