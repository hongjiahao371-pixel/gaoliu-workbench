'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
const source = html.slice(html.indexOf('var acctSig='), html.indexOf('function isDemoAcc('));

function fixture() {
  const timers = new Set(), calls = [];
  const ui = vm.createContext({
    exitingAccount:false, tabDraftKey:'a', state:{tasks:[]}, tasksRevision:'v1', accounts:{},
    conn:{}, lastPushJob:null, isPushing:false, view:'dispatch', paints:0,
    paintConn(){ ui.paints++; }, render(){}, $(){return {classList:{contains:()=>true}};},
    AbortController, setTimeout(fn){timers.add(fn);return fn;}, clearTimeout(fn){timers.delete(fn);},
    api(url,{signal}) {
      return new Promise(resolve=>calls.push({url,signal,resolve}));
    }
  });
  vm.runInContext(source,ui);
  async function reply(url, fields) {
    const call = calls.shift();
    assert.equal(call?.url, '/api/'+url);
    call.resolve({ok:true,...fields});
    await new Promise(resolve=>setImmediate(resolve));
  }
  return {ui, calls, reply, timers};
}

test('慢响应跨过多次 6 秒定时刷新仍能显示，没有请求堆积',async()=>{
  assert.match(html,/setInterval\(pollOnTimer,6000\)/);
  const {ui,calls,reply,timers}=fixture();
  const pending=ui.pollOnTimer();
  ui.pollOnTimer();
  assert.equal(calls.length,1);
  await reply('status',{tasksRevision:'v2'});
  await reply('accounts',{accounts:{zhihu:{loggedIn:true}}});
  ui.pollOnTimer();
  ui.pollOnTimer();
  await reply('tasks',{tasksRevision:'v2',tasks:[{id:'new'}]});
  await pending;
  assert.equal(ui.state.tasks[0].id,'new');
  assert.equal(ui.accounts.zhihu.loggedIn,true);
  assert.equal(ui.paints,1);
  assert.equal(calls.length,0);
  assert.equal(timers.size,0);
});

test('主动刷新优先，迟到的旧响应不能覆盖新数据',async()=>{
  const {ui,calls,reply}=fixture();
  const first=ui.pollOnTimer();
  await reply('status',{tasksRevision:'v2'});
  const late=calls.splice(0);
  const second=ui.poll();
  assert.ok(late.every(call=>call.signal.aborted));
  await reply('status',{tasksRevision:'v3'});
  await reply('accounts',{accounts:{new:true}});
  await reply('tasks',{tasks:[{id:'new'}],tasksRevision:'v3'});
  await second;
  for(const call of late)call.resolve({ok:true,accounts:{old:true},tasks:[],tasksRevision:'v2'});
  await first;
  assert.equal(ui.tasksRevision,'v3');
  assert.equal(ui.state.tasks[0].id,'new');
  assert.equal(ui.accounts.new,true);
});

test('退出或切换账号后丢弃尚未返回的推送进度和台账',async()=>{
  for(const change of [{exitingAccount:true},{tabDraftKey:'b'}]){
    const {ui,reply}=fixture();
    ui.lastPushJob={id:'j',status:'running'};
    const pending=ui.poll();
    await reply('status',{tasksRevision:'v2'});
    await reply('accounts',{accounts:{old:true}});
    await reply('tasks',{tasks:[{id:'old'}],tasksRevision:'v2'});
    Object.assign(ui,change);
    await reply('push-progress?jobId=j',{job:{id:'j',status:'done'}});
    await pending;
    assert.equal(ui.paints,0);
    assert.equal(ui.lastPushJob.status,'running');
    assert.equal(ui.tasksRevision,'v1');
    assert.equal(ui.accounts.old,undefined);
  }
});

test('轮询期间手动标记、恢复备份或收到新推送结果，保留新列表和账号',async()=>{
  const {ui,reply}=fixture();
  const pending=ui.poll();
  await reply('status',{tasksRevision:'v2'});
  ui.state.tasks=[{id:'manual'}];
  ui.accounts={fresh:true};
  await reply('accounts',{accounts:{old:true}});
  await reply('tasks',{tasks:[],tasksRevision:'v2'});
  await pending;
  assert.equal(ui.state.tasks[0].id,'manual');
  assert.equal(ui.accounts.fresh,true);
  const next=ui.poll();
  await reply('status',{tasksRevision:'v2'});
  ui.tasksRevision='v3';
  await reply('accounts',{});
  await reply('tasks',{tasks:[],tasksRevision:'v2'});
  await next;
  assert.equal(ui.tasksRevision,'v3');
});

test('请求超时后释放定时轮询，下一轮能重新连接',async()=>{
  const {ui,timers,calls,reply}=fixture();
  const pending=ui.poll();
  const call=calls.shift();
  call.signal.addEventListener('abort',()=>call.resolve({ok:false}));
  [...timers][0]();
  await pending;
  assert.equal(ui.conn.offline,true);
  const next=ui.pollOnTimer();
  await reply('status',{tasksRevision:'v1'});
  await reply('accounts',{});
  await next;
  assert.equal(ui.conn.ok,true);
  assert.equal(timers.size,0);
});

const pushSource=html.slice(html.indexOf('async function pushKeys('),html.indexOf('async function pushAll('));
test('台账先于推送回执刷新时仅重新查询，不沿用旧的成功状态或再次投递',async()=>{
  for(const mode of ['已同步','回执不符','查询失败']){
    const old={id:'t1',platform:'zhihu',status:'filled'};
    const pending={...old,status:'pending'};
    let starts=0,reads=0;
    const job={id:'j',status:'running',items:[]};
    const ui=vm.createContext({
      state:{tasks:[old]},lastPushJob:null,tasksRevision:'v0',unsaved:false,isPushing:false,
      exitingAccount:false,tabDraftKey:'u',view:'workbench',results:{zhihu:{}},conn:{},
      $:()=>null,paintConn(){},toast(){},AbortController,
      setTimeout(fn,ms){if(ms<2000)fn();},clearTimeout(){},
      async submitTasks(){
        starts++;
        return {ok:true,jobId:'j',job,since:'v0',tasksRevision:'v1',changedTasks:[pending]};
      },
      async api(url){
        assert.ok(url.endsWith('?jobId=j&since=v1'));
        // 进度读取中途，另一条台账请求先返回。测试与末次回执不同的中间状态。
        ui.tasksRevision='v2';
        ui.state.tasks=[old];
        const item={id:old.id,platform:'zhihu',outcome:'filled',state:mode==='回执不符'?'failed':'done'};
        return {ok:true,job:{...job,status:'done',items:[item]},since:'v1',changedTasks:[old],tasksRevision:'v3'};
      }
    });
    vm.runInContext(source+pushSource,ui);
    ui.poll=async()=>{
      reads++;
      if(mode!=='查询失败'){ui.tasksRevision='v3';ui.state.tasks=[{...old,note:'新回执'}];}
    };
    const result=await ui.pushKeys([],false,old);
    assert.equal(starts,1);
    assert.equal(reads,2);
    if(mode==='已同步')assert.equal(result[0]?.note,'新回执');
    else assert.equal(result.length,0);
  }
});
