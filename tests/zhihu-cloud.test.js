'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const PF = require('../platform');
const source = require('node:fs').readFileSync(require.resolve('../app'),'utf8');
const section = source.slice(source.indexOf('async function confirmEditorDraft('),source.indexOf('async function fillOne('));
const write = 'https://zhuanlan.zhihu.com/write';

// 执行实际状态检查和懒加载滚动逻辑，模拟站点回执与正文比对结果。无浏览器或外部连接。
async function trial(mode, sm=false) {
  const href = sm ? 'https://post.smzdm.com/edit/a1234567' : 'https://zhuanlan.zhihu.com/p/1234567890123456789/edit';
  const task = {platform:'zhihu',delivery:'draft',id:'one',title:'核对草稿',body:'全文',rich:true,
    bodyHtml:'<p>全文</p>'+ '<img src="/api/media/a.png">'.repeat(34)};
  if(sm)task.platform='smzdm';
  const page = {id:'source',url:mode==='old'||sm?href:write};
  const original = {id:page.id,url:mode==='unassigned'?write:mode==='params'?href+'?other=1':href};
  const other = {id:'unrelated',url:href};
  let tab, opens=0, saves=0, reads=0, scrolls=0, polls=0, closed=[], activated=[], exprError;
  const images = Array.from({length:34},(_,i)=>({
    complete:false,naturalWidth:0,
    src:'https://'+(i%2?'pic-private.zhihu.com':'picx.zhimg.com')+'/img'+i+'.jpg',
    scrollIntoView(){
      scrolls++;
      if (i===33 && mode==='broken') return;
      this.complete=true;
      this.naturalWidth=600;
    }
  }));
  if (sm) for(const img of images) img.src='https://am.zdmimg.com/one.jpg';
  if (mode==='foreign') images[0].src='https://pic-private.zhihu.com.example.invalid/x.jpg';
  if (mode==='few') images.pop();
  const visible = innerText=>({innerText,offsetWidth:80,offsetHeight:20,checkVisibility:()=>true,closest:()=>null});
  const cdp = {
    async pages(){ return [original,other,...(tab?[tab]:[])]; },
    async openTab(url){
      assert.equal(url,href);
      opens++;
      if(mode==='reuse') return other.id;
      tab={id:'copy',url:mode==='redirect'?write:url};
      return tab.id;
    },
    async activate(id){activated.push(id);},
    async closeTab(id){closed.push(id);tab=null;},
    async evaluate(pg,expr){
      const copy=pg.id==='copy';
      if(expr.includes('"phase":')) {
        if(copy) throw (exprError=new Error('新页不可触发草稿动作'));
        if(expr.includes('"phase":"save"')) saves++;
        if(mode==='late-fail' && opens) return {state:'failed'};
        return {state:mode==='failed'?'failed':mode==='early'?'saved':'waiting',clicked:false};
      }
      if(expr.includes('function fillInEditor(')){
        if(!expr.includes('"checkOnly":true')) throw (exprError=new Error('不允许写入稿件'));
        if(!copy) return {verified:mode!=='initial' && (mode!=='edited' || !opens)};
        reads++;
        if(mode==='switch') original.url=write;
        if(mode==='same-tab-switch') tab.url=write;
        return {verified:mode!=='mismatch' && mode!=='early',layoutWarning:'加粗保留 2/3'};
      }
      const tip = copy ? '2 分钟前 · 草稿' :
        mode==='saving'?'草稿保存中':mode==='local'?'本地草稿':mode==='expired'?'昨天 · 草稿':'刚刚 · 草稿';
      const doc = {
        readyState:'complete',
        querySelectorAll(s) {
          if(sm && s==='.foot-main .status')return [visible('草稿将自动保存')];
          if(s==='.DraftStatusTip') return [visible(tip)];
          if(s.includes('[role=dialog]')&&copy&&mode==='blocked')return [visible('请进行安全验证')];
          if(s.includes('[role=alert]')&&copy&&mode==='error')return [visible('保存失败')];
          return [];
        },
        querySelector() {
          return {innerText:mode==='empty'?'':'全文',querySelectorAll:()=>images};
        }
      };
      try {
        return vm.runInNewContext(expr,{document:doc,navigator:{onLine:true},location:{href:pg.url}});
      } catch(e){exprError=e;throw e;}
    }
  };
  const ctx={cdp,PF,URL,require:()=>require('../drafts'),findDraftTab:async()=>original,sleep:async()=>{polls++;}};
  vm.runInNewContext(section,ctx);
  const result=await ctx.savePlatformDraft(task,page,PF.pBy(task.platform),{id:'session'},()=>{});
  assert.ifError(exprError);
  assert.equal(saves,mode==='initial'?0:1);
  assert.ok(opens<=1 && polls<140);
  return {result,opens,closed,activated,reads,scrolls};
}

test('值得买提示将自动保存时仍需独立回读同一篇文章的所有图文',async()=>{
  for (const mode of ['saved','mismatch','broken','foreign','few','switch','edited','blocked','late-fail'])
    assert.equal((await trial(mode,true)).result.ok,mode==='saved',mode);
});

test('知乎时间提示触发同编号新页回读，34 张图片滚动核对并保留排版警告',async()=>{
  const x=await trial('saved');
  assert.equal(x.result.ok,true);
  assert.equal(x.result.layoutWarning,'加粗保留 2/3');
  assert.equal(x.scrolls,34);
  assert.equal(x.reads,1);
  assert.deepEqual(x.closed,['copy']);
  assert.deepEqual(x.activated,['source']);
});
test('知乎原稿、未分配编号、保存中、旧提示或失败状态不触发新页核验',async()=>{
  for(const mode of ['initial','old','unassigned','params','saving','local','expired','failed']){
    const x=await trial(mode);
    assert.equal(x.result.ok,false,mode);
    assert.equal(x.opens,0,mode);
  }
});
test('知乎标题空壳、少图、坏图、外域图片、风控、正文差异和后续错误均不确认存稿',async()=>{
  for(const mode of ['empty','few','broken','foreign','blocked','error','mismatch','edited','late-fail']){
    const x=await trial(mode);
    assert.equal(x.result.ok,false,mode);
    assert.equal(x.opens,1);
    assert.deepEqual(x.closed,['copy']);
    assert.deepEqual(x.activated,['source']);
  }
});
test('知乎已有标签、跳转、编辑地址变化不确认存稿，保留非本次核对页面',async()=>{
  for(const mode of ['reuse','redirect','switch','same-tab-switch']){
    const x=await trial(mode);
    assert.equal(x.result.ok,false,mode);
    assert.deepEqual(x.closed,mode==='switch'?['copy']:[],mode);
  }
});

test('知乎提示已保存但独立回读缺标题时仍然待核对',async()=>{
  const early=await trial('early');
  assert.equal(early.opens,1);
  assert.equal(early.result.ok,false);
});
