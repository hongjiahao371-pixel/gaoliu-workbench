'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const PF = require('../platform');
const code = require('node:fs').readFileSync(require.resolve('../app'),'utf8');
const section = code.slice(code.indexOf('async function confirmHeyboxList('),code.indexOf('async function fillOne('));
const site = 'https://creator.xiaoheihe.cn/creator';
const draft = site+'/editor/draft/article/123?draft_session_id=test';
const list = site+'/drafts';
const task = {id:'one',platform:'xiaoheihe',delivery:'draft',title:'本次文章',rich:true,bodyHtml:'<p>内容</p>'};

async function trial(mode) {
  const page = {id:'original',url:mode==='old'?site+'/editor/edit/article/123':draft};
  const source = {...page};
  let opened,reads=0,clicks=0,closed=[],calls=0,reopened=0,readbacks=0;
  let probes=0,firstPass=0,saves=0;
  const delayed=mode.startsWith('delay-');
  const copyUrl=site+'/editor/edit/article/987';
  const shown = innerText => ({offsetWidth:60,offsetHeight:20,checkVisibility:()=>true,innerText});
  const row = title => ({...shown(''),querySelector:sel=>({...shown({
    '.creator-drafts__content':title,
    '.creator-drafts__meta':mode==='stale'?'上次编辑 2分钟前':'上次编辑 刚刚',
    '.creator-drafts__type':mode==='video'?'视频':'文章'
  }[sel]),textContent:title,closest:()=>mode==='button',querySelector:()=>null,click(){
    reopened++;
    opened.url=mode==='wrong-route'?site+'/creator':copyUrl;
  }})});
  const cdp = {
    async pages(){return [source,...(opened?[opened]:[])];},
    async openTab(url){
      calls++;
      assert.equal(url,list);
      opened={id:'copy',url:mode==='redirect'?site:list};
      return mode==='reuse'?source.id:opened.id;
    },
    async closeTab(id){closed.push(id);},
    async activate(id){assert.equal(id,source.id);},
    async evaluate(pg,expr) {
      if(expr.includes('"phase":"save"')){
        saves++;
        if(delayed && saves===1) return {state:'waiting',clicked:false,awaitingControl:true};
        clicks++;
        source.url=list;
        return {state:'waiting',clicked:mode!=='noclick'};
      }
      if(expr.includes('"phase":"probe"')){
        assert.equal(clicks,0);
        probes++;
        if (mode==='delay-timeout'||probes===1) return {state:'waiting',clicked:false,awaitingControl:true};
        if (mode==='delay-ambiguous') return {state:'manual',clicked:false};
        if (mode==='delay-already') return {state:'waiting',clicked:true,controlReady:true};
        if (mode==='delay-unsure') return {state:'waiting',controlReady:true};
        return {state:'waiting',clicked:false,controlReady:true};
      }
      if(expr.includes('"phase":"check"')) return {state:'manual'};
      if(expr.includes('function fillInEditor')) {
        if (pg.id==='copy') {
          readbacks++;
          assert.match(expr,/"checkOnly":true/);
          return {verified:mode!=='truncated',layoutWarning:'行距'};
        }
        firstPass++;
        return {verified:mode!=='mismatch' && !(mode==='delay-changed'&&firstPass>1),layoutWarning:'字号'};
      }
      if(expr.includes('function images(')) {
        const body={offsetWidth:100,innerText:mode==='blank'?'':'内容',querySelectorAll:()=>mode==='extra'?[{}]:[]};
        return vm.runInNewContext(expr,{document:{readyState:'complete',querySelector:()=>body},location:{href:pg.url},navigator:{onLine:true}});
      }
      reads++;
      const document = {readyState:'complete',querySelectorAll(sel){
        if(sel.startsWith('[role=alert]')) return mode==='dialog'?[shown('验证')]:[];
        const items=[row(mode===pg.id?'别的文章':task.title)];
        if(mode==='duplicate') items.push(row(task.title));
        return items;
      }};
      return vm.runInNewContext(expr,{document,location:{href:pg.url},navigator:{onLine:mode!=='offline'}});
    }
  };
  const ctx={PF,cdp,findDraftTab:async()=>source,sleep:async()=>{},require:require('node:module').createRequire(require.resolve('../app'))};
  vm.runInNewContext(section,ctx);
  const result=await ctx.savePlatformDraft(task,page,PF.pBy('xiaoheihe'),{id:'a'},()=>{});
  assert.equal(clicks,mode==='mismatch'||(delayed&&mode!=='delay-ok')?0:1);
  if (delayed) {
    assert.equal(saves,mode==='delay-ok'?2:1);
    assert.equal(firstPass,['delay-ok','delay-changed'].includes(mode)?2:1);
    assert.equal(probes,mode==='delay-timeout'?12:2);
  } else assert.equal(probes,0);
  if(['noclick','mismatch','old'].includes(mode)) assert.equal(calls,0);
  assert.ok(reopened<=1);
  assert.deepEqual(closed,opened && !['reuse','redirect','wrong-route','blank','extra','truncated'].includes(mode)?['copy']:[]);
  if (result.ok) {
    assert.equal(reads,2);
    assert.equal(reopened,1);
    assert.equal(readbacks,1);
    assert.equal(result.layoutWarning,'字号，行距');
    assert.match(result.detail,/文章标题/);
  }
  return result.ok;
}
test('小黑盒回到草稿箱后独立核对新稿，只点击一次',async()=>{
  assert.equal(await trial('ok'),true);
});
test('小黑盒等待按钮仅做只读检查，就绪后复核正文才允许首次点击并独立回读',async()=>{
  assert.equal(await trial('delay-ok'),true);
  for (const mode of ['delay-timeout','delay-ambiguous','delay-already','delay-unsure','delay-changed'])
    assert.equal(await trial(mode),false,mode);
});
test('未点击、旧页、旧条目、重复标题或两页结果不一致，不能确认',async()=>{
  for(const mode of ['noclick','mismatch','old','redirect','reuse','stale','video','dialog','duplicate','copy','original','offline','button','wrong-route','blank','extra','truncated'])
    assert.equal(await trial(mode),false,mode);
});
test('空白的既有小黑盒编辑页不写入',()=>{
  const check=require('../draft_guard').checkEmpty;
  const fields={body:{matches:()=>true,value:''}};
  const result=vm.runInNewContext('('+check.toString()+')(fields,false,"xiaoheihe",()=>false)',
    {fields,location:new URL(site+'/editor/edit/article/123')});
  assert.equal(result.empty,false);
  assert.match(result.reason,/保留现有草稿/);
});
