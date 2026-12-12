'use strict';
/* 稿流 · CDP 客户端
   通过 Chrome DevTools Protocol 直连本机独立浏览器窗口。
   不依赖 npm 包：Node 22 自带全局 WebSocket。
   只连 127.0.0.1，不联网、不上传任何数据。
*/
const http = require('http');

function getJSON(url, method) {
  return new Promise(function (resolve, reject) {
    var req = http.request(url, { method: method || 'GET' }, function (res) {
      var s = '';
      res.setEncoding('utf8');
      res.on('error', reject);
      res.on('data', function (c) { s += c; });
      res.on('end', function () { try { resolve(JSON.parse(s)); } catch (e) { reject(new Error('CDP 返回不是 JSON: ' + s.slice(0, 80))); } });
    });
    req.on('error', reject);
    req.setTimeout(2500, function () { req.destroy(new Error('CDP 连接超时')); });
    req.end();
  });
}

class CDP {
  constructor(port) { this.port = port || 9222; this.base = 'http://127.0.0.1:' + this.port; }

  async reachable() {
    try { const v = await getJSON(this.base + '/json/version'); return !!(v && v.webSocketDebuggerUrl); }
    catch (e) { return false; }
  }
  async version() { return getJSON(this.base + '/json/version'); }
  async targets() { return getJSON(this.base + '/json/list'); }

  async pages() {
    const list = await this.targets();
    return (list || []).filter(function (t) { return t.type === 'page' && t.webSocketDebuggerUrl; });
  }

  /* 在 browser 级连接上发命令（新标签、激活标签、关闭标签） */
  async browserCommand(method, params) {
    const v = await this.version();
    return this.command(v.webSocketDebuggerUrl, method, params || {});
  }

  /* 连一次 WebSocket 发一条命令，取回结果后立即关闭，无状态、不会串会话 */
  command(wsUrl, method, params, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var ws, done = false;
      var timer = setTimeout(function () { finish(new Error('CDP 命令超时: ' + method)); }, timeoutMs || 12000);
      function finish(err, val) {
        if (done) return; done = true; clearTimeout(timer);
        try { if (ws && ws.readyState < 2) ws.close(); } catch (e) {}
        err ? reject(err) : resolve(val);
      }
      try { ws = new WebSocket(wsUrl); } catch (e) { return finish(e); }
      ws.addEventListener('open', function () {
        if (done) return;
        try { ws.send(JSON.stringify({ id: 1, method: method, params: params || {} })); }
        catch (err) { finish(err); }
      });
      ws.addEventListener('message', function (ev) {
        var msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
        if (msg.id !== 1) return;
        if (msg.error) return finish(new Error(msg.error.message || 'CDP 报错'));
        finish(null, msg.result);
      });
      ws.addEventListener('error', function () { finish(new Error('CDP WebSocket 连接失败')); });
      ws.addEventListener('close', function () { if (!done) finish(new Error('CDP 连接已关闭')); });
    });
  }

  /* 在同一条 WebSocket 会话里顺序执行多条 CDP 命令（DOM.getDocument -> querySelector -> setFileInputFiles 必须共享会话） */
  session(wsUrl, fn, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var ws, done = false, seq = 0, pending = {};
      var timer = setTimeout(function () { finish(new Error('CDP 会话超时')); }, timeoutMs || 15000);
      function finish(err, val) {
        if (done) return; done = true; clearTimeout(timer);
        Object.keys(pending).forEach(function (k) { pending[k].reject(err || new Error('CDP 会话已结束')); });
        pending = {};
        try { if (ws && ws.readyState < 2) ws.close(); } catch (e) {}
        err ? reject(err) : resolve(val);
      }
      function send(method, params) {
        return new Promise(function (res, rej) {
          if (done || !ws || ws.readyState !== 1) return rej(new Error('CDP 连接未就绪'));
          var id = ++seq;
          pending[id] = { resolve: res, reject: rej };
          ws.send(JSON.stringify({ id: id, method: method, params: params || {} }));
        });
      }
      try { ws = new WebSocket(wsUrl); } catch (e) { return finish(e); }
      ws.addEventListener('open', function () {
        if (done) return;
        Promise.resolve().then(function () { return fn(send); }).then(
          function (val) { finish(null, val); },
          function (err) { finish(err); }
        );
      });
      ws.addEventListener('message', function (ev) {
        var msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
        if (!msg.id || !pending[msg.id]) return;
        var p = pending[msg.id];
        delete pending[msg.id];
        if (msg.error) p.reject(new Error(msg.error.message || 'CDP 报错'));
        else p.resolve(msg.result);
      });
      ws.addEventListener('error', function () { finish(new Error('CDP WebSocket 连接失败')); });
      ws.addEventListener('close', function () { if (!done) finish(new Error('CDP 连接已关闭')); });
    });
  }

  /* 在指定页面主世界执行 JS，返回值必须是可序列化对象 */
  async evaluate(page, expression, timeoutMs) {
    const r = await this.command(page.webSocketDebuggerUrl, 'Runtime.evaluate', {
      expression: expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true
    }, timeoutMs);
    if (r && r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error((d.exception && d.exception.description) || d.text || '页面脚本异常');
    }
    return r && r.result ? r.result.value : null;
  }

  /* 通过 CDP DOM.setFileInputFiles 向页面 <input type="file"> 填入本地文件
     opts.preferLast: 优先取匹配到的最后一个控件（适用于弹窗后动态插入的上传控件）
     opts.excludeVideo: 自动跳过 accept 含 video 的控件 */
  async setFileInputFiles(page, selectors, files, opts) {
    const list = Array.isArray(selectors) ? selectors : [selectors];
    const opt = opts || {};
    return this.session(page.webSocketDebuggerUrl, async function (send) {
      await send('DOM.enable', {});
      const doc = await send('DOM.getDocument', { depth: -1, pierce: true });
      const rootId = doc && doc.root ? doc.root.nodeId : 0;
      if (!rootId) return { ok: false, reason: '未能获取页面 DOM' };
      for (const sel of list) {
        if (!sel) continue;
        try {
          const qa = await send('DOM.querySelectorAll', { nodeId: rootId, selector: sel });
          let ids = (qa && Array.isArray(qa.nodeIds)) ? qa.nodeIds.filter(Boolean) : [];
          if (!ids.length) continue;
          if (opt.excludeVideo !== false) {
            const kept = [];
            for (const nid of ids) {
              try {
                const at = await send('DOM.getAttributes', { nodeId: nid });
                const arr = (at && at.attributes) || [];
                let acc = '';
                for (let i = 0; i < arr.length; i += 2) {
                  if (String(arr[i]).toLowerCase() === 'accept') { acc = String(arr[i + 1] || ''); break; }
                }
                if (/video\//i.test(acc) && !/image\//i.test(acc)) continue;
              } catch (e2) {}
              kept.push(nid);
            }
            ids = kept;
          }
          if (!ids.length) continue;
          const targetId = opt.preferLast ? ids[ids.length - 1] : ids[0];
          await send('DOM.setFileInputFiles', { nodeId: targetId, files: files });
          return { ok: true, selector: sel, matched: ids.length };
        } catch (e) { /* 尝试下一个候选选择器 */ }
      }
      return { ok: false, reason: '未找到可用的文件上传控件' };
    });
  }

  async openTab(url) {
    const r = await this.browserCommand('Target.createTarget', { url: url });
    return r && r.targetId;
  }
  async closeTab(targetId) {
    try { await this.browserCommand('Target.closeTarget', { targetId: targetId }); } catch (e) {}
  }
  async activate(targetId) {
    try { await this.browserCommand('Target.activateTarget', { targetId: targetId }); return true; } catch (e) { return false; }
  }
  /* 发送浏览器级受信任的 Ctrl+A + Backspace，用于彻底清空 Draft.js 等拦截合成事件的编辑器 */
  async clearFocusedByKeys(page) {
    return this.session(page.webSocketDebuggerUrl, async function (send) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', modifiers: 2, key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65 });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers: 2, key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65 });
      await new Promise(function (r) { setTimeout(r, 80); });
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 });
      return true;
    }, 10000);
  }
  async findPage(match) {
    const pages = await this.pages();
    return pages.filter(function (p) { return match(p); })[0] || null;
  }
}

module.exports = { CDP, getJSON };
