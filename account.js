/* 个人中心。独立使用管理员服务，不读写账号平台或稿件库数据。 */
(() => {
  'use strict';
  const launcher = document.getElementById('accountButton');
  if (!launcher) return;
  const style = document.createElement('style');
  style.textContent = `
#accountButton[hidden],#accountCenter [hidden]{display:none!important}
#accountButton:not([hidden]):not(.hidden){display:inline-grid;place-items:center;flex:none;width:30px;height:30px;padding:0;overflow:hidden;border:0;border-radius:50%;background:none;box-shadow:0 0 0 1px var(--line)}
#accountButton:hover{outline:2px solid var(--soft-border);outline-offset:2px}
#accountButton svg,#accountCenter .ac-avatar svg{display:block;width:62%;height:62%;stroke:currentColor;fill:none;stroke-width:1.7;stroke-linejoin:round;stroke-linecap:round}
#accountCenter{width:min(580px,calc(100% - 28px));max-width:none;max-height:calc(100vh - 36px);max-height:calc(100dvh - 36px);padding:0;border:1px solid var(--line);border-radius:18px;background:var(--card);box-shadow:var(--shadow-modal);color:var(--text);overflow:hidden}
#accountCenter[open]{display:flex;flex-direction:column}
#accountCenter::backdrop{background:var(--modal-mask);backdrop-filter:blur(3px)}
#accountCenter :is(header,footer,.ac-line,.ac-section,.ac-head){display:flex;align-items:center;gap:10px;justify-content:space-between}
#accountCenter header,#accountCenter footer{padding:17px 24px;flex:none}
#accountCenter header{padding-bottom:12px}
#accountCenter h2,#accountCenter h3,#accountCenter p{margin:0}
#accountCenter h2{font-size:17px;letter-spacing:.02em}
#accountCenter h3{font-size:14px}
#accountCenter p,#accountCenter small{font-size:12px;color:var(--sub);line-height:1.7;overflow-wrap:anywhere}
#accountCenter button{background:none;border:0;cursor:pointer;padding:0;line-height:1.45}
#accountCenter button:disabled{opacity:.5;cursor:default}
#accountCenter button:not(:disabled):hover{color:var(--primary)}
#accountCenter .ac-close{display:grid;place-items:center;width:30px;height:30px;border-radius:8px;color:var(--sub)}
#accountCenter .ac-close:hover{background:var(--bg-subtle)}
#accountCenter nav{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));flex:none;background:var(--bg-subtle);gap:3px;margin:0 24px;padding:4px;border-radius:10px}
#accountCenter nav button{font-size:13px;border-radius:7px;min-height:33px;color:var(--sub)}
#accountCenter nav button[aria-pressed=true]{color:var(--primary);background:var(--card);font-weight:600;box-shadow:var(--shadow-xs)}
#accountCenter .ac-scroll{flex:1;min-height:0;padding:22px 24px;overflow:auto;overscroll-behavior:contain}
#accountCenter .ac-main{min-height:min(322px,41vh)}
#accountCenter .ac-head{justify-content:flex-start;gap:14px;padding:2px 0 20px;border-bottom:1px solid var(--line2)}
#accountCenter .ac-head h3{font-size:16px;overflow-wrap:anywhere}
#accountCenter .ac-head p{margin-top:3px}
#accountCenter .ac-avatar,#accountButton .ac-avatar{display:inline-grid;place-items:center;flex:none;overflow:hidden;width:100%;height:100%;border-radius:50%;font-weight:650;line-height:1}
#accountCenter #accountPreview{width:55px;height:55px;flex:none;font-size:21px}
#accountCenter .ac-avatars{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
#accountCenter .ac-avatars button{border:2px solid transparent;border-radius:50%;padding:3px;width:48px;height:48px;font-size:15px}
#accountCenter .ac-avatars button:hover{background:var(--soft)}
#accountCenter .ac-avatars button[aria-pressed=true]{border-color:var(--primary)}
#accountCenter .ac-field{display:block;margin:16px 0}
#accountCenter .ac-field:first-child{margin-top:0}
#accountCenter .ac-field>span{display:block;font-weight:600;margin-bottom:6px}
#accountCenter .ac-field small{margin-left:6px;font-weight:400}
#accountCenter input{display:block;outline:none;border:1px solid var(--line);background:var(--input-bg);padding:10px 12px;font-size:13px;width:100%;border-radius:8px;min-height:40px}
#accountCenter input:focus{border-color:var(--primary);box-shadow:0 0 0 3px var(--soft)}
#accountCenter button.ac-save{display:inline-flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#10845f,#096449);border:0;color:white;border-radius:8px;padding:9px 18px;min-height:38px;font-size:13px;font-weight:600}
#accountCenter button.ac-save:hover{filter:brightness(1.06);color:#fff}
#accountCenter .ac-actions{display:flex;align-items:center;gap:14px;justify-content:flex-end;margin-top:20px}
#accountCenter .ac-actions p{flex:1}
#accountCenter .ac-section{margin-bottom:8px;gap:6px;flex-wrap:wrap}
#accountCenter .ac-line{border-bottom:1px solid var(--line2);padding:14px 0;gap:14px}
#accountCenter .ac-line:last-child{border:0}
#accountCenter .ac-copy{flex:1;min-width:0}
#accountCenter .ac-copy p{margin-top:4px;font-variant-numeric:tabular-nums}
#accountCenter .ac-copy b{font-size:13px;font-weight:600;overflow-wrap:anywhere}
#accountCenter .ac-flag{border-radius:5px;background:var(--soft);color:var(--primary);padding:3px 7px;font-size:11.5px;font-weight:600;white-space:nowrap}
#accountCenter .ac-flag.ac-bad{background:var(--dangersoft);color:var(--danger)}
#accountCenter button.ac-sub{padding:6px 11px;font-size:12px;border-radius:7px;background:var(--card);border:1px solid var(--line)}
#accountCenter button.ac-sub:hover{background:var(--soft)}
#accountCenter footer{border-top:1px solid var(--line2);background:var(--card-soft);padding-block:12px}
#accountCenter #accountLogout{padding:5px 0;color:var(--danger);font-weight:550;white-space:nowrap}
#accountCenter #accountLogout:hover{text-decoration:underline}
#accountCenter #accountFeedback{color:var(--primary);overflow-wrap:anywhere}
#accountCenter #accountFeedback[data-error=true]{color:var(--danger)}
@media(max-width:540px){
  #accountCenter{width:calc(100% - 16px);max-height:calc(100dvh - 20px);border-radius:15px}
  #accountCenter header,#accountCenter footer,#accountCenter .ac-scroll{padding-inline:16px}
  #accountCenter nav{margin-inline:16px;gap:1px}
  #accountCenter nav button{font-size:12px}
  #accountCenter input{font-size:16px}
  #accountCenter .ac-avatars{gap:4px;justify-content:space-between}
  #accountCenter .ac-avatars button{width:min(13vw,46px);height:min(13vw,46px);padding:2px}
  #accountCenter .ac-actions{align-items:stretch;flex-direction:column}
  #accountCenter .ac-line{gap:9px}
}
@media(max-width:360px){#accountCenter .ac-avatars button{width:12vw;height:12vw}}
`;
  document.head.append(style);
  const dialog = document.createElement('dialog');
  dialog.id = 'accountCenter';
  dialog.setAttribute('aria-labelledby','accountTitle');
  dialog.innerHTML = `
    <header><h2 id="accountTitle">个人中心</h2>
      <button type="button" class="ac-close" aria-label="关闭个人中心" id="accountClose">
        <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>
      </button>
    </header>
    <nav aria-label="个人中心栏目">
      <button type="button" data-account-tab="profile">个人资料</button>
      <button type="button" data-account-tab="password">修改密码</button>
      <button type="button" data-account-tab="sessions">登录设备</button>
      <button type="button" data-account-tab="events">操作日志</button>
    </nav>
    <div class="ac-scroll"><div class="ac-main"></div></div>
    <footer><p id="accountFeedback" role="status" aria-live="polite"></p><button type="button" id="accountLogout">退出登录</button></footer>`;
  document.body.append(dialog);

  const get = selector => dialog.querySelector(selector);
  const main = get('.ac-main');
  const feedback = get('#accountFeedback');
  let tab = 'profile', account = null, busy = false, generation = 0, enabled = false;
  const avatarDesigns = [
    ['#d5f0e3','#09573f',''],
    ['#dfe9ff','#244e92','M4 20c0-8 4-16 16-16-1 11-7 15-15 15M4 20l10-10M10 14V9m0 5h5'],
    ['#fbe5ca','#844519','M4 16a8 8 0 0 1 16 0M2 16h20M6 20h12M12 2v2M3 7l2 1m16-1-2 1'],
    ['#e5defa','#62449b','M2 6l6-2 8 2 6-2v14l-6 2-8-2-6 2zM8 4v14m8-12v14'],
    ['#f8dfe3','#993858','M5 17l-1 3 3-1 13-13-3-3ZM14 6l3 3M12 20h8'],
    ['#d4edf1','#226172','M2 19l7-12 5 9 3-5 5 8ZM7 11l2 2 2-2M18 3a2 2 0 1 1 0 4 2 2 0 1 1 0-4Z']
  ];
  const avatarNames = ['昵称首字','绿叶','日出','地图','铅笔','山峦'];
  function avatar(index, name) {
    const [bg, color, path] = avatarDesigns[index] || avatarDesigns[0];
    const symbol = node('span','','ac-avatar');
    symbol.setAttribute('aria-hidden','true');
    symbol.style.backgroundColor = bg;
    symbol.style.color = color;
    if (path) symbol.innerHTML = '<svg viewBox="0 0 24 24"><path d="'+path+'"/></svg>';
    else symbol.textContent = Array.from(name || '我')[0].toUpperCase();
    return symbol;
  }
  function node(tag, text, className) {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    return element;
  }
  function button(text, action) {
    const element = node('button',text,'ac-sub');
    element.type = 'button';
    element.onclick = action;
    return element;
  }
  function notify(message, isError = false) {
    feedback.textContent = message;
    feedback.dataset.error = String(isError);
    if (!dialog.open && message) toast(message);
  }
  function lock(value) {
    busy = value;
    dialog.setAttribute('aria-busy',String(value));
    dialog.querySelectorAll('button:not(.ac-close),input').forEach(input => input.disabled = value);
  }
  window.setAccountUser = user => {
    enabled = !!user?.username;
    launcher.hidden = !enabled;
    launcher.classList.toggle('hidden',!enabled);
    launcher.replaceChildren();
    if (!enabled) return;
    const name = user.nickname || user.username;
    launcher.append(avatar(user.avatar,name));
    launcher.title = name + ' · 个人中心';
    launcher.setAttribute('aria-label','个人中心');
    launcher.setAttribute('aria-haspopup','dialog');
  };
  function profile(user) {
    main.innerHTML = `
      <form id="accountProfileForm">
        <div class="ac-head"><div id="accountPreview"></div><div><h3 id="accountDisplayName"></h3><p id="accountUserName"></p></div></div>
        <label class="ac-field" for="accountNickname"><span>昵称</span><input id="accountNickname" autocomplete="nickname" maxlength="48" placeholder="输入显示名称"></label>
        <div class="ac-field"><span>选择头像</span><div class="ac-avatars" role="group" aria-label="选择头像"></div></div>
        <div class="ac-actions"><button type="submit" class="ac-save">保存资料</button></div>
      </form>`;
    const nickname = get('#accountNickname');
    nickname.value = user.nickname || user.username;
    get('#accountUserName').textContent = user.username + ' · 工作台管理员';
    let avatarIndex = user.avatar || 0;
    const choices = get('.ac-avatars');
    function preview(){
      const name = nickname.value.trim() || user.username;
      get('#accountPreview').replaceChildren(avatar(avatarIndex,name));
      get('#accountDisplayName').textContent = name;
      Array.from(choices.children).forEach((item,index) => item.setAttribute('aria-pressed',String(avatarIndex === index)));
      choices.firstElementChild.replaceChildren(avatar(0,name));
    }
    avatarNames.forEach((label,index) => {
      const choice = document.createElement('button');
      choice.type = 'button';
      choice.title = label;
      choice.setAttribute('aria-label',label);
      choice.dataset.avatar = index;
      choice.append(avatar(index,user.username));
      choice.onclick = () => { avatarIndex = index; preview(); };
      choices.append(choice);
    });
    nickname.oninput = preview;
    preview();
    get('form').onsubmit = e => {
      e.preventDefault();
      const name = nickname.value.trim();
      if (!name) { notify('请填写昵称',true); nickname.focus(); return; }
      if (Array.from(name).length > 24) { notify('昵称最多 24 个字符',true); nickname.focus(); return; }
      change('/api/auth/profile',{nickname:name,avatar:avatarIndex},'资料已更新');
    };
  }
  function password(user) {
    main.innerHTML = `
      <form id="accountPasswordForm">
        <input id="accountPasswordUser" type="text" autocomplete="username" hidden readonly>
        <label class="ac-field" for="accountCurrentPassword"><span>当前密码</span><input id="accountCurrentPassword" type="password" maxlength="256" autocomplete="current-password" required></label>
        <label class="ac-field" for="accountNewPassword"><span>新密码<small>12 至 128 个字符</small></span><input id="accountNewPassword" type="password" autocomplete="new-password" minlength="12" maxlength="256" required></label>
        <label class="ac-field" for="accountConfirmPassword"><span>确认新密码</span><input id="accountConfirmPassword" type="password" autocomplete="new-password" minlength="12" maxlength="256" required></label>
        <div class="ac-actions"><p>修改成功后，其他设备会退出工作台。</p><button type="submit" class="ac-save">修改密码</button></div>
      </form>`;
    get('#accountPasswordUser').value = user.username;
    get('form').onsubmit = e => {
      e.preventDefault();
      const currentPassword = get('#accountCurrentPassword').value, newPassword = get('#accountNewPassword').value;
      if (!newPassword.trim() || Array.from(newPassword).length < 12 || Array.from(newPassword).length > 128) {
        notify('密码需为 12 至 128 个字符，不能全为空格',true);
        get('#accountNewPassword').focus();
        return;
      }
      if (newPassword !== get('#accountConfirmPassword').value) {
        notify('两次输入的新密码不一致',true);
        get('#accountConfirmPassword').focus();
        return;
      }
      if (currentPassword === newPassword) { notify('请使用不同于当前密码的新密码',true); return; }
      change('/api/auth/password',{currentPassword,newPassword},'密码已更新，其他设备已退出');
    };
  }
  const clock = new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const when = at => Number.isFinite(at) ? clock.format(at) : '—';
  function activity(label, text, extra) {
    const row = node('div','','ac-line'), copy = node('div','','ac-copy');
    copy.append(node('b',label),node('p',text));
    if (extra) copy.append(node('p',extra));
    row.append(copy);
    main.append(row);
    return row;
  }
  function sessions(list) {
    const header = node('div','','ac-section');
    header.append(node('h3','已登录的设备（'+list.length+'）'));
    const others = list.filter(item => !item.current);
    if (others.length) {
      const revokeAll = button('退出其他设备',() => {
        if (confirm('让其他设备全部退出工作台？此设备会保持登录。'))
          change('/api/auth/revoke',{others:true},'其他设备已退出');
      });
      revokeAll.id = 'accountRevokeOthers';
      header.append(revokeAll);
    }
    main.append(header,node('p','这里列出工作台的登录会话。退出设备不会登出各内容平台。'));
    for (const item of list) {
      const row = activity(item.device || '未知设备', [item.ip,'最近活动 '+when(item.lastSeen)].filter(Boolean).join(' · '),
        '登录于 '+when(item.createdAt)+'，到期于 '+when(item.expiresAt));
      if (item.current) row.append(node('span','当前设备','ac-flag'));
      else {
        const revoke = button('退出设备',() => {
          if (confirm('让「'+(item.device || '该设备')+'」退出工作台？'))
            change('/api/auth/revoke',{id:item.id},'已退出指定设备');
        });
        revoke.setAttribute('data-account-revoke','');
        row.append(revoke);
      }
    }
  }
  function events(list) {
    const header = node('div','','ac-section');
    header.append(node('h3','登录与操作记录'),button('刷新',() => load()));
    main.append(header);
    if (!list.length) { main.append(node('p','暂无操作记录')); return; }
    let index = 0;
    const more = button('查看更多',next);
    function next() {
      more.remove();
      for (const event of list.slice(index,index+18)) {
        const row = activity(event.action,[when(event.at),event.device,event.ip].filter(Boolean).join(' · '));
        row.append(node('span',event.ok?'成功':'未完成',event.ok?'ac-flag':'ac-flag ac-bad'));
      }
      index += 18;
      if (index < list.length) main.append(more);
    }
    next();
  }
  function render(){
    dialog.querySelectorAll('[data-account-tab]').forEach(b => b.setAttribute('aria-pressed',String(b.dataset.accountTab === tab)));
    main.replaceChildren();
    get('.ac-scroll').scrollTop = 0;
    if (!account) { main.append(node('p','正在加载账号信息…')); return; }
    if (tab === 'profile') profile(account.user);
    if (tab === 'password') password(account.user);
    if (tab === 'sessions') sessions(account.sessions || []);
    if (tab === 'events') events(account.events || []);
  }
  async function load(message = '') {
    const seq = ++generation;
    lock(true);
    const response = await api('/api/auth/me');
    if (!dialog.open || seq !== generation) return;
    if (!response.ok || !response.user) {
      account = null;
      main.replaceChildren(node('p',response.error || '无法获取账号信息'),button('重新加载',() => load()));
      notify(message);
      lock(false);
      return;
    }
    account = response;
    window.setAccountUser(account.user);
    render();
    notify(message);
    lock(false);
  }
  async function change(url,body,message) {
    if (busy) return;
    const seq = ++generation;
    lock(true);
    notify('正在处理…');
    const response = await post(url,body);
    if (seq !== generation || !dialog.open) return;
    if (!response.ok) { lock(false); notify(response.error || '操作未完成',true); return; }
    if (tab === 'password') get('form').reset();
    await load(message);
  }
  async function logout() {
    if (busy) return;
    if (!await window.confirmAccountExit()) {
      if (window.unsaved) notify('修改尚未保存，请先保存或导出副本',true);
      return;
    }
    lock(true);
    const response = await post('/api/auth/logout',{});
    if (response.ok) return; // 工作台 api 在清理原稿后统一跳转登录页
    lock(false);
    notify(response.error || '退出失败，请重试',true);
  }
  window.openAccountCenter = () => {
    if (!enabled || dialog.open) return;
    tab = 'profile';
    account = null;
    render();
    dialog.showModal();
    notify('');
    load();
  };
  launcher.onclick = window.openAccountCenter;
  get('#accountClose').onclick = () => dialog.close();
  get('#accountLogout').onclick = logout;
  dialog.addEventListener('keydown',event => { if (event.key === 'Escape') event.stopPropagation(); });
  dialog.addEventListener('close',() => {
    generation++;
    account = null;
    lock(false);
    main.replaceChildren();
  });
  dialog.querySelectorAll('[data-account-tab]').forEach(item => item.onclick = () => {
    if (!account || busy) return;
    tab = item.dataset.accountTab;
    notify('');
    render();
  });
})();
