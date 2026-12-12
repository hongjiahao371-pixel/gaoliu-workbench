'use strict';

const http = require('node:http');
const { createHash } = require('node:crypto');

// noVNC 的静态资源和桌面连接都必须经过工作台会话。只转交固定回环地址，
// 不使用浏览器传入的目标、查询参数、Cookie、Authorization 或代理头。
const LOOPBACK = '127.0.0.1';
const WS_PATH = '/remote/websockify';
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const files = /^\/remote\/(?:vnc\.html|(?:app|core|vendor|include)\/(?:[\w@-][\w@.-]*\/)*[\w@-][\w@.-]*\.(?:m?js|css|json|png|svg|ico|gif|webp|jpe?g|woff2?|ttf|ogg|oga|mp3|wav|wasm))$/;
const mime = {
  html:'text/html; charset=utf-8', js:'text/javascript', mjs:'text/javascript',
  css:'text/css', json:'application/json', svg:'image/svg+xml', wasm:'application/wasm'
};

function sameOrigin(req, websocket) {
  const host = (req.headers.host || '').toLowerCase();
  if (!/^(?:[a-z0-9._-]+|\[[a-f0-9:.]+\])(?::\d{1,5})?$/.test(host)) return false;
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.origin?.toLowerCase();
  if (origin === undefined) return !websocket;
  // 反向代理可在前端终止 TLS，须保留用户访问时的 Host（含非默认端口）。
  return origin === 'http://' + host || origin === 'https://' + host;
}

function createRemote({ port, authorize }) {
  const target = { hostname:LOOPBACK, port, agent:false };
  const enabled = Number.isInteger(port) && port > 0 && port <= 65535;
  const tunnels = new Set();
  let closed = false;
  function sessionId(req) {
    try { return authorize(req)?.id || null; }
    catch { return null; }
  }

  function handle(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    function reject(code) {
      if (res.headersSent) return res.destroy();
      res.writeHead(code, { 'Content-Type':'text/plain; charset=utf-8' });
      res.end(code === 401 ? '请先在稿流工作台登录，再打开远程浏览器。' : '远程浏览器暂不可用。');
    }
    const pathname = req.url.split('?', 1)[0];
    if (closed || !enabled || !files.test(pathname)) return reject(404);
    if (req.method !== 'GET' && req.method !== 'HEAD') return reject(405);
    if (!sameOrigin(req, false)) return reject(403);
    if (!sessionId(req)) return reject(401);

    // noVNC 页面含内联初始化脚本。限制其仅向本站请求资源或打开桌面连接。
    const host = req.headers.host;
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; frame-ancestors 'self'; base-uri 'self'; object-src 'none'; " +
      "script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data: blob:; media-src 'self' data:; worker-src 'self' blob:; " +
      "connect-src 'self' ws://" + host + WS_PATH + ' wss://' + host + WS_PATH);
    const request = http.request({ ...target, method:req.method, path:pathname.slice('/remote'.length) }, response => {
      if (response.statusCode !== 200) {
        response.resume();
        return reject(response.statusCode === 404 ? 404 : 502);
      }
      const extension = pathname.slice(pathname.lastIndexOf('.') + 1);
      res.setHeader('Content-Type', mime[extension] || response.headers['content-type'] || 'application/octet-stream');
      response.on('error', () => res.destroy());
      response.pipe(res);
    });
    request.setTimeout(10000, () => request.destroy(new Error('noVNC timeout')));
    request.on('error', () => { if (!res.destroyed) reject(502); });
    res.on('close', () => request.destroy());
    request.end();
  }

  function upgrade(req, socket, head) {
    socket.on('error', () => socket.destroy());
    function reject(code) {
      if (!socket.destroyed) {
        socket.end('HTTP/1.1 ' + code + ' ' + http.STATUS_CODES[code] +
          '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        socket.destroySoon();
      }
    }
    if (closed || !enabled || req.url !== WS_PATH) return reject(404);
    if (!sameOrigin(req, true)) return reject(403);
    const id = sessionId(req);
    if (!id) return reject(401);
    const key = req.headers['sec-websocket-key'];
    if (req.method !== 'GET' || req.headers.upgrade?.toLowerCase() !== 'websocket' ||
        req.headers['sec-websocket-version'] !== '13' || !/^[a-zA-Z0-9+/]{22}==$/.test(key)) return reject(400);
    const protocols = (req.headers['sec-websocket-protocol'] || '').split(',').map(x => x.trim())
      .filter(x => x === 'binary' || x === 'base64');
    const headers = {
      Connection:'Upgrade', Upgrade:'websocket', 'Sec-WebSocket-Key':key,
      'Sec-WebSocket-Version':'13', Origin:'http://' + LOOPBACK + ':' + port
    };
    if (protocols.length) headers['Sec-WebSocket-Protocol'] = protocols.join(', ');
    const request = http.request({ ...target, path:'/websockify', headers });
    let peer;
    let ended = false;
    function stop(code) {
      if (ended) return;
      ended = true;
      clearTimeout(timeout);
      clearInterval(check);
      tunnels.delete(stop);
      request.destroy();
      if (peer) peer.destroy();
      if (code && !peer) reject(code);
      else socket.destroy();
    }
    const timeout = setTimeout(() => stop(504), 8000);
    // 已建立的 WebSocket 不会再次发起 HTTP 请求，必须持续检查同一会话。
    const check = setInterval(() => {
      if (sessionId(req) !== id) stop(401);
    }, 1000);
    tunnels.add(stop);
    socket.on('close', () => stop());
    request.on('error', () => stop(502));
    request.on('response', res => { res.resume(); stop(502); });
    request.on('upgrade', (response, upstream, first) => {
      clearTimeout(timeout);
      const accept = createHash('sha1').update(key + GUID).digest('base64');
      const protocol = response.headers['sec-websocket-protocol'];
      const stillAuthorized = sessionId(req) === id;
      if (ended || !stillAuthorized || response.statusCode !== 101 ||
          response.headers['sec-websocket-accept'] !== accept ||
          (protocol && !protocols.includes(protocol))) {
        upstream.destroy();
        return stop(stillAuthorized ? 502 : 401);
      }
      peer = upstream;
      peer.on('error', () => stop());
      peer.on('close', () => stop());
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n' +
        'Connection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n' +
        (protocol ? 'Sec-WebSocket-Protocol: ' + protocol + '\r\n' : '') + '\r\n');
      if (first?.length) socket.write(first);
      if (head?.length) peer.write(head);
      socket.pipe(peer).pipe(socket);
    });
    request.end();
  }

  function close() {
    closed = true;
    for (const stop of tunnels) stop();
  }
  return { handle, upgrade, close };
}

module.exports = { createRemote };
