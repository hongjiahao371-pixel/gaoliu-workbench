'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const crypto=require('node:crypto');
const source=fs.readFileSync(require.resolve('../app'),'utf8');
const section=source.slice(source.indexOf('async function uploadOneImageToZhihuOnce('),source.indexOf('/* 知乎：其他稿件'));
function fixture(once,overrides={}){
  const ctx={resolveImgSourceBuffer:src=>({buf:Buffer.from(src),mime:'image/png'}),
    crypto,sleep:async()=>{},...overrides};
  vm.runInNewContext(section,ctx);
  if(once)ctx.uploadOneImageToZhihuOnce=once;
  return ctx.prepareZhihuHtml;
}
const img=i=>'<img src="/api/media/'+i+'.png">';
test('知乎 32 张图片并发上限为 3，重复图片复用，正文顺序保持不变',async()=>{
  let active=0,peak=0,calls=0;
  const prepare=fixture(async (page,buf)=>{
    calls++;
    peak=Math.max(peak,++active);
    await new Promise(resolve=>setImmediate(resolve));
    active--;
    return 'https://example.invalid'+buf.toString();
  });
  const ids=[...Array(32).keys(),1,0];
  const r=await prepare({},ids.map(img).join(''));
  assert.equal(peak,3);
  assert.equal(calls,32);
  assert.equal(r.uploaded,32);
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
  assert.equal(started,5);
  assert.equal(finished,2);
  assert.equal(r.total,29);
  assert.equal(r.uploaded,2);
  assert.match(r.errors[0],/第 1 张.*上传超时/);
});
test('不同文件名、相同内容的图片共享在途及已完成的结果，下一篇重新处理',async()=>{
  const calls=[];
  const prepare=fixture(async (_,buf)=>{
    const id=buf.toString();
    calls.push(id);
    if(id==='a')await new Promise(resolve=>setImmediate(resolve));
    return 'https://example.invalid/'+id;
  },{resolveImgSourceBuffer:src=>({buf:Buffer.from(/[24]\.png$/.test(src)?'b':'a'),mime:'image/png'})});
  const progress=[];
  // 0、1 并发等待 a；2 很快完成 b，3 暂时等待 a；4 复用已经完成的 b。
  const input=[0,1,2,3,4].map(img).join('');
  const r=await prepare({},input,x=>progress.push(x));
  assert.deepEqual(calls,['a','b']);
  assert.equal(r.total,5);
  assert.equal(r.uploaded,5);
  assert.equal(r.errors.length,0);
  assert.deepEqual([...r.html.matchAll(/<img src="https:\/\/example.invalid\/(.)"/g)].map(m=>m[1]),['a','a','b','a','b']);
  assert.ok(progress.some(x=>x.includes('复用同图')));
  assert.equal(progress.at(-1),'知乎配图 5/5');
  await prepare({},input);
  assert.deepEqual(calls,['a','b','a','b']);
});
test('知乎上传进度只记录真实阶段，重试和平台缓存命中不提前计入完成数',async()=>{
  for(const hit of [false,true]){
    let requests=0,uploads=0;
    const steps=[],waits=[];
    const prepare=fixture(null,{
      cdp:{evaluate:async (_,expr)=>{
        if(expr.includes('image_hash')){
          if(++requests===1)throw Error('连接超时');
          return {upload_file:{image_id:1,state:hit?1:0,object_key:'unused'},
            upload_token:{access_id:'dummy',access_key:'dummy',access_token:'dummy'}};
        }
        if(expr.includes('/uploading_status'))return true;
        return 'https://example.invalid/ok.png';
      }},
      AbortSignal,fetch:async()=>{uploads++;return {ok:true};},
      sleep:async ms=>waits.push(ms)
    });
    const r=await prepare({},img(0),x=>steps.push(x));
    assert.equal(r.uploaded,1);
    assert.deepEqual(waits,[700]);
    assert.equal(uploads,hit?0:1);
    assert.ok(steps.slice(0,-1).every(x=>x.startsWith('知乎配图 0/1')));
    assert.ok(steps.some(x=>x.includes('等待重试 1/2')));
    assert.ok(steps.some(x=>x.includes('重试 1/2，申请上传凭证')));
    assert.equal(steps.some(x=>x.includes('上传原图')),!hit);
    assert.equal(steps.some(x=>x.includes('确认上传结果')),!hit);
    assert.ok(steps.at(-2).includes('等待转码'));
    assert.equal(steps.at(-1),'知乎配图 1/1');
  }
});
test('知乎某图最终失败后，等待重试的图和仍在途的图均停止重试，不覆盖首错',async()=>{
  const calls=[0,0,0,0],steps=[];
  let wake,rejectLate;
  const prepare=fixture(async (_,buf)=>{
    const i=Number(buf.toString().match(/(\d+)\.png$/)[1]);
    calls[i]++;
    if(i===0)throw Error('暂时超时');
    if(i===1)return '无效地址';
    return new Promise((_,reject)=>{rejectLate=reject;});
  },{sleep:()=>new Promise(resolve=>{wake=resolve;})});
  const result=prepare({},[0,1,2,3].map(img).join(''),x=>steps.push(x));
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(steps.at(-1),/第 2 张失败/);
  wake();
  rejectLate(Error('较晚的失败'));
  const r=await result;
  assert.deepEqual(calls,[1,1,1,0]);
  assert.equal(r.errors.length,1);
  assert.match(r.errors[0],/第 2 张.*未返回有效图片地址/);
  assert.match(steps.at(-1),/第 2 张失败/);
  assert.equal(r.uploaded,0);
});

// 在内存中执行真实的封面检查表达式。正文图片与封面同域，不能凭域名判断成功。
const coverSection=source.slice(source.indexOf('async function uploadCoverForPlatform('),source.indexOf('const draftTabs ='));
const preview=(path,props={})=>({
  src:'https://picx.zhimg.com/'+path, complete:true, naturalWidth:300,
  closest:()=>null, checkVisibility:()=>true, getBoundingClientRect:()=>({width:300,height:200}), ...props
});
async function checkCover(frames,{custom=false,missing=false}={}){
  let index=0,writes=0;
  const ctx={
    sleep:async()=>{}, ensureCompatibleCover:async(_,cov)=>cov,
    rules:custom?{zhihu:{coverInput:'#custom'}}:{},
    cdp:{
      async setFileInputFiles(_,selectors){
        writes++;
        if(custom) assert.equal(selectors[0],'#custom');
        return {ok:!missing};
      },
      async evaluate(_,expr){
        const frame=frames[Math.min(index++,frames.length-1)];
        const document={querySelectorAll(selector){
          const hits=selector.includes('.UploadPicture-wrapper img')?frame.images:[];
          return selector.includes('img[src*=zhimg]')?[preview('body.jpg'),...hits]:hits;
        }};
        document.querySelector=selector=>document.querySelectorAll(selector)[0];
        return vm.runInNewContext(expr,{
          URL,document,
          location:new URL(frame.path||'/p/123/edit','https://zhuanlan.zhihu.com'),
          performance:{timeOrigin:frame.time||1}
        });
      }
    }
  };
  vm.runInNewContext(coverSection,ctx);
  const result=await ctx.uploadCoverForPlatform({},'zhihu',{filePath:'test.png'},{});
  assert.equal(writes,1);
  return result;
}
test('知乎正文图、原有封面、临时预览及未加载的图片不能确认封面更新',async()=>{
  const old={images:[preview('old.jpg?signature=1',{complete:false})]};
  for(const images of [
    [], [preview('old.jpg?signature=2')], [preview('new.jpg',{src:'blob:local'})],
    [preview('new.jpg',{naturalWidth:0})], [preview('new.jpg',{complete:false})],
    [preview('new.jpg',{checkVisibility:()=>false})], [preview('new.jpg',{src:'https://zhimg.com.example.invalid/image.jpg'})],
    [preview('new.jpg',{closest:q=>q.includes('.DraftEditor-root')})],
    [preview('new.jpg'),preview('other.jpg')]
  ]){
    const result=await checkCover([old,{images}]);
    assert.equal(result.ok,false);
    assert.match(result.reason,/尚未确认/);
  }
});
test('知乎自定义控件同样需核对原编辑页，只选择一次文件',async()=>{
  const blank={images:[]},next={images:[preview('new.jpg')]};
  for(const frame of [blank,{...next,time:2},{...next,path:'/p/456/edit'}]){
    assert.equal((await checkCover([blank,frame],{custom:true})).ok,false);
  }
  assert.equal((await checkCover([blank,next],{missing:true})).ok,false);
  for(const custom of [false,true]){
    const result=await checkCover([blank,blank,next],{custom});
    assert.equal(result.ok,true);
    assert.match(result.detail,/封面区已显示新图/);
  }
});

test('知乎在凭证、上传、确认或转码的任一步跳过，只等在途操作，不再发新请求',async()=>{
  for(const target of ['凭证','上传','确认','转码']){
    let skip=false,release;
    const calls=[], steps=['凭证','上传','确认','转码'];
    async function gate(name,value) {
      calls.push(name);
      if (name===target) await new Promise(resolve=>{release=resolve;});
      return value;
    }
    const prepare=fixture(null,{
      cdp:{evaluate:async (_,expr)=>{
        if(expr.includes('image_hash'))return gate('凭证',{upload_file:{image_id:1,state:0,object_key:'unused'},
          upload_token:{access_id:'dummy',access_key:'dummy',access_token:'dummy'}});
        if(expr.includes('/uploading_status'))return gate('确认',true);
        return gate('转码','');
      }},
      AbortSignal,fetch:()=>gate('上传',{ok:true})
    });
    const pending=prepare({},img(0),null,()=>skip);
    await new Promise(resolve=>setImmediate(resolve));
    skip=true;
    release();
    const result=await pending;
    assert.deepEqual(calls,steps.slice(0,steps.indexOf(target)+1));
    assert.equal(result.uploaded,0);
    assert.equal(result.html,img(0));
  }
});
