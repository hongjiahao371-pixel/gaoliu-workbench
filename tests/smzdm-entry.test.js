'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../app'), 'utf8');
const selection = source.slice(source.indexOf('const draftTabs ='), source.indexOf('async function confirmWechatDraft('));
const home = {id:'home', url:'https://post.smzdm.com/tougao/'};
const old = {id:'existing', url:'https://post.smzdm.com/edit/A10'};
const fresh = {id:'new', url:'https://post.smzdm.com/edit/X20', openerId:home.id};

// 在内存中执行注入的首页检查脚本。历史编辑页即使显示为空，也不能成为新建结果。
function fixture(opt = {}) {
  const steps = [], pages = opt.pages || [home,old];
  let launched = false, round = 0;
  const entry = {
    href:opt.href || 'javascript:;',
    innerText:opt.text || '发布新文章',
    textContent:opt.hiddenText || opt.text || '发布新文章',
    getAttribute(name){ return name === 'href' ? this.href : null; },
    matches:s => s === 'a.release-new.J_create_draft[data-editor-switch]' && !opt.wrong,
    getBoundingClientRect:()=>({width:100,height:30}),
    checkVisibility:()=>!opt.hidden,
    closest:s=>opt.inForm && s.includes('form'),
    querySelector:()=>opt.child,
    click(){ steps.push('click'); launched = true; }
  };
  const document = {
    readyState:'complete',
    querySelectorAll(selector) {
      if (selector === 'a.release-new') return opt.duplicate ? [entry,entry] : [entry];
      return opt.blocker && selector.includes(opt.blocker) ? [entry] : [];
    }
  };
  const cdp = {
    async pages(){
      if (!launched) return pages;
      round++;
      return opt.after ? opt.after(round) : [...pages,fresh];
    },
    async openTab(link){
      steps.push('open:'+link);
      launched=true;
      return fresh.id;
    },
    async evaluate(page, expr) {
      if (expr === 'guard') {
        steps.push('guard:'+page.id);
        if (opt.restored && steps.filter(s=>s.startsWith('guard:')).length === 2)
          return {empty:false,reason:'正文已有内容'};
        return {empty:true};
      }
      assert.equal(page.id, home.id);
      return vm.runInNewContext(expr,{
        document, location:{href:opt.current || page.url}, getComputedStyle:()=>({pointerEvents:'auto'})
      });
    }
  };
  const ctx = {cdp, PF:require('../platform'), URL, sleep:async()=>{},
    require(name){ assert.equal(name,'./draft_guard');return {guardExpr:()=>'guard'}; }};
  vm.runInNewContext(selection,ctx);
  return {steps, select:()=>ctx.selectDraftEditor({platform:'smzdm',delivery:'draft'},old,{},opt.auto!==false,()=>{})};
}

test('值得买只点一次投稿首页新建入口，识别延迟出现的独立新标签，两次检查空白',async()=>{
  const f=fixture({after:n=>[home,old,n<3?{...fresh,url:'about:blank'}:fresh]});
  assert.equal(await f.select(),fresh);
  assert.deepEqual(f.steps,['click','guard:new','guard:new']);
});

test('值得买旧版直达链接仍仅新开一次，不触发首页点击',async()=>{
  const f=fixture({href:fresh.url});
  assert.equal(await f.select(),fresh);
  assert.deepEqual(f.steps,['open:'+fresh.url,'guard:new','guard:new']);
});

test('错误页面、表单、弹窗、编辑器、混合按钮和非新建动作均不得点击',async()=>{
  for (const opt of [
    {pages:[old]},{pages:[old,home,{...home,id:'duplicate'}]}, {current:old.url},
    {current:home.url+'?article=old'},{inForm:true},{blocker:'[role=dialog]'},{blocker:'textarea'},
    {blocker:'[contenteditable=true]'},{child:true},{wrong:true},{hidden:true},{duplicate:true},
    {href:'javascript:publish()'},{href:'https://example.invalid/edit/X20'},{href:old.url+'?v=1'},
    {text:'发布文章'},{hiddenText:'发布新文章 立即发布'},{auto:false}
  ]) {
    const f=fixture(opt);
    await assert.rejects(f.select());
    assert.deepEqual(f.steps,[],JSON.stringify(opt));
  }
});

test('值得买新建未打开、来源错误、原稿复用或多个新编辑页时拒绝选择且不重试点击',async()=>{
  for (const after of [
    ()=>[home,old], ()=>[old,fresh], ()=>[home,{...fresh,id:old.id}],
    ()=>[home,old,{...fresh,url:old.url}], ()=>[home,old,{...fresh,openerId:'other'}],
    ()=>[home,old,fresh,{...fresh,id:'another'}], ()=>[home,old,{...fresh,url:fresh.url+'/publish'}],
    n=>[home,old,fresh,...(n>1?[{...fresh,id:'another'}]:[])],
    n=>[home,old,n>1?{...fresh,url:fresh.url+'2'}:fresh]
  ]) {
    const f=fixture({after});
    await assert.rejects(f.select());
    assert.equal(f.steps.filter(s=>s==='click').length,1);
    assert.ok(!f.steps.includes('guard:existing'));
  }
});

test('值得买新页延迟恢复旧稿，停止并保留原稿',async()=>{
  const f=fixture({restored:true});
  await assert.rejects(f.select(),/已保留原稿/);
  assert.deepEqual(f.steps,['click','guard:new','guard:new']);
});
