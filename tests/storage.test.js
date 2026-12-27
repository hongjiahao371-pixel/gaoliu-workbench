'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const storage = require('../storage');

function tmp(t) {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'gaoliu-store-'));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  return root;
}
async function setup(t) {
  const root = tmp(t);
  const data = path.join(root, 'data');
  fs.mkdirSync(data);
  const source = path.join(__dirname, '..');
  for (const name of fs.readdirSync(source).filter(n => n.endsWith('.js'))) fs.copyFileSync(path.join(source, name), path.join(root, name));
  const server = net.createServer().listen(0,'127.0.0.1');
  await once(server,'listening');
  const port = server.address().port;
  server.close();
  await once(server,'close');
  const child = spawn(process.execPath, ['app.js'], { cwd:root,
    env:{ ...process.env, NO_BROWSER:'1',GL_TEST_OPEN:'1', DOCKER_MODE:'0', VNC_PORT:'0', HOST:'127.0.0.1', PORT:String(port), CDP_PORT:'1', AUTH_PASSWORD:'' }
  });
  t.after(async () => { if(child.exitCode === null){ child.kill(); await once(child,'exit'); } });
  const base = 'http://127.0.0.1:' + port + '/api/';
  await once(child.stdout,'data');
  async function api(route, payload, status = 200) {
    const response = await fetch(base + route, payload === undefined ? {} : {
      method:'POST', body:typeof payload === 'string' ? payload : JSON.stringify(payload),
      headers:{ 'Content-Type':'application/json' }
    });
    const obj = await response.json();
    assert.equal(response.status, status, route + ' ' + (obj.error||''));
    return obj;
  }
  return { data, api, disk:()=>storage.load(path.join(data,'store.json')) };
}

test('读取损坏库时保留原件，原子更新失败也不得直接改写原件', t => {
  const f=path.join(tmp(t),'store.json');
  assert.deepEqual(storage.load(f, []), []);
  fs.writeFileSync(f,'{');
  assert.throws(()=>storage.load(f,{}),/停止加载/);
  const rename=fs.renameSync;
  try {
    fs.renameSync=()=>{throw new Error('模拟只读磁盘');};
    assert.throws(()=>storage.save(f,{docs:[]}),/只读/);
  } finally { fs.renameSync=rename; }
  assert.equal(fs.readFileSync(f,'utf8'),'{');
  assert.deepEqual(fs.readdirSync(path.dirname(f)),['store.json']);
});

test('长稿和 151 篇稿件完整保存，拒绝旧页面覆盖与无效 JSON，台账版本不变', async t => {
  const { api, disk } = await setup(t);
  const snapshot=await api('store');
  const docs=Array.from({length:151},(_,i)=>({id:'x'+i,raw:i?'正文':'正文'.repeat(700000)}));
  const result=await api('store',{docs, revision:snapshot.revision});
  assert.ok(result.ok && !result.tasks);
  assert.equal((await api('tasks')).tasksRevision,snapshot.tasksRevision);
  await api('store',{revision:snapshot.revision,docs:[]},409);
  await api('store','{',400);
  await api('store',{docs:[null],revision:result.revision},400);
  assert.deepEqual(disk().docs,docs);
  await api('store',{revision:result.revision,topics:[{id:'topic',title:'选题'}]});
  assert.equal(disk().docs.length,151);
});

test('密钥不下发、不带到新接口，空输入不覆盖，支持显式清除', async t => {
  const { api, disk } = await setup(t);
  const {revision}=await api('store');
  await api('store',{revision,settings:{ai:{apiKey:'synthetic-only'}}});
  const snapshot=await api('store');
  assert.equal(snapshot.store.settings.ai.hasKey,true);
  assert.ok(!JSON.stringify(snapshot).includes('synthetic-only'));
  const r=await api('store',{revision:snapshot.revision,settings:snapshot.store.settings});
  assert.equal(disk().settings.ai.apiKey,'synthetic-only');
  const next=await api('store',{revision:r.revision,settings:{ai:{baseUrl:'https://example.invalid'}}});
  assert.equal(disk().settings.ai.apiKey,'');
  const assigned=await api('store',{revision:next.revision,settings:{ai:{apiKey:'temporary'}}});
  await api('store',{revision:assigned.revision,settings:{ai:{clearKey:true}}});
  assert.equal(disk().settings.ai.apiKey,'');
});

test('导入前快照、恢复、重名备份与损坏备份保护', async t => {
  const {api,disk}=await setup(t);
  const init=await api('store');
  const r=await api('store',{docs:[{id:'first',raw:'原稿'}],revision:init.revision});
  const manual=await api('backups/now',{});
  const again=await api('backups/now',{});
  assert.notEqual(again.created.name,manual.created.name);
  await api('backup/import',{docs:[{id:'same'},{id:'same'}],revision:r.revision},400);
  const imported=await api('backup/import',{docs:[{id:'second',raw:'导入'}],revision:r.revision});
  assert.equal(disk().docs[0].raw,'导入');
  const before=imported.backups.find(b=>b.kind==='pre_restore');
  assert.ok(before);
  await api('backups/restore',{name:before.name,revision:imported.revision,tasksRevision:'stale'},409);
  const restored=await api('backups/restore',{name:before.name,revision:imported.revision,tasksRevision:imported.tasksRevision});
  assert.equal(restored.store.docs[0].raw,'原稿');
  assert.equal(disk().docs[0].raw,'原稿');
});

test('导入旧台账需核对最新版本，近两小时的待办不会变成自动补填任务', async t => {
  const {api,disk}=await setup(t);
  const {revision,tasksRevision}=await api('store');
  const tasks=[{id:'old',platform:'zhihu',status:'pending',delivery:'fill',createdAt:Date.now(),note:''}];
  await api('backup/import',{docs:[],tasks,revision},409);
  await api('backup/import',{docs:[],tasks,revision,tasksRevision:'stale'},409);
  const imported=await api('backup/import',{docs:[],tasks,revision,tasksRevision});
  assert.notEqual(imported.tasksRevision,tasksRevision);
  assert.match(disk().tasks[0].note,/来自备份/);
});

test('媒体清理保留模板、历史快照、当前编辑及最近上传，只移除无引用旧图', async t => {
  const {data,api}=await setup(t);
  const media=path.join(data,'media');
  fs.mkdirSync(media);
  for (const n of ['in-backup','in-template','in-draft','expired','recent']) {
    const f=path.join(media,n+'.jpg');
    fs.writeFileSync(f,'synthetic');
    if (n!=='recent') fs.utimesSync(f,1000,1000);
  }
  const snapshot=await api('store');
  const first=await api('store',{revision:snapshot.revision,docs:[{id:'old',raw:'/api/media/in-backup.jpg'}]});
  await api('backups/now',{});
  const second=await api('store',{revision:first.revision,docs:[],settings:{templates:{defaultHeader:'/api/media/in-template.jpg'}}});
  assert.equal((await api('media/stats')).stats.orphanCount,2);
  const payload={revision:second.revision,keepUrls:['/api/media/in-draft.jpg']};
  payload.preview=(await api('media/stats',payload)).stats.preview.cleanup;
  const bad=path.join(data,'backups','bad.json');
  fs.writeFileSync(bad,'{');
  await api('media/cleanup',payload,500);
  assert.equal(fs.readdirSync(media).length,5);
  fs.unlinkSync(bad);
  assert.equal((await api('media/cleanup',payload)).removed,1);
  assert.equal(fs.existsSync(path.join(media,'expired.jpg')),false);
  assert.equal(fs.readdirSync(media).length,4);
});

test('跨设备登记、过期名单、回收站恢复和同名保护', async t => {
  const {data,api}=await setup(t);
  const {revision}=await api('store');
  const media=path.join(data,'media');
  fs.mkdirSync(media);
  const stats=async()=>(await api('media/stats')).stats;
  const plan=async()=>({revision,preview:(await stats()).preview.cleanup});
  const add=name=>{
    const file=path.join(media,name);
    fs.writeFileSync(file,'synthetic');
    fs.utimesSync(file,1000,1000);
  };
  add('a.png');
  const before=await plan();
  await api('media/keep',{keepUrls:['/api/media/a.png']});
  assert.equal((await stats()).orphanCount,0);
  await api('media/cleanup',before,409);
  add('b.png');
  const old=await plan();
  add('c.png');
  await api('media/cleanup',old,409);
  await api('media/cleanup',{revision},409);
  assert.equal(fs.readdirSync(media).length,3);
  const info=await api('media/cleanup',await plan());
  assert.deepEqual(fs.readdirSync(media),['a.png']);
  assert.equal(info.stats.trashCount,2);
  assert.equal(info.freedBytes,0);
  const imp=require('../importer');
  assert.equal(fs.readFileSync(imp.resolveMediaFile(data,'b.png').filePath,'utf8'),'synthetic');
  assert.equal((await api('media/purge',{revision,preview:info.stats.preview.purge})).changed,0);
  const restore={revision,preview:info.stats.preview.restore};
  add('b.png');
  await api('media/restore',restore,409);
  fs.unlinkSync(path.join(media,'b.png'));
  const undo=await api('media/restore',restore);
  assert.equal(undo.changed,2);
  assert.equal(undo.stats.trashCount,0);
  assert.equal(undo.stats.orphanCount,0);
  assert.equal(fs.readdirSync(media).length,3);
  assert.ok(storage.collectMedia({raw:'/api/cover/b.png'},[],[]).media.has('b.png'));
});
