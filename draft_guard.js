'use strict';

// 一处识别站点生成的不可编辑提示，空白检查与富文本回读共用。
// 不根据文案单独放行。含子元素、图片或用户编辑内容时保留整段。
function editorHint(node, root, platform) {
  if (node.nodeType !== 1 || node.getAttribute('contenteditable') !== 'false' ||
      node.shadowRoot || node.style.backgroundImage || node.childNodes.length !== 1 ||
      node.firstChild.nodeType !== 3) return false;
  if (platform === 'wechat') {
    return root.matches('.ProseMirror') && node === root.firstElementChild &&
      node.matches('div.editor_content_placeholder.edui-default.ProseMirror-widget') &&
      node.textContent === '从这里开始写正文';
  }
  if (platform === 'toutiao') {
    return node.matches('span.syl-placeholder.ProseMirror-widget') &&
      node.parentElement?.parentElement === root && node.parentElement.matches('p') &&
      node.textContent === '请输入正文';
  }
  return false;
}

/* 写平台草稿只接受空编辑器。该函数还会随 fillExpr 序列化到编辑页中，
   因此不引用 Node 变量，不读取、返回或比较原稿标题的具体内容。 */
function checkEmpty(fields, titleOnly = false, platform = '', isHint = editorHint) {
  const unknown = { empty:false, reason:'无法确认编辑器为空，请切换到空白编辑页再试' };
  const blank = value => typeof value === 'string' && !/[^\s\u200b\u200c\u200d\u2060\ufeff]/.test(value);

  function isEmpty(el) {
    if (!el.isConnected || el.readOnly || el.matches(':disabled') ||
        el.closest('[inert],[aria-hidden=true],[aria-disabled=true],[aria-readonly=true],[aria-busy=true]')) return false;
    if (el.CodeMirror) {
      return !el.CodeMirror.getOption?.('readOnly') && blank(el.CodeMirror.getValue());
    }
    if (el.matches('input,textarea')) return blank(el.value);
    if (!el.isContentEditable || el.shadowRoot) return false;

    // 看完整 DOM，不能只用 innerText。折叠内容、无文字配图、嵌入卡片也属于原稿。
    // 放行常见编辑器的空段落与光标节点。可编辑的“请输入正文”仍视作用户内容。
    const doc = el.ownerDocument;
    const walker = doc.createTreeWalker(el, 5); // SHOW_ELEMENT | SHOW_TEXT
    let ignoredText = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node === ignoredText) continue;
      if (el === fields.body && isHint(node, el, platform)) {
        ignoredText = node.firstChild;
        continue;
      }
      if (node.nodeType === 3) {
        if (blank(node.nodeValue)) continue;
        return false;
      }
      if (node.matches('img.ProseMirror-separator:not([src],[srcset],[data-src],[data-original])') && !node.alt) continue;
      if (!node.isContentEditable || node.shadowRoot || node.style.backgroundImage ||
          !node.matches('p,div,span,br,section,b,strong,i,em,u,font,mark,s,small,sub,sup,h1,h2,h3,h4,h5,h6,blockquote')) return false;
    }
    return true;
  }

  try {
    const { error, title, body } = fields;
    if (error) return { empty:false, reason:error };
    // 已存的小黑盒文章重新打开时可能长时间显示空白，不能复用该页面写入。
    if (platform === 'xiaoheihe' && typeof location !== 'undefined' && location.href !== 'about:blank' && location.hostname !== '127.0.0.1' &&
        (location.origin !== 'https://creator.xiaoheihe.cn' ||
         !/^\/creator\/editor\/draft\/article\/[\w-]+\/?$/.test(location.pathname)))
      return { empty:false, reason:'请使用小黑盒新建文章页，已保留现有草稿' };
    if (!body || (titleOnly && !title)) return unknown;
    if (title && !isEmpty(title)) return { empty:false, reason:'平台标题框已有内容或状态不明，已停止以免覆盖原稿' };
    if (!titleOnly && !isEmpty(body)) return { empty:false, reason:'平台正文已有内容或状态不明，已停止以免覆盖原稿' };
    return { empty:true };
  } catch (_) { return unknown; }
}

// 使用与写入、回读相同的可见控件及 iframe 定位规则，不能把未找到编辑器当作空稿。
function guardExpr(task, rule) {
  const { findEditors, pBy } = require('./platform');
  const requireTitle = pBy(task.platform)?.kind === 'article';
  return '(function(){try{return (' + checkEmpty.toString() + ')((' + findEditors.toString() +
    ')(' + JSON.stringify(rule || {}) + ',' + requireTitle + ',' + !!task.rich + ',true),false,' +
    JSON.stringify(task.platform || '') + ',(' + editorHint.toString() + '));}' +
    'catch(_){return {empty:false,reason:"无法读取平台编辑器，请手动核对"};}})()';
}

// 只有正文已经写入，才允许一次同文档的新稿编号分配。写入和存稿共用相同的判定。
function draftRoute(key, from, href, touched, clicked) {
  if (href === from) return 'same';
  if (!touched && !clicked) return '';
  const old = new URL(from), url = new URL(href);
  if (old.origin !== url.origin) return '';
  // 小黑盒空白文章已有路径编号，首次输入才可能追加会话参数。只接受同一
  // 文档、同一编号的一次追加，不接受替换会话、其他参数或切换到已存稿。
  const heyboxSession = key === 'xiaoheihe' && touched &&
    /^https:\/\/creator\.xiaoheihe\.cn\/creator\/editor\/draft\/article\/[\w-]+\/?$/.test(from) &&
    /^\?draft_session_id=[\w-]{1,128}$/.test(url.search) && url.href === from + url.search;
  const ids = ['draft_id','draftId','article_id','articleId','id'];
  const demo = old.hostname === '127.0.0.1' && old.pathname === '/__demo';
  const added = key !== 'xiaoheihe' && (demo || !['wechat','zhihu'].includes(key)) &&
    !ids.some(k => old.searchParams.has(k)) && ids.some(k => {
    if (url.searchParams.getAll(k).length !== 1 || !/^[\w-]+$/.test(url.searchParams.get(k) || '')) return false;
    const next = new URL(url.href);
    next.searchParams.delete(k);
    return next.href === old.href;
  });
  const zhihuDraft = key === 'zhihu' && from === 'https://zhuanlan.zhihu.com/write' &&
    /^https:\/\/zhuanlan\.zhihu\.com\/p\/\d+\/edit\/?$/.test(href);
  // 微信首次保存时重写整个查询串。只接受同一登录会话、同一篇图文的指定转换。
  // 分配文章编号本身不算成功，仍要求新保存回执和服务端的最终稿件回读。
  const wxEditor = u => u.origin === 'https://mp.weixin.qq.com' && u.pathname === '/cgi-bin/appmsg' &&
    !u.hash && !u.username && !u.password && u.searchParams.get('action') === 'edit' &&
    u.searchParams.get('type') === '77' && /^media\/appmsg_edit(?:_v2)?$/.test(u.searchParams.get('t')) &&
    /^\d+$/.test(u.searchParams.get('token')) &&
    [...u.searchParams.keys()].every(k => u.searchParams.getAll(k).length === 1 &&
      /^(?:action|t|type|isNew|createType|lang|token|appmsgid|reprint_confirm|timestamp)$/.test(k)) &&
    ['timestamp','reprint_confirm','createType'].every(k => !u.searchParams.has(k) || /^\d+$/.test(u.searchParams.get(k)));
  const wxDraft = key === 'wechat' && clicked && wxEditor(old) && wxEditor(url) &&
    old.searchParams.get('token') === url.searchParams.get('token') &&
    old.searchParams.get('lang') === url.searchParams.get('lang') &&
    /^\d+$/.test(url.searchParams.get('appmsgid')) && !url.searchParams.has('isNew') &&
    ((!old.searchParams.has('appmsgid') && old.searchParams.get('isNew') === '1') ||
     old.searchParams.get('appmsgid') === url.searchParams.get('appmsgid'));
  if (heyboxSession) return 'heybox';
  if (wxDraft) return old.searchParams.has('appmsgid') ? 'wechat' : 'wechat-new';
  return added || zhihuDraft ? 'assigned' : '';
}

module.exports = { guardExpr, checkEmpty, editorHint, draftRoute };
