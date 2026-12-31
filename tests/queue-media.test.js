'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../app'),'utf8');
const section=source.slice(source.indexOf('async function localizeHtmlExternalImages('),source.indexOf('/* 微信正文图'));
const img=src=>'<img src="'+src+'">';
test('批内共享成功的外链图，失败可恢复，最多三路并发，下一批重新获取',async()=>{
  let active=0,peak=0;
  const calls=[],ctx={DATA:'fixture',IMP:{async downloadMediaFromUrl(_,url){
    calls.push(url);
    peak=Math.max(peak,++active);
    await new Promise(resolve=>setImmediate(resolve));
    active--;
    if(url.endsWith('4.png')&&calls.length<=5)throw Error('offline');
    return {url:'/api/media/'+url.split('/').pop().split('?')[0]};
  }}};
  vm.runInNewContext(section,ctx);
  const urls=[0,1,2,3,4,0].map(i=>'https://example.invalid/'+i+'.png'+(i===0?'?a=1&amp;b=2':''));
  const html=urls.map(img).join(''),cache=new Map();
  const first=await ctx.localizeHtmlExternalImages(html,null,cache);
  assert.equal(peak,3);
  assert.equal(calls.length,5);
  assert.equal(calls[0],'https://example.invalid/0.png?a=1&b=2');
  assert.ok(first.includes(img(urls[4])));
  // 断开的外链跨站可以重试。已获取的四张不用重复下载。
  const local=[0,1,2,3,4,0].map(i=>img('/api/media/'+i+'.png')).join('');
  assert.equal(await ctx.localizeHtmlExternalImages(html,null,cache),local);
  assert.equal(calls.length,6);
  assert.equal(await ctx.localizeHtmlExternalImages(html),local);
  assert.equal(calls.length,11);
});

function transfer(buffer,stopAt){
  const page=vm.createContext({window:{}}),steps=[];
  let commands=0,skip=false;
  const ctx={cdp:{async evaluate(_,expr){
    if(++commands===stopAt)skip=true;
    return vm.runInContext(expr,page);
  }}};
  vm.runInNewContext(section,ctx);
  ctx.resolveImgSourceBuffer=src=>({mime:'image/png',buf:buffer(src)});
  return {
    send:html=>ctx.stageLocalMediaInPage({},html,msg=>steps.push(msg),()=>skip),
    steps,window:page.window,count:()=>commands
  };
}
test('32 张普通配图每张只发一条页面指令，原图字节不变，重复引用不重复传输',async()=>{
  const urls=Array.from({length:32},(_,i)=>'/api/media/'+i+'.png');
  const ctx=transfer(src=>Buffer.from(src));
  const result=await ctx.send([...urls,urls[0]].map(img).join(''));
  assert.equal(result.staged,32);
  assert.equal(ctx.count(),33);
  for(const src of urls)assert.equal(ctx.window.__glMediaPool[src],'data:image/png;base64,'+Buffer.from(src).toString('base64'));
  assert.match(ctx.steps.at(-1),/32\/32/);
});
test('大图保留分片，跳过后不继续发送下一片，缺图立即停止并给出序号',async()=>{
  const src='/api/media/0.png',buf=Buffer.alloc(1800001,5);
  const normal=transfer(()=>buf),skipped=transfer(()=>buf,3);
  assert.equal((await normal.send(img(src))).staged,1);
  assert.equal(normal.count(),5);
  assert.equal(normal.window.__glMediaPool[src],'data:image/png;base64,'+buf.toString('base64'));
  assert.equal((await skipped.send(img(src))).staged,0);
  assert.equal(skipped.count(),3);
  const missing=transfer(s=>s===src?null:Buffer.from(s));
  await assert.rejects(missing.send(['/api/media/1.png',src,'/api/media/2.png'].map(img).join('')),/第 2\/3 张配图本地图片缺失/);
  assert.equal(missing.count(),2);
});
