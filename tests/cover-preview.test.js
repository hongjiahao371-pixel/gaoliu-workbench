'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../app'),'utf8');
const upload = source.slice(source.indexOf('async function uploadCoverForPlatform('),source.indexOf('const draftTabs ='));
const roots = {toutiao:'.article-cover',baijiahao:'.form-item-cover',smzdm:'.my-cover',yidian:'.cover-setter'};

// 仅模拟页面控件。真正的封面读回和确认按钮查找仍在 VM 执行。
async function simulate(key,mode){
  if(key==='smzdm')return simulateSmzdm(mode);
  let writes=0, clicks=0, unsafe=0;
  const rect=()=>({width:300,height:200});
  const button={innerText:'确认',getBoundingClientRect:rect,click(){clicks++;}};
  const unrelated={...button,innerText:'保存',click(){unsafe++;}};
  const modal={getBoundingClientRect:rect,querySelector:()=>true,querySelectorAll:()=>[button]};
  const image=()=>({
    src:mode==='blob' && writes?'blob:temporary':'https://img.example.invalid/'+(writes && mode!=='old'?'new':'old')+'.jpg?v='+writes,
    complete:mode!=='loading',naturalWidth:300,checkVisibility:()=>mode!=='hidden',
    getBoundingClientRect:rect,closest:()=>null
  });
  const document={
    querySelector(s){
      if(s==='.cover-setter .cover-item') return {querySelector:image};
      if(s.startsWith(roots[key]) && s.includes('img')) return image();
      return null;
    },
    querySelectorAll(s){
      if(s.startsWith(roots[key]) && s.includes(' img')) return [image()];
      if(s.startsWith('button,')||s.startsWith('.footer ')) return [unrelated];
      if(mode==='timeout') return [];
      if(s.startsWith('.upload-image-dialog button') && (!clicks||mode==='sticky')) return [button];
      if(s.startsWith('.confirm-btns') && mode==='sticky') return [modal];
      if(s.includes('crop') && s.includes('button') && mode==='sticky' && key==='yidian') return [button];
      if(s==='.cheetah-modal-content' && (!clicks||mode==='sticky')) return [modal];
      if(s==='.cover-selector .pre-img-item') return [{querySelectorAll:()=>[{...button,innerText:'设为封面图'}]}];
      return [];
    }
  };
  const ctx={rules:{},ensureCompatibleCover:async(_,file)=>file,sleep:async()=>{},cdp:{
    activate:async()=>{},
    setFileInputFiles:async()=>{writes++;return {ok:true};},
    evaluate:async(_,expression)=>{
      const script=new vm.Script(expression);
      if(expression.startsWith('(async function')) {
        if(key==='yidian') return 0;
        return {ok:true,autoFilled:mode==='auto'};
      }
      return script.runInNewContext({document,URL,location:new URL('https://example.invalid/editor'),
        performance:{timeOrigin:mode==='changed' && writes ? 2 : 1}});
    }
  }};
  vm.runInNewContext(upload,ctx);
  const r=await ctx.uploadCoverForPlatform({},key,{filePath:'test.png'},{});
  assert.equal(unsafe,0);
  assert.equal(writes,mode==='auto'?0:1);
  assert.ok(clicks <= (mode==='sticky' && key==='yidian' ? 2 : 1), '不得反复点击确认');
  return r;
}
for(const key of Object.keys(roots)){
  test(key+' 仅本次编辑页已加载的新封面可通过，超时和未确认时提示人工核对',async()=>{
    for(const mode of ['old','loading','hidden','blob','changed','timeout','sticky']){
      const r=await simulate(key,mode);
      assert.equal(r.ok,false,mode);
      assert.match(r.reason,/核对/);
    }
    const ok=await simulate(key,'new');
    assert.equal(ok.ok,true,JSON.stringify(ok));
    assert.match(ok.detail,/新图/);
  });
}
test('头条已有平台默认图也不能声明指定封面生效',async()=>{
  assert.equal((await simulate('toutiao','auto')).ok,false);
});

// 值得买同时挂载隐藏裁剪框和其他图片工具。严格模拟真实的文件、选图、裁剪、回读顺序。
async function simulateSmzdm(mode){
  const events=[];
  let polls=0;
  const file='.upload-container .btn-item input[type=file]';
  const box=(props={})=>({
    getBoundingClientRect:()=>({width:300,height:180}), checkVisibility:()=>true, closest:()=>null,
    scrollIntoView(){}, matches:()=>false, click:()=>events.push('unexpected'), ...props
  });
  const hidden=box({checkVisibility:()=>false});
  const picture=box({querySelectorAll:s=>s==='.upload-cover'?[box({
    innerText:mode==='wrong-action'?'删除图片':'设为封面图',click:()=>events.push('set')
  })]:[]});
  const dialog=box({
    innerText:mode==='wrong-dialog'?'编辑正文图片':'编辑封面图\n确认',
    querySelectorAll(s){
      if(s!=='button.ok-btn')return [];
      const disabled=++polls<3 || mode==='disabled';
      const ok=box({innerText:'确认', disabled,click:()=>events.push(disabled?'unsafe':'confirm')});
      return mode==='ambiguous'?[ok,ok]:[hidden,ok];
    }
  });
  const document={
    querySelector:()=>hidden,
    querySelectorAll(s){
      if(s.startsWith('.my-cover .img-cover'))return [box({click:()=>events.push('open')})];
      if(s===file){
        const input={closest:q=>q==='.upload-container'?box():null};
        return mode==='multi-file'?[input,input]:[input];
      }
      if(s==='.upload-container .pics .pic-item'){
        if(mode==='previous')return [picture];
        if(!events.includes('file') || mode==='timeout')return [];
        return mode==='multi'?[picture,picture]:[picture];
      }
      if(s==='.el-dialog.cover-crop-dialog'){
        if(!events.includes('set') || (events.includes('confirm') && mode!=='sticky')) return [hidden];
        return [hidden,dialog];
      }
      if(s==='.my-cover .image-url img'){
        const changed=events.includes('confirm') && mode!=='old';
        return [box({
          src:mode==='blob' && changed?'blob:temporary':'https://img.example.invalid/'+(changed?'new':'old')+'.jpg',
          naturalWidth:300,complete:mode!=='loading',checkVisibility:()=>mode!=='hidden'
        })];
      }
      return [box({innerText:'确认'})]; // 非目标抽屉和全局确认控件不可点击。
    }
  };
  const ctx={rules:{},ensureCompatibleCover:async(_,f)=>f,sleep:async()=>{},cdp:{
    activate:async()=>{},
    setFileInputFiles:async(_,selectors)=>{
      events.push(selectors.length===1 && selectors[0]===file?'file':'unsafe');
      return {ok:true,matched:1};
    },
    evaluate:async(_,expr)=>vm.runInNewContext(expr,{document,URL,
      location:new URL('https://post.smzdm.com/editor'),
      performance:{timeOrigin:mode==='changed' && events.includes('file')?2:1}})
  }};
  vm.runInNewContext(upload,ctx);
  const result=await ctx.uploadCoverForPlatform({},'smzdm',{filePath:'test.png'},{});
  const actions=['open','file','set','confirm'];
  const count=['multi-file','previous'].includes(mode)?1 :
    ['timeout','changed','multi','wrong-action'].includes(mode)?2 :
    ['disabled','ambiguous','wrong-dialog'].includes(mode)?3 : 4;
  assert.deepEqual(events,actions.slice(0,count),mode);
  return result;
}
test('值得买仅在唯一图片和专用裁剪弹窗中操作，确认启用后只点击一次',async()=>{
  for(const mode of ['previous','multi-file','multi','disabled','wrong-action','ambiguous','wrong-dialog']){
    const r=await simulateSmzdm(mode);
    assert.equal(r.ok,false,mode);
    assert.match(r.reason,/核对/);
  }
});
