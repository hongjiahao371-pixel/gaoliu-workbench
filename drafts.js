'use strict';
const { randomUUID } = require('node:crypto');
const { pBy } = require('./platform');

// 已在浏览端核对标题和正文后，才允许调用 save。所有状态与观察器均绑定当前文档。
// 不依赖发布按钮或发布校准规则。跨 WebSocket 调用仅传递随机标识，不导出平台页面内容。
function draftExpr(key, phase, baseline) {
  const id = phase === 'baseline' ? randomUUID() : baseline?.id;
  const hosts = pBy(key)?.hosts || [];
  return '(' + draftInPage.toString() + ')(' + JSON.stringify({ key, phase, id, hosts }) + ')';
}

function draftInPage({ key, phase, id, hosts }) {
  const slot = Symbol.for('gaoliu.draft.feedback');
  const previous = window[slot];
  const result = (state, reason, clicked = false) => ({ state, reason, clicked });
  if (!id || (phase !== 'baseline' && (previous?.id !== id || previous.key !== key))) {
    return result('manual', '原编辑页已切换或核对已过期，请前往平台检查草稿');
  }
  if (phase === 'dispose') {
    previous.close();
    return result('manual', '已结束本次草稿核对', previous.clicked);
  }
  const url = new URL(location.href);
  const demo = url.hostname === '127.0.0.1' && url.pathname === '/__demo' && url.searchParams.get('platform') === key;
  const matched = hosts.some(item => {
    const [host, path] = item.split('/');
    return (url.hostname === host || url.hostname.endsWith('.' + host)) &&
      (!path || url.pathname === '/' + path || url.pathname.startsWith('/' + path + '/'));
  });
  if (!hosts.length || (!demo && (!matched || !/^https?:$/.test(url.protocol)))) {
    return result('manual', '未能确认当前平台，请在原编辑页手动保存');
  }

  const editable = '[contenteditable],textarea,input:not([type=button]),[role=textbox],#editor,#title,.ProseMirror,.ql-editor,.CodeMirror,.public-DraftEditor-content,.edui-body-container';
  const dialog = '[role=dialog],[role=alertdialog],dialog[open],[aria-modal=true],.weui-desktop-dialog,.ant-modal,.el-dialog,.cheetah-modal';
  const ignore = editable + ',.draft-tip-span,.draft-list,.draft-item,[class*=draft-card],[class*=preview-content],[class*=upload-cover],.cover-uploader';
  const status = {
    baijiahao: '.word-count-holder div',
    toutiao: '.footer-draft-save .footer-tip-save',
    zhihu: '.DraftStatusTip',
    wechat: '.weui-desktop-toast,.weui-desktop-tips,.page_msg,.js_save_tips'
  }[key];
  const feedback = [
    '[role=status]', '[role=alert]', '[aria-live]', '.toast', '[class*=toast i]', '[class*=message i]',
    '[class*=save i]', '[id*=save i]', '[class*=draft-status i]', '#draftState', dialog, status
  ].filter(Boolean).join(',');
  const visible = el => {
    const rect = el.getBoundingClientRect();
    if (!el.isConnected || !rect.width || !rect.height || el.closest('[hidden],[inert],[aria-hidden=true]')) return false;
    for (let p = el; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.display === 'none' || s.visibility !== 'visible' || s.opacity === '0') return false;
    }
    return true;
  };
  const normalize = s => String(s || '').replace(/[\s\u200b\ufeff]/g, '').replace(/[。！!]+$/, '');
  function readFeedback(ctx) {
    const values = new Set();
    let blocked = false, saving = false, error = false, success = false;
    for (const el of document.querySelectorAll(feedback)) {
      if (el.closest(ignore) || !visible(el)) continue;
      if (el.matches(dialog) && /扫码|扫描二维码|身份验证|安全验证|验证码|确认发布|确认发表|重新登录/.test(el.innerText)) blocked = true;
      if (el.querySelector(ignore)) continue;
      const text = normalize(el.innerText);
      if (!text || text.length > 150) continue;
      if (/扫码|扫描二维码|身份验证|安全验证|验证码|确认发布|确认发表|重新登录/.test(text)) blocked = true;
      if (/(保存|草稿|暂存).{0,8}(失败|异常|超时|错误|未成功|已满)|无法保存|不能保存|网络异常|请稍后重试/.test(text)) error = true;
      if (/^(?:草稿)?(?:正在|自动)?保存(?:草稿)?中[.…。]*$|^正在(?:自动)?保存(?:草稿)?[.…。]*$/.test(text)) saving = true;
      if (text.length > 48 || /本地|离线|上次|历史|未保存|暂未|尚未|将自动|恢复草稿/.test(text)) continue;
      // 同一提示隐藏后重现仍按旧提示处理，除非确实经历了新一轮保存中状态。
      const clock = text.match(/(?:^|[^\d])(\d{1,2}):(\d{2})(?::(\d{2}))?/);
      if (clock) {
        const d = new Date();
        d.setHours(+clock[1], +clock[2], +(clock[3] || 0), 0);
        const precision = clock[3] ? 1000 : 60000;
        const time = d.getTime();
        if (time > Date.now() + 3000 || time + precision < ctx.lastWrite) continue;
      }
      const t = text.replace(/\d{1,2}:\d{2}(?::\d{2})?/, '').replace(/刚刚|[，,·()（）]/g, '').replace(/^保存草稿成功$/, '草稿保存成功');
      const linked = /草稿/.test(t) || (status && el.matches(status)) || el.matches('[class*=save i],[id*=save i],[class*=draft-status i],#draftState');
      if (!/^(?:云端)?(?:草稿|文章|内容|修改)?(?:已|已经)?(?:自动)?(?:保存|存入|暂存)(?:成功|完毕|完成|过)?(?:到|至|为|在|于)?(?:草稿箱?|云端|服务器)?$/.test(t)) continue;
      if (!/已|成功|完成|完毕/.test(t) && !clock) continue;
      values.add(text);
      if ((linked || ctx.clicked) && !ctx.values.has(text)) success = true;
    }
    if (saving) ctx.values.clear();
    for (const text of values) ctx.values.add(text);
    ctx.blocked = blocked;
    ctx.saving = saving;
    if (error || blocked || saving) ctx.saved = false;
    if (error) ctx.failed = true;
    else if (success && !blocked && !saving && (ctx.touched || ctx.clicked)) ctx.saved = true;
  }

  if (phase === 'baseline') {
    previous?.close();
    const ctx = { id, key, href:location.href, lastWrite:Date.now(), until:Date.now() + 180000, values:new Set(), clicked:false };
    readFeedback(ctx);
    if (ctx.blocked) return result('manual', '平台要求人工验证，请先在原页面处理');
    const touch = () => { ctx.touched = true; ctx.saved = false; ctx.lastWrite = Date.now(); };
    const onInput = event => {
      if (!event.target.closest?.(editable)) return;
      // 旧的成功文案可能在本轮事件循环中刚写入，尚未交给 MutationObserver。
      readFeedback(ctx);
      touch();
    };
    const observer = new MutationObserver(records => {
      let refresh = false;
      for (const rec of records) {
        const el = rec.target.nodeType === 1 ? rec.target : rec.target.parentElement;
        if (el?.closest(editable)) {
          if (rec.type !== 'attributes') touch();
        } else if (rec.type !== 'attributes' || el?.closest(feedback) || el?.querySelector(feedback)) refresh = true;
      }
      if (refresh) readFeedback(ctx);
    });
    ctx.close = () => {
      observer.disconnect();
      clearTimeout(timer);
      document.removeEventListener('input', onInput, true);
      window.removeEventListener('pagehide', ctx.close);
      if (window[slot] === ctx) delete window[slot];
    };
    const timer = setTimeout(ctx.close, 180000);
    window[slot] = ctx;
    document.addEventListener('input', onInput, true);
    window.addEventListener('pagehide', ctx.close);
    observer.observe(document.documentElement, { subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:['class','hidden','style','aria-hidden'] });
    return { id, ...result('ready', '已开始核对平台草稿') };
  }

  const ctx = previous;
  const reply = (state, reason) => result(state, reason, ctx.clicked);
  if (Date.now() >= ctx.until || !['save','check'].includes(phase)) return reply('manual', '本次核对已过期，请手动核对草稿');
  readFeedback(ctx);
  if (ctx.blocked) return reply('manual', '平台要求扫码或人工验证，请在编辑页处理');
  if (ctx.failed) return reply('failed', '平台提示保存失败，请在编辑页检查并手动保存');
  // 自动保存可能在原编辑文档上新增一个草稿地址。其他地址变化一律不点击。
  if (ctx.createdHref && ctx.createdHref !== location.href) return reply('manual', '编辑页切换了草稿，请手动核对');
  if (ctx.href !== location.href) {
    const old = new URL(ctx.href);
    const added = ['draft_id','draftId','article_id','articleId','id'].some(k => {
      if (old.searchParams.has(k) || !/^[\w-]+$/.test(url.searchParams.get(k) || '')) return false;
      const next = new URL(url.href);
      next.searchParams.delete(k);
      return next.href === old.href;
    });
    const zhihuDraft = key === 'zhihu' && old.pathname === '/write' && /^\/p\/\d+\/edit\/?$/.test(url.pathname);
    if (old.origin !== url.origin || !(added || zhihuDraft)) return reply('manual', '编辑页地址已改变，请前往平台核对草稿');
    ctx.createdHref = location.href;
    if (!ctx.saved) return reply('waiting', '平台已更新编辑页地址，仍需等待保存提示');
  }
  if (ctx.saved) return reply('saved', ctx.clicked ? '平台已确认保存草稿，请手动发布' : '平台已确认自动保存，请手动发布');
  if (ctx.clicked || ctx.saving || phase === 'check') return reply('waiting', '正在等待平台确认草稿，请勿重复点击');
  if ([...document.querySelectorAll(dialog)].some(visible)) return reply('manual', '编辑页有弹窗，请先手动处理');

  // 白名单只接受明确的存草稿操作，不跟随链接，不点提交型表单或复合按钮。
  const controls = 'button,input[type=button],a,[role=button],.weui-desktop-btn,.ant-btn,.el-button,.cheetah-btn' + (key === 'wechat' ? ',#js_submit,.js_submit' : '');
  const choices = [...document.querySelectorAll(controls)].filter(el => {
    if (!visible(el) || el.closest(ignore) || el.closest(dialog) || el.parentElement?.closest(controls)) return false;
    const label = normalize(el.matches('input') ? el.value : el.innerText);
    return /^(?:保存草稿|暂存草稿|存草稿|存为草稿|保存为草稿|(?:保存至|保存到|存入|存至)草稿箱?)$/.test(label);
  });
  if (choices.length > 1) return reply('manual', '找到多个草稿按钮，请手动选择');
  const button = choices[0];
  if (!button) return reply('waiting', '未找到明确的存草稿按钮，正在等待平台自动保存');
  if (button.matches(':disabled,[disabled]') || button.closest('[aria-disabled=true],[aria-busy=true],.disabled,.is-disabled,[class*=-disabled]') || getComputedStyle(button).pointerEvents === 'none') {
    return reply('waiting', '存草稿按钮暂不可用，正在等待平台自动保存');
  }
  const meta = ['id','class','aria-label','title','name','value','data-action','onclick'].map(k => {
    const value = button.getAttribute(k) || '';
    // 微信旧版可能把“保存为草稿”命名为 js_submit，仍要求文案严格匹配且不是表单提交。
    return key === 'wechat' && /^(id|class)$/.test(k) ? value.replace(/\bjs_submit\b/g, '') : value;
  }).join(' ') + ' ' + button.textContent;
  if (/发布|发送|投稿|提交|发表|群发|推送|验证|扫码|删除|清空|publish|submit|send|delete/i.test(meta) ||
      (button.form && button.type !== 'button') || button.querySelector(controls) || button.hasAttribute('formaction') ||
      !/^(?:#|javascript:\s*(?:void\(0\))?;?)?$/i.test(button.getAttribute('href') || '')) {
    return reply('manual', '无法确认该控件仅保存草稿，请在平台手动保存');
  }
  ctx.clicked = true;
  ctx.lastWrite = Date.now();
  try { button.click(); }
  catch (_) { return reply('manual', '草稿按钮响应不明，请先在平台核对'); }
  if (location.href === ctx.href) readFeedback(ctx);
  if (ctx.blocked) return reply('manual', '平台要求扫码或人工验证，请在编辑页处理');
  if (ctx.failed) return reply('failed', '平台提示保存失败，请在编辑页检查并手动保存');
  return reply('waiting', '已点击存草稿，等待平台确认');
}

module.exports = { draftExpr };
