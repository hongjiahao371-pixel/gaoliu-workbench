'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const script=require('node:fs').readFileSync(require.resolve('../heybox/empty-cards.js'),'utf8');
const site='https://creator.xiaoheihe.cn';
const edit=site+'/creator/editor/edit/article/123';
const api='https://api.xiaoheihe.cn';
const info=api+'/bbs/app/link/edit/info?link_id=123';
const cards=api+'/game/link/card_data?post_card_ids=';
const json=(parts=[{type:'html',text:'<p>正文</p>'}])=>({status:'ok',result:{link:{text:JSON.stringify(parts)}}});
function setup(href=edit) {
  let now=1;
  const location=new URL(href);
  class XHR extends EventTarget {
    open(method,url,...args){ this.call=[method,url,...args]; }
    complete(data,status=200,asText=false) {
      this.status=status;
      this.responseType=asText?'text':'json';
      this.responseText=JSON.stringify(data);
      this.response=data;
      this.dispatchEvent(new Event('load'));
    }
  }
  const window={};
  window.top=window;
  vm.runInNewContext(script,{URL,XMLHttpRequest:XHR,location,window,performance:{now:()=>now}});
  function start(url=info,method='GET',...args) {
    const req=new XHR();
    req.open(method,url,...args);
    return req;
  }
  return {start,location,expire(){now+=16000;}};
}
test('小黑盒只为刚读回的同一篇无工具卡文章提供一次空集合，不回显文章、查询串或账号信息',()=>{
  for(const asText of [true,false]) {
    const {start}=setup();
    assert.equal(start(cards).call[1],cards);
    const article=start();
    assert.equal(article.call[1],info);
    article.complete(json(),200,asText);
    const local=start(cards+'&extra=never-copy-this').call[1];
    assert.ok(local.startsWith('data:application/json'));
    assert.deepEqual(JSON.parse(decodeURIComponent(local.split(',')[1])),{result:{tool_cards:[]}});
    assert.equal(start(cards).call[1],cards);
  }
});
test('真实卡片、非空编号、异站和所有写操作都保持原样',()=>{
  for(const [url,method,async] of [[cards+'A','GET',true],[cards+'&post_card_ids=','GET',true],
      [cards.replace(api,api+'.example.invalid'),'GET',true],[cards,'GET',false],[cards,'POST',true],
      [api+'/bbs/app/api/link/post','POST',true],[api+'/game/link/card_data','GET',true]]) {
    const {start}=setup();
    start().complete(json());
    assert.deepEqual(start(url,method,async).call,[method,url,async]);
  }
  for(const data of [json([{type:'html'},{type:'tool_card'}]),json([{type:'html',tool_card:{}}]),
      json([]),json([null]),{status:'failed',result:json().result},{status:'ok',result:{link:{text:'bad'}}}]) {
    const {start}=setup();
    start().complete(data);
    assert.equal(start(cards).call[1],cards);
  }
});
test('未登录、已切换文章、并发旧响应、超时或新建文章不会命中兼容逻辑',()=>{
  for(const mode of ['403','navigate','expired','mismatch','race','create','foreign']) {
    const {start,location,expire}=setup(mode==='create'?edit.replace('/edit/','/draft/'):
      mode==='foreign'?edit.replace(site,site+'.example.invalid'):edit);
    const article=start(mode==='mismatch'?info+'4':info);
    if(mode==='race')start().complete(json([{type:'html'},{type:'tool_card'}]));
    article.complete(json(),mode==='403'?403:200);
    if(mode==='navigate')location.pathname+='/next';
    if(mode==='expired')expire();
    assert.equal(start(cards).call[1],cards,mode);
  }
});
