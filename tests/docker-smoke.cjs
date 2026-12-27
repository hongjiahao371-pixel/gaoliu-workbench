'use strict';
// 由 docker-smoke.sh 经标准输入执行。仅在隔离、无挂载的新容器内创建临时管理员。
const assert = require('node:assert/strict');
assert.equal(process.env.GL_ISOLATED_SMOKE, '1', '请使用 tests/docker-smoke.sh');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const { CDP } = require('./cdp');
const wait=n=>new Promise(r=>setTimeout(r,n)), base='http://127.0.0.1:8787';
// 仅由 docker-smoke.sh 在 --network none 内运行。为模拟页面提供本地固定数据，
// 验证打包后的 Chromium 真正加载了兼容脚本，不触及平台或任何现有草稿。
async function checkHeybox(c) {
  const host='https://creator.xiaoheihe.cn';
  const pageUrl=host+'/creator/editor/edit/article/123';
  const info='https://api.xiaoheihe.cn/bbs/app/link/edit/info?link_id=123';
  const cards='https://api.xiaoheihe.cn/game/link/card_data?post_card_ids=';
  const id=await c.openTab('about:blank');
  const pg=(await c.pages()).find(x=>x.id===id);
  assert(pg && pg.url==='about:blank');
  const ws=new WebSocket(pg.webSocketDebuggerUrl);
  let count=0,seq=0;
  const send=(method,params)=>ws.send(JSON.stringify({method,params,id:++seq}));
  try {
    await require('node:events').once(ws,'open');
    ws.addEventListener('message',ev=>{
      const m=JSON.parse(ev.data);
      if(m.method!=='Fetch.requestPaused')return;
      const {requestId,request}=m.params;
      const reply=(mime,text)=>send('Fetch.fulfillRequest',{requestId,responseCode:200,
        responseHeaders:[{name:'Content-Type',value:mime},{name:'Access-Control-Allow-Origin',value:host}],
        body:Buffer.from(text).toString('base64')});
      if(request.method==='GET' && request.url===pageUrl)
        return reply('text/html','<title>offline-test</title>');
      if(request.method==='GET' && request.url===info)
        return reply('application/json',JSON.stringify({status:'ok',result:{link:{text:'[{"type":"html","text":"test"}]'}}}));
      if(request.url===cards)count++;
      send('Fetch.failRequest',{requestId,errorReason:'Failed'});
    });
    send('Fetch.enable',{patterns:[{urlPattern:'*'}]});
    send('Page.navigate',{url:pageUrl});
    for(let i=0;i<40;i++) {
      await wait(150);
      if(await c.evaluate(pg,'document.title==="offline-test"').catch(()=>false))break;
    }
    assert.equal(await c.evaluate(pg,'document.title'),'offline-test');
    const result=await c.evaluate(pg,'('+ (async (info,cards)=>{
      const get=url=>new Promise(resolve=>{
        const xhr=new XMLHttpRequest();
        xhr.open('GET',url,true);
        xhr.onload=()=>resolve(JSON.parse(xhr.responseText));
        xhr.onerror=()=>resolve(null);
        xhr.send();
      });
      await get(info);
      return get(cards);
    }).toString()+')(...'+JSON.stringify([info,cards])+')');
    assert.deepEqual(result,{result:{tool_cards:[]}},'Chromium did not apply the empty-card compatibility script');
    assert.equal(count,0);
    console.log('Heybox empty-card handling in isolated Chromium OK');
  } finally {
    ws.close();
    await c.closeTab(id);
  }
}
let session='';
async function request(url,body,expected=200,cookie=session){
  const res=await fetch(base+url,{method:body?'POST':'GET',headers:{cookie,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  if(res.status!==expected)throw Error(url+' HTTP '+res.status);
  if(res.headers.get('set-cookie'))session=res.headers.get('set-cookie').split(';')[0];
  return res.headers.get('content-type')?.includes('application/json') ? await res.json() : await res.text();
}
(async()=>{
  const c=new CDP(9222);
  for(let n=0;n<100;n++) {
    const ready = await fetch(base+'/api/auth/state').then(r=>r.ok).catch(()=>false);
    if (ready && await c.reachable()) break;
    await wait(750);
  }
  const start=await request('/api/auth/state');
  assert(!(start.authenticated));
  assert((await request('/')).includes('authForm'));
  await request('/api/store',null,401);await request('/remote/vnc.html',null,401);
  console.log('anonymous UI, API, VNC OK');
  assert.equal(start.initialized, false);
  await checkHeybox(c);
  const pass=crypto.randomBytes(24).toString('hex');
  const setupKey=execFileSync(process.execPath, ['auth-cli.js','init'], {encoding:'utf8'}).trim();
  await request('/api/auth/setup',{username:'offline_owner',password:pass,setupKey});
  const owner=session;
  assert((await request('/api/status')).browser);
  assert((await request('/api/store')).user.username==='offline_owner');
  session='';
  await request('/api/auth/login',{username:'offline_owner',password:pass});
  const second=session;
  const id=await c.openTab(base+'/');
  await wait(600);
  const page=(await c.pages()).find(p=>p.id===id);
  const ev=(s)=>c.evaluate(page,s,12000);
  await c.command(page.webSocketDebuggerUrl,'Network.setCookie',{name:'gl_session',value:second.split('=')[1],httpOnly:true,path:'/',url:base+'/'});
  await c.command(page.webSocketDebuggerUrl,'Page.reload',{ignoreCache:true});
  let ok=false;
  for(let i=0;i<35;i++){
    await wait(300);
    if(await ev('!!window.conn?.ok && !!document.querySelector("#accountButton:not([hidden])")').catch(()=>false)){ok=true;break;}
  }
  assert(ok,'workbench with session did not open');
  await ev('document.getElementById("btnVnc").click();true');
  const state='(()=>{const doc=document.getElementById("vncFrame")?.contentDocument;return {cls:doc?.documentElement.className,canvas:doc?.querySelector("canvas")?.width, status:doc?.querySelector("#noVNC_status")?.textContent?.slice(0,130),resources:doc?.defaultView.performance.getEntriesByType("resource").length}})()';
  let snap;
  for(let i=0;i<45;i++){
    await wait(370);snap=await ev(state).catch(()=>null);
    if(snap?.cls?.includes('noVNC_connected') && snap.canvas>100) break;
  }
  console.log('Remote canvas width',snap?.canvas);
  if(!(snap?.cls?.includes('noVNC_connected')&&snap.canvas>100))throw Error('VNC failed');
  const me=await request('/api/auth/me',null,200,owner);
  assert(me.sessions.some(x=>!x.current));
  await request('/api/auth/revoke',{others:true},200,owner);
  await request('/api/store',null,401,second);
  await wait(2250);
  const after=await ev(state).catch(()=>null);
  assert(!after?.cls?.includes('noVNC_connected'));
  console.log('VNC connected and revoked OK');
  session=owner;
  let r=await request('/api/selftest');assert(r.pass&&r.pickPass,'browser selftest');
  await request('/api/open?platform=toutiao&demo=1');
  await wait(900);
  const beforeDemo=await request('/api/tasks');
  const dr=await request('/api/demo/rehearse',{platform:'toutiao'});
  assert(dr.ok && dr.demo && dr.detail.includes('模拟'));
  assert.deepEqual(await request('/api/tasks'),beforeDemo);
  const events=(await request('/api/auth/me')).events;
  assert(events.some(e=>e.action.includes('模拟存稿')));
  assert(!events.some(e=>e.action.includes('已存草稿')));
  console.log('profile, selftest, draft, audit OK');
  await request('/api/auth/logout',{});
  await request('/api/status',null,401,owner);
  console.log('offline integration OK');
})().catch(err=>{console.error(err.message);process.exitCode=1});
