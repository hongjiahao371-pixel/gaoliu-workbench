'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const code = require('node:fs').readFileSync(require.resolve('../platform'), 'utf8');
const start = code.indexOf('  async function awaitZhihuImages(root)');
const waitForImages = '(' + code.slice(start, code.indexOf('\n  }',start) + 4) + ')(root)';
const write = 'https://zhuanlan.zhihu.com/write';
const edit = 'https://zhuanlan.zhihu.com/p/1234567890123456789/edit';

// 在可控时钟下执行实际注入函数，不连接平台。初始图片没有 src，complete 也可能为真。
async function simulate(opt={}) {
  const location = {href:opt.initial || write};
  const window = {[Symbol.for('gaoliu.draft.feedback')]:{key:'zhihu',href:opt.session||write}};
  let now = opt.elapsed || 0, ticks = 0;
  const visits = [];
  const images = Array.from({length:34},(_,i)=>({
    complete:true,naturalWidth:0,currentSrc:'',getAttribute:()=>null,
    scrollIntoView(){
      visits.push(i);
      if (i===0 && (opt.broken || !visits.includes(33))) return;
      this.currentSrc = 'https://'+(i%2?'pic-private.zhihu.com':'pic1.zhimg.com')+'/file'+i;
      this.naturalWidth = 800;
    }
  }));
  const item=(value,visible=true)=>({innerText:value,closest:()=>null,contains:()=>false,checkVisibility:()=>visible});
  const paragraph=item('正文示例，字数：0');
  const root={isConnected:true,querySelectorAll:()=>images,contains:el=>el===paragraph};
  const document={visibilityState:'visible',body:{},createTreeWalker(){
    const label=item('字数：');
    label.parentElement=item('字数：'+(opt.zero || ticks<opt.delay?'0':'100'));
    const nodes=[paragraph,item('字数：0',false),label].map(el=>({parentElement:el,nodeValue:el.innerText}));
    return {nextNode:()=>nodes.shift()};
  }};
  const wait=async ms=>{
    now+=ms;
    if(++ticks===1) location.href=opt.next||edit;
    if(ticks===2 && opt.second) location.href=opt.second;
    if(ticks===3 && opt.detached) root.isConnected=false;
    if(ticks===4 && opt.hidden) document.visibilityState='hidden';
  };
  const result=await vm.runInNewContext(waitForImages,
    {window,document,root,location,src:{images:34},started:0,Date:{now:()=>now},wait});
  return {result,visits,now};
}

test('知乎允许首次分配编号，轮流加载 34 张图，不因正文或隐藏的字数提示误拦',async()=>{
  const r=await simulate({delay:38,elapsed:45000});
  assert.equal(r.result,true);
  assert.equal(r.visits.length,35);
  assert.equal(r.visits[34],0);
  assert.equal(r.now,45000+240*38);
  assert.equal((await simulate({initial:edit})).result,true);
});
test('知乎跳站、换稿、额外参数、切回新建页、后台标签和失效编辑器均停止',async()=>{
  for(const opt of [
    {next:edit.replace('zhihu.com','example.invalid')},{next:edit+'?id=1'},
    {next:edit.replace('/edit','/publish')},{second:edit.replace('123','456')},{second:write},
    {initial:edit,next:edit.replace('123','456')},{detached:true},{hidden:true}
  ]) assert.equal((await simulate(opt)).result,false,JSON.stringify(opt));
});
test('知乎等待受限，外部计数一直为零或图片始终未加载均不通过',async()=>{
  for(const opt of [{zero:true},{broken:true,elapsed:45000},{elapsed:74000}]){
    const r=await simulate(opt);
    assert.equal(r.result,false);
    assert.ok(r.now<74240);
    assert.ok(r.now-(opt.elapsed||0)<40240);
  }
});
