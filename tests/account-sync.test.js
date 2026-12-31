'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const app = require.resolve('../app');
const load = require('node:module').createRequire(app);
const PF = require('../platform');

// 在内存中调用实际 HTTP 处理程序。只读模拟标签页，不启动服务和真实浏览器。
function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'gl-sync-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'data','accounts.json');
  fs.mkdirSync(path.dirname(file));
  const saved={account:'上次的昵称',loggedIn:true,followers:'20',syncedAt:1,url:'https://mp.weixin.qq.com/cgi-bin/home?token=123'};
  fs.writeFileSync(file,JSON.stringify({wechat:saved}));
  const browser={connected:true,pages:[{url:saved.url}],read:()=>null};
  let handler;
  class CDP {
    async reachable(){return browser.connected;}
    async pages(){if(browser.listError)throw Error('内部错误');return browser.pages;}
    async evaluate(page){return browser.read(page);}
  }
  const context=vm.createContext({
    __dirname:root,Buffer,URL,console,setTimeout,clearTimeout,
    process:{env:{HOST:'127.0.0.1',PORT:'8787',NO_BROWSER:'1',GL_TEST_OPEN:'1'},on(){}},
    require(name){
      if(name==='http')return {createServer(fn){handler=fn;return {on(){},listen(){}};}};
      if(name==='./cdp')return {CDP};
      return load(name);
    }
  });
  vm.runInContext(fs.readFileSync(app,'utf8'),context);
  async function check(route='accounts/check') {
    const req={method:route==='accounts'?'GET':'POST',url:'/api/'+route,headers:{host:'127.0.0.1:8787'},socket:{remoteAddress:'127.0.0.1'}};
    let result;
    const res={setHeader(){},end(data){result=JSON.parse(data);}};
    await handler(req,res);
    assert.equal(res.statusCode,200);
    return result;
  }
  return {browser,check,saved,read:()=>JSON.parse(fs.readFileSync(file,'utf8')).wechat,
    busy:value=>vm.runInContext('fillBusy='+Boolean(value),context)};
}
test('无浏览器、标签已关闭、页面超时或尚未加载，旧账号信息可查但不会报本轮登录成功',async t=>{
  for(const route of ['accounts/check','syncnow']) {
    const {browser,check,saved,read}=fixture(t);
    const page=browser.pages[0];
    for(const state of ['断连','取页失败','已关页','采集超时','加载不全','变更页面','仅演示']) {
      browser.connected=state!=='断连';
      browser.listError=state==='取页失败';
      browser.pages=state==='已关页'?[]:state==='仅演示'?[{url:'http://127.0.0.1:8787/__demo?platform=wechat'}]:[page];
      browser.read=pg=>{
        if(state==='采集超时')throw Error('采集超时');
        if(state==='加载不全')return {url:pg.url,account:'',loggedIn:false,looksLogin:false};
        return {url:state==='变更页面'?pg.url+'#new':pg.url,account:'模拟',loggedIn:true};
      };
      const r=await check(route);
      assert.equal(r.ok,false,state);
      assert.equal(r.states.wechat.status,'unverified',state);
      assert.equal(r.states.wechat.account,'');
      assert.equal(r.checked,0);
      assert.equal(r.loggedIn,0);
      assert.equal(r.lastSync,0);
      assert.match(r.error,/未能核对/);
      assert.equal(r.accounts.wechat.account,saved.account);
      assert.ok(!JSON.stringify(r).includes('token=123'));
      assert.deepEqual(read(),saved,state);
    }
  }
});

test('部分页面读取失败时，已核对数、登录数和失败数只按正式平台计数',async t=>{
  const {browser,check,read,saved}=fixture(t);
  browser.pages.push({url:PF.pBy('zhihu').url},{url:PF.pBy('toutiao').url});
  browser.read=page=>{
    const key=PF.matchPlatform(page.url).key;
    if(key==='wechat')throw Error('无响应');
    if(key==='zhihu')return {url:page.url,account:'已识别昵称',loggedIn:true};
    return {url:page.url,looksLogin:true,loggedIn:false};
  };
  const r=await check();
  assert.equal(r.ok,true);
  assert.equal(r.checked,2);
  assert.equal(r.loggedIn,1);
  assert.equal(r.unverified,1);
  assert.match(r.message,/核对 2 个平台，1 个已登录，另有 1 个未能核对/);
  assert.equal(r.states.wechat.status,'unverified');
  assert.equal(r.states.wechat.opened,true);
  assert.equal(r.states.zhihu.status,'logged_in');
  assert.equal(r.states.toutiao.status,'not_logged_in');
  assert.equal(r.states.qie.status,'unopened');
  assert.deepEqual((await check('accounts')).verifiedKeys,['zhihu']);
  assert.deepEqual(read(),saved);
  browser.pages=[];
  const again=await check('syncnow');
  assert.equal(again.ok,false);
  assert.equal(again.lastSync,r.lastSync);
  assert.equal(again.loggedIn,0);
  assert.equal(again.states.zhihu.status,'unverified');
  assert.deepEqual((await check('accounts')).verifiedKeys,[]);
});

test('同步重入或推送中止检测，不把旧昵称当作本次成功结果，结束后可重新核对',async t=>{
  const {browser,check,busy,read,saved}=fixture(t);
  let release,started;
  const barrier=new Promise(resolve=>{started=resolve;});
  browser.read=pg=>new Promise(resolve=>{release=()=>resolve({url:pg.url,account:'待检查的昵称'});started();});
  const pending=check();
  await barrier;
  const second=await check('syncnow');
  assert.equal(second.ok,false);
  assert.match(second.error,/同步进行中/);
  assert.equal(second.states.wechat.status,'unverified');
  busy(true);
  release();
  for(const result of [await pending,await check()]){
    assert.equal(result.ok,false);
    assert.match(result.error,/处理稿件/);
    assert.equal(result.states.wechat.status,'unverified');
  }
  assert.deepEqual(read(),saved);
  busy(false);
  browser.read=pg=>({url:pg.url,loggedIn:true,account:'重新登录'});
  const fresh=await check();
  assert.equal(fresh.ok,true);
  assert.equal(fresh.loggedIn,1);
  assert.equal(fresh.states.wechat.account,'重新登录');
  assert.deepEqual((await check('accounts')).verifiedKeys,['wechat']);
  browser.connected=false;
  await check();
  assert.deepEqual((await check('accounts')).verifiedKeys,[]);
  assert.equal(read().account,'重新登录');
});
