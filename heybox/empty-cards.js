'use strict';

// 小黑盒编辑器在显示正文之前依次读取文章、游戏和工具卡片。
// 无工具卡片的文章仍会查询 post_card_ids=，空查询失败会中断整个编辑器。
// 仅为刚刚成功读取的同一篇无卡片文章提供一次本地空列表，不改变站点权限。
(() => {
  const site = 'https://creator.xiaoheihe.cn';
  if (location.origin !== site || window !== window.top) return;
  const empty = 'data:application/json;charset=utf-8,' +
    encodeURIComponent(JSON.stringify({result:{tool_cards:[]}}));
  const original = XMLHttpRequest.prototype.open;
  const article = () => /^\/creator\/editor\/edit\/article\/(\d+)\/?$/.exec(location.pathname)?.[1];
  let pending, eligibleUntil = 0;

  function noToolCards(xhr) {
    if (xhr.status !== 200) return false;
    try {
      const data = xhr.responseType === 'json' ? xhr.response : JSON.parse(xhr.responseText);
      const link = data?.result?.link;
      if (data?.status !== 'ok' || !link || typeof link.text !== 'string') return false;
      const parts = JSON.parse(link.text);
      return Array.isArray(parts) && parts.some(part => part?.type === 'html') &&
        parts.every(part => part && typeof part.type === 'string' && part.type !== 'tool_card' && !part.tool_card);
    } catch (_) { return false; }
  }

  XMLHttpRequest.prototype.open = function(method, url, ...args) {
    const id = article();
    const pass = () => original.call(this,method,url,...args);
    if (!id || method !== 'GET' || args[0] === false || typeof url !== 'string') return pass();
    let u;
    try { u = new URL(url,location.href); } catch (_) { return pass(); }
    if (u.origin !== 'https://api.xiaoheihe.cn' || u.username || u.password) return pass();
    if (u.pathname === '/bbs/app/link/edit/info') {
      eligibleUntil = 0;
      const ticket = pending = {id};
      if (u.searchParams.getAll('link_id').length !== 1 || u.searchParams.get('link_id') !== id) return pass();
      const result = pass();
      this.addEventListener('load', () => {
        if (pending === ticket && article() === id && noToolCards(this)) eligibleUntil = performance.now() + 15000;
      }, {once:true});
      return result;
    }
    if (u.pathname === '/game/link/card_data' && pending?.id === id) {
      const ids = u.searchParams.getAll('post_card_ids');
      const skip = eligibleUntil > performance.now() && ids.length === 1 && ids[0] === '';
      eligibleUntil = 0;
      pending = null;
      if (skip) return original.call(this,'GET',empty,true);
    }
    return pass();
  };
})();
