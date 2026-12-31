'use strict';
/* 稿流 · 平台定义与页面注入脚本
   一份定义，前后端共用：前端用于成稿适配与三栏工作台展示，后端用于浏览端识别与填表。
   editorTitle / editorBody / coverInput 是「候选选择器」，可在工作台里点选校准后覆盖，
   校准结果落在 data/rules.json，平台改版不用改代码。
*/
const PLATFORMS = [
  {
    key: 'wechat', name: '微信公众号', icon: '微', color: '#07c160',
    kind: 'article', badge: '文章', capabilityHint: '',
    url: 'https://mp.weixin.qq.com/', hosts: ['mp.weixin.qq.com'],
    format: 'rich', noLink: false, titleLimit: 64, topics: 'none', maxChars: 0,
    editorTitle: ['.title-editor__input .ProseMirror[contenteditable="true"]', '.title-editor__input .ProseMirror', '#title', 'textarea[placeholder*="标题"]', 'input[placeholder*="标题"]', '[contenteditable="true"][data-placeholder*="标题"]'],
    editorBody: ['#ueditor_0 .ProseMirror[contenteditable="true"]', '.mock-iframe .ProseMirror[contenteditable="true"]', '#ueditor_0', '.edui-body-container', '[contenteditable="true"]', '.ql-editor'],
    coverInput: ['.weui-desktop-dialog input[type="file"][accept*="image"]', '.img_pick_panel input[type="file"][accept*="image"]', '.js_cover_upload input[type="file"]', '#js_cover_area input[type="file"]', '.appmsg_cover input[type="file"]'],
    accountName: ['.weui-desktop-account__nickname', '.account_nickname', '[class*="nickname"]'],
    works: ['[class*="appmsg"]', '[class*="article-item"]', '.weui-desktop-card']
  },
  {
    key: 'zhihu', name: '知乎专栏', icon: '知', color: '#0066ff',
    kind: 'article', badge: '文章', capabilityHint: '',
    url: 'https://zhuanlan.zhihu.com/write', hosts: ['zhuanlan.zhihu.com', 'zhihu.com'],
    format: 'rich', noLink: true, titleLimit: 100, topics: 'label', maxChars: 0,
    editorTitle: ['textarea[placeholder*="标题"]', 'input[placeholder*="标题"]', '[contenteditable="true"][data-placeholder*="标题"]'],
    editorBody: ['.public-DraftEditor-content', '.ProseMirror', '.ql-editor', '[contenteditable="true"]'],
    coverInput: ['input.UploadPicture-input[type="file"]', '.UploadPicture-wrapper input[type="file"]', '.UploadPicture-input'],
    accountName: ['.AuthorInfo-name', '[class*="AuthorInfo-name"]', '.AppHeader-profileAvatar'],
    works: ['.ContentItem', '[class*="ArticleItem"]']
  },
  {
    key: 'toutiao', name: '今日头条', icon: '头', color: '#f04142',
    kind: 'article', badge: '文章', capabilityHint: '',
    url: 'https://mp.toutiao.com/profile_v4/graphic/publish', hosts: ['mp.toutiao.com', 'toutiao.com'],
    format: 'rich', noLink: true, titleLimit: 30, topics: 'label', maxChars: 0,
    editorTitle: ['input[placeholder*="标题"]', 'textarea[placeholder*="标题"]', '[contenteditable="true"]'],
    editorBody: ['.ProseMirror', '.ql-editor', '[contenteditable="true"]'],
    coverInput: ['.btn-upload-handle input[type="file"][accept*="image"]', '.upload-handler-drag input[type="file"][accept*="image"]', '.article-cover input[type="file"][accept*="image"]', 'input[type="file"][accept*="image"]'],
    accountName: ['[class*="user-name"]', '[class*="account-name"]', '.auth-avator-name'],
    works: ['[class*="article-item"]', '[class*="list-item"]']
  },
  {
    key: 'baijiahao', name: '百家号', icon: '百', color: '#3b45d6',
    kind: 'article', badge: '文章', capabilityHint: '',
    url: 'https://baijiahao.baidu.com/builder/rc/edit?type=news', hosts: ['baijiahao.baidu.com'],
    format: 'rich', noLink: true, titleLimit: 64, topics: 'label', maxChars: 0,
    editorTitle: ['.input-box [contenteditable="true"]', '[class*="FeEditorApp"][contenteditable="true"]', 'input[placeholder*="标题"]', 'textarea[placeholder*="标题"]'],
    editorBody: ['#ueditor_0', '.ql-editor', '[contenteditable="true"]'],
    coverInput: ['.cheetah-modal .cheetah-upload input[type="file"][accept*="image"]', '.cheetah-upload input[type="file"][accept*="image"]', 'input[type="file"][accept*="image"]'],
    accountName: ['[class*="user-name"]', '.mp-header-name'],
    works: ['[class*="article-item"]']
  },
  {
    key: 'xiaohongshu', name: '小红书', icon: '红', color: '#ff2442',
    kind: 'dynamic', badge: '图文', capabilityHint: '纯文本限制',
    url: 'https://creator.xiaohongshu.com/publish/publish', hosts: ['creator.xiaohongshu.com', 'xiaohongshu.com'],
    format: 'plain', noLink: true, titleLimit: 20, topics: 'hash', maxChars: 1000, shortTitle: true, shortLines: true,
    editorTitle: ['input[placeholder*="标题"]', '[placeholder*="标题"]', '[contenteditable="true"]'],
    editorBody: ['[contenteditable="true"]', '.ql-editor', 'textarea'],
    coverInput: ['input[type="file"][accept*="image"]', '.upload-input'],
    accountName: ['[class*="user-name"]', '[class*="nickname"]', '.name-box'],
    works: ['[class*="note-item"]', '[class*="content-item"]']
  },
  {
    key: 'weibo', name: '微博动态', icon: '博', color: '#e6162d',
    kind: 'dynamic', badge: '动态', capabilityHint: '纯文本限制',
    url: 'https://weibo.com/', hosts: ['weibo.com'],
    format: 'plain', noLink: true, titleLimit: 30, topics: 'hash', maxChars: 2000, shortTitle: true,
    editorTitle: ['textarea[placeholder*="标题"]'],
    editorBody: ['textarea[node-type="textEl"]', 'textarea[placeholder*="新鲜事"]', '[contenteditable="true"]', 'textarea'],
    coverInput: ['input[type="file"][accept*="image"]'],
    accountName: ['[class*="user-name"]', '[class*="ProfileHeader_name"]', '.gn_name'],
    works: ['[class*="card-wrap"]', '[class*="Feed_body"]']
  },
  {
    key: 'bili_dynamic', name: 'B站动态', icon: '动', color: '#fb7299',
    kind: 'dynamic', badge: '动态', capabilityHint: '短动态',
    url: 'https://t.bilibili.com/', hosts: ['t.bilibili.com'],
    format: 'plain', noLink: true, titleLimit: 20, topics: 'hash', maxChars: 1000, shortTitle: true,
    editorTitle: ['input[placeholder*="标题"]'],
    editorBody: ['.bili-rich-textarea__inner', '[contenteditable="true"]', 'textarea'],
    coverInput: ['input[type="file"][accept*="image"]'],
    accountName: ['.bili-dyn-my-info__name', '[class*="user-name"]', '.nickname-item'],
    works: ['.bili-dyn-item', '[class*="dyn-content"]']
  },
  {
    key: 'bilibili', name: 'B站专栏', icon: 'B', color: '#00a1d6',
    kind: 'article', badge: '文章', capabilityHint: '',
    url: 'https://member.bilibili.com/platform/upload/text/article', hosts: ['member.bilibili.com', 'bilibili.com'],
    format: 'rich', noLink: true, titleLimit: 60, topics: 'label', maxChars: 0,
    editorTitle: ['input[placeholder*="标题"]', 'textarea[placeholder*="标题"]'],
    editorBody: ['.ql-editor', '[contenteditable="true"]'],
    coverInput: ['input[type="file"][accept*="image"]'],
    accountName: ['[class*="user-name"]', '.header-entry-mini', '.name'],
    works: ['[class*="article-item"]']
  },
  {
    key: 'douyin', name: '抖音文章', icon: '抖', color: '#161823',
    kind: 'article', badge: '文章', capabilityHint: '',
    url: 'https://creator.douyin.com/creator-micro/content/upload', hosts: ['creator.douyin.com', 'douyin.com'],
    format: 'plain', noLink: true, titleLimit: 30, topics: 'hash', maxChars: 1000, shortTitle: true,
    editorTitle: ['input[placeholder*="标题"]', '[placeholder*="标题"]'],
    editorBody: ['[contenteditable="true"]', '.ql-editor', 'textarea'],
    coverInput: ['input[type="file"][accept*="image"]'],
    accountName: ['[class*="user-name"]', '[class*="name-"]', '.semi-avatar'],
    works: ['[class*="item"]']
  },
  {
    key: 'juejin_pins', name: '掘金沸点', icon: '沸', color: '#1e80ff',
    kind: 'dynamic', badge: '动态', capabilityHint: '短动态',
    url: 'https://juejin.cn/pins', hosts: ['juejin.cn/pins'],
    format: 'plain', noLink: false, titleLimit: 30, topics: 'hash', maxChars: 1000, shortTitle: true,
    editorTitle: ['input[placeholder*="标题"]'],
    editorBody: ['.rich-editor[contenteditable="true"]', '[contenteditable="true"]', 'textarea'],
    coverInput: ['input[type="file"][accept*="image"]'],
    accountName: ['.username', '[class*="user-name"]', '.avatar-wrapper'],
    works: ['.pin-item', '[class*="pin-list"]']
  },
  {
    key: 'juejin', name: '掘金文章', icon: '掘', color: '#1e80ff',
    kind: 'article', badge: '文章', capabilityHint: '支持 Markdown',
    url: 'https://juejin.cn/editor/drafts/new', hosts: ['juejin.cn'],
    format: 'markdown', noLink: false, titleLimit: 80, topics: 'label', maxChars: 0,
    editorTitle: ['input.title-input', 'input[placeholder*="标题"]'],
    editorBody: ['.CodeMirror textarea', '.bytemd-editor textarea', '[contenteditable="true"]', 'textarea'],
    coverInput: ['input[type="file"][accept*="image"]'],
    accountName: ['.user-name', '.username', '[class*="user-name"]'],
    works: ['.entry-list .item', '[class*="article-item"]']
  },
  {
    key: 'csdn', name: 'CSDN 博客', icon: 'C', color: '#fc5531',
    kind: 'article', badge: '文章', capabilityHint: '支持 Markdown',
    url: 'https://editor.csdn.net/md/', hosts: ['editor.csdn.net', 'mp.csdn.net', 'blog.csdn.net'],
    format: 'markdown', noLink: false, titleLimit: 100, topics: 'label', maxChars: 0,
    editorTitle: ['input.article-bar__title', 'input[placeholder*="标题"]', 'textarea[placeholder*="标题"]'],
    editorBody: ['.editor__inner[contenteditable="true"]', '[contenteditable="true"]', 'textarea'],
    coverInput: ['input[type="file"][accept*="image"]'],
    accountName: ['.user-name', '[class*="user-name"]', '.nick-name'],
    works: ['.article-list-item', '[class*="article-item"]']
  },
  {
    key: 'jianshu', name: '简书', icon: '简', color: '#ea6f5a',
    kind: 'article', badge: '文章', capabilityHint: '',
    url: 'https://www.jianshu.com/writer', hosts: ['jianshu.com'],
    format: 'rich', noLink: false, titleLimit: 80, topics: 'none', maxChars: 0,
    editorTitle: ['input._24i7u', 'input[placeholder*="标题"]', 'input[type="text"]'],
    editorBody: ['.kalamu-area[contenteditable="true"]', '#arthur-editor', '[contenteditable="true"]', 'textarea'],
    coverInput: ['input[type="file"][accept*="image"]'],
    accountName: ['[class*="user-name"]', '.nickname'],
    works: ['[class*="note-item"]', '._25Ilv']
  },
  {
    key: 'smzdm', name: '什么值得买', icon: '值', color: '#e62828',
    kind: 'article', badge: '文章', capabilityHint: '适合评测好物',
    url: 'https://post.smzdm.com/tougao/', hosts: ['post.smzdm.com', 'smzdm.com'],
    format: 'rich', noLink: true, titleLimit: 30, topics: 'label', maxChars: 0,
    editorTitle: ['textarea.article-title', 'textarea[placeholder*="标题"]', 'input[placeholder*="标题"]', '#title'],
    editorBody: ['.ProseMirror[contenteditable="true"]', '.ProseMirror', '.ql-editor', '[contenteditable="true"]', '#ueditor_0'],
    coverInput: ['input[type="file"][accept*="image"]'],
    accountName: ['.J_nav_username', '.nav-username', '.J_user_entry', '[class*="username"]', '[class*="user-name"]', '.nick-name', '.user-info-name'],
    works: ['[class*="article-item"]', '[class*="post-item"]']
  },
  {
    key: 'xiaoheihe', name: '小黑盒', icon: '盒', color: '#1b1f24',
    kind: 'article', badge: '文章', capabilityHint: '游戏数码社区',
    url: 'https://creator.xiaoheihe.cn/creator', hosts: ['creator.xiaoheihe.cn', 'xiaoheihe.cn'],
    format: 'rich', noLink: true, titleLimit: 30, topics: 'hash', maxChars: 0,
    editorTitle: ['.editor-title__container .ProseMirror[contenteditable="true"]', '.editor-title__container [contenteditable="true"]', 'input[placeholder*="标题"]', 'textarea[placeholder*="标题"]'],
    editorBody: ['.article__edit-content--inner .ProseMirror[contenteditable="true"]', '.article__edit-content--inner [contenteditable="true"]', '.hb-editor[contenteditable="true"]', '[contenteditable="true"]'],
    coverInput: ['input[type="file"][accept*="image"]'],
    accountName: ['.creator-nav-user-info-name', '.creator-nav-user-info', 'img[alt$="头像"]', '[class*="user-info-name"]', '[class*="user-name"]', '[class*="username"]', '[class*="nickname"]'],
    works: ['.creator-content-item__title', '[class*="content-item__title"]', '[class*="article-item"]']
  },
  {
    key: 'yidian', name: '一点号', icon: '点', color: '#e53935',
    kind: 'article', badge: '文章', capabilityHint: '不支持动图',
    url: 'https://mp.yidianzixun.com/', hosts: ['mp.yidianzixun.com'],
    format: 'rich', noLink: true, titleLimit: 64, topics: 'label', maxChars: 0,
    editorTitle: ['input.post-title', 'input[placeholder*="标题"]', 'textarea[placeholder*="标题"]'],
    editorBody: ['.editor-content[contenteditable="true"]', '.medium-editor-element[contenteditable="true"]', '.ql-editor', '[contenteditable="true"]', '#ueditor_0'],
    coverInput: ['input[type="file"][accept*="image"]'],
    accountName: ['[class*="user-name"]', '[class*="account-name"]'],
    works: ['[class*="article-item"]']
  },
  {
    key: 'qie', name: '企鹅号', icon: '鹅', color: '#2b7bf5',
    kind: 'article', badge: '文章', capabilityHint: '',
    url: 'https://om.qq.com/article/articlePublish', hosts: ['om.qq.com'],
    format: 'rich', noLink: true, titleLimit: 30, topics: 'label', maxChars: 0,
    editorTitle: ['input[placeholder*="标题"]', 'textarea[placeholder*="标题"]'],
    editorBody: ['.ql-editor', '.ProseMirror', '[contenteditable="true"]'],
    coverInput: ['input[type="file"][accept*="image"]'],
    accountName: ['[class*="user-name"]', '.om-header-name'],
    works: ['[class*="article-item"]']
  },
  {
    key: 'dayu', name: '大鱼号', icon: '鱼', color: '#ff6d00',
    kind: 'article', badge: '文章', capabilityHint: '',
    url: 'https://mp.dayu.com/', hosts: ['mp.dayu.com'],
    format: 'rich', noLink: true, titleLimit: 30, topics: 'label', maxChars: 0,
    editorTitle: ['input[placeholder*="标题"]', 'textarea[placeholder*="标题"]'],
    editorBody: ['.ql-editor', '[contenteditable="true"]', '#ueditor_0'],
    coverInput: ['input[type="file"][accept*="image"]'],
    accountName: ['[class*="user-name"]', '.wm-header-name'],
    works: ['[class*="article-item"]']
  },
  {
    key: 'sohu', name: '搜狐号', icon: '狐', color: '#f5b800',
    kind: 'article', badge: '文章', capabilityHint: '',
    url: 'https://mp.sohu.com/mpfe/v4/contentManagement/news/addarticle', hosts: ['mp.sohu.com'],
    format: 'rich', noLink: true, titleLimit: 60, topics: 'label', maxChars: 0,
    editorTitle: ['input[placeholder*="标题"]', 'textarea[placeholder*="标题"]'],
    editorBody: ['.ql-editor', '[contenteditable="true"]', '#ueditor_0'],
    coverInput: ['input[type="file"][accept*="image"]'],
    accountName: ['[class*="user-name"]', '.user-name'],
    works: ['[class*="article-item"]']
  },
  {
    key: 'cto51', name: '51CTO', icon: '51', color: '#d81e06',
    kind: 'article', badge: '文章', capabilityHint: '支持 Markdown',
    url: 'https://blog.51cto.com/blogger/publish', hosts: ['blog.51cto.com'],
    format: 'markdown', noLink: false, titleLimit: 80, topics: 'label', maxChars: 0,
    editorTitle: ['input[placeholder*="标题"]', '#title'],
    editorBody: ['.CodeMirror textarea', '[contenteditable="true"]', 'textarea'],
    coverInput: ['input[type="file"][accept*="image"]'],
    accountName: ['[class*="user-name"]', '.user-name'],
    works: ['[class*="article-item"]']
  },
  {
    key: 'sspai', name: '少数派', icon: '派', color: '#d71a1b',
    kind: 'article', badge: '文章', capabilityHint: '数码效率精选',
    url: 'https://sspai.com/write', hosts: ['sspai.com'],
    format: 'rich', noLink: false, titleLimit: 80, topics: 'label', maxChars: 0,
    editorTitle: ['input[placeholder*="标题"]', 'textarea[placeholder*="标题"]'],
    editorBody: ['.ProseMirror', '.ql-editor', '[contenteditable="true"]'],
    coverInput: ['input[type="file"][accept*="image"]'],
    accountName: ['[class*="user-name"]', '.nickname', '.user-info'],
    works: ['[class*="article-item"]', '.articleCard']
  }
];

function pBy(key) { return PLATFORMS.filter(function (p) { return p.key === key; })[0] || null; }

/* 精准平台匹配：优先匹配路径/子域更具体的 hosts（如 t.bilibili.com 优先于 bilibili.com） */
function matchPlatform(url) {
  let parsed;
  try { parsed = new URL(url); } catch (e) { return null; }
  if (!['http:', 'https:'].includes(parsed.protocol)) return null;
  if (parsed.hostname === '127.0.0.1' && parsed.pathname === '/__demo') {
    return pBy(parsed.searchParams.get('platform'));
  }
  var best = null, bestLen = -1;
  for (var i = 0; i < PLATFORMS.length; i++) {
    var p = PLATFORMS[i];
    for (var j = 0; j < p.hosts.length; j++) {
      var h = p.hosts[j];
      const slash = h.indexOf('/');
      const domain = slash < 0 ? h : h.slice(0, slash);
      const route = slash < 0 ? '' : h.slice(slash);
      if (parsed.hostname !== domain && !parsed.hostname.endsWith('.' + domain)) continue;
      if (route && parsed.pathname !== route && !parsed.pathname.startsWith(route + '/')) continue;
      if (h.length > bestLen) {
        best = p;
        bestLen = h.length;
      }
    }
  }
  return best;
}

// 过期页仍可能带完整的编辑地址和 token。只认微信整页错误，避免把稿件里的示例文字当作提示。
function wechatLoginExpired() {
  const url = new URL(location.href);
  if (url.origin !== 'https://mp.weixin.qq.com' || !url.pathname.startsWith('/cgi-bin/')) return false;
  const text = (document.body?.innerText || '').replace(/\s+/g, '');
  if (text.length > 350 || !/^(?:微信公众平台)?登录(?:状态|态)?(?:已)?(?:超时|过期|失效)[,，。!！:：]*请重新登录/.test(text)) return false;
  return !document.querySelector('.ProseMirror,#ueditor_0,[contenteditable=true],#title,textarea,input[placeholder*="标题"]');
}

/* 注入：抓取账号名、登录态、粉丝/关注、近期作品。抓不到就明确返回空，不编数据。 */
function scrapeExpr(p) {
  return '(async function(){' +
    'var CFG=' + JSON.stringify({ key: p.key, accountName: p.accountName, works: p.works }) + ';' +
    (p.key === 'wechat' ? 'if ((' + wechatLoginExpired.toString() + ')()) return {url:location.href,loginExpired:true,looksLogin:true,loggedIn:false};' : '') +
    'function t(e){return e?(e.innerText||e.textContent||e.value||"").trim().replace(/\\s+/g," "):"";}' +
    'function first(ss,root){for(var i=0;i<(ss||[]).length;i++){try{var e=(root||document).querySelector(ss[i]);if(e){var v=t(e)||e.getAttribute("alt")||e.getAttribute("title")||"";if(v)return {el:e,text:v};}}catch(x){}}return null;}' +
    'function all(ss){for(var i=0;i<(ss||[]).length;i++){try{var l=document.querySelectorAll(ss[i]);if(l&&l.length)return Array.prototype.slice.call(l);}catch(x){}}return [];}' +
    'function metric(label){var s=document.body?document.body.innerText||"":"";var re=new RegExp(label+"[^0-9]{0,8}([0-9][0-9.,]*\\\\s*[万wWkK]?)");var m=s.match(re);return m?m[1].trim():"";}' +
    'var hit=first(CFG.accountName);' +
    'var acc=hit?hit.text.replace(/^点击打开/,"").replace(/的主页$/,"").replace(/头像$/,"").replace(/ID:\\s*\\d+.*$/i,"").trim().slice(0,40):"";' +
    'if(/^(未登录|登录|立即登录|去登录)$/.test(acc)||/个人中心|我的关注|我的文章|消息中心|创作中心/.test(acc))acc="";' +
    'var u=location.href.toLowerCase();' +
    'var bodyTxt=(document.body?document.body.innerText:"").slice(0,1200);' +
    'var looksLogin=/login|signin|passport|sso|oauth/.test(u)||(!!document.querySelector("input[type=password]")&&!acc)||(/扫码登录|手机验证码登录|账号密码登录|请先登录/.test(bodyTxt)&&!acc)||(CFG.key==="xiaoheihe"&&/未登录/.test(bodyTxt)&&!acc);' +
    'var isEditPage=!!document.querySelector(".ProseMirror,.public-DraftEditor-content,#ueditor_0");' +
    'var fans=isEditPage?"":(metric("粉丝")||metric("关注者"));' +
    'var following=isEditPage?"":metric("关注");' +
    'var articles="",likes="",totalReads="",income="",badgeText="",yesterdayReads="",yesterdayShares="",yesterdayNewFans="",avatar="";' +
    'var apiWorks=[];' +
    'var fullTxt=(document.body?document.body.innerText:"");' +
    'function pickNum(re){var mm=fullTxt.match(re);return mm?String(mm[1]).trim():"";}' +
    'function fmtWan(n){var v=Number(n);if(!isFinite(v)||v<=0)return "";if(v>=10000)return (v/10000).toFixed(v>=100000?1:2).replace(/\\.0+$/,"")+"万";return String(Math.round(v));}' +
    'if(!looksLogin){' +
    ' try{' +
    '  if(CFG.key==="wechat"){' +
    '   fans=pickNum(/总用户数[\\s\\S]{0,16}?([0-9][0-9,]*)/)||fans;' +
    '   articles=pickNum(/原创内容[\\s\\S]{0,16}?([0-9][0-9,]*)/);' +
    '   yesterdayReads=pickNum(/昨日阅读(?:\\(人\\))?[\\s\\S]{0,16}?([0-9][0-9,]*)/);' +
    '   yesterdayShares=pickNum(/昨日分享(?:\\(人\\))?[\\s\\S]{0,16}?([0-9][0-9,]*)/);' +
    '   yesterdayNewFans=pickNum(/昨日新增关注(?:\\(人\\))?[\\s\\S]{0,16}?([+-]?[0-9][0-9,]*)/);' +
    '  }else if(CFG.key==="zhihu"){' +
    '   var zr=await fetch("https://www.zhihu.com/api/v4/me?include=url_token,follower_count,following_count,articles_count,voteup_count,thanked_count",{credentials:"include"});' +
    '   if(zr.ok){var zj=await zr.json();if(zj&&zj.name){' +
    '    acc=String(zj.name).slice(0,40);' +
    '    if(zj.follower_count!=null)fans=String(zj.follower_count);' +
    '    if(zj.following_count!=null)following=String(zj.following_count);' +
    '    if(zj.articles_count!=null)articles=String(zj.articles_count);' +
    '    if(zj.voteup_count!=null)likes=String(zj.voteup_count);' +
    '    if(zj.avatar_url)avatar=String(zj.avatar_url);' +
    '    if(zj.url_token){' +
    '     var zar=await fetch("https://www.zhihu.com/api/v4/members/"+encodeURIComponent(zj.url_token)+"/articles?limit=5&offset=0&sort_by=created",{credentials:"include"}).catch(function(){return null;});' +
    '     if(zar&&zar.ok){var zaj=await zar.json();(zaj.data||[]).forEach(function(it){if(it&&it.title)apiWorks.push({title:String(it.title).slice(0,60),metric:it.voteup_count!=null?(it.voteup_count+" 赞"):""});});}' +
    '    }' +
    '   }}' +
    '  }else if(CFG.key==="smzdm"){' +
    '   articles=pickNum(/已发布\\s*([0-9][0-9,]*)\\s*篇/);' +
    '   var sr=await fetch("https://zhiyou.smzdm.com/web/user/ajax_get_my_info",{credentials:"include"}).catch(function(){return null;});' +
    '   if(sr&&sr.ok){var sj=await sr.json();var sd=sj&&sj.data;if(sd){' +
    '    if(sd.user&&sd.user.nickname)acc=String(sd.user.nickname).slice(0,40);' +
    '    if(sd.user&&sd.user.avatar)avatar=String(sd.user.avatar);' +
    '    if(sd.follow_stats){if(sd.follow_stats.fans!=null)fans=String(sd.follow_stats.fans);if(sd.follow_stats.following!=null)following=String(sd.follow_stats.following);}' +
    '    if(sd.tab_counts&&sd.tab_counts.article!=null)articles=String(sd.tab_counts.article);' +
    '    if(Array.isArray(sd.details)){' +
    '     sd.details.forEach(function(d){' +
    '      if(d.id==="star"&&d.value)badgeText=String(d.value);' +
    '      if(d.id==="like"&&d.value){var lm=String(d.value).match(/获赞([0-9.,万wW]+)/);if(lm)likes=lm[1];}' +
    '     });' +
    '    }' +
    '   }}' +
    '   var sar=await fetch("https://post.m.smzdm.com/ajax_m/get_master_long_article_page?page=1&limit=5",{credentials:"include"}).catch(function(){return null;});' +
    '   if(sar&&sar.ok){var saj=await sar.json();((saj&&saj.data&&saj.data.rows)||[]).forEach(function(it){if(it&&it.article_title)apiWorks.push({title:String(it.article_title).slice(0,60),metric:it.article_channel_name||""});});}' +
    '  }else if(CFG.key==="xiaoheihe"){' +
    '   var xlv=pickNum(/\\b(Lv\\.\\d+)\\b/);if(xlv)badgeText=xlv;' +
    '   if(!isEditPage){' +
    '    fans=pickNum(/粉丝\\s+([0-9][0-9.,万wW]*)/);' +
    '    following=pickNum(/关注\\s+([0-9][0-9.,万wW]*)/);' +
    '    likes=pickNum(/获赞与收藏\\s+([0-9][0-9.,万wW]*)/);' +
    '   }' +
    '   var xav=document.querySelector("img[alt$=\\"头像\\"]");if(xav&&xav.src)avatar=xav.src;' +
    '  }else if(CFG.key==="toutiao"&&/mp\\.toutiao\\.com/.test(u)){' +
    '   var tr=await fetch("/mp/agw/media/get_media_info",{credentials:"include"}).catch(function(){return null;});' +
    '   if(tr&&tr.ok){var tj=await tr.json();var ts=JSON.stringify(tj);' +
    '    if(!acc){var tm=ts.match(/"(?:screen_name|media_name|nick_name)"\\s*:\\s*"([^"]+)"/);if(tm)acc=tm[1].slice(0,40);}' +
    '    var tav=ts.match(/"(?:avatar_url|media_avatar)"\\s*:\\s*"([^"]+)"/);if(tav)avatar=tav[1];' +
    '   }' +
    '   var tm2=await fetch("/mp/fe_api/home/merge_v2?app_id=1231",{credentials:"include"}).catch(function(){return null;});' +
    '   if(tm2&&tm2.ok){var mj=await tm2.json();var md=mj&&mj.data;' +
    '    var st=md&&md.statistic&&md.statistic.data;' +
    '    if(st){' +
    '     if(st.total_subscribe_count!=null)fans=String(st.total_subscribe_count);' +
    '     if(st.total_read_play_count!=null)totalReads=fmtWan(st.total_read_play_count);' +
    '     if(st.total_income!=null)income="¥"+Number(st.total_income).toFixed(2);' +
    '     if(st.yesterday_read_count!=null)yesterdayReads=String(st.yesterday_read_count);' +
    '    }' +
    '    var wc=md&&md.works&&md.works.contents;' +
    '    if(Array.isArray(wc)){wc.slice(0,5).forEach(function(w){var at=w&&w.article_attr;if(at&&at.title)apiWorks.push({title:String(at.title).slice(0,60),metric:at.type_desc||""});});}' +
    '   }' +
    '  }else if(CFG.key==="baijiahao"&&/baijiahao\\.baidu\\.com/.test(u)){' +
    '   var br=await fetch("/builder/app/appinfo",{credentials:"include"}).catch(function(){return null;});' +
    '   if(br&&br.ok){var bj=await br.json();var bu=bj&&bj.data&&bj.data.user;if(bu){' +
    '    var bname=String(bu.name||bu.app_name||bu.uname||"").slice(0,40);if(bname)acc=bname;' +
    '    if(bu.avatar)avatar=String(bu.avatar);' +
    '    if(bu.app_level_desc)badgeText=String(bu.app_level_desc);' +
    '   }}' +
    '   var bh=await fetch("/pcui/home/index",{credentials:"include"}).catch(function(){return null;});' +
    '   if(bh&&bh.ok){var bhj=await bh.json();var cd=bhj&&bhj.data&&bhj.data.coreData;if(cd){' +
    '    if(cd.fansCount!=null)fans=String(cd.fansCount);' +
    '    if(cd.viewCount!=null)totalReads=fmtWan(cd.viewCount);' +
    '   }}' +
    '   var bhs=await fetch("/author/eco/statistic/getauthorhistory",{credentials:"include"}).catch(function(){return null;});' +
    '   if(bhs&&bhs.ok){var bhsj=await bhs.json();var tot=bhsj&&bhsj.data&&bhsj.data.total;if(tot){' +
    '    if(tot.publish_count!=null)articles=String(tot.publish_count);' +
    '    if(!totalReads&&tot.view_count!=null)totalReads=fmtWan(tot.view_count);' +
    '   }}' +
    '   var bl=await fetch("/pcui/article/lists?pageSize=5&currentPage=1",{credentials:"include"}).catch(function(){return null;});' +
    '   if(bl&&bl.ok){var blj=await bl.json();var arr=(blj&&blj.data&&blj.data.list)||[];arr.slice(0,5).forEach(function(it){if(it&&it.title)apiWorks.push({title:String(it.title).slice(0,60),metric:it.read_amount!=null?(it.read_amount+" 阅读"):""});});}' +
    '  }else if(CFG.key==="yidian"){' +
    '   var ylv=pickNum(/\\b(LV\\s*\\d+)\\b/i);if(ylv)badgeText=ylv.replace(/\\s+/g," ");' +
    '   var yrm=fullTxt.match(/阅读量[\\s\\S]{0,16}?累计\\s*([0-9][0-9,]*)[\\s\\S]{0,16}?昨日\\s*([0-9][0-9,]*)/);' +
    '   if(yrm){var yrn=Number(yrm[1].replace(/,/g,""));if(yrn>0)totalReads=fmtWan(yrn);yesterdayReads=yrm[2];}' +
    '   var yfm=fullTxt.match(/粉丝量[\\s\\S]{0,16}?累计\\s*([0-9][0-9,]*)/);' +
    '   if(yfm)fans=yfm[1];' +
    '  }' +
    ' }catch(ax){}' +
    '}' +
    'var loggedIn=!!acc||(!looksLogin&&!!document.querySelector("[contenteditable=true],#title,textarea[placeholder*=标题],input[placeholder*=标题],.ProseMirror,.ql-editor"));' +
    'var domWorks=isEditPage?[]:all(CFG.works).slice(0,12).map(function(it){var h=it.querySelector("h1,h2,h3,h4,[class*=title],a");var rawT=t(h||it).replace(/\\s+原创$/,"").trim();return {title:rawT.slice(0,60),metric:""};}).filter(function(w){return w.title&&w.title.length>5&&w.title!==acc&&!/^(文章|图文|视频|昨天|今天|\\d{1,2}-\\d{2}|\\d+\\s+\\d+)/.test(w.title);});' +
    'var works=apiWorks.length?apiWorks:domWorks;' +
    'var seen={};works=works.filter(function(w){if(seen[w.title])return false;seen[w.title]=1;return true;});' +
    'return {account:acc,loggedIn:loggedIn,looksLogin:looksLogin,followers:fans,following:following,articles:articles,likes:likes,totalReads:totalReads,income:income,badgeText:badgeText,yesterdayReads:yesterdayReads,yesterdayShares:yesterdayShares,yesterdayNewFans:yesterdayNewFans,avatar:avatar,works:works,worksCount:works.length,pageTitle:document.title,url:location.href};' +
    '})()';
}

/* 下面三个函数随表达式在目标页运行，不依赖 Node 闭包。确认两个输入框相互独立，
   只在正式写入时选区替换，不预先清稿。隐藏的 CodeMirror 输入框通过编辑器 API 读写。 */
function findEditors(R, requireTitle, rich, strictDraft = false) {
  function candidates(selectors, priority) {
    const found = new Set();
    for (const selector of selectors || []) {
      let nodes;
      try { nodes = document.querySelectorAll(selector); } catch (_) { continue; }
      for (let el of nodes) {
        const cm = el.closest('.CodeMirror');
        if (cm && cm.CodeMirror) el = cm;
        else if (!el.matches('input,textarea,iframe') && !el.isContentEditable)
          el = el.querySelector('[contenteditable=true],textarea,input,iframe');
        if (!el || el.readOnly || el.disabled || el.getAttribute('aria-readonly') === 'true') continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 8 || rect.height < 8 || getComputedStyle(el).visibility === 'hidden') continue;
        if (el.tagName === 'IFRAME') el = el.contentDocument?.body;
        if (el && (el.isContentEditable || el.matches('textarea,input:not([type]),input[type=text]') ||
            (el.CodeMirror?.setValue && el.CodeMirror.getValue && !el.CodeMirror.getOption?.('readOnly')))) {
          if (priority && !found.has(el)) priority.set(el, selector);
          found.add(el);
        }
      }
    }
    return Array.from(found);
  }
  const titleMatches = strictDraft && new Map(), bodyMatches = strictDraft && new Map();
  const titles = candidates(R.editorTitle, titleMatches);
  const bodies = candidates(R.editorBody, bodyMatches);
  const distinct = (a, b) => !a || (!a.contains(b) && !b.contains(a));
  let title = titles[0];
  let body = bodies.find(b => distinct(title, b));
  if (!body && !requireTitle && bodies.length && !/标题/.test(bodies[0].placeholder || bodies[0].dataset.placeholder || '')) {
    title = null;
    body = bodies[0];
  }
  if (!body || (requireTitle && !title)) return { error: '未找到独立可写的标题框或正文框，请在设置中校准' };
  if (strictDraft) {
    // 同一优先级命中第二个独立输入区时，不能仅凭页面顺序决定写入哪份草稿。
    const ambiguous = (chosen, matches) => chosen && Array.from(matches).some(([el, selector]) =>
      selector === matches.get(chosen) && distinct(title, el) && distinct(body, el));
    if (ambiguous(title, titleMatches) || ambiguous(body, bodyMatches))
      return { error:'匹配到多个编辑区，请确认平台的空白编辑页或校准控件' };
  }
  if (rich && (!body.isContentEditable || body.contentEditable === 'plaintext-only'))
    return { error: '正文框不支持富文本，请切换编辑模式或校准正文框' };
  return { title, body };
}

function editorCheckExpr(task, rule) {
  const requireTitle = !!task.title && pBy(task.platform)?.kind === 'article';
  return '(function(){var fields=(' + findEditors.toString() + ')(' + JSON.stringify(rule) + ',' + requireTitle + ',' + !!task.rich + ');' +
    'var titleCE=!!fields.title?.isContentEditable;return {titleCE,error:fields.error};})()';
}

/* 按去空白后的字符位置核对章节、强调和分段，兼容 strong→带字重的 span、
   p→div/br、分拆文本节点等转换。忽略编辑器自身的 style，不拿空壳标签当成功。 */
function inspectContent(root, expected, platform, isHint, decoded) {
  let text = '';
  const breaks = new Set(), headings = [], bold = [], styles = new Set();
  const blocks = { list:0, quote:0, table:0, code:0 }, code = [];
  const typography = { color:[], fontSize:[], lineHeight:[], letterSpacing:[], textIndent:[], marginBottom:[] };
  const properties = Object.keys(typography);
  const visual = properties.concat(['backgroundColor','textAlign','borderLeftColor','marginTop','paddingLeft','fontFamily']);
  let images = 0, broken = 0, pending = 0;
  const spaces = new Map(), inline = [], anchors = [], loading = [];
  const codeStarts = [], paragraphs = new Map(), pictures = [];
  // 仅回读时排除已知配图控件。不能跳过整个卡片，真实图片、说明和未知文字仍要核对。
  function imageControl(el) {
    // 重新打开已保存的图文后，百家号在每张图下面插入一个可编辑的占位段。
    // 保留用户改过的说明，及正文中与提示文字相同的普通段落。
    if (platform === 'baijiahao' && !el.children.length &&
        el.matches('p.bjh-image-caption.ue_t[data-bjh-caption-length="18"][data-bjh-caption-for]') &&
        el.dataset.bjhCaptionFor && el.dataset.bjhCaptionText === '请点击输入图片描述（最多18字）' &&
        el.textContent.trim() === el.dataset.bjhCaptionText)
      return !!el.previousElementSibling?.querySelector('.bjh-image-container img');
    if (platform === 'baijiahao' && !el.children.length &&
        ((el.matches('span.bjh-image-func-crop') && el.textContent.trim() === '编辑') ||
         (el.matches('span.bjh-image-func-search') && el.textContent.trim() === '搜图'))) {
      const helper = el.closest('.bjh-image-helper.bjh-clear-at-out-put[contenteditable=false]');
      return !!helper?.closest('.bjh-image-container')?.querySelector('img');
    }
    if (platform === 'toutiao' && el.matches('a.editor-image-menu-item') &&
        /^(编辑|搜图)$/.test(el.textContent.trim()) && !el.children.length)
      return !!el.closest('.editor-image-menu')?.closest('div[contenteditable=false]')?.querySelector('.pgc-img-wrapper img');
    if (platform === 'smzdm' && el.matches('span.desc-counter') && !el.children.length &&
        /^(?:[0-9]{1,2}|100)\/100$/.test(el.textContent.trim()))
      return !!el.closest('.img-desc')?.closest('div[contenteditable=false]')?.querySelector('.image-view__body img');
    if (platform === 'zhihu' && el.matches('figcaption.Image-caption.is-placeholder') &&
        !el.children.length && el.textContent.trim() === '添加图片注释，不超过 140 字（可选）')
      return !!el.closest('figure.Editable-styled[contenteditable=false]')?.querySelector('img.Image');
    return false;
  }
  function visit(el, inHeading, inBold, inherited, prose) {
    if (el.nodeType === 3) {
      const start = text.length;
      const raw = el.nodeValue.replace(/[\u200b\ufeff]/g, '').replace(/\xa0/g,' ');
      // 分段、图片锚点仍以去空白的位置对齐。另记每个间隙，兼容平台拆分 span。
      let removed = 0;
      for (const match of raw.matchAll(/\s+/g)) {
        const at = start + match.index - removed;
        spaces.set(at, (spaces.get(at) || '') + match[0]);
        removed += match[0].length;
      }
      text += raw.replace(/\s/g, '');
      // 只要求原稿正文段落的排版。目的页可把 p 换成 div，或把继承样式移到文本 span 上。
      if (text.length > start && (!expected || prose)) {
        for (const k of properties) if (inherited[k]) typography[k].push([start, text.length, inherited[k]]);
      }
      return;
    }
    if (el.nodeType !== 1 || el.hidden || el.style.display === 'none' || el.matches('script,style,template,.ProseMirror-separator')) return;
    if (!expected && (isHint(el, root, platform) || imageControl(el))) return;
    const tag = el.tagName;
    if (tag === 'IMG') {
      images++;
      pictures.push(el);
      anchors.push(text.length);
      const src = el.getAttribute('src') || '';
      const lazy = el.getAttribute('data-src') || '';
      const remote = /^(?:https?:)?\/\//i;
      if (!src && !lazy || /^\/api\/(?:media|cover)\//i.test(src || lazy) ||
          (!expected && src && el.complete && !el.naturalWidth && !(remote.test(lazy) && lazy !== src) &&
           decoded?.get(el) !== src)) broken++;
      else if (!expected) {
        if (!remote.test(src) && !remote.test(lazy)) pending++;
        if ((!src || !el.complete || !el.naturalWidth || !el.naturalHeight) && decoded?.get(el) !== src)
          loading.push(el);
      }
      return;
    }
    const start = text.length;
    const block = /^(P|DIV|SECTION|ARTICLE|BR|LI|TR|TD|TH|H[1-6]|BLOCKQUOTE|PRE|FIGCAPTION)$/.test(tag);
    // 代码内换行已逐行检查，微信保存后可能把 br 转回换行符。
    const paragraphBreak = block && !(platform === 'wechat' && tag === 'BR' && el.closest('pre'));
    if (paragraphBreak) breaks.add(start);
    if (tag === 'LI') blocks.list++;
    if (tag === 'BLOCKQUOTE') blocks.quote++;
    if (tag === 'TABLE') blocks.table++;
    const caption = !expected && platform === 'toutiao' && el.matches('pre.caption-textarea-pre') &&
      el.closest('.pgc-img-caption-wrapper')?.closest('div[contenteditable=false]')?.querySelector('.pgc-img-wrapper img');
    if (tag === 'PRE' && !caption && !el.parentElement?.closest('pre')) {
      codeStarts.push(start);
      blocks.code++;
      let value = el.textContent;
      if (platform === 'wechat') {
        // 微信用硬换行和不换行空格存储代码。只做一对一转换，不能合并空白。
        const copy = el.cloneNode(true);
        for (const br of copy.querySelectorAll('br')) br.replaceWith('\n');
        value = copy.textContent.replace(/\xa0/g, ' ');
      }
      code.push(value.replace(/\r\n?/g, '\n').replace(/\n+$/, ''));
    }
    const heading = /^H[1-6]$/.test(tag) || el.getAttribute('role') === 'heading';
    // Chromium 原生插入会省去与表头默认字重相同的声明。回读按实际显示字重核对。
    const semanticBold = /^(STRONG|B|TH)$/.test(tag);
    const weight = !expected && semanticBold && el.isConnected
      ? el.ownerDocument.defaultView.getComputedStyle(el).fontWeight : el.style.fontWeight;
    const heavy = weight ? weight === 'bold' || Number(weight) >= 600 : semanticBold;
    let current = inherited;
    if (el.hasAttribute('style')) {
      current = { ...inherited };
      for (const k of visual) if (el.style[k]) styles.add(k);
      for (const k of properties) if (el.style[k]) current[k] = el.style[k];
    }
    if (expected && tag === 'P') {
      prose = !el.closest('blockquote,li,td,th,figcaption') && !heading && !heavy;
      // 段间距不继承，外层容器的 margin 不能当成每段的排版。
      current = { ...current, marginBottom:el.style.marginBottom };
    }
    for (const child of el.childNodes) visit(child, inHeading || heading, inBold || heavy, current, prose);
    if (text.length > start) {
      if (!expected && tag === 'P' && (platform === 'toutiao' || platform === 'xiaoheihe')) paragraphs.set(start, el);
      if (expected && tag === 'CODE' && !el.closest('pre')) inline.push([start,text.length]);
      if (heading) headings.push([start, text.length]);
      if (heavy && !heading && !inHeading && !inBold) bold.push([start, text.length]);
    }
    if (paragraphBreak) breaks.add(text.length);
  }
  for (const node of root.childNodes) visit(node, false, false, {}, false);
  breaks.delete(0);
  breaks.delete(text.length);
  return { text, spaces, inline, breaks, headings, bold, styles, typography, blocks, code, codeStarts, paragraphs, images, pictures, anchors, loading, broken, pending };
}

// 仅供会破坏 pre 的三个草稿编辑器使用。图片留在当前标签页的分片池里，
// 回读只传同一份轻量 HTML。原稿和其他平台始终保留可复制的代码。
function renderDraftCode(html, prefix) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const pool = window.__glMediaPool || (window.__glMediaPool = Object.create(null));
  const width = 1440, lineHeight = 62, perCard = 30, left = 166;
  const font = '40px "DejaVu Sans Mono",Consolas,monospace';
  const parts = new Intl.Segmenter(undefined, {granularity:'grapheme'});
  let count = 0, blocks = 0, size = 0;
  for (const pre of template.content.querySelectorAll('pre')) {
    if (pre.querySelector('img,iframe,video,table,pre,script,style')) return {error:'代码块中有不能转成文字的内容'};
    for (const br of pre.querySelectorAll('br')) br.replaceWith('\n');
    const text = pre.textContent.replace(/\r\n?/g,'\n').replace(/\xa0/g,' ');
    if (!text.trim() || (size += text.length) > 60000) return {error:'代码块为空或过长，请检查原稿'};
    blocks++;
    ctx.font = font;
    const rows = [];
    // 超长行按字形折行，续行使用标记，不改变下一行的行号。保留空行和缩进。
    for (const [i,line] of text.split('\n').entries()) {
      let s = '', n = String(i + 1), used = 0, col = 0;
      for (const {segment} of parts.segment(line)) {
        const word = segment === '\t' ? ' '.repeat(4 - col % 4) : segment;
        const w = ctx.measureText(word).width;
        if (used + w > width - left - 48 && s) {
          rows.push([n,s]);
          s = ''; n = '↳'; used = 0;
        }
        s += word; used += w; col += word.length;
      }
      rows.push([n,s]);
      if (rows.length > perCard * 32) return {error:'代码图过多，请分篇保存'};
    }
    const fragment = document.createDocumentFragment();
    for (let start = 0; start < rows.length; start += perCard) {
      if (++count > 32) return {error:'代码图过多，请分篇保存'};
      const lines = rows.slice(start,start + perCard);
      canvas.width = width;
      canvas.height = lines.length * lineHeight + 88;
      ctx.fillStyle = '#112037';
      ctx.fillRect(0,0,width,canvas.height);
      ctx.fillStyle = '#344866';
      ctx.fillRect(left - 32,32,2,canvas.height - 64);
      ctx.textBaseline = 'middle';
      lines.forEach(([n,s],i) => {
        const y = 44 + (i + .5) * lineHeight;
        ctx.fillStyle = '#95bada';
        ctx.textAlign = 'right';
        ctx.font = '31px monospace';
        ctx.fillText(n,left - 58,y);
        ctx.textAlign = 'left';
        ctx.font = font;
        ctx.fillStyle = '#f0f6ff';
        ctx.fillText(s,left,y,width - left - 42);
      });
      const src = '/api/media/' + prefix + '-' + count + '.png';
      const data = canvas.toDataURL('image/png');
      if (!data.startsWith('data:image/png;base64,')) return {error:'代码图生成失败'};
      pool[src] = data;
      const block = document.createElement('section'), img = document.createElement('img');
      img.setAttribute('src',src);
      img.setAttribute('data-gl-card', width + '/' + canvas.height);
      img.style.cssText = 'display:block;width:100%;height:auto;margin:12px auto';
      block.append(img);
      fragment.append(block);
    }
    pre.replaceWith(fragment);
  }
  return {html:template.innerHTML,count,blocks};
}
function codeCardsExpr(html, prefix) {
  return '(' + renderDraftCode.toString() + ')(...' + JSON.stringify([html,prefix]) + ')';
}

// 在编辑页内获取只用于定位当前稿件的证据。标题不能单独证明是同一篇。
function editorIdentity(fields, title, href) {
  if (location.href !== href || !fields?.body) return null;
  const val = e => (e.CodeMirror?.getValue?.() ?? e.value ?? e.innerText ?? '').trim();
  if (title && (!fields.title || val(fields.title) !== title)) return null;
  const body = val(fields.body);
  const images = Array.from(fields.body.querySelectorAll('img:not(.ProseMirror-separator)'),img=>img.currentSrc||img.src);
  if ((!body && !images.length) || images.some(src=>!src || !/^https:\/\//i.test(src))) return null;
  return [body, images, performance.timeOrigin];
}

async function fillInEditor(T, R, locate, inspect, checkDraft, isHint, route, identity) {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const detail = [];
  const fail = reason => ({ filled:0, bodyWritten:false, titleWritten:false, detail, reason });
  const original = T.binding?.href || location.href;
  const slot = Symbol.for('gaoliu.draft.feedback');
  const session = T.binding?.id ? window[slot] : null;
  let assigned = session?.createdHref;
  function sameDocument(afterBody) {
    if (T.pendingDocument && performance.timeOrigin !== T.pendingDocument) return false;
    if (T.binding?.id && (!session || session.id !== T.binding.id || session.key !== T.platform ||
        session.href !== original || window[slot] !== session)) return false;
    if (assigned) return location.href === assigned;
    if (location.href === original) return true;
    if (!afterBody || !route(T.platform,original,location.href,true,!!session?.clicked)) return false;
    assigned = location.href;
    if (session) session.createdHref = assigned;
    return true;
  }
  if (!sameDocument(T.checkOnly)) return fail('页面已切换，已停止写入，请核对平台编辑页');
  const pool = !T.checkOnly && window.__glMediaPool;
  if (pool) {
    T.html = T.html.replace(/src="(\/api\/(?:media|cover)\/[^"]+)"/gi, (all, url) => pool[url] ? 'src="' + pool[url] + '"' : all);
    delete window.__glMediaPool;
  }
  const strict = !!checkDraft || T.draft;
  const { title, body, error } = locate(R, T.requireTitle, T.rich, strict);
  if (error) return fail(error);
  if (!(T.rich ? T.html : T.body).trim()) return fail('待写入正文为空，已保留原稿');

  // 存草稿、后台及批量补填预检之后，平台仍可能自动恢复上次编辑的内容。
  // 每个实际写入点都要重新核对，写标题时正文已经填妥，只检查标题是否仍为空。
  function sameEditors(afterBody) {
    if (!sameDocument(afterBody)) return false;
    const current = locate(R, T.requireTitle, T.rich, strict);
    if (current.error || current.title !== title || current.body !== body) return false;
    return !session || (session.editors?.title === title && session.editors?.body === body);
  }
  if (session && !T.checkOnly) {
    if (session.editors) return fail('本次编辑器已处理过，未重复填入');
    session.editors = {title,body};
  }
  function guard(titleOnly = false) {
    if (!checkDraft && !T.binding) return;
    if (!sameEditors(titleOnly)) throw new Error('平台页面或编辑框已变化，请到编辑页核对后再试');
    if (checkDraft) {
      const result = checkDraft({title,body}, titleOnly, T.platform, isHint);
      if (!result.empty) throw new Error(result.reason);
    }
    // 聚焦标题可能同步触发框架恢复另一篇正文。
    if (titleOnly && verify().problems.length) throw new Error('正文已变化，未填写标题，请核对平台编辑页');
  }

  function select(el) {
    const d = el.ownerDocument;
    el.focus();
    const range = d.createRange();
    range.selectNodeContents(el.querySelector('[data-contents=true]') || el);
    const selection = d.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }
  function writeText(el, value) {
    guard(el === title);
    if (el.CodeMirror) return el.CodeMirror.setValue(value);
    if (el.matches('textarea,input')) {
      const win = el.ownerDocument.defaultView;
      const prototype = el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(el, value);
      for (const name of ['input','change']) el.dispatchEvent(new win.Event(name, { bubbles:true }));
      return;
    }
    select(el);
    guard(el === title);
    el.ownerDocument.execCommand('insertText', false, value);
  }
  function readText(el) {
    return el.CodeMirror ? el.CodeMirror.getValue() : (el.value ?? el.innerText);
  }
  const reviewDraft = T.draft && ['toutiao','zhihu','smzdm','xiaoheihe','baijiahao'].includes(T.platform);
  // 微信长图文的粘贴可能先开始加载图片，稍后才整体插入正文。延长等待不放宽排版核对。
  const wxDraft = T.platform === 'wechat' && T.draft && T.rich && !T.checkOnly;
  // 只有保存后的专用请求将转存提醒交给服务端逐图判定。其他回读和其他警告保持不变。
  const captureWechat = T.platform === 'wechat' && T.draft && T.checkOnly && T.rich && T.binding?.wechatImages === true;
  const originalHref = wxDraft && location.href;
  const started = Date.now();
  const paragraphCode = reviewDraft && ['toutiao','xiaoheihe'].includes(T.platform);
  async function writeRich(el) {
    guard();
    if (T.platform === 'yidian') {
      for (let parent = el; parent; parent = parent.parentElement) {
        const vm = parent.__vue__;
        if (typeof vm?.editor?.setContent === 'function') {
          vm.editor.setContent(T.html);
          vm.updateEditorContent?.();
          return '平台编辑器';
        }
      }
    }
    const d = el.ownerDocument, win = d.defaultView;
    select(el);
    const before = el.innerHTML;
    // 给框架时间同步选区。粘贴一旦被接管或发生变化，就只回读，绝不追加或降级再写。
    await wait(70);
    guard();
    if (win.DataTransfer && win.ClipboardEvent) {
      const data = new win.DataTransfer();
      data.setData('text/html', T.html);
      data.setData('text/plain', T.body);
      const event = new win.ClipboardEvent('paste', { clipboardData:data, bubbles:true, cancelable:true });
      const accepted = !el.dispatchEvent(event);
      if (accepted || el.matches('.ProseMirror,.ql-editor,.public-DraftEditor-content,[data-contents=true]')) return '粘贴';
      await wait(600);
      if (el.innerHTML !== before) return '粘贴';
    }
    // 普通可编辑区的合成 paste 没有浏览器默认动作。仅在原选区仍有效时执行一次原生插入。
    const selection = d.getSelection();
    if (!el.isConnected || !selection?.rangeCount || !el.contains(selection.getRangeAt(0).commonAncestorContainer))
      throw new Error('编辑器选区已变化，已停止写入');
    guard();
    d.execCommand('insertHTML', false, T.html);
    return '原生插入';
  }

  // 编辑器可能把一个强调范围拆成若干 span，按覆盖区间比较，不按标签数量比较。
  function covered(source, output) {
    let count = 0, i = 0;
    for (const [start, end, value] of source) {
      let cursor = start;
      while (i < output.length && output[i][1] <= cursor) i++;
      for (let j = i; j < output.length && output[j][0] <= cursor; j++) {
        if (value && value !== output[j][2]) break;
        cursor = Math.max(cursor, output[j][1]);
        if (cursor >= end) { count++; break; }
      }
    }
    return count;
  }
  function checkRich(src, dest) {
    const problems = [], notes = [], warnings = [];
    // 百家号的 iframe 失焦时会在全文末尾追加一个光标占位符。
    // 只在全文已逐字匹配时去掉这个额外字符，保留词内及 emoji 中的连接符。
    if (T.platform === 'baijiahao' && dest.text === src.text + '\u200d') dest.text = src.text;
    // 仅手动发布的草稿允许平台重排视觉样式。内容、分段和配图仍须一致。
    const appearance = reviewDraft ? warnings : problems;
    if (src.text !== dest.text) problems.push('正文与原稿不一致，可能被截断、重复或未粘贴');
    else {
      // 复刻模板有时把 01 和章节名称放在两个块里，平台可将其合成同一标题。
      const merged = new Set();
      let previous = 0;
      const headingStarts = new Set(src.headings.map(([at]) => at));
      for (const at of src.breaks) {
        if (!dest.breaks.has(at) && headingStarts.has(at) &&
            /^(?:第?[一二三四五六七八九十百零〇\d]{1,4}[.、章：:]?)$/.test(src.text.slice(previous, at))) merged.add(at);
        previous = at;
      }
      const lost = Array.from(src.breaks).filter(at => !dest.breaks.has(at) && !merged.has(at)).length;
      if (lost) problems.push('丢失 ' + lost + ' 处分段');
      // 行内代码即使退化为普通文字也要逐个空格核对。正文容许连续空白折叠，
      // 但不能拼接或拆开单词。块级换行、图片和编号合并的边界单独检查。
      const inlineChanged = src.inline.some(([start,end]) => {
        for (let at=start+1; at<end; at++) {
          if (src.spaces.get(at) !== dest.spaces.get(at) || src.breaks.has(at) !== dest.breaks.has(at)) return true;
        }
        return false;
      });
      if (inlineChanged) problems.push('行内代码空白或换行已变化');
      else {
        const boundaries = new Set([...src.spaces.keys(),...dest.spaces.keys()]);
        const pics = new Set(src.anchors);
        const word = /[\p{L}\p{N}_]/u;
        for (const at of boundaries) {
          if (!at || at >= src.text.length || src.breaks.has(at) || pics.has(at)) continue;
          if (word.test(src.text[at-1]) && word.test(src.text[at]) &&
              src.spaces.has(at) !== (dest.spaces.has(at) || dest.breaks.has(at))) {
            problems.push('正文词间空格已变化');
            break;
          }
        }
      }
      if (src.headings.length) {
        const displayed = [...dest.headings, ...dest.bold].sort((a,b) => a[0] - b[0]);
        const n = covered(src.headings, displayed);
        if (n !== src.headings.length) appearance.push('章节标题样式保留 ' + n + '/' + src.headings.length);
        else notes.push('章节 ' + n + ' 处' + (dest.headings.length < n ? '（部分转加粗）' : ''));
      }
      if (src.bold.length) {
        const n = covered(src.bold, dest.bold);
        if (n !== src.bold.length) appearance.push('加粗保留 ' + n + '/' + src.bold.length);
        else notes.push('加粗 ' + n + ' 处');
      }
    }
    // 头条和小黑盒可能将 pre 折成一段。只接受原位置、逐行、逐空格相同的段落。
    let converted = false;
    if (paragraphCode && src.code.length && !dest.code.length && src.text === dest.text) {
      converted = src.code.every((code, i) => {
        const p = dest.paragraphs.get(src.codeStarts[i]);
        if (!p || !code.trim() || p.querySelector('img,iframe,video,[contenteditable=false]')) return false;
        const copy = p.cloneNode(true);
        for (const br of copy.querySelectorAll('br')) br.replaceWith('\n');
        return copy.textContent.replace(/\xa0/g,' ').replace(/\n+$/, '') === code.replace(/\xa0/g,' ') &&
          p.innerText.replace(/\xa0/g,' ').replace(/\n+$/, '') === code.replace(/\xa0/g,' ');
      });
      if (converted) warnings.push('代码块转为普通段落，换行和缩进已核对');
    }
    const lostBlocks = Object.keys(src.blocks).filter(k => !(k === 'code' && converted) && src.blocks[k] > dest.blocks[k])
      .map(k => ({list:'列表',quote:'引用',table:'表格',code:'代码块'})[k]);
    if (lostBlocks.length) problems.push(lostBlocks.join('、') + '结构丢失');
    if (src.code.length && !converted && dest.code.length >= src.code.length &&
        (src.code.length !== dest.code.length || src.code.some((block,i) => block !== dest.code[i])))
      problems.push('代码块内容或缩进已变化');
    if (src.images !== dest.images || dest.broken) problems.push('有效配图 ' + (dest.images - dest.broken) + '/' + src.images + ' 张');
    else if (dest.images) {
      notes.push('配图 ' + dest.images + ' 张');
      if (src.anchors.some((at,i) => at !== dest.anchors[i])) problems.push('配图所在段落或位置已变化');
      if (dest.loading.length) problems.push('有 ' + dest.loading.length + ' 张配图尚未加载完成');
      // 平台转存时可能改 CDN 域名和签名。可识别的原图不能移位，无法比对的
      // 转存地址明确列出待核对，不把 URL 变化单独当作错图。
      const before = src.pictures.map(img => img.getAttribute('src') || img.getAttribute('data-src'));
      const now = dest.pictures.map(img => img.currentSrc || img.getAttribute('src'));
      const known = new Set(before);
      const captured = session?.pictures;
      let uncertain = 0;
      for (let i=0;i<now.length;i++) {
        const old = captured?.[i];
        const img = dest.pictures[i];
        if ((before[i] !== now[i] && known.has(now[i])) ||
            (old && old.url !== now[i] && captured.some(pic => pic.url === now[i])) ||
            (old?.w && img.naturalWidth && Math.abs(img.naturalWidth*old.h/(img.naturalHeight*old.w)-1) > .02)) {
          problems.push('第 ' + (i+1) + ' 张配图内容或顺序已变化');
          break;
        }
        if (before[i] !== now[i] || (old && old.url !== now[i])) uncertain++;
      }
      if (uncertain && !captureWechat) warnings.push(uncertain + ' 张图经平台转存，请核对图片内容和顺序');
    }
    if (dest.pending && (T.checkOnly || T.platform !== 'wechat')) problems.push('有 ' + dest.pending + ' 张配图仍为临时地址，未确认转存');
    if (src.styles.size) {
      const kept = Array.from(src.styles).filter(k => dest.styles.has(k)).length;
      if (!kept) appearance.push('平台过滤了全部内联排版样式');
      else {
        if (reviewDraft && kept < src.styles.size) warnings.push('内联样式保留 ' + kept + '/' + src.styles.size + ' 类');
        notes.push('内联样式保留 ' + kept + '/' + src.styles.size + ' 类' + (kept < src.styles.size ? '，外观可能变化' : ''));
        const names = { color:'颜色', fontSize:'字号', lineHeight:'行高', letterSpacing:'字距', textIndent:'缩进', marginBottom:'段间距' };
        const changed = Object.keys(names).filter(k =>
          covered(src.typography[k], dest.typography[k]) < src.typography[k].length);
        if (changed.length) {
          const message = '正文' + changed.map(k => names[k]).join('、') + '已变化';
          if (reviewDraft || T.checkOnly) appearance.push(message);
          else notes.push(message + '，请到平台核对，工作台将阻止发布');
        }
      }
    }
    return { problems, notes, warnings };
  }

  let src, mode;
  if (T.rich) {
    const template = document.createElement('template');
    template.innerHTML = T.html;
    src = inspect(template.content, true, T.platform);
    if (!T.checkOnly && T.platform === 'wechat' && src.code.length) {
      // 微信粘贴时会把 pre 内的原始换行压成空格。只改剪贴板副本，
      // 保留代码里的着色标签和文字，用未经转换的原稿逐行核对。
      for (const pre of template.content.querySelectorAll('pre')) {
        const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
        const nodes = [];
        while (walker.nextNode()) nodes.push(walker.currentNode);
        for (const node of nodes) {
          if (!/[\n ]/.test(node.data)) continue;
          const fragment = document.createDocumentFragment();
          node.data.split('\n').forEach((line, i) => {
            if (i) fragment.append(document.createElement('br'));
            fragment.append(line.replace(/^ +| {2,}| +$/g, spaces => '\xa0'.repeat(spaces.length)));
          });
          node.replaceWith(fragment);
        }
      }
      T.html = template.innerHTML;
    }
    if (!T.checkOnly && paragraphCode && src.code.length) {
      for (const pre of template.content.querySelectorAll('pre')) {
        if (pre.children.length || pre.textContent.includes('\t')) continue;
        const paragraph = document.createElement('p');
        const lines = pre.textContent.replace(/\r\n?/g,'\n').split('\n');
        lines.forEach((line,i) => {
          if (i) paragraph.append(document.createElement('br'));
          paragraph.append(line.replace(/^ +| {2,}| +$/g, spaces => '\xa0'.repeat(spaces.length)));
        });
        pre.replaceWith(paragraph);
      }
      T.html = template.innerHTML;
    }
    if (src.broken && !T.checkOnly) return fail('正文有未准备好的配图，已保留原稿');
    if (!src.text && !src.images) return fail('富文本正文为空，已保留原稿');
  } else {
    mode = T.markdown ? 'Markdown 原文' : '纯文本';
  }
  if (!T.checkOnly) {
    try {
      if (T.rich) mode = await writeRich(body);
      else writeText(body, T.body);
    } catch (e) { return fail(e.message || '无法核对正文框，已停止写入'); }
  }
  let lastRead;
  const decoded = new WeakMap();
  function verify() {
    if (!body.isConnected) return { problems:['正文框已变化'] };
    if (T.rich) {
      lastRead = inspect(body, false, T.platform, isHint, decoded);
      const checked = checkRich(src, lastRead);
      if (T.draft && T.verifyCards) {
        // 头条会在每个可见预览之前插入隐藏副本。与配图计数共用同一遍 DOM 遍历。
        for (const [i,picture] of src.pictures.entries()) {
          const card = picture.getAttribute('data-gl-card');
          if (!card) continue;
          const img = lastRead.pictures[i], [w,h] = card.split('/').map(Number);
          if (!img?.naturalWidth || !img.naturalHeight || Math.abs(img.naturalWidth*h/(img.naturalHeight*w)-1) > .02)
            checked.problems.push('第 ' + (i+1) + ' 张代码图未加载或比例已改变');
          if (!T.checkOnly && img && !img.naturalWidth) img.scrollIntoView({block:'center',behavior:'instant'});
        }
      }
      return checked;
    }
    const normalize = value => String(value).replace(/\r\n?/g, '\n').replace(/\n+$/, '').replace(/\xa0/g, ' ');
    const value = normalize(readText(body));
    const source = normalize(T.body);
    // innerText 在相邻 p 之间会补空行。纯文本核对非空段落的边界，Markdown 则保留所有换行。
    const ok = T.markdown ? value === source : value.replace(/\n+/g, '\n') === source.replace(/\n+/g, '\n');
    return { problems: ok ? [] : [mode + '与原稿不一致，可能被截断或换行丢失'], notes:[] };
  }
  if (T.checkOnly) {
    // 发布前只读复核。页面异步过滤或同标题稿件发生变化后，不覆盖用户修改。
    let result = verify();
    // 头条的旧预览有时保持 error，草稿中同一个已转存地址实际可用。
    // 仅重读该平台的原始地址，不修改 DOM。换图、缺图和解码失败仍然拦截。
    if (T.platform === 'toutiao' && T.draft && lastRead?.broken && lastRead.images === src.images &&
        lastRead.text === src.text && location.origin === 'https://mp.toutiao.com') {
      const failed = [...body.querySelectorAll('.pgc-img-wrapper .img-loading-container.success img.error')]
        .filter(el => el.complete && !el.naturalWidth && /^https:\/\/image-tt-private\.toutiao\.com\//i.test(el.getAttribute('src')));
      if (failed.length && failed.length <= 4) {
        await Promise.race([wait(3500), Promise.all(failed.map(async el => {
          const url = el.getAttribute('src');
          const probe = new Image();
          probe.src = url;
          try {
            await probe.decode();
            if (probe.naturalWidth && el.isConnected && el.src === url && (!el.currentSrc || el.currentSrc === url))
              decoded.set(el,url);
          } catch (_) {}
        }))]);
        result = verify();
        if (!result.problems.length) result.warnings.push('头条有预览加载失败，图片地址已重新加载通过，请在草稿箱复看');
      }
    }
    if (!title || readText(title).trim() !== T.title.trim()) result.problems.push('标题与原稿不一致');
    // 独立重开时只传递图片地址摘要和尺寸，不向另一标签传临时签名或图床链接。
    let evidence;
    if (!result.problems.length && lastRead?.images && (T.binding?.capturePictures || T.binding?.pictures)) {
      const digest = async img => {
        let key = '';
        const url = img.currentSrc || img.src;
        if (window.crypto?.subtle && /^https:\/\//i.test(url)) {
          const hash = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));
          key = Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
        }
        return {key,w:img.naturalWidth,h:img.naturalHeight};
      };
      evidence = await Promise.all(lastRead.pictures.map(digest));
      const prior = T.binding.pictures;
      if (prior) {
        const previous = new Set(prior.map(pic=>pic.key).filter(Boolean));
        const wrong = evidence.some(({key,w,h},i) => {
          const old = prior[i];
          return !old || (key !== old.key && previous.has(key)) ||
            (old.w > 0 && w > 0 && Math.abs(w*old.h/(h*old.w)-1) > .02);
        });
        if (wrong || prior.length !== evidence.length) result.problems.push('重开草稿的配图顺序或比例已变化');
        else if (evidence.some((item,i)=>!item.key || item.key !== prior[i].key))
          result.warnings.push('重开草稿后图片地址变化，请核对图片内容和顺序');
      }
    }
    if (strict && !sameEditors(true)) result.problems.push('平台页面或编辑框已变化');
    if (session) {
      // 将严格校验留给同文档的点击动作，避免两次 CDP 调用之间换稿。
      session.recheck = result.problems.length ? null : () => sameEditors(true) &&
        readText(title).trim() === T.title.trim() && !verify().problems.length;
    }
    return { verified:!result.problems.length, reason:result.problems.join('，'),
      ...(T.binding?.capturePictures && evidence ? {pictures:evidence} : {}),
      ...(captureWechat && !result.problems.length ? {wechatImages:lastRead.pictures.map(img => {
        const url = img.currentSrc;
        const lazy = img.getAttribute('data-src');
        if (!img.complete || !url || url !== img.src || (lazy && lazy !== url) ||
            !img.getBoundingClientRect().width || !img.getBoundingClientRect().height ||
            typeof img.checkVisibility !== 'function' || !img.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) return null;
        return {url,w:img.naturalWidth,h:img.naturalHeight};
      })} : {}),
      ...(result.warnings?.length ? { layoutWarning:result.warnings.join('，') } : {}) };
  }
  // 一些平台在事件结束后才异步过滤 HTML。首次读回通过后，再等标题写入和页面更新并复核。
  let result;
  const largeDraft = T.rich && T.draft && !T.checkOnly && src.images >= 10;
  const zhihuImages = T.platform==='zhihu' && T.draft && T.rich && src.images && body.matches('.public-DraftEditor-content');
  const attempts = wxDraft || largeDraft ? 54 : T.rich ? (reviewDraft ? 42 : 14) : 3;
  for (let i = 0; i < attempts; i++) {
    await wait(i < 2 ? 180 : (wxDraft || largeDraft) && i >= 14 ? 1000 : 350);
    if (wxDraft) {
      // 后台标签页的定时器可能被挂起。页面、编辑区或标题变化后不得继续写入。
      if (location.href !== originalHref || !body.isConnected || !title?.isConnected)
        return fail('公众号编辑页已变化，未填写标题，请核对原稿');
      if (Date.now() - started > 50000)
        return fail('公众号编辑页响应超时，未填写标题，请核对原稿');
      const dialog = [...document.querySelectorAll('.weui-desktop-dialog,[role=dialog]')].find(el =>
        el.offsetWidth && el.offsetHeight && !el.closest('[contenteditable=true]') &&
        el.innerText.includes('内容结构检测') && el.innerText.includes('继续插入'));
      if (dialog) {
        const issue = dialog.innerText.includes('文字背景尽量不要使用渐变') ? '文字背景含渐变' : '请查看微信列出的段落';
        return { ...fail('微信“内容结构检测”暂停了粘贴（' + issue + '）。请在原页处理，标题尚未填写，请勿重复推送'), wechatBlocked:true };
      }
    }
    result = verify();
    if (!result.problems.length) break;
    // 懒加载的图片节点可能尚无 src。进入滚动加载流程后仍需重新完整核对。
    if (zhihuImages && lastRead?.images === src.images && lastRead.text === src.text &&
        (lastRead.broken || lastRead.pending || lastRead.loading.length)) break;
    // 长稿有些图只有到视口内才开始加载。仅在编辑器和页面仍是本稿时触发滚动。
    if (T.draft && lastRead?.loading.length && sameEditors(true)) {
      lastRead.loading[i % lastRead.loading.length].scrollIntoView({block:'center',behavior:'instant'});
    }
  }
  if (wxDraft && result.problems.length) {
    if (!lastRead.text && !lastRead.images) {
      return { ...fail('公众号编辑器仍未显示正文，未填写标题。请先检查原页是否有粘贴提示或延迟加载，不要重复推送'), wechatBlocked:true };
    }
    return fail('公众号正文未通过核对，未填写标题。' + result.problems.join('，'));
  }
  // 知乎草稿在后台可长时间保持零字，虽然 DOM 里已有全部图文。先触发
  // 懒加载，并等编辑器自己的计数更新，再写标题。不能因为图片有 URL 就通过。
  async function awaitZhihuImages(root) {
    // 与前面的正文校验共用时间预算，给 90 秒 CDP 调用预留标题写入和最终复核时间。
    const deadline = Math.min(Date.now() + 40000, started + 74000);
    const session = window[Symbol.for('gaoliu.draft.feedback')];
    let href = session?.key === 'zhihu' ? session.href : location.href;
    const loaded = img => img.complete && img.naturalWidth > 0 &&
      /^https:\/\/(?:(?:[\w-]+\.)*zhimg\.com|pic-private\.zhihu\.com)\//i.test(img.currentSrc || img.getAttribute('src') || '');
    function zeroCounter() {
      // 计数标签和数字可能在相邻的 span 中。只检查编辑器外可见的计数提示。
      const walker = document.createTreeWalker(document.body, 4);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.nodeValue.includes('字数')) continue;
        let el = node.parentElement;
        if (!el || root.contains(el) || el.closest('[contenteditable=true],input,textarea,script,style,[hidden],[aria-hidden=true]') ||
            !el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) continue;
        for (let i = 0; i < 3 && el && !el.contains(root); i++, el = el.parentElement)
          if (/字数\s*[：:]?\s*0(?!\d)/.test(el.innerText)) return true;
      }
      return false;
    }
    const seen = new Set();
    while (Date.now() < deadline) {
      if (!root.isConnected || document.visibilityState !== 'visible') return false;
      if (location.href !== href) {
        if (href !== 'https://zhuanlan.zhihu.com/write' ||
            !/^https:\/\/zhuanlan\.zhihu\.com\/p\/\d+\/edit\/?$/.test(location.href)) return false;
        href = location.href;
      }
      const imgs = [...root.querySelectorAll('img.Image')];
      const pending = imgs.filter(img => !loaded(img));
      if (imgs.length === src.images && !pending.length && !zeroCounter()) return true;
      // 空 src 的懒加载节点也可能是 complete。先让每张待加载图进入视口，再复查慢图。
      if (pending.length) {
        let next = pending.find(img => !seen.has(img));
        if (!next) { seen.clear(); next = pending[0]; }
        seen.add(next);
        next.scrollIntoView({block:'center',behavior:'instant'});
      }
      await wait(240);
    }
    return false;
  }
  if (zhihuImages) {
    if (!await awaitZhihuImages(body)) return fail('知乎配图尚未加载完成或字数仍为零，请在当前编辑页检查正文，未填写标题');
    result=verify();
  }
  if (result.problems.length) return fail(result.problems.join('，'));
  const writeTitle = !!(title && T.title);
  // 知乎会先保存正文，再用新的草稿编号替换 /write。在这个过程中标题框
  // 能显示输入的文字，云端却可能返回“无标题”。等同一稿件完成首次保存。
  if (writeTitle && T.draft && T.platform==='zhihu' && original==='https://zhuanlan.zhihu.com/write') {
    const deadline = Math.min(started + 81000, Date.now() + 30000);
    let stableSince = 0, ready = false;
    const shown = selector => [...document.querySelectorAll(selector)].filter(el =>
      !el.closest('[contenteditable=true],[hidden],[aria-hidden=true],[inert]') && el.offsetWidth && el.offsetHeight &&
      el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}));
    while (Date.now() < deadline) {
      if (!sameEditors(true) || document.visibilityState !== 'visible' || !navigator.onLine)
        return fail('知乎分配草稿期间页面已变化或不可用，未填写标题');
      if (shown('.Modal,.Captcha,[role=dialog],[role=alertdialog],[aria-modal=true],dialog[open]').length)
        return fail('知乎有弹窗阻止编辑，请在原页核对，未填写标题');
      const tips=shown('.DraftStatusTip');
      const saved=/^https:\/\/zhuanlan\.zhihu\.com\/p\/\d+\/edit\/?$/.test(location.href) &&
        tips.length===1 && /^(?:刚刚|\d+分钟前)·草稿$/.test(tips[0].innerText.replace(/\s/g,''));
      if (!saved) stableSince=0;
      else if (!stableSince) stableSince=Date.now();
      else if (Date.now()-stableSince>=1800) { ready=true; break; }
      await wait(240);
    }
    if (!ready) return fail('等待知乎首次保存正文超时，请查看原编辑页，未填写标题');
  }
  if (writeTitle) {
    if (!title.isConnected) return fail('标题框已变化，未写入标题');
    try { writeText(title, T.title); }
    catch (e) { return fail(e.message || '无法核对标题框，已停止写入'); }
  }
  await wait(500);
  result = verify();
  if (result.problems.length) return fail(result.problems.join('，'));
  if ((strict || T.binding) && !sameEditors(true)) return fail('平台页面或编辑框已变化，请核对原稿');
  if (writeTitle && (!title.isConnected || readText(title).trim() !== T.title.trim())) return fail('标题回读与原稿不一致');
  if (session && lastRead?.images) {
    session.pictures = lastRead.pictures.map(img => ({
      url:img.currentSrc || img.getAttribute('src'), w:img.naturalWidth, h:img.naturalHeight
    }));
  }
  if (writeTitle) detail.push('标题已核对');
  detail.push('正文已核对（' + [mode, ...result.notes].join('，') + '）');
  const resultData = { filled:writeTitle ? 2 : 1, bodyWritten:true, titleWritten:writeTitle, detail, url:location.href };
  // 封面处理可能耗时。完成正文核对的同一时刻即记录原稿，不能事后把换过的稿件认作原稿。
  if (T.binding?.captureIdentity) resultData.identity = identity({title,body},writeTitle ? T.title.trim() : '',location.href);
  return resultData;
}

function fillExpr(task, rule, pendingDocument, binding) { return editorExpr(task, rule, false, pendingDocument, binding); }
function readbackExpr(task, rule, binding) { return editorExpr(task, rule, true, undefined, binding); }
function editorExpr(task, rule, checkOnly, pendingDocument, binding) {
  const guarded = !checkOnly && (task.delivery === 'draft' || !!pendingDocument);
  const { checkEmpty, editorHint, draftRoute } = require('./draft_guard');
  const guard = guarded ? checkEmpty.toString() : 'null';
  const data = {
    checkOnly, pendingDocument, binding, draft:task.delivery === 'draft', platform:task.platform || '', title:task.title || '', body:task.body || '', html:task.bodyHtml || '',
    requireTitle:(guarded || !!task.title) && pBy(task.platform)?.kind === 'article', rich:!!task.rich, markdown:!!task.markdown, verifyCards:!!task.verifyCards
  };
  return '(async function(){var T=' + JSON.stringify(data) + ';var R=' + JSON.stringify(rule || {}) +
    ';return (' + fillInEditor.toString() + ')(T,R,(' + findEditors.toString() + '),(' + inspectContent.toString() + '),(' + guard + '),(' + editorHint.toString() + '),(' + draftRoute.toString() + '),(' + editorIdentity.toString() + '));})()';
}

/* 注入：进入点选校准模式。点一下页面元素，生成尽量短且唯一的 CSS 选择器。 */
function pickStartExpr(field) {
  var label = field === 'title' ? '标题输入框'
    : field === 'publish' ? '发布按钮（校准只记录位置，不会真的发布）'
    : field === 'cover' ? '封面图上传控件（<input type="file"> 或其外层区域）'
    : '正文输入框';
  return '(function(){' +
    'if(window.__glPickActive)return "already";' +
    'window.__glPickActive=true;window.__glPickResult=null;' +
    'function esc(s){return window.CSS&&CSS.escape?CSS.escape(s):s.replace(/[^a-zA-Z0-9_-]/g,"");}' +
    'function path(el){' +
    ' var out=[],cur=el,n=0;' +
    ' while(cur&&cur.nodeType===1&&n<7){' +
    '  var s=cur.tagName.toLowerCase();' +
    '  if(cur.id){out.unshift("#"+esc(cur.id));break;}' +
    '  var cls=(typeof cur.className==="string"?cur.className:"").trim().split(/\\s+/).filter(function(c){return c&&!/^[0-9]/.test(c)&&c.length<40;}).slice(0,2);' +
    '  if(cls.length)s+="."+cls.map(esc).join(".");' +
    '  var ph=cur.getAttribute("placeholder");if(ph){s+="[placeholder*="+JSON.stringify(ph.slice(0,18))+"]";}' +
    '  var par=cur.parentElement;' +
    '  if(par){var same=Array.prototype.filter.call(par.children,function(c){return c.tagName===cur.tagName;});if(same.length>1)s+=":nth-of-type("+(same.indexOf(cur)+1)+")";}' +
    '  out.unshift(s);cur=par;n++;' +
    ' }' +
    ' return out.join(" > ");' +
    '}' +
    'function onClick(e){' +
    ' e.preventDefault();e.stopPropagation();' +
    ' var el=e.target;' +
    ' if(' + JSON.stringify(field) + '==="cover"&&!(el.tagName==="INPUT"&&el.type==="file")){' +
    '  var fi=(el.querySelector&&el.querySelector("input[type=file]"))||(el.parentElement&&el.parentElement.querySelector("input[type=file]"));' +
    '  if(fi)el=fi;' +
    ' }' +
    ' var sel=path(el);' +
    ' try{if(document.querySelectorAll(sel).length>1)sel=path(el.parentElement||el)+" > "+el.tagName.toLowerCase();}catch(x){}' +
    ' window.__glPickResult={selector:sel,tag:el.tagName.toLowerCase(),text:(el.innerText||el.value||"").trim().slice(0,60),field:' + JSON.stringify(field) + '};' +
    ' window.__glPickActive=false;document.removeEventListener("click",onClick,true);' +
    ' var b=document.getElementById("__gl_banner");if(b)b.remove();' +
    '}' +
    'document.addEventListener("click",onClick,true);' +
    'var b=document.createElement("div");b.id="__gl_banner";' +
    'b.style.cssText="position:fixed;top:0;left:0;right:0;z-index:2147483647;background:#0f7a5a;color:#fff;padding:10px 16px;font:14px/1.5 sans-serif;text-align:center;box-shadow:0 2px 12px rgba(0,0,0,.2)";' +
    'b.textContent=' + JSON.stringify('稿流校准：请点击页面上的【' + label + '】，点完回到工作台即可') + ';' +
    'document.body.appendChild(b);' +
    'return "started";' +
    '})()';
}

const PICK_READ = '(function(){return window.__glPickResult||null;})()';
const PICK_CANCEL = '(function(){window.__glPickActive=false;var b=document.getElementById("__gl_banner");if(b)b.remove();return true;})()';

/* 一键发布：发布前先核对编辑器里的标题确实是这一稿，避免把 A 稿发到 B 平台。 */
function precheckExpr(rule, expectedTitle) {
  return '(function(){' +
    'var R=' + JSON.stringify(rule || {}) + ',T=' + JSON.stringify(String(expectedTitle || '').trim()) + ';' +
    'function first(ss){for(var i=0;i<(ss||[]).length;i++){try{var list=document.querySelectorAll(ss[i]);for(var j=0;j<list.length;j++){var e=list[j];var rc=e.getBoundingClientRect();if(rc.width>8&&rc.height>8)return e;}}catch(x){}}return null;}' +
    'var e=first(R.editorTitle);' +
    'if(!e)return {found:false,match:false,title:""};' +
    'var v=String(e.value!==undefined?e.value:(e.innerText||"")).trim();' +
    'return {found:true,title:v.slice(0,120),match:!!T&&v===T};' +
    '})()';
}

/* 按校准好的选择器点一步按钮。disabled 的按钮绝不硬点。 */
function clickExpr(selector) {
  return '(function(){' +
    'var s=' + JSON.stringify(String(selector || '')) + ',e=null;' +
    'try{e=document.querySelector(s);}catch(x){return {found:false,error:"选择器无效"};}' +
    'if(!e)return {found:false,text:""};' +
    'var cls=typeof e.className==="string"?e.className:"";' +
    'if(e.disabled||e.getAttribute("aria-disabled")==="true"||/(^|\\s)(disabled|is-disabled)(\\s|$)/.test(cls))' +
    ' return {found:true,disabled:true,text:(e.innerText||e.value||"").trim().slice(0,40)};' +
    'var t=(e.innerText||e.value||"").trim().slice(0,40);' +
    'try{e.scrollIntoView({block:"center"});e.click();return {found:true,clicked:true,text:t};}' +
    'catch(x){return {found:true,clicked:false,text:t,error:String(x&&x.message||x)};}' +
    '})()';
}

/* 发布前采集基线，审核中、提交成功和通用操作提示都不足以证明发布成功。 */
const PAGE_BASELINE_EXPR = '(function(){' +
  'var txt=(document.body?document.body.innerText:"").replace(/\\s+/g," ");' +
  'var okWords=["发布成功","发表成功","发表完成"];' +
  'var badWords=["发布失败","发表失败","不能为空","请填写","字数不足","违规","敏感词","请勿重复"];' +
  'return {' +
  ' demoPublished:!!window.__glDemoPublished,' +
  ' okSeen:okWords.filter(function(w){return txt.indexOf(w)>=0;}),' +
  ' badSeen:badWords.filter(function(w){return txt.indexOf(w)>=0;})' +
  '};' +
  '})()';

/* 发布后读回页面信号：跳转到新页也要求新增明确成功文案。
   没有明确新增成功信号时一律判「待核对」，绝不假装发布成功。 */
function pageStateExpr(beforeUrl, baseline) {
  return '(function(){' +
    'var B=' + JSON.stringify(String(beforeUrl || '')) + ';' +
    'var BASE=' + JSON.stringify(baseline || { okSeen: [], badSeen: [] }) + ';' +
    'var txt=(document.body?document.body.innerText:"").replace(/\\s+/g," ");' +
    'var urlChanged=location.href!==B;' +
    'var okWords=["发布成功","发表成功","发表完成"];' +
    'var badWords=["发布失败","发表失败","不能为空","请填写","字数不足","违规","敏感词","请勿重复"];' +
    'var okHit="",badHit="";' +
    'for(var i=0;i<okWords.length;i++){var w=okWords[i];if(txt.indexOf(w)>=0&&BASE.okSeen.indexOf(w)<0){okHit=w;break;}}' +
    'for(var j=0;j<badWords.length;j++){var bw=badWords[j];if(txt.indexOf(bw)>=0&&(urlChanged||BASE.badSeen.indexOf(bw)<0)){badHit=bw;break;}}' +
    'var ed=document.querySelector("#editor,#ueditor_0,.ql-editor,.ProseMirror,.public-DraftEditor-content,[contenteditable=true]");' +
    'return {url:location.href,urlChanged:urlChanged,' +
    'successText:okHit,errorText:badHit,' +
    'demoPublished:location.hostname==="127.0.0.1"&&location.pathname==="/__demo"&&!BASE.demoPublished&&!!window.__glDemoPublished,editorCleared:!!ed&&(ed.innerText||ed.value||"").trim().length===0};' +
    '})()';
}

module.exports = { PLATFORMS, pBy, matchPlatform, scrapeExpr, wechatLoginExpired, findEditors, editorIdentity, editorCheckExpr, fillExpr, readbackExpr, codeCardsExpr, pickStartExpr, PICK_READ, PICK_CANCEL, precheckExpr, clickExpr, PAGE_BASELINE_EXPR, pageStateExpr };
