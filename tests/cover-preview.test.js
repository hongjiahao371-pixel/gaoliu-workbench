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

test('头条等待延迟三图稳定，上传后再次核对，不把回退成三图判作成功',async()=>{
  for(const revert of [true,false]){
    let time=0,clickedAt=null,uploads=0;
    const cdp={
      async evaluate(page,expr){
        if(expr.includes('function openToutiaoCover')){
          assert.ok(time>=7500);
          return {ok:true,drawer:true};
        }
        if(expr.includes('function acceptToutiaoCover')){
          if(clickedAt===null){clickedAt=time;return {clicked:true};}
          return {done:true};
        }
        assert.match(expr,/function inspectCover/);
        const single=clickedAt!==null&&(!revert||time-clickedAt<1600);
        const pics=single?['new']:time<5000?['a']:['a','b','c'];
        return {path:'/editor',doc:1,sources:pics,visible:pics};
      },
      async setFileInputFiles(){uploads++;return {ok:true};}
    };
    const ctx={rules:{},cdp,ensureCompatibleCover:async(_,file)=>file,sleep:async ms=>{time+=ms;}};
    vm.runInNewContext(upload,ctx);
    const r=await ctx.uploadCoverForPlatform({},'toutiao',{filePath:'test.png'},{},()=>{},1);
    assert.equal(r.ok,!revert);
    assert.equal(uploads,1);
  }
});

test('头条只在同一空白草稿中切换单图并替换自动封面，侧栏须有预览且只能确认一次',async()=>{
  const start=upload.indexOf('async function openToutiaoCover(');
  const code=upload.slice(start,upload.indexOf('    const prep =',start));
  const events=[];
  const shown={offsetWidth:50,offsetHeight:20};
  let checked=false, opened=false, active=false, ready=false, count=3;
  const label={...shown,textContent:'单图',innerText:'单图',
    closest:()=>({querySelector:()=>checked}),click:()=>{events.push('single');checked=true;count=1;}};
  const trigger={textContent:'替换',hasAttribute:()=>false,closest:()=>null,querySelector:()=>null,
    scrollIntoView(){},click:()=>{events.push('replace');opened=true;}};
  const root={isConnected:true,querySelector:s=>s==='img',
    querySelectorAll:s=>s.includes('radio')?[label]:s.includes('replace')?[trigger]:Array(count)};
  const tab={...shown,textContent:'上传图片',classList:{contains:()=>active},click:()=>{events.push('upload');active=true;}};
  const button={...shown,textContent:'确定',innerText:'确定',closest:()=>null,
    click:()=>{events.push('confirm');opened=false;}};
  const panel={...shown,contains:()=>true,querySelector:()=>tab,
    querySelectorAll:s=>s==='img'?[{...shown,complete:true,naturalWidth:ready?1440:0}]:[button]};
  const document={
    querySelector:s=>s==='.article-cover'?root:shown,
    querySelectorAll:s=>s==='.mp-ic-img-drawer'?(opened?[panel]:[]):s.includes('tabs-header')?[tab]:
      s==='.article-cover'?[root]:s==='file'?[shown]:[]
  };
  const ctx={document,location:new URL('https://mp.toutiao.com/profile_v4/graphic/publish'),performance:{timeOrigin:1},setTimeout:fn=>fn()};
  vm.runInNewContext(code,ctx);
  assert.equal((await ctx.openToutiaoCover(2,true,'file')).ok,false);
  assert.equal((await ctx.openToutiaoCover(1,false,'file')).autoFilled,true);
  assert.deepEqual(events,[]);
  assert.equal((await ctx.openToutiaoCover(1,true,'file')).drawer,true);
  assert.deepEqual(events,['single','replace','upload']);
  assert.equal(ctx.acceptToutiaoCover(1,false).clicked,undefined);
  ready=true;
  button.textContent='确定并发布';
  assert.equal(ctx.acceptToutiaoCover(1,false).clicked,undefined);
  button.textContent='确定';
  assert.equal(ctx.acceptToutiaoCover(1,false).clicked,true);
  assert.equal(ctx.acceptToutiaoCover(1,true).done,true);
  assert.deepEqual(events,['single','replace','upload','confirm']);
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
