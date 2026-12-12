'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const crypto = require('node:crypto');
const { createRemote } = require('../remote');

// 全部测试使用两个临时回环 HTTP 服务，不连接任何桌面或真实平台。
const cookie = 'test=temporary-session';
async function fixture(t) {
  const seen = [];
  const state = { active:true };
  const sockets = new Set();
  async function listen(server) {
    server.on('connection', socket => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      socket.on('error', () => socket.destroy());
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return server.address().port;
  }
  const backend = http.createServer((req, res) => {
    seen.push(req);
    if (req.url.includes('missing')) res.statusCode = 404;
    if (req.url.includes('redirect')) res.writeHead(302, { Location:'/' });
    else res.setHeader('Set-Cookie', 'not_for_client=1');
    res.end('mock asset');
  });
  backend.on('upgrade', (req, socket) => {
    seen.push(req);
    const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] +
      '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    if (state.revokeDuringHandshake) state.active = false;
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + accept + '\r\nSec-WebSocket-Protocol: binary\r\n' +
      'Set-Cookie: not_for_client=2\r\n\r\n' + 'hello');
    socket.pipe(socket);
  });
  const port = await listen(backend);
  const remote = createRemote({ port, authorize:req => {
    if (state.broken) throw new Error('模拟暂时无法读取会话');
    return req.headers.cookie === cookie && state.active ? { id:'device' } : null;
  } });
  const gateway = http.createServer(remote.handle);
  gateway.on('upgrade', remote.upgrade);
  const front = await listen(gateway);
  t.after(() => {
    remote.close();
    for (const socket of sockets) socket.destroy();
    gateway.close();
    backend.close();
  });
  const origin = 'http://127.0.0.1:' + front;
  function send(path, headers = {}, method = 'GET') {
    return new Promise((resolve, reject) => {
      const req = http.request({ hostname:'127.0.0.1', port:front, method, path, headers, agent:false });
      req.on('error', reject);
      req.on('response', res => {
        let body = '';
        res.on('data', data => { body += data; });
        res.on('end', () => resolve({ code:res.statusCode, headers:res.headers, body }));
      });
      req.on('upgrade', (res, socket, head) => {
        socket.on('error', () => {});
        resolve({ code:res.statusCode, headers:res.headers, socket, head });
      });
      req.end();
    });
  }
  function upgrade(overrides = {}, path = '/remote/websockify') {
    const headers = { Origin:origin, Cookie:cookie, Authorization:'private', Connection:'Upgrade',
      Upgrade:'websocket', 'Sec-WebSocket-Key':crypto.randomBytes(16).toString('base64'),
      'Sec-WebSocket-Protocol':'binary', 'Sec-WebSocket-Version':'13', ...overrides };
    for (const key of Object.keys(headers)) if (headers[key] === null) delete headers[key];
    return send(path, headers);
  }
  return { seen, send, origin, upgrade, state, remote };
}

test('远程浏览器静态文件同源鉴权，凭据和查询参数不转交', async t => {
  const { seen, send, origin } = await fixture(t);
  const page = '/remote/vnc.html?autoconnect=1&resize=scale&path=remote%2Fwebsockify';
  assert.equal((await send(page)).code, 401);
  assert.equal((await send(page, { Cookie:cookie, Origin:'https://other.invalid' })).code, 403);
  assert.equal((await send(page, { Cookie:cookie, 'Sec-Fetch-Site':'same-site' })).code, 403);
  assert.equal((await send(page, { Cookie:cookie }, 'POST')).code, 405);
  for (const path of ['/remote/websockify', '/remote/', '/remote/app/../abc.js', '/remote/app/%2f.js', '/remote/doc/file.json']) {
    assert.equal((await send(path, { Cookie:cookie })).code, 404);
  }
  assert.equal(seen.length, 0);
  const headers = { Cookie:cookie, Origin:origin, Authorization:'private' };
  const res = await send(page, headers);
  assert.equal(res.code, 200);
  assert.equal(res.body, 'mock asset');
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.headers['set-cookie'], undefined);
  assert.equal(seen[0].url, '/vnc.html');
  assert.equal(seen[0].headers.cookie, undefined);
  assert.equal(seen[0].headers.authorization, undefined);
  const js = await send('/remote/core/rfb.js', headers, 'HEAD');
  assert.equal(js.code, 200);
  assert.equal(js.headers['content-type'], 'text/javascript');
  assert.equal(js.body, '');
  assert.equal((await send('/remote/vendor/pako/lib/zlib/zstream.js', headers)).code, 200);
  assert.equal((await send('/remote/app/locale/zh_CN.json', headers)).code, 200);
  assert.equal((await send('/remote/app/missing.js', headers)).code, 404);
  assert.equal((await send('/remote/app/redirect.js', headers)).code, 502);
});

test('远程桌面握手要求当前会话和同源，拒绝其他路径', async t => {
  const { seen, upgrade, state } = await fixture(t);
  assert.equal((await upgrade({ Cookie:null })).code, 401);
  assert.equal((await upgrade({ Origin:null })).code, 403);
  assert.equal((await upgrade({ Origin:'http://example.invalid' })).code, 403);
  assert.equal((await upgrade({}, '/remote/vnc.html')).code, 404);
  assert.equal((await upgrade({}, '/remote/websockify?token=other')).code, 404);
  assert.equal((await upgrade({ 'Sec-WebSocket-Version':'8' })).code, 400);
  state.broken = true;
  assert.equal((await upgrade()).code, 401);
  assert.equal(seen.length, 0);
});

test('握手期间撤销会话，不接通桌面', async t => {
  const { state, upgrade } = await fixture(t);
  state.revokeDuringHandshake = true;
  assert.equal((await upgrade()).code, 401);
});

test('桌面连接保留二进制握手和数据，注销后 3 秒内强制断开', { timeout:3000 }, async t => {
  const { upgrade, state, seen } = await fixture(t);
  const { code, headers, socket, head } = await upgrade();
  assert.equal(code, 101);
  assert.equal(headers['sec-websocket-protocol'], 'binary');
  assert.equal(headers['set-cookie'], undefined);
  assert.equal(seen[0].headers.cookie, undefined);
  assert.equal(seen[0].headers.authorization, undefined);
  assert.equal(seen[0].url, '/websockify');
  const chunks = [head];
  const payload = Buffer.from([0, 7, 128, 255]);
  const got = new Promise(resolve => {
    socket.on('data', bytes => {
      chunks.push(bytes);
      const all = Buffer.concat(chunks);
      if (all.length >= 5 + payload.length) resolve(all);
    });
  });
  socket.write(payload);
  assert.deepEqual(await got, Buffer.concat([Buffer.from('hello'), payload]));
  state.active = false;
  await once(socket, 'close');
});

test('工作台停止时断开桌面，拒绝新访问', { timeout:3000 }, async t => {
  const { remote, upgrade, send } = await fixture(t);
  const { socket } = await upgrade();
  socket.resume();
  const closed = once(socket, 'close');
  remote.close();
  await closed;
  assert.equal((await send('/remote/vnc.html', { Cookie:cookie })).code, 404);
});
