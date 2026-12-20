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

module.exports = { guardExpr, checkEmpty, editorHint };
