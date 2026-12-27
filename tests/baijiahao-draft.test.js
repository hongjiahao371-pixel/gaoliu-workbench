'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../app'),'utf8');
const PF = require('../platform');
const section = source.slice(source.indexOf('async function confirmBaijiahaoDraft('),source.indexOf('async function fillOne('));
const start='https://baijiahao.baidu.com/builder/rc/edit?type=news';
const listing='https://baijiahao.baidu.com/builder/rc/content';
const href=start+'&article_id=1234';
const defaults=listing+'?currentPage=1&pageSize=10&search=&type=&collection=&startDate=&endDate=';
const drafts=defaults.replace('collection=','collection=draft')+'&clearBeforeFetch=false';

// 只运行真实存稿流程中的等待和独立核对部分，不连接平台。
async function trial(mode,redirect) {
  const task={id:'one',platform:'baijiahao',title:'本次测试稿',delivery:'draft',rich:true,bodyHtml:'<p>文章</p>'};
  if (mode==='paging-late') task.bodyHtml+='<img src="/api/media/test.png">';
  const page={id:'original',url:mode==='old'?href:start};
  const original={id:page.id,url:page.url};
  const opened=[],closed=[],pages=[original];
  let listTicks=0,copyTicks=0;
  const live=mode.startsWith('paging');
  const panelId=mode==='paging-wrong-panel'?'rc-tabs-1-panel-published':'rc-tabs-1-panel-draft';
  // 开始时 CDP 先指向目标，但文档仍为空白。分页的两次变化也可以先反映在 DOM 中。
  async function sleep() {
    const list=pages.find(p=>p.id==='list');
    const copy=pages.find(p=>p.id==='copy');
    if (list && mode.startsWith('paging')) {
      listTicks++;
      list.url=listTicks===1?'about:blank':listTicks<=3?listing:selected && listTicks>5?drafts:defaults;
      list.dom=listTicks<=2?'about:blank':selected?drafts:defaults;
      if (mode==='paging-back' && listTicks>6) list.dom=list.url=defaults;
      if (mode==='paging-invalid' && selected) list.dom=drafts+'&action=other';
      if (mode==='paging-reload' && selected) list.origin=98765;
      if (mode==='paging-stale' && selected) list.dom=list.url=defaults;
      if (mode==='paging-tab' && selected) list.inactive=true;
      if (mode==='paging-late' && listTicks<42) list.loading=true;
      else list.loading=false;
      if (copy) {
        copyTicks++;
        copy.dom=copyTicks===1?'about:blank':copy.url;
        if (mode==='paging-editor' && copyTicks>1) copy.dom=href+'2';
        if (mode==='paging-blank' && copyTicks>2) copy.dom='about:blank';
      }
    }
  }
  const item={offsetWidth:20,offsetHeight:20,closest:()=>null,checkVisibility:()=>true,querySelector:()=>null};
  let selected=false,saves=0,tabClicks=0,copyRead=0,reads=0;
  const tab={...item,innerText:'草稿',textContent:'草稿',matches:()=>mode!=='button',
    getAttribute:attr=>attr==='aria-controls'&&live?panelId:
      attr==='aria-selected'?String(selected&&!pages.find(p=>p.id==='list')?.inactive):null,
    click(){tabClicks++;selected=true;}};
  const title={...item,innerText:['other','paging-other'].includes(mode)?'旧标题':task.title,contains:()=>false,
    getAttribute:attr=>attr==='href'?'http://baijiahao.baidu.com/builder/preview/s?id='+(mode==='paging-wrong-id'?'7890':'1234'):null,
    click(){throw new Error('不允许打开稿件预览链接');}};
  const articleList={...item,querySelectorAll(sel) {
    assert.match(sel,/articleItem > \.article-info \.title > a\.cheetah-public$/);
    return mode==='paging-duplicate'?[title,{...title}]:[title];
  }};
  const cdp={
    async activate(id){assert.equal(id,page.id);},
    async pages(){return pages;},
    async closeTab(id){closed.push(id);},
    async openTab(url) {
      assert.ok([listing,href].includes(url));
      opened.push(url);
      if(mode==='existing')return page.id;
      const id=url===href?'copy':'list';
      pages.push({id,url:mode==='redirect'?'https://example.invalid':redirect||url, webSocketDebuggerUrl:'mock://'+id});
      return id;
    },
    async evaluate(pg,expr){
      if (expr.includes('"phase":"save"')) {
        assert.equal(pg.id,page.id);saves++;
        if(mode!=='cache-only')original.url=href;
        return {state:'waiting',clicked:mode!=='noclick'};
      }
      if (expr.includes('"phase":"check"')) {
        assert.equal(pg.id,page.id);
        return {state:mode==='late-failure'&&copyRead?'failed':'waiting',clicked:mode!=='noclick'};
      }
      if (expr.includes('function fillInEditor(')) {
        if(pg.id==='copy'){
          copyRead++;
          assert.equal(pg.webSocketDebuggerUrl,'mock://copy');
          assert.ok(expr.includes('"checkOnly":true'));
          if(mode==='original-changed')original.url=href+'2';
          return {verified:mode!=='truncated',layoutWarning:'颜色'};
        }
        reads++;
        return {verified:mode!=='edited'||reads===1,layoutWarning:'粗体'};
      }
      const doc={readyState:pg.loading?'loading':'complete',body:{...item,querySelectorAll(){
        if(mode==='duplicate')return [title,{...title}];
        return [title];
      }},getElementById:id=>id===panelId?{...item,offsetHeight:0}:{...item,innerText:'文章',
        querySelectorAll:()=>mode==='paging-late' && copyTicks>=32?
          [{complete:copyTicks>=38,naturalWidth:2,naturalHeight:2,scrollIntoView(){}}]:[]},
      querySelectorAll(sel){
        if(sel.includes('dialog')){
          if(pg.id==='list' && ['paging-notice','paging-error'].includes(mode))
            return [{...item,matches:s=>s.includes('.cheetah-alert-info'),innerText:mode==='paging-notice'?
              '您的带货内容中存在下架商品，将影响收益，点此快速查看并处理相关内容~\n查看':'草稿保存失败'}];
          return mode==='dialog'?[item]:[];
        }
        if(sel.startsWith('.input-box'))return mode==='paging-late' && copyTicks<25?[]:[title];
        if(sel.includes('.cheetah-tabs-tab-btn'))return mode==='tabs'?[tab,tab]:
          mode==='paging-two-active'?[tab,{...tab,innerText:'已发布'}]:[tab];
        if(sel==='.client_pages_content_v2 > .client_pages_content_v2_components_articleList')
          return mode==='paging-no-list'?[]:mode==='paging-two-lists'?[articleList,articleList]:[articleList];
        throw new Error('未识别的控件');
      }};
      return vm.runInNewContext(expr,{document:doc,navigator:{onLine:true},location:{href:pg.dom||pg.url},performance:{timeOrigin:pg.origin||12345}});
    }
  };
  const ctx={PF,cdp,findDraftTab:async()=>original,sleep,require:()=>require('../drafts')};
  vm.runInNewContext(section,ctx);
  const result=await ctx.savePlatformDraft(task,page,PF.pBy('baijiahao'),{id:'test'},()=>{});
  assert.equal(saves,1);
  assert.ok(tabClicks<=1 && copyRead<=1);
  assert.ok(!closed.includes('original'));
  if(['old','cache-only','noclick'].includes(mode)) assert.deepEqual(opened,[]);
  if(['dialog','button','tabs','existing','redirect'].includes(mode)) assert.equal(tabClicks,0);
  if (redirect) assert.equal(tabClicks,0);
  if(result.ok){
    if(mode==='paging-late') assert.ok(copyTicks>=38);
    assert.deepEqual(opened,[listing,href]);
    assert.deepEqual(closed,['list','copy']);
    assert.equal(tabClicks,1);
    assert.equal(copyRead,1);
    assert.equal(reads,2);
    assert.match(result.layoutWarning,/颜色.*粗体/);
  }
  return result.ok;
}
test('百家号缺少明确回执时，独立列表唯一标题和同编号文章完整回读才能确认',async()=>{
  assert.equal(await trial('ok'),true);
});
test('百家号只有缓存、旧编号、跳转、歧义、内容变化或延迟失败均不确认',async()=>{
  for(const mode of ['old','cache-only','noclick','tabs','button','dialog','duplicate','other','existing','redirect','late-failure','truncated','original-changed','edited'])
    assert.equal(await trial(mode),false,mode);
});
test('百家号作品管理首屏空白、自动附加分页、切草稿和慢加载，仍只点一次草稿选项卡',async()=>{
  assert.equal(await trial('paging'),true);
  assert.equal(await trial('paging-late'),true);
  assert.equal(await trial('paging-notice'),true);
  assert.equal(await trial('paging-error'),false);
});
test('百家号列表筛选未生效、切换页面、回退、刷新、编号变化或已载入后空白均停止',async()=>{
  for(const mode of ['paging-wrong-id','paging-other','paging-wrong-panel','paging-duplicate','paging-two-active','paging-two-lists','paging-no-list','paging-stale','paging-tab','paging-editor','paging-blank','paging-reload','paging-back','paging-invalid'])
    assert.equal(await trial(mode),false,mode);
});
test('百家号同域非许可路径、额外参数、重复参数及非空搜索均不可操作',async()=>{
  for (const bad of [
    listing+'/other',defaults+'#draft',defaults+'&type=',defaults.replace('search=','search=title'),
    defaults.replace('currentPage=1','currentPage=2'),defaults.replace('type=','type=video'),
    drafts.replace('collection=draft','collection=other'),drafts.replace('=false','=true'),
    drafts+'&article_id=1234',defaults.replace('https:','http:')
  ]) assert.equal(await trial('invalid-url',bad),false,bad);
});
