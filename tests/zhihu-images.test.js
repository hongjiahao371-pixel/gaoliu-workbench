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
