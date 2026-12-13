'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../app'),'utf8');
const section=source.slice(source.indexOf('async function uploadOneImageToZhihu(page'),source.indexOf('/* 知乎：其他稿件'));
function fixture(once){
  const ctx={resolveImgSourceBuffer:src=>({buf:Buffer.from(src),mime:'image/png'}),
    uploadOneImageToZhihuOnce:once,sleep:async()=>{}};
  vm.runInNewContext(section,ctx);
  return ctx.prepareZhihuHtml;
}
const img=i=>'<img src="/api/media/'+i+'.png">';
test('知乎 29 张图片并发上限为 2，重复图片复用，正文顺序保持不变',async()=>{
  let active=0,peak=0,calls=0;
  const prepare=fixture(async (page,buf)=>{
    calls++;
    peak=Math.max(peak,++active);
    await new Promise(resolve=>setImmediate(resolve));
    active--;
    return 'https://example.invalid'+buf.toString();
  });
  const ids=[...Array(29).keys(),1,0];
  const r=await prepare({},ids.map(img).join(''));
  assert.equal(peak,2);
  assert.equal(calls,29);
  assert.equal(r.uploaded,29);
  assert.deepEqual([...r.html.matchAll(/<img src="https:\/\/example.invalid\/api\/media\/(\d+).png"/g)].map(m=>Number(m[1])),ids);
});
test('知乎连续上传失败后停止派发剩余配图，等待在途请求收尾',async()=>{
  let started=0,finished=0;
  const prepare=fixture(async (page,buf)=>{
    started++;
    if(buf.toString().endsWith('0.png'))throw new Error('上传超时');
    await new Promise(resolve=>setImmediate(resolve));
    finished++;
    return 'https://example.invalid/photo.png';
  });
  const r=await prepare({},[...Array(29).keys()].map(img).join(''));
  assert.equal(started,4);
  assert.equal(finished,1);
  assert.equal(r.total,29);
  assert.equal(r.uploaded,1);
  assert.match(r.errors[0],/第 1 张.*上传超时/);
});
