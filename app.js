'use strict';
/* 稿流 · 自媒体工作台
   运行 node app.js 或使用 Docker Compose，首次使用需要在服务器执行 node auth-cli.js init。
   应用在独立浏览器配置中保留平台登录状态，工作台管理员凭据独立存放。
*/
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { CDP } = require('./cdp');
const PF = require('./platform');
const WXImages = require('./wechat_images');
const IMP = require('./importer');
const AI = require('./ai');
const SC = require('./style_cloner');
const FMT = require('./formatter');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const CDP_PORT = Number(process.env.CDP_PORT || 9222);
const DOCKER_MODE = process.env.DOCKER_MODE === '1';
const VNC_PORT = Number(process.env.VNC_PORT || (DOCKER_MODE ? 6080 : 0));
const ROOT = __dirname;
const DATA = path.join(ROOT, 'data');
const PROFILE = path.join(DATA, 'browser-profile');
if (!fs.existsSync(DATA)) fs.mkdirSync(DATA, { recursive: true });

// 只有本机无浏览器的独立测试夹具可显式关闭验证，NAS 和常规启动始终要求登录。
const localFixture = process.env.GL_TEST_OPEN === '1' && process.env.GL_REQUIRE_AUTH !== '1'
  && process.env.NO_BROWSER === '1' && HOST === '127.0.0.1' && !DOCKER_MODE;
const auth = require('./auth').createAuth({data:DATA,enabled:!localFixture});
const remote = require('./remote').createRemote({port:VNC_PORT,authorize:req=>auth.session(req)});
const F_STORE = path.join(DATA, 'store.json');
const F_ACCOUNTS = path.join(DATA, 'accounts.json');
const F_RULES = path.join(DATA, 'rules.json');
const F_OPENED = path.join(DATA, 'opened.json');   // 上次打开过的平台，启动时自动把标签页开回来
const BACKUP_DIR = path.join(DATA, 'backups');
if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });

const { load, save: writeJson, invalid, checkCollections, mergeAi, publicStore, editableRevision, collectMedia, collections } = require('./storage');
let tasksRevision = crypto.randomUUID();
// 一次分发只会新增或替换台账头部的本批任务。仅保留最近一批的版本链，
// 手动改标记、导入备份、下一次分发等操作会让旧链立即失效。
let taskBatch = null;
function save(file, value, changedTask) {
  writeJson(file, value);
  if (file === F_STORE && (value === store || value.tasks !== store.tasks)) {
    tasksRevision = crypto.randomUUID();
    if (changedTask && taskBatch?.tasks.includes(changedTask)) taskBatch.revisions.add(tasksRevision);
    else taskBatch = null;
  }
}
function ledgerUpdate(since) {
  if (since && taskBatch?.revisions.has(since))
    return { tasksRevision, since, changedTasks:since===tasksRevision ? [] : taskBatch.tasks };
  return { tasksRevision, tasks:store.tasks };
}

const DEFAULT_SETTINGS = {
  drain: '关注我,公众号,扫码,加微信,长按识别,转载请注明,点击查看原文,商务合作,私信我',
  accountNames: {}, urls: {}, platformOrder: [], deliveryModes: {},
  autoFill: true, restoreTabs: true, autoOpenOnPush: true,
  theme: 'clean', allowPublish: false,
  linkToFootnotes: false,
  typo: { fontSize: 0, lineHeight: 0, paraGap: 0, textIndent: false },
  templates: { enabled: false, defaultHeader: '', defaultFooter: '', byPlatform: {} },
  customThemes: [],
  ai: {
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
    mode: 'preserve',
    autoMeta: true,
    customPrompt: ''
  }
};
function normalizeSettings(previous, patch) {
  const settings = { ...DEFAULT_SETTINGS, ...previous, ...patch };
  settings.typo = { ...DEFAULT_SETTINGS.typo, ...settings.typo };
  settings.templates = { ...DEFAULT_SETTINGS.templates, ...settings.templates };
  settings.templates.byPlatform = settings.templates.byPlatform || {};
  settings.accountNames = settings.accountNames || {};
  settings.urls = settings.urls || {};
  settings.deliveryModes = Object.fromEntries(Object.entries(settings.deliveryModes || {}).filter(([k,v]) =>
    PF.pBy(k)?.kind === 'article' && ['fill','draft'].includes(v)));
  settings.customThemes = Array.isArray(settings.customThemes) ? settings.customThemes : [];
  settings.ai = mergeAi({ ...DEFAULT_SETTINGS.ai, ...previous?.ai }, patch?.ai);
  return settings;
}
const WRITING_NOTE = '正在写入平台，保存结果待核对，请勿重复推送';
const QUEUED_NOTE = '任务已接收，如中断请先核对平台再手动重试';
// 内存队列不会随台账恢复。仅替换旧进度提示，保留任务状态、时间与人工核对记录。
function restoredTasks(tasks, fromBackup=false) {
  return tasks.map(t => {
    if (t.status === 'draft_unknown' && t.note === WRITING_NOTE)
      return { ...t, note:'上次写入已中断，保存结果未知，请先核对平台草稿箱，勿重复推送' };
    if (t.status === 'pending' && t.note === QUEUED_NOTE)
      return { ...t, note:'上次分发已中断，未收到处理结果，请先核对平台再手动重试' };
    if (fromBackup && t.status === 'pending' && !t.note)
      return { ...t, note:'来自备份，未自动写入。请核对平台后手动重试' };
    return t;
  });
}
const initial = load(F_STORE, {});
checkCollections(initial);
let store = { docs:[], tasks:[], topics:[], materials:[], schedule:[], ...initial, settings:normalizeSettings({}, initial.settings) };
store.tasks = restoredTasks(store.tasks);
function checkRevision(b) {
  if (!b.revision || b.revision !== editableRevision(store)) {
    throw invalid('稿件或设置已有更新。请先导出本页副本，再刷新并核对修改。', 409);
  }
}
function checkTasksRevision(b) {
  if (b.tasksRevision !== tasksRevision)
    throw invalid('分发台账已有更新，请核对最新结果后再操作',409);
}
function storeResponse() {
  return { ok:true, store:publicStore(store), rules, revision:editableRevision(store), tasksRevision };
}
function commitStore(next) {
  save(F_STORE, next);
  store = next;
}

/* 任务瘦身：绝不把几百 KB 的 data:image base64 持久化到 store.json（会拖垮轮询与磁盘）。
   若传入的任务含有 data:image，自动按内容 MD5 复用或落盘到 data/media/ 并替换为轻量 /api/media/... 路径。 */
function buildMediaMd5Index() {
  const idx = {};
  const dir = path.join(DATA, 'media');
  if (!fs.existsSync(dir)) return idx;
  try {
    for (const name of fs.readdirSync(dir)) {
      const fp = path.join(dir, name);
      const st = fs.statSync(fp);
      if (!st.isFile() || st.size > 26 * 1024 * 1024) continue;
      const md5 = crypto.createHash('md5').update(fs.readFileSync(fp)).digest('hex');
      if (!idx[md5]) idx[md5] = '/api/media/' + name;
    }
  } catch (e) {}
  return idx;
}
function stripDataImagesToMedia(html, md5Index) {
  if (!html || html.indexOf('data:image/') < 0) return html;
  const idx = md5Index || buildMediaMd5Index();
  return String(html).replace(/src="(data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+))"/gi, function (all, _full, mime, b64) {
    try {
      const buf = Buffer.from(b64.replace(/\s+/g, ''), 'base64');
      if (!buf.length) return all;
      const md5 = crypto.createHash('md5').update(buf).digest('hex');
      if (idx[md5]) return 'src="' + idx[md5] + '"';
      const saved = IMP.saveMediaBuffer(DATA, buf, mime);
      idx[md5] = saved.url;
      return 'src="' + saved.url + '"';
    } catch (e) {
      return all;
    }
  });
}
function compactTasksInPlace(tasks) {
  if (!Array.isArray(tasks) || !tasks.length) return false;
  let dirty = false, md5Index = null;
  for (const t of tasks) {
    if (t && t.bodyHtml && t.bodyHtml.indexOf('data:image/') >= 0) {
      if (!md5Index) md5Index = buildMediaMd5Index();
      const next = stripDataImagesToMedia(t.bodyHtml, md5Index);
      if (next !== t.bodyHtml) { t.bodyHtml = next; dirty = true; }
    }
  }
  return dirty;
}
if (compactTasksInPlace(store.tasks)) {
  save(F_STORE, store);
  console.log('[稿流] 已自动瘦身历史任务中的内联 base64 图片，store.json 体积大幅下降');
}
let accounts = load(F_ACCOUNTS, {});
let rules = load(F_RULES, {});
let opened = load(F_OPENED, {});
let pickState = null;
let lastSync = 0, lastError = '', browserName = '', browserChild = null;
let syncBusy = false, fillBusy = false, browserRecovering = false;
const pushJobs = new Map();
const cdp = new CDP(CDP_PORT);
const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

/* ---------------- 每日自动备份 & NAS 媒体库孤立图片回收 ---------------- */
function pad2(n) { return n < 10 ? ('0' + n) : String(n); }
function formatDateKey(ts) {
  const d = new Date(ts || Date.now());
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}
function formatStamp(ts) {
  const d = new Date(ts || Date.now());
  return formatDateKey(d) + '_' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
}
function listBackups() {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  try {
    return fs.readdirSync(BACKUP_DIR)
      .filter(function (f) { return /\.json$/i.test(f) && !/\.tmp$/i.test(f); })
      .map(function (name) {
        const fp = path.join(BACKUP_DIR, name);
        const st = fs.statSync(fp);
        return {
          name: name,
          kind: name.indexOf('auto_') === 0 ? 'auto' : name.indexOf('pre_restore_') === 0 ? 'pre_restore' : 'manual',
          size: st.size,
          mtime: st.mtimeMs
        };
      })
      .sort(function (a, b) { return b.mtime - a.mtime; });
  } catch (e) { return []; }
}
function pruneBackups() {
  const all = listBackups();
  const autos = all.filter(function (x) { return x.kind === 'auto'; });
  const others = all.filter(function (x) { return x.kind !== 'auto'; });
  autos.slice(14).concat(others.slice(15)).forEach(function (x) {
    try { fs.unlinkSync(path.join(BACKUP_DIR, x.name)); } catch (e) {}
  });
}
function createBackup(kind) {
  if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const prefix = kind === 'auto' ? 'auto' : (kind === 'pre_restore' ? 'pre_restore' : 'manual');
  const name = prefix === 'auto' ? ('auto_' + formatDateKey() + '.json') : (prefix + '_' + formatStamp() + '_' + crypto.randomBytes(3).toString('hex') + '.json');
  const payload = {
    version: 2,
    createdAt: Date.now(),
    docs: store.docs || [],
    tasks: store.tasks || [],
    topics: store.topics || [],
    materials: store.materials || [],
    schedule: store.schedule || [],
    settings: store.settings || {},
    rules: rules || {}
  };
  save(path.join(BACKUP_DIR, name), payload);
  pruneBackups();
  return { name: name, createdAt: payload.createdAt };
}
function ensureDailyBackup() {
  try {
    const todayName = 'auto_' + formatDateKey() + '.json';
    const fp = path.join(BACKUP_DIR, todayName);
    if (!fs.existsSync(fp)) {
      createBackup('auto');
      console.log('[稿流] 已完成今日自动备份: ' + todayName);
    }
  } catch (e) {
    console.log('[稿流] 自动备份失败:', e.message);
  }
}
function restoreBackup(parsed, fromFile, request) {
  if (fillBusy) throw invalid('分发进行中，请完成后再恢复', 409);
  if (!Array.isArray(parsed?.docs)) throw invalid('备份缺少稿件列表');
  checkCollections(parsed);
  if (parsed.tasks) checkTasksRevision(request);
  const next = { ...store };
  for (const key of collections) if (parsed[key]) next[key] = parsed[key];
  if (parsed.settings) next.settings = normalizeSettings(fromFile ? {} : store.settings, parsed.settings);
  createBackup('pre_restore');
  if (parsed.tasks) {
    next.tasks = restoredTasks(next.tasks,true);
    compactTasksInPlace(next.tasks);
  }
  if (parsed.rules) save(F_RULES, parsed.rules);
  try { commitStore(next); }
  catch (err) {
    if (parsed.rules) save(F_RULES, rules);
    throw err;
  }
  if (parsed.rules) rules = parsed.rules;
  if (parsed.tasks) draftTabs.clear();
  return { ...storeResponse(), backups:listBackups() };
}
// 暂存稿不上传正文。不同设备只续报媒体文件名，重启后仍保护七天。
const mediaDay = 86400000;
const mediaUsageFile = path.join(DATA,'media-usage.json');
const mediaTrash = path.join(DATA,'media-trash');
function recentDraftFiles(keepUrls = []) {
  const now = Date.now(), usage=load(mediaUsageFile,{});
  if (!usage||typeof usage!=='object'||Array.isArray(usage)||Object.values(usage).some(x=>!Number.isFinite(x)))
    throw invalid('图片暂存记录异常，请先检查媒体登记文件',409);
  const names=new Set();
  for (const link of keepUrls) {
    const match=typeof link==='string' && /^(?:\/api\/(?:media|cover)\/)?([a-z\d_-]+\.(?:jpe?g|gif|png|webp|bmp))$/i.exec(link);
    if (match) names.add(match[1]);
  }
  let changed=false;
  for (const [name,until] of Object.entries(usage)) {
    if (until<=now) { delete usage[name];changed=true; }
  }
  for (const name of names) {
    if (usage[name]>now+6*mediaDay) continue;
    if (!IMP.resolveCoverFile(DATA,name)) continue;
    usage[name]=now+7*mediaDay;
    changed=true;
  }
  if (keepUrls.length && changed) save(mediaUsageFile,usage);
  return Object.keys(usage);
}
function mediaPlan(extraUrls) {
  if (fs.existsSync(mediaTrash)&&!fs.lstatSync(mediaTrash).isDirectory()) throw invalid('图片回收站目录异常',409);
  const files = fs.readdirSync(BACKUP_DIR).filter(name => /\.json$/i.test(name)).map(name => path.join(BACKUP_DIR, name));
  const refs = collectMedia(store, [...extraUrls,...recentDraftFiles()], files);
  const totals=()=>({totalCount:0,totalBytes:0,orphanCount:0,orphanBytes:0});
  const stats={...totals(),media:totals(),covers:totals(),trashCount:0,trashBytes:0,purgeCount:0};
  const actions={cleanup:[],restore:[],purge:[]};
  const now=Date.now();
  for (const folder of ['media','covers']) {
    const used=folder==='media'?refs.media:refs.cover;
    for (const trash of [false,true]) {
      const dir=path.join(trash?mediaTrash:DATA,folder);
      if (!fs.existsSync(dir)) continue;
      if (!fs.lstatSync(dir).isDirectory()) throw invalid('媒体目录异常，已停止操作',409);
      for (const name of fs.readdirSync(dir).sort()) {
        if (!/^[a-z\d_-]+\.(?:jpe?g|gif|png|webp|bmp)$/i.test(name)) continue;
        const file=path.join(dir,name),st=fs.lstatSync(file);
        if (!st.isFile()) continue;
        const item={folder,name,file,size:st.size,mtime:st.mtimeMs,ctime:st.ctimeMs,ino:st.ino};
        if (trash) {
          stats.trashCount++; stats.trashBytes+=st.size;
          actions.restore.push(item);
          if (!used.has(name) && now-st.ctimeMs>=30*mediaDay) actions.purge.push(item);
          continue;
        }
        const orphan=!used.has(name) && now-st.mtimeMs>=mediaDay;
        for (const count of [stats,stats[folder]]) {
          count.totalCount++; count.totalBytes+=st.size;
          if (orphan) {count.orphanCount++;count.orphanBytes+=st.size;}
        }
        if (orphan) actions.cleanup.push(item);
      }
    }
  }
  stats.usedCount=stats.totalCount-stats.orphanCount;
  stats.purgeCount=actions.purge.length;
  // 文件只限服务端扫描出的同一批。确认期间新增、改动、重新被引用都要重扫。
  stats.preview={};
  for (const [act,items] of Object.entries(actions))
    stats.preview[act]=crypto.createHash('sha256').update(JSON.stringify([act,items])).digest('hex');
  return {stats,actions};
}
function changeMedia(action, b, keepUrls) {
  requireIdle();
  checkRevision(b);
  const plan=mediaPlan(keepUrls);
  if (b.preview!==plan.stats.preview[action]) throw invalid('图片清单已有变化，请重新扫描后确认',409);
  let changed=0, freedBytes=0;
  for (const item of plan.actions[action]) {
    if (action==='purge') {
      fs.unlinkSync(item.file);
      freedBytes+=item.size;
    } else {
      const dir=path.join(action==='cleanup'?mediaTrash:DATA,item.folder);
      fs.mkdirSync(dir,{recursive:true,mode:0o700});
      const dest=path.join(dir,item.name);
      if (fs.existsSync(dest)) throw invalid('发现同名图片，已停止操作。请重新扫描',409);
      fs.renameSync(item.file,dest);
      if (action==='restore') fs.utimesSync(dest,new Date(),new Date());
    }
    changed++;
  }
  return {ok:true,changed,removed:action==='restore'?0:changed,freedBytes,stats:mediaPlan(keepUrls).stats};
}

/* ---------------- 浏览器窗口 ---------------- */
const BROWSER_CANDIDATES = [
  process.env.CHROME_PATH || '',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable'
].filter(Boolean);
function findBrowser() {
  for (const p of BROWSER_CANDIDATES) if (fs.existsSync(p)) return p;
  return null;
}

let browserStarting = null;
function ensureBrowser() {
  if (!browserStarting) browserStarting = startOrReuseBrowser().finally(() => { browserStarting = null; });
  return browserStarting;
}
async function startOrReuseBrowser() {
  const workbench = 'http://127.0.0.1:' + PORT + '/';
  const alive = await cdp.reachable();
  if (!alive) {
    const exe = findBrowser();
    if (!exe) { lastError = '没找到 Chrome / Chromium / Edge，请安装后重启'; console.log('[稿流] ' + lastError); return; }
    browserName = exe.indexOf('msedge') >= 0 ? 'Edge' : (exe.indexOf('chromium') >= 0 ? 'Chromium' : 'Chrome');
    const isLinux = process.platform === 'linux';
    const args = [
      '--remote-debugging-port=' + CDP_PORT,
      '--remote-debugging-address=127.0.0.1',
      '--user-data-dir=' + PROFILE,
      '--no-first-run', '--no-default-browser-check', '--disable-features=Translate'
    ];
    if (isLinux) {
      args.push('--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--start-maximized', '--window-size=1366,860', '--window-position=0,0');
      // 仅用于稿流容器自己的 Chromium。站点内跳转和重新载入都会应用。
      if (DOCKER_MODE) args.push('--load-extension=' + path.join(ROOT,'heybox'));
    }
    args.push('--new-window', DOCKER_MODE ? 'about:blank' : workbench);
    try {
      browserChild = spawn(exe, args, { stdio: 'ignore', windowsHide: false, env: process.env });
      browserChild.on('error', function (e) { lastError = '启动浏览器失败: ' + e.message; });
      console.log('[稿流] 已启动独立浏览端窗口: ' + browserName + (DOCKER_MODE ? ' (Docker 虚拟桌面)' : ''));
    } catch (e) { lastError = '启动浏览器失败: ' + e.message; return; }
    // NAS 冷启动读取用户配置可能超过 16 秒，待调试端口就绪后再恢复标签页。
    for (let i = 0; i < 120; i++) {
      await sleep(500);
      if (await cdp.reachable()) { lastError = ''; return; }
      if (browserChild.exitCode !== null) break;
    }
    lastError = '浏览端暂未就绪，稍后自动重试';
  } else {
    try { const v = await cdp.version(); browserName = (v.Browser || 'Chromium').split('/')[0]; }
    catch (e) { browserName = 'Chromium'; }
    if (!DOCKER_MODE) {
      const has = await cdp.findPage(function (p) { return (p.url || '').indexOf('127.0.0.1:' + PORT) >= 0; });
      if (!has) { try { await cdp.openTab(workbench); } catch (e) {} }
    }
    console.log('[稿流] 复用已运行的浏览端窗口');
  }
}

/* ---------------- 同步与填表 ---------------- */
function publicAccounts() {
  return Object.fromEntries(Object.entries(accounts).map(([key, account]) => {
    const { url, ...details } = account;
    return [key, { ...details, demo:!!(account.demo || String(url || '').includes('/__demo')) }];
  }));
}
// accounts 保留上次读到的昵称和统计。手动检测的状态和计数只来自这一轮正式页面。
function accountCheckResponse({ checked = new Map(), openKeys = [], error }) {
  const cached = publicAccounts(), states = {};
  let loggedIn = 0, unverified = 0;
  for (const {key} of PF.PLATFORMS) {
    const opened = openKeys.includes(key), a = cached[key];
    const previous = a && !a.demo && (a.account || a.loggedIn);
    const status = checked.get(key) || (error || opened || previous ? 'unverified' : 'unopened');
    if (status === 'logged_in') loggedIn++;
    if (!checked.has(key) && (opened || previous)) unverified++;
    states[key] = { status, opened, account:status === 'logged_in' ? a?.account || '已登录' : '' };
  }
  const summary = { accounts:cached, states, openKeys, lastSync, checked:checked.size, loggedIn, unverified };
  if (!checked.size) {
    const reason = error || (openKeys.length ? '未能读取平台登录状态，请稍后重试' : '请先在远程浏览器打开平台页面');
    return { ...summary, ok:false, error:reason + '。本次未能核对账号' + (unverified ? '，已有信息仅供参考' : '') };
  }
  const message = '本次核对 ' + checked.size + ' 个平台，' + loggedIn + ' 个已登录' +
    (unverified ? '，另有 ' + unverified + ' 个未能核对' : '');
  return { ...summary, ok:true, message };
}
function mergedRule(key) {
  const p = PF.pBy(key); if (!p) return { editorTitle: [], editorBody: [], coverInput: [] };
  const c = rules[key] || {};
  return {
    editorTitle: (c.editorTitle ? [c.editorTitle] : []).concat(p.editorTitle || []),
    editorBody: (c.editorBody ? [c.editorBody] : []).concat(p.editorBody || []),
    coverInput: (c.coverInput ? [c.coverInput] : []).concat(p.coverInput || [])
  };
}
function isEditorUrl(url) { return /write|publish|edit|create|upload|article|post|draft|builder|graphic/i.test(url || ''); }

const WX_EXPIRED = '微信公众号登录已超时，未写入稿件。请在稿流远程浏览器重新扫码，进入公众号首页后，在台账中只重试公众号这一条。';
// 旧首页和旧编辑器会长时间保留昵称与控件。仅排除微信明确判定过期的同一会话。
const expiredWechatSessions = new Set();
function expiredWechatPage(page) {
  const token = wechatTabContext(page)?.token;
  return !!token && expiredWechatSessions.has(token);
}
function rememberWechatExpiry(page) {
  const token = wechatTabContext(page)?.token;
  if (!token) return;
  expiredWechatSessions.add(token);
  const current = accounts.wechat;
  const cachedToken = wechatTabContext(current)?.token;
  if (cachedToken && cachedToken !== token && !expiredWechatSessions.has(cachedToken)) return;
  accounts.wechat = {
    platform:'wechat', platformName:PF.pBy('wechat').name, syncedAt:Date.now(), demo:false,
    account:'', loggedIn:false, looksLogin:true, loginExpired:true, works:[], worksCount:0
  };
}

async function pageFor(key, preferEditor, forDraft = false) {
  let candidates = (await cdp.pages()).filter(p => realPlatform(p.url)?.key === key);
  if (key === 'wechat') {
    const valid = candidates.filter(p => !expiredWechatPage(p));
    if (forDraft && candidates.length && !valid.length) throw new Error(WX_EXPIRED);
    candidates = valid;
  }
  if (!candidates.length) return null;
  if (key === 'wechat' && forDraft) {
    // 登录后首页和上一次的图文页可能同时存在。只在同一后台会话内选择编辑器。
    const tabs = candidates.map(page => ({ page, ctx:wechatTabContext(page) })).filter(t => t.ctx?.token);
    const homes = tabs.filter(t => new URL(t.page.url).pathname === '/cgi-bin/home');
    const sessions = new Set((homes.length ? homes : tabs).map(t => t.ctx.token));
    if (sessions.size > 1) throw new Error('检测到多个公众号登录会话，请保留目标账号的后台和编辑页，核对其他页面后再试。未写入稿件');
    const active = tabs.filter(t => sessions.has(t.ctx.token));
    return (active.find(t => t.ctx.editor) || homes[0] || active[0])?.page || candidates[0];
  }
  if (preferEditor) {
    const ed = candidates.filter(function (p) { return isEditorUrl(p.url); });
    if (ed.length) return ed[0];
  }
  return candidates[0];
}

// 只有这一轮读到的正式页面能确认当前登录。缓存昵称和统计仍留给数据页使用。
let verifiedAccountKeys = new Set();
async function syncAll() {
  const busy = { error:'正在处理稿件，请完成后重试' };
  if (fillBusy) return busy;
  if (syncBusy) return { error:'账号同步进行中，请稍后再看' };
  syncBusy = true;
  try {
    if (!(await cdp.reachable())) {
      // 系统繁忙时调试端口可能暂时无响应，避免再启动一个 Chromium 争用同一份用户目录。
      if (fillBusy) return busy;
      verifiedAccountKeys.clear();
      if (browserChild?.pid && browserChild.exitCode === null && !browserChild.signalCode)
        return { error:'远程浏览器暂未响应，请稍后重试' };
      if (DOCKER_MODE && !browserRecovering && process.env.NO_BROWSER !== '1') {
        browserRecovering = true;
        try {
          console.log('[稿流] 检测到容器内浏览端已退出，正在自动拉起恢复…');
          await ensureBrowser();
          if (await cdp.reachable()) await restoreTabs();
        } finally {
          browserRecovering = false;
        }
      }
      return { error:'远程浏览器尚未连接，请稍后重试' };
    }
    let pages;
    try { pages = await cdp.pages(); } catch (e) {
      verifiedAccountKeys.clear();
      lastError = '未能读取远程浏览器标签页，请稍后重试';
      return { error:lastError };
    }
    const openKeys = [...new Set(pages.map(pg => realPlatform(pg.url)?.key).filter(Boolean))];
    const checked = new Map();
    if (expiredWechatSessions.size) {
      const open = new Set(pages.map(p => wechatTabContext(p)?.token));
      for (const token of expiredWechatSessions) if (!open.has(token)) expiredWechatSessions.delete(token);
    }
    // 同一平台可能同时开着首页（含账号名/近期作品）和编辑页，按平台汇总多标签页信息再更新
    const grouped = {};
    for (const page of pages) {
      if (fillBusy) return busy;
      const p = PF.matchPlatform(page.url);
      if (!p) continue;
      if ((page.url || '').indexOf('/__demo') < 0) opened[p.key] = 1;
      try {
        const data = await cdp.evaluate(page, PF.scrapeExpr(p), 9000);
        if (!data || (data.url && data.url !== page.url)) continue;
        const isDemo = (page.url || '').indexOf('/__demo') >= 0;
        if (!grouped[p.key] || (grouped[p.key].isDemo && !isDemo)) {
          grouped[p.key] = { p: p, isDemo: isDemo, items: [] };
        }
        if (isDemo === grouped[p.key].isDemo) grouped[p.key].items.push(data);
      } catch (e) { /* 单个页面失败不影响其它平台 */ }
    }
    if (fillBusy) return busy;
    let demoChanged = false;
    const keys = Object.keys(grouped);
    for (const key of keys) {
      const g = grouped[key], p = g.p, cached = accounts[key];
      if (key === 'wechat' && !g.isDemo) {
        for (const item of g.items) if (item.loginExpired) rememberWechatExpiry(item);
        g.items = g.items.filter(item => !expiredWechatPage(item));
        if (!g.items.length) {
          if (accounts.wechat?.loginExpired) checked.set(key, 'not_logged_in');
          continue;
        }
      }
      const wasDemo = !!(cached?.demo || String(cached?.url || '').includes('/__demo'));
      // 模拟页不能替换正式账号，正式页面首次同步也不继承演示昵称、统计或作品。
      if (g.isDemo && cached && !wasDemo) continue;
      const prev = cached && wasDemo === g.isDemo && !(key === 'wechat' && (cached.loginExpired || expiredWechatPage(cached))) ? cached : {};
      const anyLoggedIn = g.items.some(function (d) { return !!(d.account || d.loggedIn === true); });
      const allLooksLogin = g.items.every(function (d) { return !!d.looksLogin && !d.account && !d.loggedIn; });
      // 空白页或加载中的页面既不能确认登录，也不能抹掉上次识别到的信息。
      if (!g.isDemo) {
        if (!anyLoggedIn && !allLooksLogin) continue;
        checked.set(key, anyLoggedIn ? 'logged_in' : 'not_logged_in');
      } else demoChanged = true;
      const bestAcc = (g.items.find(function (d) { return !!d.account; }) || {}).account || '';
      const pickBest = function (field) {
        const hit = g.items.find(function (d) { return d && d[field] !== undefined && d[field] !== null && String(d[field]).trim() !== ''; });
        return hit ? String(hit[field]).trim() : '';
      };
      const bestFollowers = pickBest('followers');
      const bestFollowing = pickBest('following');
      const bestArticles = pickBest('articles');
      const bestLikes = pickBest('likes');
      const bestTotalReads = pickBest('totalReads');
      const bestIncome = pickBest('income');
      const bestBadgeText = pickBest('badgeText');
      const bestYReads = pickBest('yesterdayReads');
      const bestYShares = pickBest('yesterdayShares');
      const bestYNewFans = pickBest('yesterdayNewFans');
      const bestAvatar = pickBest('avatar');
      const cleanWorks = function (arr, accName) {
        return (Array.isArray(arr) ? arr : []).filter(function (w) {
          var tt = w && w.title ? String(w.title).replace(/\s+原创$/, '').trim() : '';
          return tt && tt.length > 5 && tt !== accName && !/^(文章|图文|视频|昨天|今天|\d{1,2}-\d{2}|\d+\s+\d+)/.test(tt);
        }).map(function (w) {
          return Object.assign({}, w, { title: String(w.title).replace(/\s+原创$/, '').trim() });
        });
      };
      let bestWorks = [];
      for (const item of g.items) {
        const cw = cleanWorks(item.works, bestAcc || item.account || '');
        if (cw.length > bestWorks.length) bestWorks = cw;
      }
      const primary = g.items.find(function (d) { return !!d.account || d.loggedIn; }) || g.items[0];
      if (allLooksLogin) {
        // 明确退出登录时清空旧昵称与统计，避免面板永远停留在「已登录」
        accounts[key] = {
          platform: key, platformName: p.name, syncedAt: Date.now(), demo: g.isDemo,
          account: '', loggedIn: false, looksLogin: true,
          followers: '', following: '', articles: '', likes: '', totalReads: '', income: '', badgeText: '',
          yesterdayReads: '', yesterdayShares: '', yesterdayNewFans: '', avatar: '',
          works: [], worksCount: 0,
          pageTitle: primary.pageTitle || '', url: primary.url || ''
        };
      } else {
        const mergedWorks = bestWorks.length ? bestWorks : cleanWorks(prev.works, bestAcc || prev.account || '');
        accounts[key] = Object.assign({}, prev, primary, {
          platform: key, platformName: p.name, syncedAt: Date.now(), demo: g.isDemo,
          loggedIn: anyLoggedIn,
          looksLogin: !anyLoggedIn && !!primary.looksLogin,
          account: bestAcc || (anyLoggedIn ? (prev.account || (store.settings.accountNames && store.settings.accountNames[key]) || '') : ''),
          followers: bestFollowers || prev.followers || '',
          following: bestFollowing || prev.following || '',
          articles: bestArticles || prev.articles || '',
          likes: bestLikes || prev.likes || '',
          totalReads: bestTotalReads || prev.totalReads || '',
          income: bestIncome || prev.income || '',
          badgeText: bestBadgeText || prev.badgeText || '',
          yesterdayReads: bestYReads || prev.yesterdayReads || '',
          yesterdayShares: bestYShares || prev.yesterdayShares || '',
          yesterdayNewFans: bestYNewFans || prev.yesterdayNewFans || '',
          avatar: bestAvatar || prev.avatar || '',
          works: mergedWorks,
          worksCount: mergedWorks.length
        });
      }
    }
    verifiedAccountKeys = new Set([...checked].filter(([,state])=>state==='logged_in').map(([key])=>key));
    if (checked.size || demoChanged) { save(F_ACCOUNTS, accounts); save(F_OPENED, opened); }
    if (checked.size) { lastSync = Date.now(); lastError = ''; }

    // 有待填任务且当前没有正在进行的手动推送时，自动补填（防并发撞车）
    if (store.settings.autoFill && !fillBusy && store.tasks.some(t => t.status==='pending' && !t.note)) await fillPending(false);
    return { checked, openKeys };
  } finally {
    syncBusy = false;
  }
}

// 只在公众号图文编辑页处理真实稿件。登录页、跳转链接和其他账户的标签页不能复用。
function wechatTabContext(page) {
  let url;
  try { url = new URL(page.url); } catch (e) { return null; }
  if (url.origin === 'http://127.0.0.1:' + PORT && url.pathname === '/__demo' && url.searchParams.get('platform') === 'wechat') {
    return { demo: true, editor: true, token: '', origin: url.origin };
  }
  if (url.origin !== 'https://mp.weixin.qq.com') return null;
  const token = url.searchParams.get('token') || '';
  const editor = /(?:^|\/)appmsg_edit(?:_v\d+)?(?:\/|$)/i.test(url.searchParams.get('t') || url.pathname)
    || (url.pathname === '/cgi-bin/appmsg' && url.searchParams.get('action') === 'edit');
  return { demo: false, editor: editor, token: /^\d+$/.test(token) ? token : '', origin: url.origin };
}

// 在目标页内读取真实控件，独立核对标题、正文和配图。避免标题框被宽泛的正文选择器重复匹配。
async function inspectWechatEditor(page, rule, readBack = false) {
  function inspect(ctx, selectors, verify, loginExpired) {
    const url = new URL(location.href);
    if ((!verify && url.href !== ctx.href) || url.origin !== ctx.origin || (ctx.demo ? url.pathname !== '/__demo' || url.searchParams.get('platform') !== 'wechat'
      : url.searchParams.get('token') !== ctx.token)) return { ready: false };
    if (!ctx.demo && loginExpired()) return { ready:false, loginExpired:true };
    function first(list) {
      for (const sel of list) {
        try {
          for (const el of document.querySelectorAll(sel)) {
            const rect = el.getBoundingClientRect();
            if (rect.width <= 8 || rect.height <= 8) continue;
            if (el.tagName === 'IFRAME') return el.contentDocument && el.contentDocument.body;
            if (el.isContentEditable || /^(INPUT|TEXTAREA)$/.test(el.tagName)) return el;
            return el.querySelector('[contenteditable=true]');
          }
        } catch (_) {}
      }
      return null;
    }
    const title = first(selectors.editorTitle);
    const body = first(selectors.editorBody);
    if (!title || !body || title === body || title.contains(body) || body.contains(title) ||
        title.disabled || title.readOnly || body.disabled || body.readOnly) return { ready: false };
    const result = { ready: true };
    if (!verify) return result;
    result.title = String(title.value != null ? title.value : title.innerText || '').trim();
    result.hasText = !!String(body.value != null ? body.value : body.innerText || '').trim();
    result.images = Array.from(body.querySelectorAll('img')).filter(function (img) {
      if (img.classList.contains('ProseMirror-separator')) return false;
      const src = img.getAttribute('src') || '';
      const lazy = img.getAttribute('data-src') || '';
      // 单纯粘贴 data:、blob: 或 /api/media/ 尚未转存，不能放行发布。
      if (!ctx.demo && !/^(https?:)?\/\//i.test(src) && !/^(https?:)?\/\//i.test(lazy)) return false;
      return !!(src || lazy) && !(src && img.complete && !img.naturalWidth && (!lazy || lazy === src));
    }).length;
    return result;
  }
  const ctx = wechatTabContext(page);
  if (!ctx || !ctx.editor || (!ctx.demo && !ctx.token)) return { ready: false };
  const args = [{ ...ctx, href:new URL(page.url).href }, rule, readBack].map(x => JSON.stringify(x));
  args.push(PF.wechatLoginExpired.toString());
  const state = await cdp.evaluate(page, '(' + inspect.toString() + ')(' + args.join(',') + ')', 4000);
  if (state?.loginExpired) rememberWechatExpiry(page);
  return state;
}

async function ensureWechatEditorPage(page, rule) {
  let ctx = wechatTabContext(page);
  if (!ctx) throw new Error('请在微信公众号后台打开图文编辑页');
  // 登录跳转未结束时，只跟踪原标签页，不能拿其他账户的登录信息去开新稿。
  for (let i = 0; !ctx.demo && !ctx.token && i < 20; i++) {
    await sleep(500);
    const hit = (await cdp.pages()).find(p => p.id === page.id);
    const current = wechatTabContext(hit);
    if (current) { page = hit; ctx = current; }
  }
  if (!ctx.demo && !ctx.token) throw new Error('微信公众号尚未登录，请先在远程浏览器登录');
  let target = page, tid = page.id;
  if (!ctx.editor) {
    target = await cdp.findPage(function (p) {
      const current = wechatTabContext(p);
      return current && current.editor && current.token === ctx.token;
    });
    tid = target ? target.id : await cdp.openTab('https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit_v2&action=edit&isNew=1&type=77&createType=0&token=' + ctx.token + '&lang=zh_CN');
    if (!tid) throw new Error('无法打开微信公众号图文编辑页');
  }
  for (let i = 0; i < 30; i++) {
    if (!target || i) target = (await cdp.pages()).find(p => p.id === tid);
    const current = wechatTabContext(target);
    if (current && current.editor && current.token === ctx.token && current.demo === ctx.demo) {
      const state = await inspectWechatEditor(target, rule).catch(() => null);
      if (state?.loginExpired) throw new Error(WX_EXPIRED);
      if (state && state.ready) return target;
    }
    await sleep(500);
  }
  throw new Error('微信公众号图文编辑器未就绪，请检查登录状态及标题、正文框，确认后手动重试');
}

/* 小黑盒创作者中心（首页/内容管理） -> 自动点击「发布文章」进入长文编辑页 */
async function ensureXiaoheiheEditorPage(page) {
  if (!page || !page.url) return page;
  if (/creator\.xiaoheihe\.cn\/creator\/editor\//i.test(page.url)) return page;
  const existing = await cdp.findPage(function (p) { return /creator\.xiaoheihe\.cn\/creator\/editor\/draft\/article/i.test(p.url || ''); });
  if (existing) return existing;
  try {
    await cdp.evaluate(page, '(async function(){' +
      'function findArt(){return Array.from(document.querySelectorAll("div,a,button,span,li")).find(function(el){' +
        'var t=(el.innerText||"").trim();var rc=el.getBoundingClientRect();' +
        'return rc.width>0&&rc.width<420&&rc.height>0&&t.indexOf("发布文章")===0;' +
      '});}' +
      'var btn=findArt();' +
      'if(!btn){' +
        'var pub=document.querySelector(".creator-publish, .creator-publish-button-label");' +
        'if(pub){pub.dispatchEvent(new MouseEvent("mouseenter",{bubbles:true}));pub.click();await new Promise(function(r){setTimeout(r,450);});}' +
        'btn=findArt();' +
      '}' +
      'if(!btn){' +
        'var home=Array.from(document.querySelectorAll("a.creator-menu-list-item")).find(function(a){return (a.innerText||"").trim()==="首页";});' +
        'if(home){home.click();await new Promise(function(r){setTimeout(r,800);});}' +
        'btn=findArt();' +
      '}' +
      'if(btn)btn.click();' +
      '})()', 10000);
    for (let i = 0; i < 20; i++) {
      await sleep(400);
      const ready = await cdp.evaluate(page, '!!document.querySelector(".article__edit-content--inner .ProseMirror[contenteditable=true]")', 4000).catch(function () { return false; });
      if (ready) { await sleep(350); return page; }
    }
  } catch (e) {}
  return page;
}

/* 一点号首页 -> 自动进入文章编辑器页，并关掉新手引导浮窗（如「自定义海报已上线！我知道了」） */
async function dismissYidianGuide(page) {
  if (!page) return;
  await cdp.evaluate(page, '(function(){' +
    'var btns=Array.from(document.querySelectorAll("button,a,div,span"));' +
    'btns.forEach(function(b){' +
    ' var t=(b.innerText||"").trim();var rc=b.getBoundingClientRect();' +
    ' if(rc.width>20&&rc.height>16&&/^(我知道了|知道了|跳过|关闭)$/.test(t)){try{b.click();}catch(e){}}' +
    '});' +
    'var xs=Array.from(document.querySelectorAll(".close-btn,.icon-close,[class*=tip] .close"));' +
    'xs.forEach(function(x){try{if(x.getBoundingClientRect().width>0)x.click();}catch(e){}});' +
    'return true;})()', 4000).catch(function () {});
}
async function hasYidianEditorDom(page) {
  if (!page) return false;
  return await cdp.evaluate(page, '(function(){' +
    'var t=document.querySelector("input.post-title,input[placeholder*=标题],textarea[placeholder*=标题]");' +
    'var e=document.querySelector(".editor-content[contenteditable=true],.medium-editor-element[contenteditable=true],.ql-editor");' +
    'return !!(t&&e&&t.getBoundingClientRect().width>40&&e.getBoundingClientRect().width>80);' +
    '})()', 4000).catch(function () { return false; });
}
async function ensureYidianEditorPage(page) {
  if (!page || !page.url) return page;
  if (await hasYidianEditorDom(page)) {
    await dismissYidianGuide(page);
    return page;
  }
  const existing = await cdp.findPage(function (p) { return /mp\.yidianzixun\.com.*articleEditor/i.test(p.url || ''); });
  if (existing && (await hasYidianEditorDom(existing))) {
    await dismissYidianGuide(existing);
    return existing;
  }
  const target = existing || page;
  try {
    // 一点号为 Vue Hash SPA，直接改 hash 常停留在首页假路由；加时间戳参数触发真实重载 100% 拉起真编辑器
    await cdp.evaluate(target, 'location.href="https://mp.yidianzixun.com/?r="+Date.now()+"#/Writing/articleEditor";true', 6000);
    for (let i = 0; i < 28; i++) {
      await sleep(500);
      if (await hasYidianEditorDom(target)) {
        await sleep(450);
        await dismissYidianGuide(target);
        return target;
      }
    }
  } catch (e) {}
  return target;
}

/* 什么值得买投稿入口页 -> 自动跳转真实文章编辑器页 */
async function ensureSmzdmEditorPage(page) {
  if (!page || !page.url) return page;
  if (/post\.smzdm\.com\/edit\//i.test(page.url)) return page;
  const existing = await cdp.findPage(function (p) { return /post\.smzdm\.com\/edit\//i.test(p.url || ''); });
  if (existing) return existing;
  let editUrl = '';
  try {
    editUrl = await cdp.evaluate(page, '(function(){var a=document.querySelector("a.release-new,a[href*=\'/edit/\']");return a?a.href:"";})()', 6000);
  } catch (e) {}
  if (!editUrl) return page;
  const tid = await cdp.openTab(editUrl);
  if (!tid) return page;
  let target = page;
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    const pages = await cdp.pages();
    const hit = pages.find(function (p) { return p.id === tid; });
    if (!hit) continue;
    target = hit;
    try {
      const ok = await cdp.evaluate(hit, '!!(document.querySelector("textarea.article-title,textarea[placeholder*=标题]")&&document.querySelector(".ProseMirror[contenteditable=true]"))', 4000);
      if (ok) { await sleep(500); return hit; }
    } catch (e) {}
  }
  return target;
}

/* 把正文 HTML 中残留的外链 https:// 图片通过 SSRF 安全校验下载到本地 data/media/（自动去重），
   让剪贴板导入或手写 Markdown 外链图在推送知乎/微信/头条/百家号/值得买时都能自动转存平台官方图床。 */
async function localizeHtmlExternalImages(html, onStep, cache = new Map(), skip) {
  if (!html || !/src="https?:\/\//i.test(html)) return html;
  const urls = [];
  const seen = {};
  const re = /src="(https?:\/\/[^"]+)"/gi;
  let m;
  while ((m = re.exec(html))) {
    if (!seen[m[1]] && urls.length < 80) { seen[m[1]] = 1; urls.push(m[1]); }
  }
  if (!urls.length) return html;
  // 各平台使用同一份已下载的外链图。缓存只在本批有效，失败继续保留原 URL。
  let cursor=0, done=0;
  const progress = () => onStep?.('正在准备外链配图 ' + done + '/' + urls.length + '…');
  async function worker() {
    while (!skip?.() && cursor < urls.length) {
      const key=urls[cursor++].replace(/&amp;/gi, '&');
      if (!cache.has(key)) {
        const request = IMP.downloadMediaFromUrl(DATA,key).then(m=>m.url,()=>null);
        cache.set(key,request);
      }
      const request=cache.get(key);
      const local=await request;
      if (local) cache.set(key,local);
      else if (cache.get(key)===request) cache.delete(key);
      done++;
      progress();
    }
  }
  progress();
  await Promise.all(Array.from({length:Math.min(3,urls.length)},worker));
  return html.replace(re,(match,url)=>{
    const local=cache.get(url.replace(/&amp;/gi,'&'));
    return typeof local==='string' ? 'src="'+local+'"' : match;
  });
}

/* 通用安全分片把单张图片（Base64）传入页面内存，彻底避免超大文章触发 Chromium CDP WebSocket 单帧超限断连 */
async function pushBase64ToPageVar(page, varName, b64, chunkChars, skip) {
  const step = chunkChars || 2400000; // ~2.4MB/帧，远低于 CDP WebSocket 帧上限
  await cdp.evaluate(page, 'window[' + JSON.stringify(varName) + ']=[];true', 8000);
  for (let off = 0; off < b64.length; off += step) {
    if (skip?.()) return;
    const part = b64.slice(off, off + step);
    await cdp.evaluate(page, 'window[' + JSON.stringify(varName) + '].push(' + JSON.stringify(part) + ');true', 20000);
  }
}

/* 解析 HTML 中需要处理的本地 / data:image 图片 Buffer 与 MIME */
function resolveImgSourceBuffer(src) {
  let buf = null, mime = 'image/jpeg', filename = 'image.jpg';
  if (src.indexOf('data:image/') === 0) {
    const dm = src.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
    if (dm) {
      mime = dm[1].toLowerCase();
      buf = Buffer.from(dm[2].replace(/\s+/g, ''), 'base64');
      const ext = mime.indexOf('png') >= 0 ? 'png' : mime.indexOf('gif') >= 0 ? 'gif' : mime.indexOf('webp') >= 0 ? 'webp' : 'jpg';
      filename = 'img_' + crypto.createHash('md5').update(buf).digest('hex').slice(0, 12) + '.' + ext;
    }
  } else if (src.indexOf('/api/media/') === 0 || src.indexOf('/api/cover/') === 0) {
    const fname = decodeURIComponent(src.split('/').pop());
    const f = src.indexOf('/api/media/') === 0 ? IMP.resolveMediaFile(DATA, fname) : IMP.resolveCoverFile(DATA, fname);
    if (f) {
      buf = fs.readFileSync(f.filePath);
      mime = f.mime || 'image/jpeg';
      filename = path.basename(f.filePath);
    }
  }
  return { buf: buf, mime: mime, filename: filename };
}

/* 全平台通用：通过 <=2.4MB 分片将本地图片逐张写入目标页内存池 window.__glMediaPool，
   使 fillExpr 本身始终保持轻巧（几十 KB），哪怕 50 张大图 / 200MB 也绝不触发 CDP 断连。 */
async function stageLocalMediaInPage(page, html, onStep, skip) {
  if (!html || html.indexOf('/api/') < 0) return { staged: 0, total: 0 };
  const srcList = [];
  const seen = {};
  const re = /src="(\/api\/(?:media|cover)\/[^"]+)"/gi;
  let m;
  while ((m = re.exec(html))) {
    if (!seen[m[1]]) { seen[m[1]] = 1; srcList.push(m[1]); }
  }
  if (!srcList.length) return { staged: 0, total: 0 };
  await cdp.evaluate(page, 'window.__glMediaPool=Object.create(null);true', 8000);
  let staged = 0;
  for (let i = 0; i < srcList.length && !skip?.(); i++) {
    const src = srcList[i];
    if (typeof onStep === 'function') onStep('正在传输配图 ' + staged + '/' + srcList.length + '…');
    try {
      const info = resolveImgSourceBuffer(src);
      if (!info.buf || !info.buf.length) throw new Error('本地图片缺失');
      const b64 = info.buf.toString('base64');
      const target = 'window.__glMediaPool['+JSON.stringify(src)+']=';
      const prefix = 'data:' + info.mime + ';base64,';
      if (b64.length <= 2400000) {
        await cdp.evaluate(page,target+JSON.stringify(prefix+b64)+';true',20000);
      } else {
        await pushBase64ToPageVar(page, '__glChunkTmp', b64, undefined, skip);
        if (skip?.()) break;
        await cdp.evaluate(page,target+JSON.stringify(prefix)+'+window.__glChunkTmp.join("");delete window.__glChunkTmp;true',15000);
      }
      staged++;
    } catch (e) {
      // 少一张也不能写入，不再让其余图片逐一等待失效标签页超时。
      const reason = /超时/.test(e.message) ? '远程浏览器响应超时' :
        /缺失|ENOENT/.test(e.message) ? '本地图片缺失，请检查素材库' : '传输中断，请检查远程编辑页';
      throw new Error('第 ' + (i+1) + '/' + srcList.length + ' 张配图' + reason);
    }
  }
  onStep?.('已传输配图 ' + staged + '/' + srcList.length + ' 张');
  return { staged: staged, total: srcList.length };
}

/* 微信正文图通过同一登录会话直传，最多 3 路并发。仅缓存返回有效地址的结果。 */
const wxUploadCache = new Map();
async function getWechatUploadCred(page) {
  const ckRes = await cdp.command(page.webSocketDebuggerUrl, 'Network.getCookies', { urls: ['https://mp.weixin.qq.com/'] }, 10000);
  const cookieHeader = (ckRes && Array.isArray(ckRes.cookies) ? ckRes.cookies : []).map(function (x) { return x.name + '=' + x.value; }).join('; ');
  const meta = await cdp.evaluate(page, '(function(){' +
    'var m=location.search.match(/[?&]token=(\\d+)/);' +
    'return {token:m?m[1]:"",ticket:(window.wx&&wx.commonData&&wx.commonData.data&&wx.commonData.data.ticket)||"",ua:navigator.userAgent,href:location.href};' +
    '})()', 8000);
  const current = meta && wechatTabContext({ url: meta.href });
  const original = wechatTabContext(page);
  if (!current || !original || !current.editor || !current.token || current.token !== original.token || meta.token !== current.token || new URL(meta.href).href !== new URL(page.url).href) {
    throw new Error('公众号编辑页已变更，请重新打开后重试');
  }
  if (!cookieHeader) throw new Error('未获取到微信公众号登录 Cookie');
  return { cookie: cookieHeader, token: meta.token, ticket: meta.ticket || '', ua: meta.ua || '', referer: meta.href || 'https://mp.weixin.qq.com/' };
}
async function uploadOneImageToWechatOnce(cred, buf, mime, filename) {
  const cacheKey = cred.token + ':' + crypto.createHash('sha1').update(buf).digest('hex');
  if (wxUploadCache.has(cacheKey)) return wxUploadCache.get(cacheKey);
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type: mime || 'image/jpeg' }), filename || 'image.jpg');
  const url = 'https://mp.weixin.qq.com/cgi-bin/filetransfer?action=upload_material&f=json&scene=8&writetype=doublewrite&groupid=1&ticket_id=&ticket=' +
    encodeURIComponent(cred.ticket) + '&svr_time=' + Math.floor(Date.now() / 1000) +
    '&token=' + cred.token + '&lang=zh_CN&seq=' + Date.now() + '&t=' + Math.random();
  const ac = new AbortController();
  const timer = setTimeout(function () { ac.abort(); }, 45000);
  let r, j;
  try {
    r = await fetch(url, {
      method: 'POST',
      headers: {
        'Cookie': cred.cookie,
        'Origin': 'https://mp.weixin.qq.com',
        'Referer': cred.referer,
        'User-Agent': cred.ua
      },
      body: fd,
      signal: ac.signal
    });
    j = await r.json();
  } finally {
    clearTimeout(timer);
  }
  const resp = j && j.base_resp;
  if (r.ok && (!resp || resp.ret == null || Number(resp.ret) === 0) && j && typeof j.cdn_url === 'string' && /^https?:\/\/[^\s"'<>]+$/i.test(j.cdn_url)) {
    if (wxUploadCache.size > 400) wxUploadCache.clear();
    wxUploadCache.set(cacheKey, j.cdn_url);
    return j.cdn_url;
  }
  const invalidArgs = /invalid args/i.test(String(resp && resp.err_msg));
  const err = new Error(invalidArgs ? '微信拒绝了图片上传参数（invalid args）'
    : resp && Number.isFinite(Number(resp.ret)) ? '微信返回码 ' + Number(resp.ret) : '微信图片上传未返回有效地址（HTTP ' + r.status + '）');
  err.invalidArgs = invalidArgs;
  throw err;
}

async function prepareWechatHtml(page, html, onStep, skip) {
  const sources = new Set();
  for (const m of html.matchAll(/<img\b[^>]*?\ssrc="(data:image\/[^"]+|\/api\/(?:media|cover)\/[^"]+)"/gi)) sources.add(m[1]);
  const srcList = Array.from(sources);
  if (!srcList.length || wechatTabContext(page).demo) return { html, uploaded: 0, total: 0, errors: [] };

  let cred = await getWechatUploadCred(page);
  let refresh = null, sessionError = null, rejected = 0, cursor = 0, done = 0;
  const urls = new Map(), originals = new Map(), errors = [];
  const progress = () => onStep && onStep('正在上传微信公众号配图 ' + done + '/' + srcList.length + '…');

  async function upload(info) {
    // 同一批图片共享一次会话重读。参数被拒时不要让每张图都用旧会话连续重试。
    for (let attempt = 1; ; attempt++) {
      if (skip?.()) throw new Error('已跳过本站');
      try {
        return await uploadOneImageToWechatOnce(cred, info.buf, info.mime, info.filename);
      } catch (e) {
        if (e.invalidArgs) {
          if (attempt > 1) { rejected++; throw e; }
          if (!refresh) refresh = sleep(800).then(() => skip?.() ? null : getWechatUploadCred(page));
          try { cred = await refresh; } catch (err) { sessionError = err; throw err; }
        } else {
          if (attempt >= 3) throw e;
          await sleep(800 * attempt);
        }
      }
    }
  }
  async function worker() {
    while (!skip?.() && !sessionError && cursor < srcList.length && !(rejected >= 3 && !urls.size)) {
      const idx = cursor++, src = srcList[idx];
      try {
        const info = resolveImgSourceBuffer(src);
        if (!info.buf || !info.buf.length) throw new Error('本地图片缺失，请检查素材库');
        urls.set(src, await upload(info));
        originals.set(src, {src,hash:WXImages.digest(info.buf)});
      } catch (e) {
        errors.push('第 ' + (idx + 1) + ' 张：' + e.message);
      } finally {
        done++;
        progress();
      }
    }
  }
  progress();
  await Promise.all(Array.from({ length: Math.min(3, srcList.length) }, worker));
  if (sessionError) throw sessionError;
  // 上传去重且并行，配图核对必须按正文顺序逐次记录，含重复引用与上传失败的空位。
  const ordered = [];
  const out = html.replace(/<img\b[^>]*>/gi, function (tag) {
    const src = tag.match(/\ssrc="([^"]+)"/i);
    const url = src && urls.get(src[1]);
    ordered.push(url ? originals.get(src[1]) : null);
    if (!url) return tag;
    return tag.replace(/\sdata-src="[^"]*"/gi, '').replace(/\ssrc="[^"]+"/i, () => ' src="' + url + '" data-src="' + url + '"');
  });
  return { html: out, uploaded: urls.size, total: srcList.length, errors, ordered };
}

/* 一点号官方图床自动直传（Node.js 原生二进制流 + 3 路并发 + SHA1 复用缓存）：
   直接上传至 https://mp.yidianzixun.com/upload?action=uploadimage&picType=wemedia_cnt（表单字段 upfile），
   将本地 /api/media 或 data:image 全部替换为一点号官方 CDN URL，彻底解决一点号正文无图问题。 */
const yidianUploadCache = new Map();
async function getYidianUploadCred(page) {
  const ckRes = await cdp.command(page.webSocketDebuggerUrl, 'Network.getCookies', { urls: ['https://mp.yidianzixun.com/'] }, 10000);
  const cookieHeader = (ckRes && Array.isArray(ckRes.cookies) ? ckRes.cookies : []).map(function (x) { return x.name + '=' + x.value; }).join('; ');
  if (!cookieHeader) throw new Error('未获取到一点号登录 Cookie');
  const ua = await cdp.evaluate(page, 'navigator.userAgent', 4000).catch(function () { return ''; });
  return { cookie: cookieHeader, ua: ua || 'Mozilla/5.0' };
}
async function uploadOneImageToYidianOnce(cred, buf, mime, filename) {
  const cacheKey = crypto.createHash('sha1').update(buf).digest('hex');
  if (yidianUploadCache.has(cacheKey)) return yidianUploadCache.get(cacheKey);
  const fd = new FormData();
  fd.append('upfile', new Blob([buf], { type: mime || 'image/jpeg' }), filename || 'image.jpg');
  const ac = new AbortController();
  const timer = setTimeout(function () { ac.abort(); }, 45000);
  let r, j;
  try {
    r = await fetch('https://mp.yidianzixun.com/upload?action=uploadimage&picType=wemedia_cnt', {
      method: 'POST',
      headers: {
        'Cookie': cred.cookie,
        'Origin': 'https://mp.yidianzixun.com',
        'Referer': 'https://mp.yidianzixun.com/',
        'User-Agent': cred.ua
      },
      body: fd,
      signal: ac.signal
    });
    j = await r.json();
  } finally {
    clearTimeout(timer);
  }
  let url = (j && (j.url || (j.data && j.data.url))) || '';
  if (url && url.indexOf('//') === 0) url = 'https:' + url;
  if (url && /^https?:\/\//i.test(url)) {
    if (yidianUploadCache.size > 400) yidianUploadCache.clear();
    yidianUploadCache.set(cacheKey, url);
    return url;
  }
  throw new Error((j && (j.reason || j.message || j.state)) || ('HTTP ' + (r && r.status)));
}
async function uploadOneImageToYidian(cred, buf, mime, filename, skip) {
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (skip?.()) throw new Error('已跳过本站');
    try {
      return await uploadOneImageToYidianOnce(cred, buf, mime, filename);
    } catch (e) {
      lastErr = e;
      if (attempt < 3) await sleep(700 * attempt);
    }
  }
  throw lastErr || new Error('一点号图片上传失败');
}
async function prepareYidianHtml(page, html, onStep, skip) {
  const srcList = [];
  const seen = {};
  const re = /src="(data:image\/[^"]+|\/api\/(?:media|cover)\/[^"]+)"/gi;
  let m;
  while ((m = re.exec(html))) {
    if (!seen[m[1]]) { seen[m[1]] = 1; srcList.push(m[1]); }
  }
  if (!srcList.length) return { html: html, uploaded: 0, total: 0, errors: [] };

  const cred = await getYidianUploadCred(page);
  const urlMap = {};
  const errors = [];
  let doneCount = 0, uploaded = 0, cursor = 0;
  const concurrency = Math.min(3, srcList.length);

  async function worker() {
    while (!skip?.() && cursor < srcList.length) {
      const idx = cursor++;
      const src = srcList[idx];
      try {
        const info = resolveImgSourceBuffer(src);
        if (info.buf && info.buf.length) {
          const ydUrl = await uploadOneImageToYidian(cred, info.buf, info.mime, info.filename, skip);
          urlMap[src] = ydUrl;
          uploaded++;
        }
      } catch (e) {
        errors.push(e.message);
        console.log('[稿流] 一点号单张配图上传跳过:', e.message);
      } finally {
        doneCount++;
        if (typeof onStep === 'function') onStep('正在上传一点号配图 ' + doneCount + '/' + srcList.length + '…');
      }
    }
  }
  if (typeof onStep === 'function') onStep('正在上传一点号配图 0/' + srcList.length + '…');
  await Promise.all(Array.from({ length: concurrency }, function () { return worker(); }));

  let out = html;
  for (const src of srcList) {
    if (urlMap[src]) {
      out = out.split('src="' + src + '"').join('src="' + urlMap[src] + '"');
    }
  }
  return { html: out, uploaded: uploaded, total: srcList.length, errors: errors };
}

/* 现场按需把 /api/media/... 与 /api/cover/... 从磁盘内联成 data:image（仅保留给极小体积调用场景） */
function inlineLocalMediaForPaste(html) {
  if (!html || html.indexOf('/api/') < 0) return { html: html, inlined: 0 };
  let inlined = 0;
  const out = String(html).replace(/src="(\/api\/(?:media|cover)\/[^"]+)"/gi, function (all, src) {
    try {
      const fname = decodeURIComponent(src.split('/').pop());
      const f = src.indexOf('/api/media/') === 0 ? IMP.resolveMediaFile(DATA, fname) : IMP.resolveCoverFile(DATA, fname);
      if (!f) return all;
      const buf = fs.readFileSync(f.filePath);
      if (!buf.length) return all;
      inlined++;
      return 'src="data:' + f.mime + ';base64,' + buf.toString('base64') + '"';
    } catch (e) {
      return all;
    }
  });
  return { html: out, inlined: inlined };
}

/* 知乎图床直传。只有获得转码后的地址才算完成，命中平台缓存时跳过原图上传。 */
async function uploadOneImageToZhihuOnce(page, buf, mime, report, stopped) {
  function checkActive() {
    if (stopped()) throw new Error('已停止准备配图');
  }
  report('申请上传凭证');
  const md5 = crypto.createHash('md5').update(buf).digest('hex');
  const meta = await cdp.evaluate(page, '(async function(){' +
    'var xsrf=(document.cookie.match(/_xsrf=([^;]+)/)||[])[1]||"";' +
    'var r=await fetch("https://api.zhihu.com/images",{method:"POST",credentials:"include",' +
    'headers:{"Content-Type":"application/json","X-Xsrftoken":xsrf},' +
    'body:JSON.stringify({image_hash:' + JSON.stringify(md5) + ',source:"article"})});' +
    'return await r.json();' +
    '})()', 15000);
  checkActive();
  const uf = meta && meta.upload_file;
  const tk = meta && meta.upload_token;
  if (!uf || !uf.image_id) throw new Error('知乎未返回图片凭证' + (meta && meta.error && meta.error.message ? ('：' + meta.error.message) : ''));

  if (uf.state !== 1 && tk && tk.access_id && tk.access_key && uf.object_key) {
    report('上传原图');
    const dateStr = new Date().toUTCString();
    const ossUa = 'aliyun-sdk-js/6.8.0 Chrome';
    const canonicalHeaders = 'x-oss-date:' + dateStr + '\nx-oss-security-token:' + tk.access_token + '\nx-oss-user-agent:' + ossUa + '\n';
    const resource = '/zhihu-pics/' + uf.object_key;
    const stringToSign = 'PUT\n\n' + mime + '\n' + dateStr + '\n' + canonicalHeaders + resource;
    const sig = crypto.createHmac('sha1', tk.access_key).update(stringToSign).digest('base64');
    const putResp = await fetch('https://zhihu-pics-upload.zhimg.com/' + uf.object_key, {
      method: 'PUT',
      headers: {
        'Content-Type': mime,
        'Date': dateStr,
        'x-oss-date': dateStr,
        'x-oss-security-token': tk.access_token,
        'x-oss-user-agent': ossUa,
        'Authorization': 'OSS ' + tk.access_id + ':' + sig
      },
      body: buf, signal: AbortSignal.timeout(45000)
    });
    checkActive();
    if (!putResp.ok) throw new Error('知乎 OSS 上传失败: HTTP ' + putResp.status);
    report('确认上传结果');
    await cdp.evaluate(page, '(async function(){' +
      'var xsrf=(document.cookie.match(/_xsrf=([^;]+)/)||[])[1]||"";' +
      'await fetch("https://api.zhihu.com/images/' + uf.image_id + '/uploading_status",{' +
      'method:"PUT",credentials:"include",headers:{"Content-Type":"application/json","X-Xsrftoken":xsrf},' +
      'body:JSON.stringify({status:"success"})});' +
      'return true;})()', 10000);
  }

  checkActive();
  report('等待转码');
  // 每次只查一次转码状态。用户跳过后，页面里不会留下自行轮询的脚本。
  const deadline=Date.now()+25000;
  for (let i=0;i<30;i++) {
    checkActive();
    const remaining=deadline-Date.now();
    if (remaining<=0) break;
    const src = await cdp.evaluate(page, '(async function(){' +
      'var r=await fetch("https://api.zhihu.com/images/' + uf.image_id + '",{credentials:"include"});' +
      'var j=await r.json();' +
      'if(j&&j.status==="failed")return false;' +
      'return j&&j.status==="success"&&(j.src||j.original_src)||"";})()',remaining);
    checkActive();
    if (src===false) throw new Error('知乎图床转码失败');
    if (src) return src;
    if (i<29) await sleep(600);
  }
  throw new Error('知乎图床转码超时');
}
async function uploadOneImageToZhihu(page, buf, mime, report, stopped) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await uploadOneImageToZhihuOnce(page, buf, mime, stage => {
        report((attempt > 1 ? '重试 ' + (attempt-1) + '/2，' : '') + stage);
      },stopped);
    } catch (e) {
      if (attempt >= 3 || stopped()) throw e;
      report('等待重试 ' + attempt + '/2');
      await sleep(700 * attempt);
      if (stopped()) throw e;
    }
  }
}

async function prepareZhihuHtml(page, html, onStep, skip) {
  const srcList = [];
  const seen = {};
  const re = /src="(data:image\/[^"]+|\/api\/(?:media|cover)\/[^"]+)"/gi;
  let m;
  while ((m = re.exec(html))) {
    if (!seen[m[1]]) { seen[m[1]] = 1; srcList.push(m[1]); }
  }
  if (!srcList.length) return { html: html, uploaded: 0, total: 0, errors: [] };

  // 所有配图齐全才能写入。限制并发，首个明确失败后不再发起剩余图片的请求，
  // 等已在途的上传结束再交还编辑锁，避免缺图写入或阻塞批次中后面的站点。
  const urls = new Map(), uploads = new Map(), phases = new Map();
  let cursor = 0, failure = null;
  const stopped = () => !!failure || !!skip?.();
  function progress() {
    if (!onStep) return;
    const status = failure ? '第 ' + failure.number + ' 张失败，已停止派发' :
      Array.from(phases, ([n, phase]) => '第 ' + n + ' 张' + phase).join('，');
    onStep('知乎配图 ' + urls.size + '/' + srcList.length + (status ? ' · ' + status : ''));
  }
  async function worker() {
    while (!stopped() && cursor < srcList.length) {
      const idx = cursor++, src = srcList[idx];
      const report = stage => { phases.set(idx+1, stage); progress(); };
      try {
        const { buf, mime } = resolveImgSourceBuffer(src);
        if (!buf?.length) throw new Error('本地图片缺失，请检查素材库');
        // 同稿不同文件名也可能是相同图片。只在本次任务内共享进行中或已完成的上传。
        const key = crypto.createHash('sha256').update(buf).digest('hex');
        if (!uploads.has(key)) {
          uploads.set(key, uploadOneImageToZhihu(page, buf, mime, report, stopped));
        } else report('复用同图上传结果');
        const uploaded = await uploads.get(key);
        if (!/^https?:\/\/[^\s"'<>]+$/i.test(uploaded)) throw new Error('知乎未返回有效图片地址');
        urls.set(src, uploaded);
      } catch (e) {
        if (!failure) failure = { number:idx+1, message:e.message };
      } finally {
        phases.delete(idx+1);
        progress();
      }
    }
  }
  progress();
  await Promise.all(Array.from({ length:Math.min(3,srcList.length) },worker));
  const out = html.replace(re, (all, src) => {
    const url = urls.get(src);
    return url ? 'src="' + url + '" data-original="' + url + '"' : all;
  });
  const errors = failure ? ['第 ' + failure.number + ' 张：' + failure.message] : [];
  return { html:out, uploaded:urls.size, total:srcList.length, errors };
}

/* 知乎：其他稿件打开时换到空白草稿。同标题重推通过编辑器选区替换，
   不在配图准备或编辑器校验之前清空旧文。 */
async function ensureZhihuReadyForTask(page, task) {
  const inspect = () => cdp.evaluate(page, `(function(){
    const title = document.querySelector("textarea[placeholder*=标题],input[placeholder*=标题]");
    const body = document.querySelector(".public-DraftEditor-content");
    return {
      url:location.href, title:(title?.value || "").trim(),
      ready:!!title && !!body?.querySelector("[data-block=true]"),
      hasBody:!!(body?.innerText.trim() || body?.querySelector("img"))
    };
  })()`, 6000);
  const info = await inspect();
  if (!info) throw new Error('无法核对当前知乎草稿');
  if (!/zhuanlan\.zhihu\.com\/p\/\d+\/edit/i.test(info.url) ||
      (!info.title && !info.hasBody) || info.title === String(task.title || '').trim()) return page;
  await cdp.evaluate(page, 'location.href="https://zhuanlan.zhihu.com/write"', 8000);
  for (let i = 0; i < 24; i++) {
    await sleep(450);
    const next = await inspect().catch(() => null);
    if (next?.ready && next.url !== info.url && !next.title && !next.hasBody) return page;
  }
  throw new Error('尚未进入空白编辑页，请核对原草稿');
}

/* 推送前若该平台创作页尚未打开，自动打开并等待页面就绪 */
async function ensurePlatformTabOpen(key, onStep) {
  const pl = PF.pBy(key);
  if (!pl) return { page: null, reason: '未知平台' };
  let page = await pageFor(key, true);
  if (page) return { page: page, autoOpened: false };
  if (!(await cdp.reachable())) {
    await ensureBrowser();
    if (!(await cdp.reachable())) return { page: null, reason: '浏览端窗口未连接' };
  }
  if (typeof onStep === 'function') onStep('正在自动打开 ' + pl.name + ' 创作页…');
  const url = (store.settings && store.settings.urls && store.settings.urls[key]) || pl.url;
  if (realPlatform(url)?.key !== key) throw new Error('创作页地址与目标平台不符，请核对平台设置');
  const tid = await cdp.openTab(url);
  if (!tid) return { page: null, reason: '无法打开 ' + pl.name + ' 页面' };
  opened[key] = 1;
  save(F_OPENED, opened);
  let target = null;
  for (let i = 0; i < 32; i++) {
    await sleep(500);
    const pages = await cdp.pages().catch(function () { return []; });
    target = pages.find(function (p) { return p.id === tid; }) || await pageFor(key, true);
    if (!sameDraftPlatform(target,key)) continue;
    try {
      const st = await cdp.evaluate(target, '(function(){' +
        'var rs=document.readyState;' +
        'var hasEd=!!document.querySelector("#title,textarea[placeholder*=标题],input[placeholder*=标题],.ProseMirror,.public-DraftEditor-content,#ueditor_0,.CodeMirror,a.release-new,.weui-desktop-account__nickname");' +
        'var login=/login|signin|passport|auth/i.test(location.href);' +
        'return {rs:rs,hasEd:hasEd,login:login};' +
        '})()', 3500);
      if (st && st.hasEd) { await sleep(500); return { page: target, autoOpened: true }; }
      if (st && st.login && st.rs === 'complete' && i >= 6) {
        return { page: target, autoOpened: true, needsLogin: true };
      }
    } catch (e) {}
  }
  return { page:sameDraftPlatform(target,key) ? target : null, autoOpened:true };
}

/* 若封面为 WebP / BMP 等微信/百家号/头条封面弹窗拒收的格式，利用浏览器 <canvas> 无损转为标准 JPG（零外部依赖，结果落盘复用） */
async function ensureCompatibleCover(page, cov) {
  if (!cov || !cov.filePath) return cov;
  const isWebp = /webp|bmp/i.test(String(cov.mime || '')) || /\.(webp|bmp)$/i.test(cov.filePath);
  if (!isWebp) return cov;
  try {
    const base = path.basename(cov.filePath).replace(/\.(webp|bmp)$/i, '') + '_compat.jpg';
    const outPath = path.join(path.dirname(cov.filePath), base);
    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 200) {
      return { filePath: outPath, mime: 'image/jpeg' };
    }
    const rawB64 = fs.readFileSync(cov.filePath).toString('base64');
    const dataUrl = 'data:' + (cov.mime || 'image/webp') + ';base64,' + rawB64;
    await pushBase64ToPageVar(page, '__glCovConvSrc', dataUrl);
    const jpgDataUrl = await cdp.evaluate(page, '(async function(){' +
      'var src=(window.__glCovConvSrc||[]).join("");delete window.__glCovConvSrc;' +
      'if(!src)return "";' +
      'return await new Promise(function(resolve){' +
      ' var img=new Image();' +
      ' img.onload=function(){' +
      '  try{' +
      '   var w=img.naturalWidth||img.width, h=img.naturalHeight||img.height;' +
      '   if(!w||!h)return resolve("");' +
      '   var cv=document.createElement("canvas");cv.width=w;cv.height=h;' +
      '   var ctx=cv.getContext("2d");ctx.fillStyle="#ffffff";ctx.fillRect(0,0,w,h);ctx.drawImage(img,0,0,w,h);' +
      '   resolve(cv.toDataURL("image/jpeg",0.92));' +
      '  }catch(e){resolve("");}' +
      ' };' +
      ' img.onerror=function(){resolve("");};' +
      ' img.src=src;' +
      '});})()', 15000).catch(function () { return ''; });
    if (jpgDataUrl && jpgDataUrl.indexOf('data:image/jpeg;base64,') === 0) {
      const jpgBuf = Buffer.from(jpgDataUrl.slice('data:image/jpeg;base64,'.length), 'base64');
      if (jpgBuf.length > 200) {
        fs.writeFileSync(outPath, jpgBuf);
        return { filePath: outPath, mime: 'image/jpeg' };
      }
    }
  } catch (e) {
    console.log('[稿流] WebP 封面转 JPG 失败，将使用原文件:', e.message);
  }
  return cov;
}

/* 5 平台封面图自动上传适配（支持 WebP 自动转 JPG + 弹窗触发 + 防误选旧图 + 裁剪确认 + 用户自定义规则优先） */
async function uploadCoverForPlatform(page, key, cov, rule, onStep, blankCoverDoc) {
  if (!page || !cov || !cov.filePath) return { ok: false, reason: '无有效封面文件' };
  if (typeof onStep === 'function') onStep('正在上传封面图…');
  // 全平台统一把 WebP / BMP 转为高兼容 JPG（知乎/微信/百家号/头条/值得买/一点号等均可能拒收 .webp）
  cov = await ensureCompatibleCover(page, cov);

  // 若用户在设置页手动点选校准了封面控件，优先尝试用户规则
  const customSel = rules[key] && rules[key].coverInput;
  if (customSel && key !== 'zhihu') {
    try {
      const cf = await cdp.setFileInputFiles(page, [customSel], [cov.filePath], { preferLast: true });
      if (cf && cf.ok) return { ok:false, reason:'已通过校准控件选择文件，请核对封面预览' };
    } catch (e) {}
  }

  // 小黑盒文章页未发现可核对的独立封面。不能把封面传给正文上传框。
  if (key === 'xiaoheihe') return { ok:false, reason:'请在小黑盒草稿箱中手动核对封面' };

  // 1) 知乎：正文、头像也用 zhimg。只认同一篇编辑页的封面区新出现的远端预览。
  if (key === 'zhihu') {
    function readCover() {
      if (location.origin !== 'https://zhuanlan.zhihu.com' || !/^\/(?:write|p\/\d+\/edit)\/?$/.test(location.pathname)) return null;
      const sources = [], visible = [];
      for (const img of document.querySelectorAll('.UploadPicture-wrapper img, .WriteIndex-titleImage img, div:has(> label.UploadPicture-wrapper > input.UploadPicture-input) img')) {
        if (img.closest('.public-DraftEditor-content,.DraftEditor-root,[contenteditable=true],[role=dialog],.Modal')) continue;
        const src = img.currentSrc || img.src;
        if (!src) continue;
        const url = new URL(src, location.href);
        if (url.protocol !== 'https:' || !(url.hostname === 'pic-private.zhihu.com' || /(^|\.)zhimg\.com$/i.test(url.hostname))) continue;
        // 旧图可能还在加载或换签名。基线也记录这些地址，忽略查询参数。
        sources.push(url.pathname);
        const rect = img.getBoundingClientRect();
        if (img.complete && img.naturalWidth > 0 && rect.width > 0 && rect.height > 0 &&
            !img.closest('[hidden],[aria-hidden=true]') && img.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))
          visible.push(url.pathname);
      }
      return { document:performance.timeOrigin, path:location.pathname, sources, visible };
    }
    const read = () => cdp.evaluate(page, '(' + readCover.toString() + ')()', 3000).catch(() => null);
    const before = await read();
    if (!before) return { ok:false, reason:'无法核对知乎封面区，请在编辑页手动选择封面' };
    const selectors = ['input.UploadPicture-input[type="file"]', '.UploadPicture-wrapper input[type="file"]'];
    if (customSel) selectors.unshift(customSel);
    const cf = await cdp.setFileInputFiles(page, selectors, [cov.filePath], { preferLast:!!customSel });
    if (!cf || !cf.ok) return { ok: false, reason: '未找到知乎封面上传控件' };
    for (let i = 0; i < 14; i++) {
      await sleep(500);
      const state = await read();
      if (!state || state.document !== before.document || state.path !== before.path) break;
      if (state.visible.length === 1 && !before.sources.includes(state.visible[0]))
        return { ok:true, detail:'封面：知乎封面区已显示新图', verify:async () => {
          const current = await read();
          return current?.document === state.document && current?.path === state.path &&
            current?.visible?.length === 1 && current.visible[0] === state.visible[0];
        }};
    }
    return { ok:false, reason:'已选择文件，尚未确认知乎封面更新，请在编辑页核对' };
  }

  // 只读封面预览。不要将关闭弹窗、点击确定或旧图换签名视为更新。
  function inspectCover(selector) {
    const sources = [], visible = [];
    for (const el of document.querySelectorAll(selector)) {
      if (el.closest('[contenteditable=true],[role=dialog],.el-dialog,.cheetah-modal')) continue;
      const src = el.currentSrc || el.src || '';
      if (!/^https:\/\//i.test(src)) continue;
      const path = new URL(src).pathname;
      sources.push(path);
      if (el.complete && el.naturalWidth > 0 && el.getBoundingClientRect().width > 0 &&
          !el.closest('[hidden],[aria-hidden=true]') && el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))
        visible.push(path);
    }
    return { doc:performance.timeOrigin, path:location.origin + location.pathname + location.hash, sources, visible };
  }
  const readPreview = selector => cdp.evaluate(page, '(' + inspectCover.toString() + ')(' + JSON.stringify(selector) + ')', 3000).catch(() => null);
  async function confirmPreview(selector, before, name) {
    for (let i = 0; before && i < 6; i++) {
      const after = await readPreview(selector);
      if (!after || after.doc !== before.doc || after.path !== before.path) break;
      if (after.visible.length === 1 && !before.sources.includes(after.visible[0]))
        return {ok:true, detail:'封面：' + name + '封面区已显示新图', verify:async () => {
          const current = await readPreview(selector);
          return current?.doc === after.doc && current?.path === after.path &&
            current?.visible?.length === 1 && current.visible[0] === after.visible[0];
        }};
      await sleep(350);
    }
    return {ok:false, reason:'尚未确认' + name + '封面更新，请在编辑页核对'};
  }

  // 2) 今日头条会把刚粘贴的图片选为默认封面。只替换本次空白草稿自动生成的图。
  if (key === 'toutiao') {
    const selector = '.article-cover-images img, .article-cover img';
    let baseline = await readPreview(selector);
    if (!baseline) return {ok:false, reason:'无法核对原封面，请在编辑页手动选择'};
    const replaceDefault = !!blankCoverDoc && blankCoverDoc === baseline.doc;
    if (replaceDefault) {
      // 正文转存结束后，头条还会异步把单图重置为三图。等第一轮自动选图完成，
      // 再次检查文档和封面连续稳定，避免默认图覆盖刚上传的指定图片。
      onStep?.('等待头条完成正文选图，随后设置指定封面…');
      let stable = 0;
      for (let i=0;i<24;i++) {
        await sleep(500);
        const next = await readPreview(selector);
        if (!next || next.doc !== blankCoverDoc || next.path !== baseline.path)
          return {ok:false,reason:'头条页面已变化，未替换封面'};
        stable = next.sources.length===next.visible.length && JSON.stringify(next.sources)===JSON.stringify(baseline.sources) ? stable+1 : 0;
        baseline=next;
        if (i>=11 && stable>=5) break;
      }
      if (stable<5) return {ok:false,reason:'头条仍在更新默认图片，未替换封面'};
    }
    const drawerFile = '.mp-ic-img-drawer .byte-tabs-content-item-active .btn-upload-handle input[type="file"][accept*="image"]';
    async function openToutiaoCover(doc, replaceDefault, file) {
      const wait = ms=>new Promise(r=>setTimeout(r,ms));
      const visible = el=>el.offsetWidth && el.offsetHeight;
      const drawers = ()=>[...document.querySelectorAll('.mp-ic-img-drawer')].filter(visible);
      const root = document.querySelector('.article-cover');
      const stop = reason=>({ok:false, reason});
      if (performance.timeOrigin !== doc || location.origin !== 'https://mp.toutiao.com' ||
          location.pathname !== '/profile_v4/graphic/publish' || !root || drawers().length ||
          document.querySelectorAll('.article-cover').length !== 1) return stop('头条封面区域已变化');
      const pics = ()=>root.querySelectorAll('.article-cover-images img');
      if (!replaceDefault && root.querySelector('img')) return {ok:true,autoFilled:true};
      const single = [...root.querySelectorAll('label.byte-radio .byte-radio-inner-text')]
        .filter(el=>visible(el) && el.innerText.trim()==='单图' && el.textContent.trim()==='单图');
      if (single.length !== 1) return stop('无法确认头条单图选项');
      // 点击 label 只改变原生 radio 的 checked。站点用内层文字事件更新实际模式。
      const selected = ()=>single[0].closest('label.byte-radio')?.querySelector('.byte-radio-inner.checked');
      if (!selected()) single[0].click();
      for (let i=0;i<20;i++) {
        await wait(150);
        if (i>=3 && selected() && pics().length<=1 && (pics().length || root.querySelector('.article-cover-add'))) break;
      }
      if (!root.isConnected || !selected()) return stop('头条未切换为单图');
      let trigger = root.querySelector('.article-cover-add');
      if (pics().length) {
        const links = root.querySelectorAll('.article-cover-images .article-cover-img-menu a.article-cover-img-replace');
        if (!replaceDefault || pics().length!==1 || links.length!==1) return {ok:true,autoFilled:true};
        trigger = links[0];
        if (trigger.textContent.trim()!=='替换' || trigger.hasAttribute('href') ||
            trigger.closest('form,button,[contenteditable=true]') || trigger.querySelector('button,a,input')) return {ok:true,autoFilled:true};
      }
      if (!trigger) return stop('未找到头条封面添加按钮');
      trigger.scrollIntoView({block:'center'});
      trigger.click();
      for (let i=0;i<20;i++) {
        await wait(200);
        const panel = drawers();
        if (panel.length>1) return stop('头条封面面板不唯一');
        const tabs = [...document.querySelectorAll('.mp-ic-img-drawer .byte-tabs-header-title, .byte-modal .byte-tabs-header-title, .pgc-dialog [role=tab], .upload-image-dialog [role=tab]')]
          .filter(el=>visible(el) && /^(上传图片|本地上传|上传本地图片)$/.test(el.textContent.trim()));
        if (tabs.length>1) return stop('头条上传入口不唯一');
        if (!tabs.length) continue;
        const tab=tabs[0];
        if (panel.length && !panel[0].contains(tab)) return stop('无法核对头条封面侧栏');
        if (!tab.classList.contains('active')) tab.click();
        if (!panel.length) return {ok:true};
        for (let n=0;n<18;n++) {
          await wait(150);
          const files=document.querySelectorAll(file);
          if (files.length===1 && panel[0].contains(files[0]) && tab.classList.contains('active') && visible(files[0]))
            return {ok:true,drawer:true};
        }
        return stop('头条封面侧栏未显示本地上传控件');
      }
      return stop('未找到头条封面上传入口');
    }
    function acceptToutiaoCover(doc, clicked) {
      if (performance.timeOrigin!==doc || location.origin!=='https://mp.toutiao.com' ||
          location.pathname!=='/profile_v4/graphic/publish') return {changed:true};
      const visible = el=>el.offsetWidth && el.offsetHeight;
      const panels = [...document.querySelectorAll('.mp-ic-img-drawer')].filter(visible);
      if (clicked) return {done:panels.length===0 && !!document.querySelector('.article-cover-images img')};
      if (panels.length!==1 || !panels[0].querySelector('.byte-tabs-header-title.active')?.textContent.includes('上传图片')) return {};
      const previews=[...panels[0].querySelectorAll('img')].filter(visible);
      if (previews.length!==1 || !previews[0].complete || !previews[0].naturalWidth) return {};
      const controls=[...panels[0].querySelectorAll('.confirm-btns button.byte-btn-primary')].filter(visible);
      const ok=controls[0];
      if (controls.length!==1 || ok.disabled || ok.closest('form,[aria-disabled=true]') ||
          ok.textContent.trim()!=='确定' || ok.innerText.trim()!=='确定') return {};
      ok.click();
      return {clicked:true};
    }
    const prep = await cdp.evaluate(page, '('+openToutiaoCover.toString()+')(...'+JSON.stringify([baseline.doc,replaceDefault,drawerFile])+')',14000)
      .catch(e=>({ok:false,reason:e.message}));
    if (!prep || !prep.ok) return { ok: false, reason: (prep && prep.reason) || '未能打开头条封面弹窗' };
    if (prep.autoFilled) return {ok:false, reason:'头条已有默认封面，未确认选用指定图片，请手动核对'};
    let cf = null;
    for (let i = 0; i < 8; i++) {
      cf = await cdp.setFileInputFiles(page, prep.drawer ? [drawerFile] : ['.btn-upload-handle input[type="file"]', '.upload-handler-drag input[type="file"]', '.pgc-dialog input[type="file"][accept*="image"]'], [cov.filePath], { preferLast: true });
      if (cf && cf.ok) break;
      await sleep(350);
    }
    if (!cf || !cf.ok) {
      return { ok: false, reason: '头条封面弹窗未找到上传控件' };
    }
    // 等待上传完成并自动点击弹窗「确定」按钮（必须先点击可见确定按钮，再确认弹窗关闭，防旧默认封面导致误早退）
    let clickedOk = false;
    for (let step = 0; step < 22; step++) {
      await sleep(600);
      const st = prep.drawer
        ? await cdp.evaluate(page, '('+acceptToutiaoCover.toString()+')('+baseline.doc+','+clickedOk+')',4000)
        : await cdp.evaluate(page, '(function(didOk){' +
        'var btns=Array.from(document.querySelectorAll(".upload-image-dialog button, .pgc-dialog:has(input[type=file]) button, .byte-modal:has(.btn-upload-handle,.upload-handler-drag,[class*=crop]) button, .arco-modal:has([class*=crop]) button"));' +
        'var okBtn=btns.find(function(b){var t=(b.innerText||"").replace(/\\s+/g,"").trim();var r=b.getBoundingClientRect();return r.width>0&&r.height>0&&!b.disabled&&!/disabled/.test(b.className||"")&&/^(确定|确认|完成|使用)(\\(\\d+\\))?$/.test(t);});' +
        'if(okBtn && !didOk){okBtn.click();return {clicked:true};}' +
        'var covImg=document.querySelector(".article-cover-images img, .article-cover img");' +
        'var modal=Array.from(document.querySelectorAll(".confirm-btns, .byte-modal-wrapper, .arco-modal-wrapper, .pgc-dialog, .upload-image-dialog")).find(function(m){var r=m.getBoundingClientRect();return r.width>80&&r.height>24;});' +
        'if(didOk && covImg && covImg.src && !modal) return {done:true};' +
        'return {waiting:true,hasImg:!!(covImg&&covImg.src),hasModal:!!modal};' +
        '})(' + JSON.stringify(clickedOk) + ')', 4000).catch(function () { return {}; });
      if (st && st.clicked) clickedOk = true;
      if (st && st.done) {
        const updated = await confirmPreview(selector,baseline,'今日头条');
        if (!prep.drawer || !updated.ok) return updated;
        await sleep(2000);
        return confirmPreview(selector,baseline,'今日头条');
      }
    }
    return {ok:false, reason:'尚未确认头条封面，请核对上传弹窗和预览'};
  }

  // 3) 百家号：滚到底部封面区 -> 若已有自动抓取的默认封面先删除或点「更换」-> 点「选择封面」-> 切「本地上传」-> 传图 -> 点「确定 (1)」
  if (key === 'baijiahao') {
    const selector = '.form-item-cover img, .cheetah-form-item:has(.form-item-cover) [class*="-coverWrapper"] img';
    const baseline = await readPreview(selector);
    if (!baseline) return {ok:false, reason:'无法核对原封面，请在编辑页手动选择'};
    const prep = await cdp.evaluate(page, '(async function(){' +
      'window.scrollTo(0, document.body.scrollHeight);' +
      'await new Promise(function(r){setTimeout(r,300);});' +
      'var section=document.querySelector(".form-item-cover");' +
      'if(!section)return {ok:false,reason:"未找到百家号封面区"};' +
      'var covRoot=section.closest(".cheetah-form-item")||section;' +
      'var single=Array.from(covRoot.querySelectorAll("label.cheetah-radio-wrapper")).find(function(el){return (el.innerText||"").trim()==="单图";});' +
      'if(single && !/checked/.test(single.className)) single.click();' +
      'await new Promise(function(r){setTimeout(r,300);});' +
      // 若百家号已自动从正文抓取了默认封面，先点右上角删除叉号清除旧封面，露出干净的「选择封面」按钮
      'var rem=covRoot.querySelector("[class*=-removeIcon]");' +
      'if(rem && rem.getBoundingClientRect().width>0){rem.click();await new Promise(function(r){setTimeout(r,500);});}' +
      'var btns=Array.from(covRoot.querySelectorAll("div,span,button")).filter(function(el){var t=(el.innerText||"").replace(/\\s+/g,"").trim();var rc=el.getBoundingClientRect();return rc.width>16&&rc.height>10&&(t==="选择封面"||t==="更换封面"||t==="修改封面"||t==="更换"||t==="替换"||t==="添加封面");});' +
      'var target=btns[btns.length-1] || covRoot.querySelector("[class*=-coverWrapper], [class*=-item], .cheetah-form-item-control-input-content [class*=-content]");' +
      'if(!target) return {ok:false,reason:"未找到百家号选择封面按钮"};' +
      'target.scrollIntoView({block:"center"});' +
      'target.click();' +
      'await new Promise(function(r){setTimeout(r,900);});' +
      'var loc=Array.from(document.querySelectorAll(".cheetah-modal :is(div,span,li,a,button)")).find(function(el){var t=(el.innerText||"").trim();var rc=el.getBoundingClientRect();return rc.width>0&&rc.height>0&&/^(本地上传|本地图片|上传图片|上传本地图片)$/.test(t);});' +
      'if(loc){loc.click();await new Promise(function(r){setTimeout(r,600);});}' +
      'return {ok:true,loc:loc?(loc.innerText||"").trim():""};' +
      '})()', 14000).catch(function (e) { return { ok: false, reason: e.message }; });
    if (!prep || !prep.ok) return { ok: false, reason: (prep && prep.reason) || '未能打开百家号封面弹窗' };
    let cf = null;
    for (let i = 0; i < 10; i++) {
      cf = await cdp.setFileInputFiles(page, ['.cheetah-modal input[type="file"][accept*="image"]', '.cheetah-modal input[type="file"]', '.cheetah-upload input[type="file"]'], [cov.filePath], { preferLast: true });
      if (cf && cf.ok) break;
      await sleep(350);
    }
    if (!cf || !cf.ok) {
      return { ok: false, reason: '百家号封面弹窗未找到本地上传控件' };
    }
    let confirmed = false;
    for (let step = 0; step < 18; step++) {
      await sleep(600);
      const st = await cdp.evaluate(page, '(function(didOk){' +
        'var modal=Array.from(document.querySelectorAll(".cheetah-modal-content")).find(function(m){var r=m.getBoundingClientRect();return r.width>200&&r.height>150;});' +
        'if(!modal) return {closed:true};if(!modal.querySelector(".cheetah-upload,input[type=file],[class*=crop]"))return {waiting:true};' +
        'var btns=Array.from(modal.querySelectorAll("button"));' +
        'var okBtn=btns.find(function(b){var t=(b.innerText||"").replace(/\\s+/g,"").trim();var r=b.getBoundingClientRect();return r.width>0&&r.height>0&&!b.disabled&&!/disabled/.test(b.className)&&/^(确定|确认|完成|使用)(\\(\\d+\\))?$/.test(t);});' +
        'if(okBtn && !didOk){okBtn.click();return {clicked:true};}' +
        'return {waiting:true};' +
        '})(' + JSON.stringify(confirmed) + ')', 4000).catch(function () { return {}; });
      if (st && st.clicked) confirmed = true;
      if (st && st.closed && confirmed) return confirmPreview(selector,baseline,'百家号');
    }
    return {ok:false, reason:'尚未确认百家号封面，请核对裁剪弹窗和预览'};
  }

  // 4) 微信公众号：素材库排序会变化，选择和确认前都按本次上传的唯一文件名定位。
  if (key === 'wechat') {
    function findWechatCover(items, fileName) {
      const base = fileName.replace(/\.[^.]+$/, '');
      const matches = items.filter(item => {
        const label = item.querySelector('.weui-desktop-img-picker__img-title,[class*=img-title]');
        const thumb = item.querySelector('.weui-desktop-img-picker__img-thumb');
        if (!base || !label || !thumb?.style.backgroundImage.includes('url(')) return false;
        const name = (label.getAttribute('title') || label.innerText || '').trim();
        return name === fileName || name === base;
      });
      return matches.length === 1 ? matches[0] : null;
    }
    let wxCovPath = cov.filePath;
    let wxTempPath = '';
    try {
      const rawBuf = fs.readFileSync(cov.filePath);
      const tag = Buffer.from('gl_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), 'ascii');
      const comLen = tag.length + 2;
      const comSeg = Buffer.concat([Buffer.from([0xFF, 0xFE, (comLen >> 8) & 0xFF, comLen & 0xFF]), tag]);
      let outBuf = rawBuf;
      // 标准 JPEG 在 EOI (FF D9) 前插入合法 COM 注释段，像素零失真且文件哈希全新，确保微信绝不去重沉底
      if (rawBuf.length > 4 && rawBuf[0] === 0xFF && rawBuf[1] === 0xD8) {
        let eoi = rawBuf.length - 2;
        while (eoi > 2 && !(rawBuf[eoi] === 0xFF && rawBuf[eoi + 1] === 0xD9)) eoi--;
        if (eoi > 2) {
          outBuf = Buffer.concat([rawBuf.subarray(0, eoi), comSeg, rawBuf.subarray(eoi)]);
        } else {
          outBuf = Buffer.concat([rawBuf, comSeg]);
        }
        wxTempPath = path.join(path.dirname(cov.filePath), 'gl_wxcov_' + Date.now() + '.jpg');
        fs.writeFileSync(wxTempPath, outBuf);
        wxCovPath = wxTempPath;
      } else if (rawBuf.length > 8 && rawBuf[0] === 0x89 && rawBuf[1] === 0x50) {
        // PNG 文件：尾部附合法 tEXt/注释或直接走 Canvas 转唯一 JPG，这里复制唯一文件名 + 尾字节防重
        wxTempPath = path.join(path.dirname(cov.filePath), 'gl_wxcov_' + Date.now() + '.png');
        fs.writeFileSync(wxTempPath, Buffer.concat([rawBuf, Buffer.from([0x00]), tag]));
        wxCovPath = wxTempPath;
      }
    } catch (e) {}

    try {
      const wantCoverName = path.basename(wxCovPath);
      const beforeCovBg = await cdp.evaluate(page, '(function(){var p=document.querySelector(".js_cover_preview_new");return (p&&p.style&&p.style.backgroundImage)||"";})()', 4000).catch(() => null);
      if (beforeCovBg === null) return { ok:false, reason:'无法核对公众号原封面，请手动选择' };
      let uploadedNewOk = false;
      const openDlg = await cdp.evaluate(page, '(async function(){' +
        'if(Array.from(document.querySelectorAll(".weui-desktop-dialog")).some(d=>d.offsetWidth&&d.offsetHeight))return {ok:false};' +
        'var btn=Array.from(document.querySelectorAll("a.js_imagedialog")).find(function(x){return x.getBoundingClientRect().width>0;}) || document.querySelector("a.js_imagedialog");' +
        'if(!btn){' +
          'var area=document.querySelector(".select-cover__btn.js_cover_btn_area, .js_cover_btn_area, .js_cover_preview_new");' +
          'if(area){area.scrollIntoView({block:"center"});area.dispatchEvent(new MouseEvent("mouseenter",{bubbles:true}));area.click();}' +
          'await new Promise(function(r){setTimeout(r,450);});' +
          'btn=Array.from(document.querySelectorAll("a.js_imagedialog")).find(function(x){return x.getBoundingClientRect().width>0;}) || document.querySelector("a.js_imagedialog");' +
        '}' +
        'if(!btn)return {ok:false};' +
        'btn.click();' +
        'for(var k=0;k<18;k++){' +
          'await new Promise(function(r){setTimeout(r,300);});' +
          'var dlg=Array.from(document.querySelectorAll(".weui-desktop-dialog")).find(function(d){return d.getBoundingClientRect().width>200;});' +
          'if(dlg&&dlg.querySelector("input[type=file]"))return {ok:true};' +
        '}' +
        'return {ok:false};' +
        '})()', 14000).catch(function () { return { ok: false }; });

      if (openDlg && openDlg.ok) {
        let cf = null;
        for (let i = 0; i < 6; i++) {
          cf = await cdp.setFileInputFiles(page, [
            '.weui-desktop-dialog input[type="file"][accept*="image"]',
            '.img_pick_panel input[type="file"][accept*="image"]',
            '.weui-desktop-dialog__wrp input[type="file"]'
          ], [wxCovPath], { preferLast: true });
          if (cf && cf.ok) break;
          await sleep(350);
        }
        if (cf && cf.ok) {
          let switchedRecent = false;
          for (let w = 0; w < 38; w++) {
            await sleep(700);
            const chk = await cdp.evaluate(page, '(function(findCover, wantName, didSwitch, stepIdx){' +
              'var dlg=Array.from(document.querySelectorAll(".weui-desktop-dialog")).find(function(d){return d.getBoundingClientRect().width>200;});' +
              'if(!dlg)return {noDlg:true};' +
              'var items=Array.from(dlg.querySelectorAll(".weui-desktop-img-picker__item"));' +
              'var uploading=items.some(function(it){return !!it.querySelector(".weui-desktop-upload__file_image-holder,[class*=uploading],[class*=loading]");});' +
              'if(uploading)return {uploading:true};' +
              'if(findCover(items,wantName))return {ready:true};' +
              'if(!didSwitch && stepIdx>=3){' +
                // 微信在正文已传多图后，新上传的封面往往出现在「最近使用」首位而非「我的图片」首位，主动切到「最近使用」精准定位
                'var rec=Array.from(dlg.querySelectorAll("a,li,div,span")).filter(function(x){' +
                  'var t=(x.innerText||"").replace(/\\s+/g,"").trim();' +
                  'var rc=x.getBoundingClientRect();' +
                  'return rc.width>30&&rc.height>15&&t.indexOf("最近使用")===0&&t.length<16;' +
                '}).pop();' +
                'if(rec){rec.click();return {switched:true};}' +
              '}' +
              'return {waiting:true};' +
              '})(' + findWechatCover.toString() + ',' + JSON.stringify(wantCoverName) + ',' + JSON.stringify(switchedRecent) + ',' + w + ')', 4000).catch(function () { return {}; });
            if (chk && chk.switched) { switchedRecent = true; await sleep(700); continue; }
            if (chk && chk.ready) { uploadedNewOk = true; await sleep(350); break; }
            if (chk && chk.noDlg) break;
          }
          if (uploadedNewOk) {
            let clickedNext = false, clickedConfirm = false;
            for (let step = 0; step < 26; step++) {
              const act = await cdp.evaluate(page, '(function(alreadyNext, prevCovBg, wantName, findCover, confirmed){' +
                'var prev=document.querySelector(".js_cover_preview_new");' +
                'var curCovBg=(prev&&prev.style&&prev.style.backgroundImage)||"";' +
                'var dlgs=Array.from(document.querySelectorAll(".weui-desktop-dialog")).filter(function(d){var r=d.getBoundingClientRect();return r.width>200&&r.height>150;});' +
                'var dlg=dlgs[dlgs.length-1]||null;' +
                'if(!dlg){' +
                // 空封面的样式也是 url("")。仅接受可见、已换成远端图片的预览。
                ' return {closed:true, preview:curCovBg, covChanged:curCovBg!==prevCovBg, hasCov:!!(prev&&prev.offsetWidth&&prev.offsetHeight&&/^url\\("?https?:\\/\\//i.test(curCovBg))};' +
                '}' +
                'if(confirmed||dlgs.length!==1)return {waiting:true};' +
                'var btns=Array.from(dlg.querySelectorAll("button, a.weui-desktop-btn")).filter(function(b){var r=b.getBoundingClientRect();return r.width>0&&r.height>0;});' +
                'function isOk(b){return b&&!b.disabled&&!/disabled/.test(b.className||"");}' +
                'if(!alreadyNext){' +
                ' var nextB=btns.find(function(b){return /^下一步$/.test((b.innerText||"").replace(/\\s+/g,"").trim());});' +
                ' var items=Array.from(dlg.querySelectorAll(".weui-desktop-img-picker__item"));' +
                ' var target=findCover(items,wantName);' +
                ' if(!target)return {waiting:true};' +
                ' if(!/selected/.test(target.className||"")){' +
                  // 先取消其他可能默认选中的旧项，再点击目标新封面项
                  'var otherSel=items.filter(function(x){return x!==target && /selected/.test(x.className||"");});' +
                  'otherSel.forEach(function(o){o.click();});' +
                  'target.click();return {selecting:true};' +
                ' }' +
                ' if(items.some(x=>x!==target&&/selected/.test(x.className||"")))return {waiting:true};' +
                ' if(nextB && isOk(nextB)){nextB.click();return {clicked:"next"};}' +
                ' return {waiting:true};' +
                '}' +
                'var okB=btns.find(function(b){return /^(确认|完成|确定)$/.test((b.innerText||"").replace(/\\s+/g,"").trim())&&isOk(b);});' +
                'if(okB){okB.click();return {clicked:"confirm",txt:(okB.innerText||"").trim()};}' +
                'return {waiting:true};' +
                '})(' + JSON.stringify(clickedNext) + ',' + JSON.stringify(beforeCovBg) + ',' + JSON.stringify(wantCoverName) + ',' + findWechatCover.toString() + ',' + JSON.stringify(clickedConfirm) + ')', 4000).catch(function () { return {}; });
              if (act && act.clicked === 'next') { clickedNext = true; await sleep(900); continue; }
              if (act && act.clicked === 'confirm') { clickedConfirm = true; await sleep(900); continue; }
              if (act && act.closed && clickedNext && act.covChanged && act.hasCov) {
                return { ok:true, detail:'封面：公众号封面区已显示新图', verify:async () => {
                  const current = await cdp.evaluate(page,'(function(){const p=document.querySelector(".js_cover_preview_new");return p&&p.offsetWidth&&p.offsetHeight&&p.style.backgroundImage;})()',3000);
                  return !!act.preview && current === act.preview;
                }};
              }
              if (act && act.closed && !clickedConfirm) break;
              await sleep(550);
            }
          }
        }
      }
      return { ok:false, reason:'未确认公众号封面更新，请核对封面预览并按原图手动选择' };
    } finally {
      if (wxTempPath) { try { fs.unlinkSync(wxTempPath); } catch (e) {} }
    }
  }

  // 5) 什么值得买的普通上传抽屉与 AI 抽屉共存，裁剪弹窗在打开前也可能已挂载。
  if (key === 'smzdm') {
    const selector = '.my-cover .image-url img';
    const file = '.upload-container .btn-item input[type=file]';
    const baseline = await readPreview(selector);
    if (!baseline) return {ok:false, reason:'无法核对原封面，请在编辑页手动选择'};
    await cdp.activate(page.id).catch(() => {});
    await sleep(180);

    function coverStep(stage, before, fileSelector) {
      if (performance.timeOrigin !== before.doc ||
          location.origin + location.pathname + location.hash !== before.path) return 'stop';
      const visible = el => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && !el.closest('[hidden],[inert],[aria-hidden=true]') &&
          el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
      };
      const shown = (root, sel) => [...root.querySelectorAll(sel)].filter(visible);
      const text = el => (el.innerText || '').replace(/\s+/g, '');
      const dialogs = shown(document,'.el-dialog.cover-crop-dialog');
      if (stage === 'preview') return dialogs.length ? 'wait' : 'done';
      if (stage === 'crop') {
        if (!dialogs.length) return 'wait';
        if (dialogs.length !== 1 || !text(dialogs[0]).includes('编辑封面图')) return 'stop';
        const buttons = shown(dialogs[0],'button.ok-btn').filter(b => text(b) === '确认');
        if (buttons.length !== 1) return buttons.length ? 'stop' : 'wait';
        const ok = buttons[0];
        if (ok.disabled || ok.matches(':disabled,[aria-disabled=true],.is-disabled,.disabled')) return 'wait';
        ok.click();
        return 'preview';
      }
      if (dialogs.length) return 'stop';
      if (stage === 'open') {
        const triggers = shown(document,'.my-cover .img-cover, .my-cover .img-upload-btn, .my-cover .thumb-cover')
          .filter((el,_,all)=>!all.some(parent=>parent!==el&&parent.contains(el)));
        if (triggers.length !== 1) return 'stop';
        triggers[0].scrollIntoView({block:'center'});
        triggers[0].click();
        return 'file';
      }
      const items = shown(document,'.upload-container .pics .pic-item');
      if (stage === 'file') {
        const inputs = document.querySelectorAll(fileSelector);
        if (inputs.length > 1 || items.length) return 'stop';
        if (!inputs.length || inputs[0].disabled || !visible(inputs[0].closest('.upload-container'))) return 'wait';
        return 'select';
      }
      if (!items.length) return 'wait';
      if (items.length !== 1) return 'stop';
      const actions = shown(items[0],'.upload-cover').filter(b => text(b) === '设为封面图');
      if (actions.length !== 1) return actions.length ? 'stop' : 'wait';
      actions[0].click();
      return 'crop';
    }

    let stage = 'open';
    for (let i = 0; i < 36; i++) {
      const args = JSON.stringify([stage, {doc:baseline.doc,path:baseline.path}, file]);
      const next = await cdp.evaluate(page, '(' + coverStep.toString() + ')(...' + args + ')', 4000).catch(() => null);
      // 点击后若通讯中断，不能确定点击是否已发生，停止而不重复。
      if (!next || next === 'stop') break;
      if (next === 'done') return confirmPreview(selector,baseline,'什么值得买');
      if (next === 'select') {
        const result = await cdp.setFileInputFiles(page, [file], [cov.filePath]).catch(() => null);
        if (!result?.ok || result.matched !== 1) break;
        stage = 'set';
      } else if (next !== 'wait') {
        stage = next;
      }
      await sleep(600);
    }
    return {ok:false, reason:'尚未确认什么值得买封面，请核对上传抽屉、裁剪弹窗和预览'};
  }

  // 6) 一点号：切到「单图」-> 往 .upload-img-container input[type="file"] 注入兼容 JPG -> 等新项追加到 .pre-img-item 末尾 -> 点击设为封面图并确认裁剪
  if (key === 'yidian') {
    const selector = '.cover-setter .cover-item img';
    const baseline = await readPreview(selector);
    if (!baseline) return {ok:false, reason:'无法核对原封面，请在编辑页手动选择'};
    const beforeCnt = await cdp.evaluate(page, '(async function(){' +
      'var single=Array.from(document.querySelectorAll(".cover-type span, .radio-container span, .radio-container label")).find(function(e){return (e.innerText||"").trim()==="单图";});' +
      'if(single){single.scrollIntoView({block:"center"});single.click();await new Promise(function(r){setTimeout(r,350);});}' +
      'return document.querySelectorAll(".cover-selector .pre-img-item").length;' +
      '})()', 6000).catch(function () { return null; });
    if (!Number.isInteger(beforeCnt)) return {ok:false,reason:'无法核对一点号候选封面'};
    const cf = await cdp.setFileInputFiles(page, ['.upload-img-container input[type="file"]'], [cov.filePath]);
    if (cf && cf.ok) {
      let clickedSet = false, clickedCrop = false;
      for (let step = 0; step < 22; step++) {
        await sleep(550);
        const st = await cdp.evaluate(page, '(function(prevN, didSet, didCrop){' +
          'var covItem=document.querySelector(".cover-setter .cover-item");' +
          'var hasCov=!!(covItem && ((covItem.style&&covItem.style.backgroundImage&&covItem.style.backgroundImage.indexOf("url(")>=0) || covItem.querySelector("img[src]")));' +
          'var okBtn=Array.from(document.querySelectorAll("[class*=crop] button, [class*=crop] .btn, [role=dialog]:has([class*=crop]) button")).find(function(b){var t=(b.innerText||"").replace(/\\s+/g,"").trim();var r=b.getBoundingClientRect();return r.width>24&&r.height>16&&!b.disabled&&/^(确定|确认|完成|保存|裁剪完成)$/.test(t);});' +
          'if(didSet && okBtn){if(didCrop)return {waiting:true};okBtn.click();return {clicked:"ok"};}' +
          'if(hasCov && didSet) return {done:true};' +
          'var items=Array.from(document.querySelectorAll(".cover-selector .pre-img-item"));' +
          'if(!didSet && items.length === prevN+1){' +
          ' var last=items[items.length-1];' +
          ' var setB=Array.from(last.querySelectorAll("*")).find(function(x){return (x.innerText||"").replace(/\\s+/g,"").trim()==="设为封面图";});' +
          ' if(!setB)return {waiting:true};setB.click();return {clicked:"set"};' +
          '}' +
          'return {waiting:true,n:items.length};' +
          '})(' + Number(beforeCnt || 0) + ',' + JSON.stringify(clickedSet) + ',' + JSON.stringify(clickedCrop) + ')', 4000).catch(function () { return {}; });
        if (st && st.clicked === 'set') { clickedSet = true; await sleep(500); continue; }
        if (st && st.clicked === 'ok') { clickedCrop = true; await sleep(600); continue; }
        if (st && st.done) return confirmPreview(selector,baseline,'一点号');
      }
      return {ok:false, reason:'尚未确认一点号封面，请核对裁剪弹窗和预览'};
    }
    return { ok: false, reason: '一点号封面已支持在底部封面区点击选择（当前未自动确认）' };
  }

  if (rule.coverInput && rule.coverInput.length) {
    const cf = await cdp.setFileInputFiles(page, rule.coverInput, [cov.filePath], { preferLast: true });
    if (cf && cf.ok) return { ok:false, reason:'已选择文件，请核对封面预览' };
  }
  return { ok: false, reason: '该平台未暴露直接上传控件（请在页面中点击选择封面）' };
}

// 只保留运行期间的标签绑定。重启、换稿或关页后不猜测同一平台的其他标签，也不落盘登录链接。
const draftTabs = new Map();
// matchPlatform 也识别本机模拟页。正式工作流只接受平台自己的页面。
function realPlatform(url) {
  const platform = PF.matchPlatform(url);
  return platform && new URL(url).hostname !== '127.0.0.1' ? platform : null;
}
function sameDraftPlatform(page, key) {
  return page && realPlatform(page.url)?.key === key;
}
async function findDraftTab(task) {
  const binding = draftTabs.get(task.id);
  if (!binding || binding.task !== task) return null;
  const pg = (await cdp.pages()).find(p => p.id === binding.id && sameDraftPlatform(p,task.platform));
  return pg || null;
}
// 标签可被用户拿来编辑另一篇。只在写入结束时记录页面指纹，不落盘平台网址、
// 令牌或额外正文。定位时再次比对，不能确定时只打开该平台的列表。
function identityHash(url, proof) {
  if (!url || !Array.isArray(proof)) return null;
  return crypto.createHash('sha256').update(JSON.stringify([url,proof])).digest('hex');
}
async function draftPageFingerprint(pg, task) {
  if (!sameDraftPlatform(pg,task.platform) || new URL(pg.url).protocol !== 'https:') return null;
  const article = PF.pBy(task.platform)?.kind === 'article';
  if (article && !task.title?.trim()) return null;
  const fields='('+PF.findEditors.toString()+')('+JSON.stringify(mergedRule(task.platform))+','+article+','+!!task.rich+',true)';
  const proof = await cdp.evaluate(pg,'('+PF.editorIdentity.toString()+')('+fields+',...'+JSON.stringify([article?task.title.trim():'',pg.url])+')',4000);
  return identityHash(pg.url,proof);
}
async function verifiedTaskTab(task) {
  const binding = draftTabs.get(task.id);
  if (binding?.fingerprint && binding.task === task) {
    const pg = await findDraftTab(task);
    if (pg && await draftPageFingerprint(pg,task).catch(()=>null) === binding.fingerprint &&
        (await findDraftTab(task))?.url === pg.url) return pg;
  }
  return null;
}
async function locatePlatformDraft(task) {
  const pg = await verifiedTaskTab(task);
  if (pg && await cdp.activate(pg.id) !== false) return {ok:true};
  if (task.delivery !== 'draft')
    throw invalid('未能核对原编辑页，可能已关闭、刷新或换稿。请在远程浏览器自行查找并核对稿件',409);
  if (!['draft_saved','draft_unknown','done'].includes(task.status))
    throw invalid('未能核对原标签页，请在平台草稿箱按标题查找',409);
  const pages = await cdp.pages();
  const listUrls = {
    zhihu:'https://www.zhihu.com/creator/manage/creation/draft?type=article',
    toutiao:'https://mp.toutiao.com/profile_v4/manage/draft',
    baijiahao:'https://baijiahao.baidu.com/builder/rc/content',
    xiaoheihe:'https://creator.xiaoheihe.cn/creator/drafts'
  };
  let list = listUrls[task.platform];
  if (task.platform === 'wechat') {
    const tokens = new Set(pages.filter(p=>!expiredWechatPage(p)).map(p=>wechatTabContext(p)?.token).filter(Boolean));
    if (tokens.size !== 1) throw invalid('请先确认公众号登录账号，再到草稿箱按标题查找',409);
    list='https://mp.weixin.qq.com/cgi-bin/appmsg?begin=0&count=10&type=77&action=list_card&token='+[...tokens][0]+'&lang=zh_CN';
  }
  if (!list || typeof list !== 'string') throw invalid('原标签页已关闭或已换稿，请在平台草稿箱按标题查找',409);
  const existing=pages.find(pg=>pg.url===list);
  if (existing ? await cdp.activate(existing.id) === false : !await cdp.openTab(list))
    throw invalid('未能打开平台草稿列表，请在平台内按标题查找',409);
  return {ok:true,draftList:true,management:task.platform==='baijiahao'};
}
function configuredDraft(key) { return store.settings.deliveryModes?.[key] === 'draft'; }
function manualOnly(t) { return t.delivery === 'draft' || configuredDraft(t.platform); }

// 什么值得买的新版投稿首页由站点创建草稿并打开新标签。只允许在这个首页
// 调用一次新建入口，不在编辑页查找“发布”文案，也不复用已有的草稿标签。
async function openSmzdmDraft() {
  const homeUrl = 'https://post.smzdm.com/tougao/';
  const before = await cdp.pages();
  const homes = before.filter(p => p.url === homeUrl);
  if (homes.length !== 1) throw new Error('请保留一个什么值得买投稿首页，未新建稿件');
  const home = homes[0];
  const previous = new Set(before.map(p => p.id));
  const route = url => (url || '').split(/[?#]/)[0].replace(/\/$/, '');
  const oldRoutes = new Set(before.map(p => route(p.url)));
  function create(homeUrl) {
    if (location.href !== homeUrl || document.readyState !== 'complete') return null;
    const visible = el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && !el.closest('[hidden],[aria-hidden=true],[inert]') &&
        el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
    };
    const entries = document.querySelectorAll('a.release-new');
    const entry = entries[0];
    if (entries.length !== 1 || !visible(entry) || entry.closest('form,[aria-disabled=true],[disabled],[onclick]') ||
        entry.parentElement?.closest('button,a,[role=button]') || entry.querySelector('button,a,[role=button],input,[onclick]') ||
        getComputedStyle(entry).pointerEvents === 'none') return null;
    const blockers = 'dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true],.el-dialog,.el-drawer,.ant-modal,' +
      'textarea,[contenteditable=true],input[placeholder*="标题"],#title,.ProseMirror,.ql-editor,#ueditor_0';
    if (Array.from(document.querySelectorAll(blockers)).some(visible)) return null;
    // 旧版提供普通编辑链接，只读取地址。
    if (/^https:\/\/post\.smzdm\.com\/edit\/(?:[\w-]+\/?)?(?:\?[^#]*)?$/.test(entry.href)) return {link:entry.href};
    if (!entry.matches('a.release-new.J_create_draft[data-editor-switch]') ||
        entry.getAttribute('href') !== 'javascript:;' || entry.innerText.trim() !== '发布新文章' ||
        entry.textContent.trim() !== '发布新文章') return null;
    entry.click();
    return {clicked:true};
  }
  const action = await cdp.evaluate(home, '(' + create.toString() + ')(' + JSON.stringify(homeUrl) + ')', 5000);
  if (!action?.clicked && !action?.link) throw new Error('未确认什么值得买投稿首页的新建入口，未写入');
  if (action.link && oldRoutes.has(route(action.link))) throw new Error('什么值得买入口指向已有稿件，未打开');
  const opened = action.link ? await cdp.openTab(action.link) : null;
  if (action.link && !opened) throw new Error('无法打开什么值得买空白编辑页');
  let target;
  return async () => {
    const pages = await cdp.pages();
    const fresh = pages.filter(p => !previous.has(p.id) && /^https:\/\/post\.smzdm\.com\/edit\//.test(p.url));
    const tab = fresh[0];
    if (!pages.some(p => p.id === home.id && p.url === homeUrl) || fresh.length > 1 ||
        (target && (tab?.id !== target.id || tab.url !== target.url)) ||
        (tab && (opened ? tab.id !== opened : tab.openerId && tab.openerId !== home.id)))
      throw new Error('什么值得买新建页不唯一或已切换，请核对平台草稿箱');
    if (!tab || (tab.url !== action.link && !/^https:\/\/post\.smzdm\.com\/edit\/[a-zA-Z0-9]+\/?$/.test(tab.url))) return null;
    if (oldRoutes.has(route(tab.url))) throw new Error('什么值得买新建页指向已有稿件，已停止写入');
    target = {id:tab.id,url:tab.url};
    return tab;
  };
}

async function selectDraftEditor(task, page, rule, allowOpen, onStep) {
  const key = task.platform;
  const guard = p => cdp.evaluate(p, require('./draft_guard').guardExpr(task,rule), 5000).catch(() => null);
  if (!sameDraftPlatform(page,key)) throw new Error('创作页与目标平台不符，未写入');
  const wx = key === 'wechat' ? wechatTabContext(page) : null;
  if (key === 'wechat' && !wx?.demo && !wx?.token)
    throw new Error('当前公众号页面没有后台登录会话，请在稿流远程浏览器确认已进入公众号后台首页。未写入稿件');
  const old = new URL(page.url);
  const newSmzdm = key === 'smzdm' && old.hostname !== '127.0.0.1';
  const initial = wx?.editor && !wx.demo ? await inspectWechatEditor(page,rule) : null;
  if (initial?.loginExpired) throw new Error(WX_EXPIRED);
  const ready = !newSmzdm && (!wx || wx.demo || initial?.ready);
  let state = ready ? await guard(page) : null;
  if (state?.empty) {
    // 已有标签也可能刚刚载入。先等自动恢复，再准备配图，实际写入前仍会复查。
    await sleep(750);
    state = await guard(page);
    if (state?.empty) return page;
  }
  if (allowOpen && old.protocol === 'https:') {
    // 仅允许进入新建页。绝不清空已有的编辑区、恢复上一稿或借用发布按钮。
    let url;
    if (key === 'wechat') {
      const ctx = wechatTabContext(page);
      if (ctx?.token) url = 'https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit_v2&action=edit&isNew=1&type=77&createType=0&token=' + ctx.token + '&lang=zh_CN';
    } else if (key === 'yidian') url = 'https://mp.yidianzixun.com/?r=' + Date.now() + '#/Writing/articleEditor';
    else if (key === 'xiaoheihe') url = 'https://creator.xiaoheihe.cn/creator/editor/draft/article';
    else if (['zhihu','toutiao','baijiahao','juejin','bilibili','csdn','sspai','sohu','cto51','qie'].includes(key)) url = PF.pBy(key).url;
    if (newSmzdm || (url && realPlatform(url)?.key === key)) {
      onStep('保留原页面，正在打开新的空白编辑页…');
      const newEditor = newSmzdm ? await openSmzdmDraft() : null;
      const id = newEditor ? null : await cdp.openTab(url);
      state = null;
      let redirected = false, browserSlow = false;
      const deadline = Date.now() + 30000;
      for (let n = 0; (id || newEditor) && n < (wx ? 50 : 25) && Date.now() < deadline; n++) {
        await sleep(500);
        const candidate = newEditor ? await newEditor() : (await cdp.pages()).find(p => p.id === id);
        if (!sameDraftPlatform(candidate,key)) continue;
        if (wx) {
          const current = wechatTabContext(candidate);
          if (!current?.token) { redirected = true; continue; }
          if (current.token !== wx.token) throw new Error('公众号登录会话已变化，请在目标账号后台重新打开图文编辑页。未写入稿件');
          redirected = false;
          if (!current.editor) continue;
          const check = await inspectWechatEditor(candidate,rule).catch(() => null);
          if (!check) { browserSlow = true; continue; }
          if (check.loginExpired) throw new Error(WX_EXPIRED);
          if (!check.ready) continue;
        }
        state = await guard(candidate);
        if (state?.empty) {
          // 等候应用恢复自动保存的旧稿，写入前还有第二次检查。
          await sleep(750);
          if (newEditor && !await newEditor()) break;
          state = await guard(candidate);
          if (state?.empty) return candidate;
          break;
        }
        if (state?.reason?.includes('已有内容')) break;
      }
      if (wx && !state) {
        if (redirected) throw new Error('公众号新建页未带有效登录会话，可能跳回了登录页。请在远程浏览器核对当前账号，未写入稿件');
        if (browserSlow) throw new Error('远程浏览器未及时响应，无法核对公众号编辑器。未写入稿件，稍后单独重试');
        throw new Error('公众号后台未出现可用的图文标题和正文框，请查看远程浏览器是否有弹窗或加载异常。未写入稿件');
      }
      if ((id || newEditor) && state?.reason?.includes('已有内容')) {
        throw new Error(PF.pBy(key).name + '新建页可能恢复了旧稿，或编辑器尚不可写。已保留原稿。请先在平台确认旧稿已保存，再打开空白编辑页，单独重试该站');
      }
    }
  }
  throw new Error((state?.reason || '未找到可确认的空白编辑页') + '。请在该平台新建空白稿件后重试');
}

// 微信的“已保存”提示可能先于编辑器重绘消失。仅在新建稿已分配编号时，
// 以新开的同会话草稿列表独立核对。不能只凭同名、旧页面或地址改变放行。
async function confirmWechatDraft(task, editor) {
  const ctx = wechatTabContext(editor);
  if (task.platform !== 'wechat' || !ctx?.editor || !ctx.token || !task.title?.trim()) return false;
  const url = new URL(editor.url);
  const id = url.searchParams.get('appmsgid');
  if (!/^\d+$/.test(id) || url.searchParams.has('isNew') || url.searchParams.get('type') !== '77') return false;
  const list = 'https://mp.weixin.qq.com/cgi-bin/appmsg?begin=0&count=10&type=77&action=list_card&token=' + ctx.token + '&lang=zh_CN';
  function matches(id, title, href) {
    if (location.href !== href || document.readyState !== 'complete') return false;
    const cards = [...document.querySelectorAll('.weui-desktop-card[data-appid]')]
      .filter(el => el.getAttribute('data-appid') === id && el.getBoundingClientRect().width > 0);
    if (cards.length !== 1) return false;
    const cover = cards[0].querySelector('.weui-desktop-publish__cover__title');
    // 微信列表把普通空格显示为不换行空格，逐个归一，不合并或删除标题中的空格。
    const normalized = value => value.trim().replace(/[\u00a0\u202f]/g, ' ');
    return !!cover?.getBoundingClientRect().width && normalized(cover.innerText) === normalized(title);
  }
  const expression = '(' + matches.toString() + ')(...' + JSON.stringify([id, task.title, list]) + ')';
  let targetId;
  try {
    const r = await cdp.browserCommand('Target.createTarget', {url:list,background:true});
    targetId = r?.targetId;
    if (!targetId) return false;
    for (let i=0; i<16; i++) {
      await sleep(600);
      const pg = (await cdp.pages()).find(p => p.id === targetId);
      if (!pg || pg.url !== list) continue;
      if (await cdp.evaluate(pg, expression, 3500)) return true;
    }
  } catch (_) { /* 无法查证时维持待核对，不重试写入 */ }
  finally {
    if (targetId) {
      try {
        const pg = (await cdp.pages()).find(p => p.id === targetId);
        if (pg?.url === list && await cdp.evaluate(pg, 'document.visibilityState==="hidden" && !document.querySelector("[contenteditable=true]")', 2500))
          await cdp.closeTab(targetId);
      } catch (_) {}
    }
  }
  return false;
}

// 知乎的时间和值得买的自动保存提示只能用于开始核对。必须在新标签里独立加载同一编号的稿件，
// 再次核对原页，才能替代缺失的保存回执。新标签只滚动和读取，不触发输入或保存。
async function confirmEditorDraft(task, page, rule, baseline, onStep, delivered=task, pictures) {
  if (task.delivery !== 'draft' || !task.title?.trim()) return null;
  const sm = task.platform === 'smzdm';
  const name = sm ? '什么值得买' : '知乎';
  if (sm ? !/^https:\/\/post\.smzdm\.com\/edit\/[a-zA-Z0-9]+\/?$/.test(page.url)
         : task.platform !== 'zhihu' || page.url !== 'https://zhuanlan.zhihu.com/write') return null;
  const editor = await findDraftTab(task);
  const href = editor?.url;
  if (editor?.id !== page.id || (sm ? page.url !== href : !/^https:\/\/zhuanlan\.zhihu\.com\/p\/\d+\/edit\/?$/.test(href))) return null;
  const failed = {ok:false,reason:'未能独立核对'+name+'草稿，请在草稿箱的「文章」列表检查标题、正文和配图，请勿重复推送'};
  const expected = (task.bodyHtml?.match(/<img\b/gi) || []).length;
  function inspect(href, expected, scroll, sm) {
    if (scroll && location.href === 'about:blank') return 'waiting';
    if (location.href !== href || navigator.onLine === false) return 'blocked';
    const shown = sel => [...document.querySelectorAll(sel)].filter(el =>
      !el.closest('[contenteditable=true],[hidden],[inert],[aria-hidden=true]') &&
      el.offsetWidth && el.offsetHeight && el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}));
    if (shown('[role=dialog],[role=alertdialog],[aria-modal=true],dialog[open],.Modal,.Captcha').length ||
        shown('[role=alert],.Notification,.Toast,.DraftStatusTip').some(el =>
          /失败|错误|异常|超时|离线|无法|重新登录|验证码|验证身份|安全验证|扫码|风险|本地/.test(el.innerText))) return 'blocked';
    const tips = shown(sm ? '.foot-main .status' : '.DraftStatusTip');
    const current = sm ? /^(?:草稿将自动保存|草稿已保存(?:\d{1,2}:\d{2})?)$/ : /^(?:刚刚|\d+分钟前)·草稿$/;
    if (tips.length !== 1 || !current.test(tips[0].innerText.replace(/\s/g,''))) return 'waiting';
    if (!scroll) return 'ready';
    const body = document.querySelector(sm ? '.ProseMirror' : '.public-DraftEditor-content');
    if (!body || !body.innerText.trim() || document.readyState === 'loading') return 'waiting';
    const images = [...body.querySelectorAll(sm ? '.image-view__body img' : 'img.Image')];
    if (images.length !== expected) return 'waiting';
    const cdn = sm ? /^https:\/\/(?:[\w-]+\.)*zdmimg\.com\//i :
      /^https:\/\/(?:(?:[\w-]+\.)*zhimg\.com|pic-private\.zhihu\.com)\//i;
    const pending = images.find(im => !im.complete || !im.naturalWidth ||
      !cdn.test(im.currentSrc || im.src));
    if (!pending) return 'ready';
    pending.scrollIntoView({block:'center',behavior:'instant'});
    return 'waiting';
  }
  const status = (pg,scroll) => cdp.evaluate(pg,
    '(' + inspect.toString() + ')(...' + JSON.stringify([href,expected,scroll,sm]) + ')', 3500);
  const source = await status(editor,false);
  if (source !== 'ready') return source === 'waiting' ? null : failed;
  const read = PF.readbackExpr(delivered,rule,{pictures});
  if (!(await cdp.evaluate(editor,read,6500))?.verified) return failed;
  onStep('正在独立打开'+name+'草稿，核对标题、正文和配图…');
  const existing = new Set((await cdp.pages()).map(p => p.id));
  let targetId, proof;
  try {
    const id = await cdp.openTab(href);
    if (!id || id === page.id || existing.has(id)) return failed;
    targetId = id;
    const deadline = Date.now() + 30000;
    for (let n=0; n<100 && Date.now()<deadline; n++) {
      await sleep(300);
      const pages = await cdp.pages();
      if (!pages.some(p => p.id === editor.id && p.url === href)) return failed;
      const pg = pages.find(p => p.id === id);
      if (!pg || !pg.url || pg.url === 'about:blank') continue;
      if (pg.url !== href) return failed;
      const state = await status(pg,true);
      if (state === 'blocked') return failed;
      if (state !== 'ready') continue;
      proof = await cdp.evaluate(pg,read,6500);
      if (proof?.verified !== true || await status(pg,true) !== 'ready') return failed;
      break;
    }
  } catch (_) { return failed; }
  finally {
    if (targetId) {
      try {
        const pages = await cdp.pages();
        if (pages.some(p => p.id === targetId && p.url === href)) await cdp.closeTab(targetId);
        if (pages.some(p => p.id === page.id && p.url === href)) await cdp.activate(page.id);
      } catch (_) {}
    }
  }
  if (!proof?.verified) return failed;
  const original = await findDraftTab(task);
  if (original?.id !== page.id || original.url !== href) return failed;
  const last = await cdp.evaluate(original,require('./drafts').draftExpr(task.platform,'check',baseline),4000);
  if (!['waiting','saved'].includes(last?.state) || await status(original,false) !== 'ready') return failed;
  const final = await cdp.evaluate(original,read,6500);
  if (final?.verified !== true) return failed;
  const layoutWarning = [...new Set([proof.layoutWarning,final.layoutWarning].filter(Boolean))].join('，');
  return {ok:true,layoutWarning,detail:'已独立回读'+name+'草稿并核对标题、正文和配图，请手动发布'};
}

// 小黑盒保存后跳到草稿箱，原编辑器被销毁。在独立列表中只点一次本次稿件的
// 标题，等待编辑器重新加载并核对正文和图片。原草稿箱保留供用户手动处理。
async function confirmHeyboxList(task, page, listing, check, onStep, rule, delivered = task) {
  const url = 'https://creator.xiaoheihe.cn/creator/drafts';
  if (task.platform !== 'xiaoheihe' || task.delivery !== 'draft' || !task.title?.trim() ||
      listing.id !== page.id || listing.url !== url || !check?.verified ||
      !/^https:\/\/creator\.xiaoheihe\.cn\/creator\/editor\/draft\/article\/[\w-]+\/?(?:\?[^#]*)?$/.test(page.url)) return null;
  const pending = {ok:false,reason:'已回到小黑盒草稿箱，未能唯一核对本次文章，请按标题检查，勿重复推送'};
  function inspect(url,title,open) {
    if (location.href !== url || navigator.onLine === false || document.readyState === 'loading') return false;
    const shown = el => el && el.offsetWidth && el.offsetHeight &&
      el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
    if ([...document.querySelectorAll('[role=alert],[role=dialog],[aria-modal=true],.el-message,.el-dialog,[contenteditable=true]')].some(shown)) return false;
    const rows = [...document.querySelectorAll('.creator-drafts__list article.creator-drafts__item .creator-drafts__item-main')];
    const value = (row,part) => {
      const el = row.querySelector('.creator-drafts__'+part);
      return shown(el) ? el.innerText.trim() : '';
    };
    const matches = rows.filter(r => shown(r) && value(r,'type')==='文章' && value(r,'content')===title);
    if (matches.length !== 1 || matches[0] !== rows[0] || !/^上次编辑\s*刚刚$/.test(value(matches[0],'meta'))) return false;
    if (open) {
      const label = matches[0].querySelector('.creator-drafts__content');
      const control = 'a,button,input,form,[role=button],[contenteditable=true],[onclick]';
      if (label.closest(control) || label.querySelector(control) || label.textContent.trim() !== title) return false;
      label.click();
    }
    return true;
  }
  function images(href, count) {
    if (location.href !== href || navigator.onLine === false || document.readyState === 'loading') return false;
    const body = document.querySelector('.article__edit-content--inner .ProseMirror');
    if (!body?.offsetWidth || !body.innerText.trim()) return false;
    const pics = [...body.querySelectorAll('img:not(.ProseMirror-separator)')];
    if (pics.length !== count) return false;
    const pending = pics.find(el => !el.complete || !el.naturalWidth ||
      !/^https:\/\/imgheybox\d*\.max-c\.com\//i.test(el.currentSrc || el.src));
    if (pending) pending.scrollIntoView({block:'center',behavior:'instant'});
    return !pending;
  }
  const read = async (pg, open=false) => pg?.url === url && await cdp.evaluate(pg,
    '('+inspect.toString()+')(...'+JSON.stringify([url,task.title.trim(),open])+')',3000) === true;
  const count = delivered.rich ? (delivered.bodyHtml?.match(/<img\b/gi)||[]).length : 0;
  const editor = /^https:\/\/creator\.xiaoheihe\.cn\/creator\/editor\/edit\/article\/\d+\/?$/;
  const unread = {ok:false,reason:'已在小黑盒草稿箱找到本次标题，但未能回读完整图文。若编辑页空白请勿保存或重推'};
  let id, clicked=false, href, verified=false;
  try {
    onStep('已返回小黑盒草稿箱，正在核对新存入的文章标题…');
    const existing = new Set((await cdp.pages()).map(p=>p.id));
    const opened = await cdp.openTab(url);
    if (!opened || existing.has(opened) || opened === listing.id) return pending;
    id = opened;
    const deadline = Date.now()+35000;
    for (let i=0;i<70 && Date.now()<deadline;i++) {
      await sleep(500);
      const original = await findDraftTab(task);
      if (original?.id !== listing.id || original.url !== url) break;
      const copy = (await cdp.pages()).find(p=>p.id === id);
      if (!copy || copy.url === 'about:blank') continue;
      if (!clicked) {
        if (copy.url !== url) break;
        if (await read(original) && await read(copy,true)) {
          clicked = true;
          onStep('正在重新打开小黑盒草稿，核对标题、正文和配图…');
        }
        continue;
      }
      if (!href && copy.url === url) continue;
      if (!editor.test(copy.url) || (href && href !== copy.url)) break;
      href = copy.url;
      const ready = '('+images.toString()+')(...'+JSON.stringify([href,count])+')';
      if (!await cdp.evaluate(copy,ready,3500)) continue;
      const proof = await cdp.evaluate(copy,PF.readbackExpr(delivered,rule,{pictures:check.pictures}),7000);
      if (!proof?.verified || !await cdp.evaluate(copy,ready,3500)) continue;
      const last = await findDraftTab(task);
      if (last?.id !== listing.id || last.url !== url) break;
      verified = true;
      const layoutWarning = [...new Set([check.layoutWarning,proof.layoutWarning].filter(Boolean).flatMap(v=>v.split('，')))].join('，');
      return {ok:true,layoutWarning,detail:'已重新打开小黑盒草稿，核对文章标题、正文和 '+count+' 张配图，请手动发布'};
    }
  } catch (_) { return clicked ? unread : pending; }
  finally {
    if (id) {
      try {
        const pages = await cdp.pages();
        if (pages.some(p=>p.id===id && (p.url===url || (verified && p.url===href)))) await cdp.closeTab(id);
        if (pages.some(p=>p.id===listing.id && p.url===url)) await cdp.activate(listing.id);
      } catch (_) {}
    }
  }
  return clicked ? unread : pending;
}

// 百家号页脚只确认编辑缓存。没有明确入箱回执时，必须在作品管理的草稿列表
// 确认唯一标题，再独立加载本次分配的文章编号，不能拿原编辑页替代平台草稿。
async function confirmBaijiahaoDraft(task,page,rule,baseline,onStep,delivered,read,pictures) {
  const list = 'https://baijiahao.baidu.com/builder/rc/content';
  // 作品管理先补全默认分页，切到草稿后再写入固定筛选条件。仅接受这三种完整地址。
  const pagination = list+'?currentPage=1&pageSize=10&search=&type=&collection=';
  const routes = [list,pagination+'&startDate=&endDate=',pagination+'draft&startDate=&endDate=&clearBeforeFetch=false'];
  const source = await findDraftTab(task);
  const href = source?.url;
  const failed = {ok:false,reason:'百家号未能确认入箱，请到作品管理的「草稿」核对标题和正文，请勿重复推送'};
  if (source?.id !== page.id || page.url !== 'https://baijiahao.baidu.com/builder/rc/edit?type=news' ||
      !/^https:\/\/baijiahao\.baidu\.com\/builder\/rc\/edit\?(?:type=news&article_id=\d+|article_id=\d+&type=news)$/.test(href)) return failed;
  // 所有操作仅限本次新增的独立标签。只允许切换一次非按钮的「草稿」选项卡。
  const articleId = href.match(/article_id=(\d+)/)[1];
  const expectedImages = delivered.rich ? (delivered.bodyHtml?.match(/<img\b/gi) || []).length : 0;
  function inspect(url,title,select,editor,allowed,origin,stage,articleId,expectedImages) {
    if (location.href === 'about:blank') return origin ? 'blocked' : 'opening';
    if (navigator.onLine === false || (origin && performance.timeOrigin !== origin)) return 'blocked';
    // CDP 标签与页面的地址可能暂时不同，先等两者对齐，绝不在这个窗口内点击。
    if (location.href !== url) return allowed.includes(location.href) ? 'aligning' : 'blocked';
    const shown = el => el.offsetWidth && el.offsetHeight && !el.closest('[hidden],[aria-hidden=true],[inert]') &&
      el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
    if (document.readyState !== 'complete') return 'waiting';
    // 作品管理的带货收益提示与本次图文无关。只排除已识别的静态通知，不点击通知。
    const blocked = [...document.querySelectorAll('dialog[open],[role=dialog],[role=alert],[role=alertdialog],.cheetah-modal,[aria-modal=true]')]
      .some(el=>shown(el) && !(!editor && el.matches?.('.cheetah-alert-info[role=alert]:not([aria-modal=true])') &&
        /^您的带货内容中存在下架商品，将影响收益，点此快速查看并处理相关内容[~～]查看$/.test(el.innerText.replace(/\s/g,''))));
    if (blocked) return 'blocked';
    if (editor) {
      const titles = [...document.querySelectorAll('.input-box [contenteditable=true],[class*=FeEditorApp][contenteditable=true],input[placeholder*="标题"],textarea[placeholder*="标题"]')].filter(shown);
      if (!titles.some(el => (el.value ?? el.innerText ?? '').trim()===title)) return 'waiting';
      const frame = document.getElementById('ueditor_0');
      const root = frame?.contentDocument?.body || frame;
      if (!root || !shown(root) || (!root.innerText?.trim() && !root.querySelector('img'))) return 'waiting';
      const images = [...root.querySelectorAll('img:not(.ProseMirror-separator)')];
      const pending = images.find(img => !img.complete || !img.naturalWidth || !img.naturalHeight);
      if (!pending) return images.length < expectedImages ? 'waiting' : 'ready';
      pending.scrollIntoView({block:'center',behavior:'instant'});
      return 'waiting';
    }
    const tabs = [...document.querySelectorAll('.cheetah-tabs-tab-btn[role=tab]')].filter(el => shown(el) && el.innerText.trim() === '草稿');
    if (tabs.length !== 1) return tabs.length ? 'blocked' : 'waiting';
    const tab = tabs[0];
    const action = 'a,button,form,input,textarea,[contenteditable=true],[role=button],[onclick],[href],[data-action]';
    if (!tab.matches('div,span') || tab.closest(action) || tab.querySelector(action) ||
        tab.textContent.trim() !== '草稿' || tab.closest('[aria-disabled=true],[aria-busy=true]')) return 'blocked';
    if (tab.getAttribute('aria-selected') !== 'true') {
      if (!select || stage===2 || tab.getAttribute('aria-selected') !== 'false') return 'waiting';
      tab.click();
      return 'selected';
    }
    const group = tab.closest('[role=tablist],.cheetah-tabs-nav-list') || document;
    const active = [...group.querySelectorAll('.cheetah-tabs-tab-btn[role=tab]')].filter(el =>
      shown(el) && el.getAttribute('aria-selected') === 'true');
    if (active.length !== 1 || active[0] !== tab) return 'blocked';
    if (stage===1) return 'waiting'; // 不是草稿过滤条件，不能凭列表里同名的已发布文章确认。
    const panelId = tab.getAttribute('aria-controls');
    if (stage===2 && !/^rc-tabs-\d+-panel-draft$/.test(panelId)) return 'blocked';
    const scope = panelId ? document.getElementById(panelId) : document.body;
    if (scope && !scope.offsetHeight && stage===2) {
      // 目前百家号把真实列表放在空标签面板外。只查指定作品列表，不访问预览链接。
      const lists = [...document.querySelectorAll('.client_pages_content_v2 > .client_pages_content_v2_components_articleList')].filter(shown);
      if (lists.length !== 1) return lists.length ? 'blocked' : 'waiting';
      const list = lists[0];
      if (list.closest('[aria-busy=true]') || list.querySelector('[aria-busy=true]')) return 'waiting';
      const links = [...list.querySelectorAll(':scope > .client_pages_content_v2_components_articleItem > .article-info .title > a.cheetah-public')];
      const matches = links.filter(el => shown(el) && el.innerText.trim()===title);
      if (matches.length !== 1) return matches.length ? 'blocked' : 'waiting';
      const target = matches[0].getAttribute('href');
      if (!target) return 'waiting';
      return target==='http://baijiahao.baidu.com/builder/preview/s?id='+articleId ||
        target==='https://baijiahao.baidu.com/builder/preview/s?id='+articleId ? 'ready' : 'blocked';
    }
    if (!scope || !shown(scope) || scope.querySelector('[aria-busy=true]')) return 'waiting';
    const labels = [...scope.querySelectorAll('a,span,div,h1,h2,h3,p,li,em')].filter(el => shown(el) &&
      !el.closest('textarea,[contenteditable=true],[role=tab]') && el.innerText.trim() === title);
    const unique = labels.filter(el => !labels.some(child => child !== el && el.contains(child)));
    return unique.length === 1 ? 'ready' : unique.length ? 'blocked' : 'waiting';
  }
  const opened = [];
  let verified = false;
  async function inspectTab(item) {
    const pages = await cdp.pages();
    if (!pages.some(p=>p.id===page.id && p.url===href)) return 'blocked';
    const pg = pages.find(p=>p.id===item.id);
    if (!pg || !pg.url || pg.url==='about:blank') return item.origin ? 'blocked' : 'opening';
    const stage = item.routes.indexOf(pg.url);
    if (stage<item.stage || (item.locked && pg.url!==item.url)) return 'blocked';
    const allowed = item.locked ? [] : item.routes.slice(item.stage);
    const args = [pg.url,task.title.trim(),!item.selected,item.editor,allowed,item.origin,stage,articleId,expectedImages];
    const report = await cdp.evaluate(pg,'({state:('+inspect.toString()+')(...'+JSON.stringify(args)+'),origin:performance.timeOrigin})',3500);
    if (report?.state==='opening') return 'opening';
    if (report?.state==='blocked') return 'blocked';
    if (!report || !Number.isFinite(report.origin) || report.origin<=0) return 'blocked';
    item.origin = report.origin;
    if (report.state!=='aligning') {
      item.page=pg;
      item.url=pg.url;
      item.stage=stage;
    }
    if (report.state==='selected' || report.state==='ready') item.selected=true;
    return report.state;
  }
  async function review(url, editor) {
    const before = new Set((await cdp.pages()).map(p => p.id));
    const id = await cdp.openTab(url);
    if (!id || before.has(id)) return null;
    const item = {id,url,editor,routes:editor?[href]:routes,stage:0};
    opened.push(item);
    let stable;
    const until = Date.now()+30000;
    for (let n=0;n<60 && Date.now()<until;n++) {
      await sleep(500);
      const status = await inspectTab(item);
      if (status==='blocked') return null;
      if (status==='ready' && stable===item.url) {
        item.locked=true;
        return item;
      }
      stable=status==='ready'?item.url:null;
    }
    return null;
  }
  try {
    onStep('正在百家号作品管理的草稿列表核对本次标题和编号…');
    const listing = await review(list,false);
    if (!listing) return failed;
    const copy = await review(href,true);
    if (!copy) return failed;
    const proof = await cdp.evaluate(copy.page, PF.readbackExpr(delivered,rule,{pictures,href}),10000);
    if (!proof?.verified || await inspectTab(copy)!=='ready' || await inspectTab(listing)!=='ready') return failed;
    const current = await findDraftTab(task);
    if (current?.id!==page.id || current.url!==href) return failed;
    const status = await cdp.evaluate(current,require('./drafts').draftExpr('baijiahao','check',baseline),4000);
    if (!status?.clicked || !['waiting','saved'].includes(status.state)) return failed;
    const final = await cdp.evaluate(current,read,10000);
    if (!final?.verified) return failed;
    verified = true;
    return {ok:true,layoutWarning:[...new Set([proof.layoutWarning,final.layoutWarning].filter(Boolean))].join('，'),
      detail:'已在百家号作品管理核对草稿，并独立回读同编号文章的标题和正文，请手动发布'};
  } catch (_) { return failed; }
  finally {
    for (const {id,url,editor} of opened) {
      try {
        if ((verified || !editor) && (await cdp.pages()).some(pg=>pg.id===id && pg.url===url)) await cdp.closeTab(id);
      } catch (_) {}
    }
    try {
      if ((await cdp.pages()).some(pg=>pg.id===page.id && pg.url===href)) await cdp.activate(page.id);
    } catch (_) {}
  }
}

async function savePlatformDraft(task, page, rule, baseline, onStep, delivered = task, wxOriginals) {
  const { draftExpr } = require('./drafts');
  const current = async () => {
    const target = await findDraftTab(task);
    if (!target || target.id !== page.id) throw new Error('原编辑页已关闭或切换平台，请手动核对草稿箱');
    return target;
  };
  onStep('核对本次稿件与平台保存状态…');
  const read = PF.readbackExpr(delivered,rule,{href:page.url,id:baseline.id,capturePictures:true});
  const check = await cdp.evaluate(await current(), read, 12000);
  if (check?.verified !== true) return {ok:false,reason:(check?.reason || '正文或标题回读异常') + '。请在原页面核对后手动保存'};
  // 点击与查询严格分离。未收到回执时只读查询，不能重复点击。
  let result = await cdp.evaluate(await current(),draftExpr(task.platform,'save',baseline),6500);
  // 只有明确尚未点击的编辑缓存忙碌状态才能继续。保留同一个页面会话，不重置已点击标志。
  if (task.platform === 'baijiahao' && result?.awaitingIdle && result.clicked === false) {
    onStep('等待百家号编辑缓存保存完成，再存入作品管理…');
    for (let i=0; i<24; i++) {
      await sleep(500);
      result = await cdp.evaluate(await current(),draftExpr(task.platform,'check',baseline),4000);
      if (result?.state !== 'waiting' || result.clicked !== false) break;
      if (result.awaitingIdle) continue;
      const fresh = await cdp.evaluate(await current(),read,12000);
      if (!fresh?.verified) return {ok:false,reason:'百家号等待期间稿件已变化，未点击存草稿'};
      result = await cdp.evaluate(await current(),draftExpr(task.platform,'save',baseline),6500);
      if (!result?.awaitingIdle || result.clicked !== false) break;
    }
  }
  // 仅限同一文档明确返回“没有点击、控件未就绪”。probe 只读，超时或无法
  // 唯一确认控件时不发送第二个动作，控件出现后也必须重新核对整篇稿件。
  if (result?.state === 'waiting' && result.clicked === false && result.awaitingControl === true) {
    onStep('等待存草稿按钮可用…');
    const deadline = Date.now() + 6000;
    for (let i=0; i<12 && Date.now()<deadline; i++) {
      await sleep(400);
      if (Date.now() >= deadline) break;
      result = await cdp.evaluate(await current(),draftExpr(task.platform,'probe',baseline),4000);
      if (result?.state !== 'waiting' || result.clicked !== false) break;
      if (result.awaitingControl === true || (task.platform === 'baijiahao' && result.awaitingIdle === true)) continue;
      if (result.controlReady !== true || Date.now() >= deadline) break;
      const fresh = await cdp.evaluate(await current(),read,6000);
      if (fresh?.verified !== true) return {ok:false,reason:'等待存稿期间标题或正文已变化，未点击存草稿'};
      const target = await current();
      if (Date.now() >= deadline) break;
      result = await cdp.evaluate(target,draftExpr(task.platform,'save',baseline),6500);
      break;
    }
  }
  if (result?.state === 'waiting') onStep(result.clicked ? '已点存草稿，正在等待保存回执…' : '正在等待平台自动保存…');
  // 知乎写入后往往先分配文章地址，封面和自动保存会晚于正文。延长只读观察，不再次点击。
  const zhihu = task.platform === 'zhihu';
  for (let n=0; n<(zhihu ? 32 : 20) && result?.state==='waiting'; n++) {
    await sleep(zhihu && n >= 10 ? 1100 : 550);
    const target = await current();
    if (task.platform === 'xiaoheihe' && result.clicked && target.url !== page.url) {
      const listed = await confirmHeyboxList(task,page,target,check,onStep,rule,delivered);
      if (listed) return listed;
    }
    result = await cdp.evaluate(target,draftExpr(task.platform,'check',baseline),4000);
    if (result?.state === 'waiting' && ((zhihu && n % 4 === 3) || (task.platform==='smzdm' && n===15))) {
      const cloud = await confirmEditorDraft(task,page,rule,baseline,onStep,delivered,check.pictures);
      if (cloud) return cloud;
    }
  }
  if (task.platform === 'baijiahao' && result?.state === 'waiting' && result.clicked) {
    return confirmBaijiahaoDraft(task,page,rule,baseline,onStep,delivered,read,check.pictures);
  }
  if (task.platform === 'wechat' && result?.state === 'waiting' && result.clicked && result.wechatCreated) {
    onStep('正在微信草稿箱核对本次草稿编号和标题…');
    const editor = await current();
    const listed = await confirmWechatDraft(task, editor);
    const original = await current();
    if (original.url !== editor.url) return {ok:false,reason:'公众号编辑页已变化，请核对微信草稿箱'};
    result = await cdp.evaluate(original,draftExpr(task.platform,'check',baseline),4000);
    if (listed && result?.state === 'waiting' && result.wechatCreated && result.clicked) {
      result = {state:'saved',reason:'已在微信草稿箱核对本次草稿编号和标题，请手动发布'};
    }
  }
  // 知乎可能在仅有正文的首次保存后立即返回成功，标题必须从云端另页读回。
  if (zhihu && page.url==='https://zhuanlan.zhihu.com/write' && result?.state==='saved') {
    const cloud=await confirmEditorDraft(task,page,rule,baseline,onStep,delivered,check.pictures);
    return cloud || {ok:false,reason:'知乎提示已保存，但未核实云端标题与正文，请重开草稿查看'};
  }
  if (result?.state === 'saved') {
    const compare = task.platform === 'wechat' && task.delivery === 'draft' && wxOriginals?.length;
    const finalRead = compare ? PF.readbackExpr(delivered,rule,{href:page.url,id:baseline.id,wechatImages:true}) : read;
    const editor = await current();
    const final = await cdp.evaluate(editor, finalRead, 12000);
    if (final?.verified !== true) return {ok:false,reason:'平台返回保存提示，但最终稿件未能核对。请到草稿箱检查标题和正文'};
    const detail = result.reason || '平台已确认存稿，请手动发布';
    if (compare) {
      onStep('已存草稿，正在逐张核对微信配图内容和顺序…');
      const matched = await WXImages.verifyWechatImages(cdp,editor,wxOriginals,final.wechatImages,resolveImgSourceBuffer);
      // 检查缓存期间可能换页、换图或发生手改。复读只检查，不再触发保存。
      const latest = await current();
      const after = await cdp.evaluate(latest,finalRead,12000);
      if (latest.url !== editor.url || !after?.verified)
        return {ok:false,reason:'草稿保存后页面或内容已变化，请在微信草稿箱核对'};
      const same = matched && JSON.stringify(final.wechatImages) === JSON.stringify(after.wechatImages);
      const layoutWarning = [...new Set([final.layoutWarning, after.layoutWarning].filter(Boolean))].join('，');
      const imageWarning = same ? '' : '未能确认微信配图内容和顺序，请在草稿箱核对';
      return {ok:true,layoutWarning,imageWarning,detail:same ? detail + '；微信配图内容及顺序已核对' : detail};
    }
    return {ok:true,layoutWarning:final.layoutWarning,detail};
  }
  if (zhihu && result?.state === 'waiting') {
    const target = await current();
    const url = new URL(target.url);
    const assigned = url.origin === 'https://zhuanlan.zhihu.com' && /^\/p\/\d+\/edit\/?$/.test(url.pathname);
    const info = assigned ? '知乎已分配文章编辑地址' : '知乎标题和正文已写入';
    return {ok:false,reason:info+'，尚未确认自动保存。请到知乎草稿箱的「文章」列表按标题核对，请勿重复推送'};
  }
  return {ok:false,reason:result?.state==='waiting' || !result?.reason
    ? '平台未返回本次保存成功的提示，请查看草稿箱，必要时手动保存' : result.reason};
}

async function fillOne(task, opts) {
  opts = opts || {};
  const protectExisting = !!opts.protectExisting;
  if (task.markdown && /!\[[^\]\n]*\]\(\s*<?\/api\/(?:media|cover)\//i.test(task.body || '')) {
    return { ok:false, reason:'Markdown 配图使用本地路径，平台无法访问。请先替换为平台可访问的图片链接，未写入编辑器' };
  }
  const onStep = typeof opts.onStep === 'function' ? opts.onStep : function () {};
  const allowAutoOpen = !protectExisting && (opts.autoOpen !== undefined ? !!opts.autoOpen : store.settings.autoOpenOnPush !== false);
  let page = await pageFor(task.platform, true, task.delivery === 'draft' || protectExisting);
  if (!page && task.platform === 'wechat' && accounts.wechat?.loginExpired)
    return { ok:false, reason:WX_EXPIRED };
  let autoOpenedNote = '';
  if (!page && allowAutoOpen) {
    const op = await ensurePlatformTabOpen(task.platform, onStep);
    page = op.page;
    if (op.needsLogin) return { ok: false, reason: '已自动打开页面，但尚未登录，请先在远程浏览器扫码登录' };
    if (op.autoOpened && page) autoOpenedNote = '已自动打开创作页';
  }
  if (!page) return { ok: false, reason: protectExisting ? '补填时未找到创作页，请打开空白编辑页后手动重试' : '该平台创作页还没在浏览端打开' };

  if (!sameDraftPlatform(page,task.platform)) return {ok:false,reason:'未找到正式平台编辑页，未写入'};
  const rule = mergedRule(task.platform);
  const drafting = task.delivery === 'draft';
  let pendingDocument;
  if (drafting || protectExisting) {
    onStep('检查空白编辑页，保护已有稿件…');
    page = await selectDraftEditor(task,page,rule,allowAutoOpen,onStep);
    // 上传配图期间，即使原址刷新也必须重新预检，不能沿用旧的空白检查。
    pendingDocument = await cdp.evaluate(page, 'performance.timeOrigin', 3000);
    if (!Number.isFinite(pendingDocument) || pendingDocument <= 0)
      return {ok:false,reason:'无法确认编辑页面，未写入'};
    // 后台标签的编辑器和图片可能不渲染，平台也可能只保存标题。
    if (drafting && page.url.startsWith('https:') && await cdp.activate(page.id) === false)
      return {ok:false,reason:'无法激活本次草稿页，未写入'};
  } else if (task.platform === 'wechat') {
    onStep('正在进入微信公众号图文编辑页…');
    try { page = await ensureWechatEditorPage(page, rule); }
    catch (e) { return { ok: false, reason: '微信推送失败：' + e.message }; }
  } else if (task.platform === 'smzdm') {
    onStep('正在进入什么值得买文章编辑页…');
    try { page = await ensureSmzdmEditorPage(page); } catch (e) {}
  } else if (task.platform === 'xiaoheihe') {
    onStep('正在进入小黑盒文章编辑页…');
    try { page = await ensureXiaoheiheEditorPage(page); } catch (e) {}
  } else if (task.platform === 'yidian') {
    onStep('正在进入一点号文章编辑页…');
    try { page = await ensureYidianEditorPage(page); } catch (e) {}
  } else if (task.platform === 'zhihu') {
    onStep('正在准备知乎专栏编辑器…');
    try { page = await ensureZhihuReadyForTask(page, task); }
    catch (e) { return { ok:false, reason:'知乎编辑页准备失败：' + e.message }; }
  }

  if (!sameDraftPlatform(page,task.platform)) return {ok:false,reason:'创作页与目标平台不符，未写入'};
  const extraDetail = [];
  if (autoOpenedNote) extraDetail.push(autoOpenedNote);
  let fillTask = task, wxOriginals;
  if (task.rich && task.bodyHtml) {
    // 用户粘贴的 HTML 也可能带单引号和空格，统一成后续配图处理使用的 src="…"。
    // 旧版页面和历史任务可能仍带有微信会拦截的渐变高亮。只改本次送入编辑器的副本。
    const html = task.platform === 'wechat' ? FMT.wechatSafeHtml(task.bodyHtml) : task.bodyHtml;
    if (html !== task.bodyHtml) extraDetail.push('公众号文字渐变已调整为纯色背景');
    const normalized = html.replace(/<img\b[^>]*>/gi, tag =>
      tag.replace(/\ssrc\s*=\s*(["'])(.*?)\1/i, (_, q, value) => ' src="' + value.replace(/"/g, '&quot;') + '"'));
    if (normalized !== task.bodyHtml) fillTask = { ...task, bodyHtml:normalized };
  }
  let firstCover = false;
  if (drafting && task.platform === 'xiaoheihe' && task.coverFile && fillTask.rich && fillTask.bodyHtml && !rules.xiaoheihe?.coverInput) {
    const cov = IMP.resolveCoverFile(DATA,task.coverFile);
    if (!cov) return {ok:false,reason:'小黑盒首图封面文件缺失，未写入'};
    const url = '/api/cover/' + encodeURIComponent(task.coverFile);
    // 旧稿封面可能引用媒体库。若首图已是同一文件，不重复插入。
    const first = /<pre\b|<img\b[^>]*\ssrc="([^"]+)"/i.exec(fillTask.bodyHtml)?.[1];
    const sameMedia = first === '/api/media/' + task.coverFile && IMP.resolveMediaFile(DATA,task.coverFile)?.filePath === cov.filePath;
    if (first !== url && !sameMedia) {
      const cover = '<section style="margin:0 0 16px"><img src="' + url + '" style="display:block;width:100%;height:auto"></section>';
      fillTask = {...fillTask,bodyHtml:cover + fillTask.bodyHtml};
    }
    firstCover = true;
    extraDetail.push('小黑盒使用正文首图作为封面，未设置独立封面');
  }
  // 仅批量存稿准备配图时允许跳过。已发出的请求等它们结束，绝不提前释放编辑锁。
  const control=opts.skipControl;
  const skip=()=>!!control?.skipRequested;
  if (control) control.canSkip=true;
  if (fillTask.rich && fillTask.bodyHtml && /src="https?:\/\//i.test(fillTask.bodyHtml)) {
    onStep('正在本地化正文外链配图…');
    try {
      const locHtml = await localizeHtmlExternalImages(fillTask.bodyHtml,onStep,opts.mediaCache,skip);
      if (locHtml !== fillTask.bodyHtml) fillTask = Object.assign({}, fillTask, { bodyHtml: locHtml });
    } catch (e) {}
  }
  if (skip()) return {ok:false};
  if (task.platform === 'zhihu' && fillTask.rich && fillTask.bodyHtml && /src="(data:image\/|\/api\/(?:media|cover)\/)/i.test(fillTask.bodyHtml)) {
    try {
      const zhRes = await prepareZhihuHtml(page, fillTask.bodyHtml, onStep, skip);
      fillTask = Object.assign({}, fillTask, { bodyHtml: zhRes.html });
      if (zhRes.uploaded !== zhRes.total) throw new Error(zhRes.errors[0] || '部分图片未成功上传');
      if (zhRes.total) extraDetail.push('知乎配图：已上传 ' + zhRes.uploaded + '/' + zhRes.total + ' 张');
    } catch (ze) {
      return { ok:false, reason:'知乎配图准备失败：' + ze.message + '。未写入编辑器' };
    }
  } else if (task.platform === 'wechat' && fillTask.rich && fillTask.bodyHtml && /src="(data:image\/|\/api\/(?:media|cover)\/)/i.test(fillTask.bodyHtml)) {
    try {
      const wxRes = await prepareWechatHtml(page, fillTask.bodyHtml, onStep, skip);
      if (skip()) return {ok:false};
      fillTask = Object.assign({}, fillTask, { bodyHtml: wxRes.html });
      wxOriginals = wxRes.ordered;
      if (wxRes.total && !wxRes.uploaded) {
        return { ok: false, reason: '微信配图上传失败（0/' + wxRes.total + '）：' + (wxRes.errors[0] || '请检查登录状态') + '。未写入编辑器，请刷新公众号页面后手动重试' };
      }
      if (wxRes.total) extraDetail.push('微信配图：已上传官方图床 ' + wxRes.uploaded + '/' + wxRes.total + ' 张' + (wxRes.errors.length ? ('（部分改用粘贴，' + wxRes.errors[0] + '）') : ''));
      // 若有少量未上传成功的本地图，依然通过安全分片注入页内内存池兜底，绝不塞进超大单帧
      if (/src="\/api\/(?:media|cover)\//i.test(fillTask.bodyHtml)) {
        const staged = await stageLocalMediaInPage(page, fillTask.bodyHtml, onStep, skip);
        if (staged.staged !== staged.total) throw new Error('本地图片缺失或传输中断，请检查素材库');
      }
    } catch (we) {
      return { ok: false, reason: '微信配图准备失败：' + we.message + '。未写入编辑器' };
    }
  } else if (task.platform === 'yidian' && fillTask.rich && fillTask.bodyHtml && /src="(data:image\/|\/api\/(?:media|cover)\/)/i.test(fillTask.bodyHtml)) {
    try {
      const ydRes = await prepareYidianHtml(page, fillTask.bodyHtml, onStep, skip);
      fillTask = Object.assign({}, fillTask, { bodyHtml: ydRes.html });
      if (ydRes.uploaded !== ydRes.total) throw new Error(ydRes.errors[0] || '部分图片未成功上传');
      if (ydRes.total) extraDetail.push('一点号配图：已上传 ' + ydRes.uploaded + '/' + ydRes.total + ' 张');
    } catch (ye) {
      return { ok:false, reason:'一点号配图准备失败：' + ye.message + '。未写入编辑器' };
    }
  } else if (fillTask.rich && fillTask.bodyHtml && /src="\/api\/(?:media|cover)\//i.test(fillTask.bodyHtml)) {
    let stg;
    try {
      stg = await stageLocalMediaInPage(page, fillTask.bodyHtml, onStep, skip);
      if (stg.staged !== stg.total) throw new Error('本地图片缺失或传输中断，请检查素材库');
    } catch (e) { return { ok:false, reason:'配图准备失败：' + e.message + '。未写入编辑器' }; }
    if (stg.staged > 0) {
      extraDetail.push('正文配图：已分片传入 ' + stg.staged + '/' + stg.total + ' 张（随富文本粘贴由平台自动转存）');
    }
  }
  if (control) control.canSkip=false;
  if (skip()) return {ok:false};
  const visualDraft = drafting && task.rich && ['toutiao','baijiahao','xiaoheihe'].includes(task.platform);
  if (visualDraft && /<pre\b/i.test(fillTask.bodyHtml)) {
    onStep('正在生成高清代码图，图片中的代码无法直接复制…');
    const cards = await cdp.evaluate(page,PF.codeCardsExpr(fillTask.bodyHtml,crypto.randomUUID()),15000).catch(()=>null);
    if (!cards?.count || !cards.html || /<pre\b/i.test(cards.html))
      return {ok:false,reason:(cards?.error || '无法完整生成代码图') + '，未写入'};
    fillTask = {...fillTask,bodyHtml:cards.html,verifyCards:true};
    extraDetail.push(cards.blocks + ' 个代码块转为 ' + cards.count + ' 张高清图，代码无法直接复制');
  }
  let session, blankCoverDoc;
  try {
    if (drafting && page.url.startsWith('https:') && await cdp.activate(page.id) === false)
      return {ok:false,reason:'上传后未能切回本次草稿页，未写入'};
    if (task.platform === 'wechat') {
      const ready = await inspectWechatEditor(page, rule);
      if (ready?.loginExpired) return { ok:false, reason:WX_EXPIRED };
      if (!ready || !ready.ready) return { ok: false, reason: '微信推送失败：编辑页已变更，未写入内容，请重新打开编辑页' };
    }
    const fields = await cdp.evaluate(page, PF.editorCheckExpr(fillTask, rule), 6000);
    if (!fields || fields.error) return { ok:false, reason:(fields?.error || '无法核对编辑器') + '。未写入内容' };
    if (drafting || protectExisting) {
      const current = (await cdp.pages()).find(p => p.id === page.id);
      if (!sameDraftPlatform(current,task.platform) || current.url !== page.url)
        return {ok:false,reason:'目标页面已切换，未写入'};
      const safe = await cdp.evaluate(page, require('./draft_guard').guardExpr(task,rule),5000);
      if (!safe?.empty) return {ok:false,reason:safe?.reason || '不能确认空白稿件，未写入'};
      if (protectExisting && (manualOnly(task) || (opts.background && !store.settings.autoFill)))
        return {ok:false,reason:'补填设置已变化，未写入，请核对后手动重试'};
    }
    if (drafting) {
      if (task.platform === 'toutiao' && task.coverFile && page.url.startsWith('https://mp.toutiao.com/')) {
        blankCoverDoc = await cdp.evaluate(page,
          'location.origin==="https://mp.toutiao.com" && location.pathname==="/profile_v4/graphic/publish" && !document.querySelector(".article-cover img") && performance.timeOrigin',3000);
      }
      session = await cdp.evaluate(page, require('./drafts').draftExpr(task.platform,'baseline'),5000);
      if (session?.state !== 'ready') return {ok:false,reason:session?.reason || '无法识别平台保存状态，未写入'};
      // 首次输入就可能触发平台自动保存。中断时禁止后台再次写入同一篇。
      task.status = 'draft_unknown';
      task.note = WRITING_NOTE;
      task.updatedAt = Date.now();
      save(F_STORE,store,task);
    }
    for (const [key,ref] of draftTabs) if (ref.id === page.id) draftTabs.delete(key);
    const binding = {task,id:page.id};
    if (task.id) {
      draftTabs.set(task.id,binding);
      if (draftTabs.size > 300) draftTabs.delete(draftTabs.keys().next().value);
    }
    onStep(task.platform === 'wechat' ? '正在写入并核对公众号正文，通过后填写标题…' : '正在写入标题与排版正文…');
    const documentBinding = {href:page.url,id:session?.id,captureIdentity:!drafting};
    const r = await cdp.evaluate(page, PF.fillExpr(fillTask, rule, pendingDocument, documentBinding), 90000);
    if (!r) return { ok: false, reason: '页面没有返回结果，请核对编辑页' };
    if (r.reason) {
      const reason = r.wechatBlocked ? r.reason : '排版核对未通过：' + r.reason + '。请到平台编辑页核对，未执行发布';
      const coverSkipped = task.platform === 'wechat' && task.coverFile ? '封面尚未上传' : '';
      return { ok:false, reason:[reason,coverSkipped,...extraDetail].filter(Boolean).join('；') };
    }
    const detail = (Array.isArray(r.detail) ? r.detail.slice() : []).concat(extraDetail);
    if (!r.bodyWritten || (!r.titleWritten && task.title && (PF.pBy(task.platform) || {}).kind === 'article')) {
      return { ok: false, reason: '标题或正文写入失败，请核对页面。' + detail.join('；') };
    }
    if (task.platform === 'wechat') {
      const expected = (task.rich && task.bodyHtml ? task.bodyHtml.match(/<img\b[^>]*\ssrc\s*=/gi) : null) || [];
      const hasText = task.rich && task.bodyHtml
        ? !!task.bodyHtml.replace(/<[^>]*>|&nbsp;|&#160;/gi, '').trim() : !!String(task.body || '').trim();
      const title = String(task.title || '').trim();
      if (expected.length) onStep('正在核对微信编辑器中的配图…');
      let state;
      for (let i = 0; i < 21; i++) {
        state = await inspectWechatEditor(page, rule, true);
        if (state?.loginExpired) return {ok:false,reason:'微信写入后登录已超时，请重新扫码后先核对草稿箱，避免重复推送'};
        if (!state || !state.ready || (state.images === expected.length && state.title === title && (state.hasText || !hasText))) break;
        if (i < 20) await sleep(400);
      }
      if (!state || !state.ready || state.title !== title || (!state.hasText && hasText)) {
        return { ok: false, reason: '微信标题或正文回读失败，请到编辑页核对后手动重试' };
      }
      if (state.images !== expected.length) {
        return { ok: false, reason: '微信配图校验失败，编辑器中识别到 ' + state.images + '/' + expected.length + ' 张，请核对缺图或待转存图片。' + extraDetail.join('；') };
      }
      if (expected.length) detail.push((drafting ? '微信编辑器识别到 ' : '微信编辑器已核对 ') + state.images + ' 张配图');
    }
    let filled = r.filled || 0;
    let coverPending = !!task.coverFile && !firstCover;
    if (!drafting) binding.fingerprint = identityHash(r.url,r.identity);
    if (drafting && coverPending) {
      const checked = await cdp.evaluate(page,PF.readbackExpr(fillTask,rule,documentBinding),12000);
      if (!checked?.verified) return {ok:false,reason:'上传封面前编辑页或稿件已变化，已停止操作，请核对原页'};
    }
    if (coverPending && protectExisting) {
      // 标题和正文为空不代表封面为空。补填不调用可能替换旧图的封面控件。
      detail.push('补填未操作封面，请在平台核对并手动选择');
    } else if (coverPending && !drafting && !await verifiedTaskTab(task)) {
      detail.push('未能核实原编辑页，封面未上传，请手动核对');
    } else if (coverPending) {
      const cov = IMP.resolveCoverFile(DATA, task.coverFile) || IMP.resolveMediaFile(DATA, task.coverFile);
      if (cov) {
        try {
          const cf = await uploadCoverForPlatform(page, task.platform, cov, rule, onStep, blankCoverDoc);
          if (cf && cf.ok) {
            binding.verifyCover = cf.verify;
            coverPending = false;
            filled++;
            detail.push(cf.detail || '封面：已自动填入');
          } else {
            detail.push('封面：' + ((cf && cf.reason) || '未自动填入，请在页面手动选择'));
          }
        } catch (ce) {
          detail.push('封面：自动填入跳过（' + ce.message + '）');
        }
      } else {
        detail.push('封面文件已缺失，请在平台手动添加');
      }
    }
    if (drafting) {
      task.filledAt = Date.now();
      const saved = await savePlatformDraft(task,page,rule,session,onStep,fillTask,wxOriginals);
      if (!saved.ok) return {ok:false,filled,reason:[saved.reason,...detail].join('；')};
      const checks = [saved.layoutWarning && '排版', saved.imageWarning && '配图', coverPending && '封面'].filter(Boolean);
      const label = checks.length === 3 ? '排版、配图和封面' : checks.join('和');
      const warning = [label && label + '待核对', saved.layoutWarning, saved.imageWarning].filter(Boolean).join('，');
      return {ok:true,draftSaved:true,filled,detail:[warning,saved.detail,...detail].filter(Boolean).join('；')};
    }
    if (task.coverFile) task.coverVerified = !coverPending && typeof binding.verifyCover === 'function';
    if (filled > 0) return { ok:true,filled,detail:detail.join('；') };
    return { ok: false, reason: detail.join('；') || '没有找到可写入的输入框' };
  } catch (e) {
    if (!drafting) return { ok:false, reason:'页面脚本执行失败: ' + e.message };
    const issue=/超时|timeout/i.test(e.message)?'远程浏览器响应超时':/关闭|断开|连接|切换/.test(e.message)?'远程编辑页连接中断':'编辑页未能返回有效结果';
    return {ok:false,reason:issue+(task.status==='draft_unknown'?'，未能确认平台存稿，请核对原页面和草稿箱':'，未写入编辑器')};
  }
  finally {
    if (session?.state === 'ready') {
      try { await cdp.evaluate(page,require('./drafts').draftExpr(task.platform,'dispose',session),3000); } catch (_) {}
    }
  }
}

// 所有操作在获取同一个锁之后才能写平台编辑器。超过固定时间也不能强行抢锁。
function requireIdle() {
  if (fillBusy) throw invalid('浏览端正在处理其他任务，请在完成后重试', 409);
}
async function withEditorLock(run) {
  requireIdle();
  fillBusy = true;
  try { return await run(); }
  finally { fillBusy = false; }
}
async function attemptFill(task, opts) {
  let r;
  try { r = await fillOne(task, opts); }
  catch (err) { r = { ok:false, reason:'填入失败：' + err.message }; }
  if (opts?.skipControl) {
    opts.skipControl.canSkip=false;
    if (opts.skipControl.skipRequested)
      r={ok:false,skipped:true,reason:'已按要求跳过本站，未写入编辑器。部分配图可能已上传，可稍后单独重试。'};
  }
  if (task.delivery === 'draft') {
    if (r.draftSaved === true) {
      task.status = 'draft_saved';
      task.draftSavedAt = Date.now();
      task.note = r.detail;
    } else {
      r.ok = false;
      if (task.status !== 'draft_unknown') task.status = 'pending';
      task.note = r.reason || '未能确认保存，请手动核对';
    }
  } else if (r.ok) {
    task.status = 'filled';
    task.filledAt = Date.now();
    task.note = r.detail || '已写入编辑器';
  } else {
    task.status = 'pending';
    task.note = r.reason === '该平台创作页还没在浏览端打开' ? '' : (r.reason || '填入失败，请核对编辑器');
    delete task.filledAt;
  }
  task.updatedAt = Date.now();
  save(F_STORE, store, task);
  const binding = draftTabs.get(task.id);
  if (binding?.task === task && task.delivery === 'draft') {
    binding.fingerprint = await findDraftTab(task).then(pg=>draftPageFingerprint(pg,task)).catch(()=>null);
  }
  return r;
}
async function fillPending(force) {
  return withEditorLock(async () => {
    const seen = new Set();
    let attempted = 0, filled = 0;
    for (const t of store.tasks) {
      // 台账按新到旧排列。旧失败项不能覆盖同平台后续已写入的稿件。
      if (seen.has(t.platform)) continue;
      seen.add(t.platform);
      if (t.status !== 'pending' || manualOnly(t)) continue;
      if (!force && (!t.createdAt || Date.now() - t.createdAt > 7200000 || t.note)) continue;
      if (!force && (!store.settings.autoFill || !await pageFor(t.platform, true))) continue;
      // 写入可能已触发平台自动保存。先持久化处理中标记，进程中断后不重复补填。
      t.note = QUEUED_NOTE;
      t.updatedAt = Date.now();
      save(F_STORE,store);
      attempted++;
      if ((await attemptFill(t, { autoOpen:false, protectExisting:true, background:!force })).ok) filled++;
    }
    return { attempted, filled };
  });
}

function prepareIncoming(b) {
  requireIdle();
  // 新任务兼容没有版本号的客户端。改写旧任务必须基于当前台账。
  if (b.retryId || b.tasksRevision != null) checkTasksRevision(b);
  let tasks;
  if (b.retryId) {
    const old = store.tasks.find(t => t.id === b.retryId);
    if (!old) throw invalid('任务已不存在，请刷新台账', 404);
    if (!['pending','filled'].includes(old.status)) throw invalid('已发布或待核对的任务不能重新填入', 409);
    // 缺少 delivery 的历史记录是仅填入任务，不能因设置改变而升级为平台存稿。
    tasks = [{ ...old, delivery:old.delivery || 'fill' }];
  } else {
    tasks = b.tasks;
    if (!Array.isArray(tasks) || !tasks.length) throw invalid('没有任务');
    checkCollections({ tasks });
    if (new Set(tasks.map(t => t.platform)).size !== tasks.length) throw invalid('一次只能向每个平台填入一篇稿件');
    if (tasks.some(t => store.tasks.some(prev => prev.id === t.id))) throw invalid('任务已接收，请到台账核对进度', 409);
  }
  for (const t of tasks) {
    if (!PF.pBy(t.platform) || !(t.body || t.bodyHtml || '').trim()) throw invalid('平台无效或缺少稿件正文');
    if (t.delivery != null && !['draft','fill'].includes(t.delivery)) throw invalid('不支持的推送方式');
    if (configuredDraft(t.platform) && t.delivery === 'fill')
      throw invalid(b.retryId?'旧任务只允许填入，该平台已改为存草稿。请回工作台确认推送方式后重新推送':'该平台已设为存草稿，请刷新后再推送',409);
    t.delivery = t.delivery || (configuredDraft(t.platform) ? 'draft' : 'fill');
    if (t.delivery === 'draft') {
      if (PF.pBy(t.platform).kind !== 'article') throw invalid('动态站点只支持填入编辑器');
      if (!String(t.title || '').trim()) throw invalid('请先填写草稿标题');
    }
  }
  // 内联图片在台账中保存为媒体路径。先统一表示，避免同一张图片绕过查重。
  compactTasksInPlace(tasks);
  const copies=[];
  for (const t of tasks) {
    if (t.delivery === 'draft') {
      const prior = store.tasks.find(old=>old.id!==t.id && old.platform===t.platform && old.delivery==='draft' &&
        ['draft_saved','draft_unknown'].includes(old.status) && old.title===t.title &&
        (old.coverFile||'')===(t.coverFile||'') && (old.bodyHtml||old.body)===(t.bodyHtml||t.body));
      if (prior && (b.tasksRevision!==tasksRevision || !Array.isArray(b.confirmedCopies) || !b.confirmedCopies.includes(prior.id)))
        copies.push(prior.id);
    }
    for (const key of ['draftSavedAt','manualDraftAt','previousStatus','publishedAt','publishSteps','coverVerified']) delete t[key];
    t.status = 'pending';
    t.createdAt = t.createdAt || Date.now();
    t.note = QUEUED_NOTE;
    delete t.filledAt;
  }
  if (copies.length) {
    const conflict=invalid('已有同一稿件的存稿记录。请先核对草稿箱，避免重复推送',409);
    conflict.duplicateDrafts=copies;
    throw conflict;
  }
  const before = tasksRevision;
  commitStore({ ...store, tasks:tasks.concat(store.tasks.filter(t => t.id !== b.retryId)) });
  taskBatch = {tasks, revisions:new Set([before,tasksRevision])};
  return tasks;
}
function createPushJob(tasks) {
  const items = tasks.map(t => ({
    id:t.id, platform:t.platform, platformName:PF.pBy(t.platform).name,
    delivery:t.delivery, state:'queued', step:'排队等待中…', detail:'', ok:false
  }));
  const job = { id:crypto.randomUUID(), status:'running', total:tasks.length, done:0,
    okCount:0, startedAt:Date.now(), finishedAt:0, items };
  pushJobs.set(job.id, job);
  if (pushJobs.size > 20) pushJobs.delete(pushJobs.keys().next().value);
  return job;
}
async function runPush(tasks, autoOpen, job, actor) {
  return withEditorLock(async () => {
    const results = Object.create(null);
    const mediaCache = new Map();
    try {
      for (const [index, t] of tasks.entries()) {
        const item = job?.items[index];
        const startedAt = Date.now();
        if (item) Object.assign(item, { state:'running', startedAt, stepAt:startedAt, step:'正在连接平台编辑页…' });
        const skipControl=t.delivery==='draft' && index<tasks.length-1 ? item : null;
        const r = await attemptFill(t, { autoOpen, mediaCache, skipControl, onStep:msg => {
          if (item && !item.skipRequested && item.state==='running' && item.step!==msg) Object.assign(item,{step:msg,stepAt:Date.now()});
        } });
        results[t.id] = r;
        if (actor) {
          const label=t.delivery==='draft' ? (r.draftSaved?'已存草稿':t.status==='draft_unknown'?'草稿待核对':'存稿未完成') : '填入编辑器';
          auth.audit(actor, PF.pBy(t.platform).name+' · '+label, !!r.ok);
        }
        if (item) {
          Object.assign(item, { outcome:t.status, ok:r.ok, state:r.skipped?'skipped':r.ok?'done':'failed', finishedAt:Date.now(),
            lastStep:item.step, step:r.ok ? '已完成' : '未完成', detail:t.note || r.reason || '' });
          job.done++;
          if (r.ok) job.okCount++;
        }
      }
    } catch (err) {
      // 可能已经触发了编辑器自动保存。停止余下任务，保留已确认的结果，绝不重放。
      for (const [i,t] of tasks.entries()) {
        const item=job?.items[i];
        if (t.note === QUEUED_NOTE || t.note === WRITING_NOTE) t.note=restoredTasks([t])[0].note;
        if (item && ['running','queued'].includes(item.state)) {
          const queued=item.state==='queued';
          Object.assign(item,{state:'failed',lastStep:item.step,finishedAt:Date.now(),step:queued?'未执行':'已中断',outcome:t.status,
            detail:queued?'前一项处理中断，未执行。请先核对台账。':t.note});
        }
      }
      save(F_STORE,store);
      throw err;
    }
    if (job) Object.assign(job, { status:'done', finishedAt:Date.now() });
    return results;
  });
}

/* ---------------- 一键发布（受控） ----------------
   四道闸：① 设置页总开关 ② 该平台点选校准过发布按钮 ③ 前端二次确认
   ④ 发布前核对编辑器标题和正文。发布后读回页面信号，没有明确成功
   信号就记「待核对」，不假装成功。 */
function publishSeq(key) { const r = rules[key] || {}; return Array.isArray(r.publish) ? r.publish : []; }

async function verifiedCover(task) {
  const binding = draftTabs.get(task.id);
  return task.coverVerified === true && binding?.task === task &&
    typeof binding.verifyCover === 'function' && await binding.verifyCover().catch(()=>false);
}

async function publishOne(task) {
  if (manualOnly(task)) return {ok:false,reason:'已设为存草稿，请手动发布'};
  const seq = publishSeq(task.platform);
  if (!seq.length) return { ok: false, reason: '还没校准这个平台的发布按钮（设置页点「+ 点选发布按钮」）' };
  if (task.coverFile && !await verifiedCover(task))
    return {ok:false,reason:'指定封面尚未核实，已阻止发布。请在原编辑页核对封面'};
  const page = await verifiedTaskTab(task);
  if (!page) return { ok:false, reason:'原编辑页、标题或正文已变化，已阻止发布，请核对稿件' };
  const before = page.url || '';
  let baseline = { okSeen: [], badSeen: [] };
  try { baseline = await cdp.evaluate(page, PF.PAGE_BASELINE_EXPR, 6000); }
  catch (e) { return { ok:false, reason:'发布前页面未能读取，请核对后重试' }; }
  if (!baseline) return { ok:false, reason:'发布前页面状态不可用' };
  try {
    const chk = await cdp.evaluate(page, PF.precheckExpr(mergedRule(task.platform), task.title), 9000);
    if (!chk || !chk.found || !String(task.title || '').trim()) return { ok:false, reason:'未能核对编辑器标题，已阻止发布' };
    if (!chk.match) {
      return { ok: false, reason: '编辑器里的标题与本稿不一致，已阻止发布（页面上是「' + (chk.title || '空') + '」）' };
    }
  } catch (e) { return { ok:false, reason:'标题核对失败，已阻止发布' }; }
  try {
    const check = await cdp.evaluate(page, PF.readbackExpr(task, mergedRule(task.platform)), 12000);
    if (check?.verified !== true) return { ok:false, reason:'发布前正文核对未通过：' + (check?.reason || '正文无法回读') + '。请到平台核对，已阻止发布' };
  } catch (e) { return { ok:false, reason:'无法回读正文，已阻止发布，请核对平台页面' }; }
  if (task.coverFile && !await verifiedCover(task))
    return {ok:false,reason:'指定封面已变化或无法回读，已阻止发布。请在原编辑页核对封面'};
  if (manualOnly(task) || store.settings.allowPublish !== true) return { ok:false, reason:'发布开关已关闭或已改为手动发布' };
  // 先持久化不确定状态。即使页面在点击后断开，也不能自动再次发送。
  task.status = 'publish_unknown';
  task.note = '发布结果待核对，请检查平台页面';
  save(F_STORE, store);
  const steps = [];
  for (let i = 0; i < seq.length; i++) {
    if (i > 0) await sleep(900);
    if (manualOnly(task) || store.settings.allowPublish !== true) return { ok:false, reason:'发布开关已关闭或已改为手动发布', steps };
    let r;
    try { r = await cdp.evaluate(page, PF.clickExpr(seq[i]), 9000); }
    catch (e) { r = { found: false, error: e.message }; }
    steps.push(Object.assign({ step: i + 1, selector: seq[i] }, r || {}));
    if (!r || !r.found) return { ok: false, reason: '第 ' + (i + 1) + ' 步按钮没找到（平台改版了？去设置页重新点选）：' + seq[i], steps: steps };
    if (r.disabled) return { ok: false, reason: '第 ' + (i + 1) + ' 步「' + r.text + '」是禁用状态，可能有封面、话题或必填项没填', steps: steps };
    if (r.clicked === false) return { ok: false, reason: '第 ' + (i + 1) + ' 步点击失败：' + (r.error || '页面拒绝'), steps: steps };
  }
  await sleep(1500);
  let sig = null;
  try { sig = await cdp.evaluate(page, PF.pageStateExpr(before, baseline), 9000); } catch (e) {}
  const s = sig || {};
  const confirmed = !s.errorText && !!(s.demoPublished || s.successText);
  let reason;
  if (confirmed) reason = '已点完发布序列，页面检测到「' + (s.successText || '本机模拟发布成功') + '」';
  else if (s.errorText) reason = '已点完发布序列，但页面提示「' + s.errorText + '」，请到页面核对';
  else reason = '已点完发布序列，但没读到明确成功提示，请到该平台页面确认是否发出（不自动判定成功）';
  return { ok: true, confirmed: confirmed, steps: steps, signals: s, reason: reason };
}

function applyPublishResult(t, r) {
  if (r.ok) {
    t.status = r.confirmed ? 'published' : 'publish_unknown';
    t.note = r.reason;
    if (r.confirmed) t.publishedAt = Date.now();
    t.publishSteps = r.steps || [];
  } else {
    t.note = (t.status === 'publish_unknown' ? '请先核对平台结果：' : '发布未执行：') + r.reason;
    t.publishSteps = r.steps || [];
  }
}

/* ---------------- HTTP 与安全校验 ---------------- */
const ALLOWED_LOCAL_HOSTS = new Set(['127.0.0.1:' + PORT, 'localhost:' + PORT]);
const LOCAL_ONLY = HOST === '127.0.0.1' || HOST === 'localhost';

function expectedOriginsFor(req) {
  const host = String(req.headers.host || '').toLowerCase();
  const set = new Set();
  if (host) { set.add('http://' + host); set.add('https://' + host); }
  return set;
}
function setSecurityHeaders(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Frame-Options','SAMEORIGIN');
  res.setHeader('Content-Security-Policy',"frame-ancestors 'self'; base-uri 'self'; object-src 'none'");
  const origin = req.headers.origin;
  const allowed = expectedOriginsFor(req);
  if (origin && allowed.has(origin.toLowerCase())) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  }
}
function isAllowedRequest(req) {
  const host = String(req.headers.host || '').toLowerCase();
  if (LOCAL_ONLY && !ALLOWED_LOCAL_HOSTS.has(host)) return { ok: false, error: '非法 Host 请求已被拦截' };
  const origin = req.headers.origin;
  if (origin && !expectedOriginsFor(req).has(origin.toLowerCase())) return { ok: false, error: '跨站请求已被拦截' };
  const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return { ok: false, error: '跨站调用 API 已被拦截' };
  }
  return { ok: true };
}

// 只记录已定义的操作名称，不把请求体、稿件内容、账号链接或 URL 查询参数放入日志。
const auditRoutes = new Map(Object.entries({
  '/api/demo/rehearse':'本机自检 · 模拟存稿',
  '/api/backups/now':'创建备份','/api/backups/restore':'恢复备份','/api/backup/import':'导入备份',
  '/api/media/cleanup':'移入图片回收站','/api/media/restore':'恢复回收站图片','/api/media/purge':'清理过期图片','/api/store':'保存稿件库或工作台设置','/api/task-status':'标记已发或撤销标记',
  '/api/task-focus':'定位平台草稿','/api/tasks/clear':'清空分发台账','/api/fill-pending':'重试填入',
  '/api/accounts/manual':'编辑平台账号信息','/api/rules':'保存平台校准','/api/rules/reset':'重置平台校准',
  '/api/rules/publish':'设置发布操作','/api/tasks':'提交推送请求','/api/tasks/start':'提交分发任务',
  '/api/tasks/skip':'跳过当前平台的配图准备','/api/publish':'请求平台发布','/api/publish/batch':'请求批量发布'
}));
function json(req, res, obj, code) {
  res.statusCode = code || 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  setSecurityHeaders(req, res);
  res.end(JSON.stringify(obj));
}
function rawBody(req, maxBytes) {
  const limit = maxBytes || 26 * 1024 * 1024;
  return new Promise(function (resolve, reject) {
    const chunks = [];
    let total = 0, tooLarge = false;
    req.on('data', function (c) {
      if (tooLarge) return;
      total += c.length;
      if (total > limit) {
        tooLarge = true;
        const err = new Error('上传文件超过大小限制');
        err.statusCode = 413;
        reject(err);
        req.resume();
        return;
      }
      chunks.push(c);
    });
    req.on('end', function () { if (!tooLarge) resolve(Buffer.concat(chunks)); });
    req.on('error', function (e) { if (!tooLarge) reject(e); });
  });
}

function body(req, maxBytes) {
  const limit = maxBytes || 4e6;
  return new Promise(function (resolve, reject) {
    const chunks = [];
    let total = 0, tooLarge = false;
    req.on('data', function (c) {
      if (tooLarge) return;
      total += c.length;
      if (total > limit) {
        tooLarge = true;
        const err = new Error('请求体超过大小限制');
        err.statusCode = 413;
        reject(err);
        req.resume();
        return;
      }
      chunks.push(c);
    });
    req.on('end', function () {
      if (tooLarge) return;
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw invalid('请求格式错误');
        resolve(parsed);
      } catch (e) { reject(invalid('请求不是有效的 JSON 对象')); }
    });
    req.on('error', function (e) { if (!tooLarge) reject(e); });
  });
}
const SELFTEST_HTML = '<!doctype html><meta charset="utf-8"><title>稿流自测页</title>' +
  '<style>body{font:14px/1.7 sans-serif;padding:30px;max-width:760px}input,textarea{width:100%;padding:9px;margin:6px 0 16px;border:1px solid #ccc;border-radius:6px}' +
  '[contenteditable]{min-height:180px;padding:12px;border:1px solid #ccc;border-radius:6px}</style>' +
  '<h1>稿流 · 填表自测页</h1><p>这个页面模拟平台编辑器，用来验证浏览端能否真的把标题和正文写进来。</p>' +
  '<label>标题</label><input id="title" placeholder="请输入标题">' +
  '<label>正文</label><div id="editor" contenteditable="true" data-placeholder="正文"></div>' +
  '<div class="fans-bar" style="margin-top:18px;color:#666">粉丝 12.8万　关注 36</div>';

/* 本机模拟编辑器只供自检，正式任务不能选择此标签。 */
function demoHtml(key) {
  const pl = PF.pBy(key) || { name: key };
  const works = ['自检演示：一篇旧稿', '自检演示：第二篇旧稿', '自检演示：第三篇旧稿'];
  return '<!doctype html><meta charset="utf-8"><title>稿流自检创作页 · ' + pl.name + '</title>' +
    '<style>body{font:14px/1.7 -apple-system,"Microsoft YaHei",sans-serif;background:#f5f6f5;margin:0;padding:0}' +
    '.bar{background:#b87a12;color:#fff;padding:9px 20px;font-size:12.5px}' +
    '.wrap{max-width:820px;margin:22px auto;background:#fff;border:1px solid #e3e6e3;border-radius:10px;padding:24px}' +
    'input,textarea{width:100%;padding:10px;margin:6px 0 18px;border:1px solid #d9ded9;border-radius:6px;font-size:14px}' +
    '[contenteditable]{min-height:200px;padding:12px;border:1px solid #d9ded9;border-radius:6px;outline:none}' +
    '.w{padding:8px 0;border-top:1px solid #f0f1f0;color:#444}h1{font-size:18px;margin:0 0 4px}' +
    '.m{color:#888;font-size:12px}h3{font-size:13px;margin:0;font-weight:500}' +
    '.pb{background:#0f7a5a;color:#fff;border:0;border-radius:6px;padding:9px 22px;font-size:13px;cursor:pointer}' +
    '.pb.alt{background:#fff;color:#0f7a5a;border:1px solid #0f7a5a}</style>' +
    '<div class="bar">稿流自检创作页 · 本机模拟「' + pl.name + '」编辑器，正式推送会前往真实平台</div>' +
    '<div class="wrap"><h1>创作中心</h1>' +
    '<div class="weui-desktop-account__nickname user-name AuthorInfo-name nickname" style="font-weight:600;margin:10px 0 4px">自检演示账号（' + pl.name + '）</div>' +
    '<div class="m">粉丝 27,538　关注 36　获赞 128,904</div>' +
    '<div style="margin:20px 0 8px;font-weight:600">近期作品</div>' +
    works.map(function (w) { return '<div class="w appmsg-item ContentItem article-item note-item card-wrap"><h3>' + w + '</h3></div>'; }).join('') +
    '<div style="margin:22px 0 8px;font-weight:600">新建图文</div>' +
    '<label>标题</label><input id="title" placeholder="请输入标题" value="">' +
    '<label>封面图</label><div style="margin:6px 0 14px"><input id="coverFile" type="file" accept="image/*"><span id="coverState" class="m" style="margin-left:8px"></span></div>' +
    '<label>正文</label><div id="editor" contenteditable="true" data-placeholder="请输入正文"></div>' +
    '<div style="margin-top:16px;display:flex;gap:12px;align-items:center"><button id="btnSaveDraft" type="button" class="pb alt">保存草稿</button><span id="draftState" role="status"></span><button id="btnPublish" class="pb">发表</button><span id="pubState" class="m"></span></div>' +
    '<div id="confirmBox" style="display:none;margin-top:14px;padding:14px;border:1px solid #eadfc4;background:#fffaf0;border-radius:8px">' +
    '<div style="margin-bottom:10px;font-size:13px">确认发表这篇文章？（本机模拟弹窗，用来验证「发布 → 二次确认」两步序列）</div>' +
    '<button id="btnConfirm" class="pb">确认发表</button></div>' +
    '<div class="m" style="margin-top:14px">请在设置中点「模拟存稿自检」。固定样稿只保留在当前页面，刷新后清空。此页所有按钮仅供本机模拟。</div>' +
    '</div>' +
    '<script>window.__glDemoPublished=false;' +
    'document.getElementById("coverFile").onchange=function(){var f=this.files&&this.files[0];document.getElementById("coverState").textContent=f?("已填入封面："+f.name):"";};' +
    'document.getElementById("btnSaveDraft").onclick=function(){window.__glDemoDraft={title:document.getElementById("title").value,body:document.getElementById("editor").innerHTML};document.getElementById("draftState").textContent="草稿保存成功";};' +
    'document.getElementById("btnPublish").onclick=function(){document.getElementById("confirmBox").style.display="block";document.getElementById("pubState").textContent="等待确认…";};' +
    'document.getElementById("btnConfirm").onclick=function(){window.__glDemoPublished=true;document.getElementById("confirmBox").style.display="none";document.getElementById("pubState").textContent="发布成功（模拟）";};' +
    '</script>';
}

// 演练不接收稿件、封面或校准规则，也不调用入队、写台账、发布等正式流程。
async function rehearseDemo(key) {
  if (!['wechat','toutiao'].includes(key)) throw invalid('请选择公众号或头条自检创作页');
  const url = 'http://127.0.0.1:' + PORT + '/__demo?platform=' + key;
  const pages = (await cdp.pages()).filter(p => p.url === url);
  if (pages.length !== 1) throw invalid('请先打开一个空白的本机自检创作页',409);
  const page = pages[0];
  const task = {platform:key, delivery:'draft', title:'稿流本机自检', body:'仅供模拟演练。',
    bodyHtml:'<p>仅供模拟演练。</p>', rich:true};
  const rule = {editorTitle:['#title'],editorBody:['#editor']};
  const {draftExpr} = require('./drafts');
  const evaluate = async expr => {
    const guarded = '(location.href===' + JSON.stringify(url) + '&&!!document.querySelector("#btnSaveDraft"))?(' + expr + '):null';
    const value = await cdp.evaluate(page,guarded,8000);
    if (!value) throw invalid('模拟页已变化，请重新打开本机自检创作页',409);
    return value;
  };
  const empty = await evaluate(require('./draft_guard').guardExpr(task,rule));
  if (!empty.empty) throw invalid('自检页已有内容，请清除自检页后重新打开',409);
  const session = await evaluate(draftExpr(key,'baseline'));
  if (session.state !== 'ready') throw invalid('模拟编辑器还未准备好',409);
  try {
    const binding = {href:url,id:session.id};
    const result = await evaluate(PF.fillExpr(task,rule,await evaluate('performance.timeOrigin'),binding));
    const check = () => evaluate(PF.readbackExpr(task,rule,binding));
    if (!result.bodyWritten || !result.titleWritten || !(await check()).verified)
      throw invalid('模拟稿件未通过标题或正文核对',409);
    let receipt = await evaluate(draftExpr(key,'save',session));
    for (let i=0;i<8 && receipt.state==='waiting';i++) {
      await sleep(250);
      receipt = await evaluate(draftExpr(key,'check',session));
    }
    if (receipt.state!=='saved' || !(await check()).verified ||
        !await evaluate('window.__glDemoDraft?.title===' + JSON.stringify(task.title) +
          ' && window.__glDemoDraft.body===document.querySelector("#editor").innerHTML'))
      throw invalid('未能核实模拟保存结果',409);
    return {ok:true,demo:true,detail:'本机模拟存稿通过，未发送到真实平台，不计入分发台账'};
  } finally {
    await evaluate(draftExpr(key,'dispose',session)).catch(()=>{});
  }
}

const server = http.createServer(async function (req, res) {
  let u;
  try { u = new URL(req.url, 'http://127.0.0.1'); }
  catch { return json(req, res, {ok:false, error:'请求地址无效'}, 400); }
  const p = u.pathname;
  const reply = function (obj, code) { return json(req, res, obj, code); };
  setSecurityHeaders(req, res);

  const guard = isAllowedRequest(req);
  if (req.method === 'OPTIONS') {
    if (!guard.ok) return reply({ ok: false, error: guard.error }, 403);
    res.statusCode = 204;
    return res.end();
  }
  if (!guard.ok && p.indexOf('/api/') === 0) {
    return reply({ ok: false, error: guard.error }, 403);
  }
  if (p.indexOf('/api/') !== 0 && LOCAL_ONLY && !ALLOWED_LOCAL_HOSTS.has(String(req.headers.host || '').toLowerCase())) {
    res.statusCode = 403;
    return res.end('Forbidden');
  }

  try {
    if (auth.enabled && p.startsWith('/api/auth/')) {
      const post = req.method==='POST';
      if (post && !/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) throw invalid('需要 JSON 请求',415);
      return reply(await auth.route(req,res,p.slice(10),post?await body(req,8192):null));
    }
    if (p.startsWith('/remote/')) {
      if (p==='/remote/vnc.html' && auth.session(req)) auth.audit(req,'打开远程浏览器');
      return remote.handle(req,res);
    }
    const internalDemo = (p==='/__selftest'||p==='/__demo') &&
      ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress) &&
      ALLOWED_LOCAL_HOSTS.has(String(req.headers.host||'').toLowerCase());
    if (!internalDemo && !auth.session(req,true)) {
      if ((p==='/' || p==='/index.html') && req.method==='GET') {
        res.setHeader('Content-Type','text/html; charset=utf-8');
        res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
        return res.end(fs.readFileSync(path.join(ROOT,'login.html')));
      }
      return reply({ok:false,error:'请先登录'},401);
    }
    if (auth.enabled && req.method==='POST' && auditRoutes.has(p)) {
      res.once('finish',()=>auth.audit(req,auditRoutes.get(p),res.statusCode<400));
    }
    if (p==='/account.js' && req.method==='GET') {
      res.setHeader('Content-Type','application/javascript; charset=utf-8');
      return res.end(fs.readFileSync(path.join(ROOT,'account.js')));
    }
    /* --- 静态 --- */
    if (p === '/' || p === '/index.html') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'private, no-store');
      return res.end(fs.readFileSync(path.join(ROOT, 'index.html')));
    }
    if (p === '/formatter.js') {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'private, no-store');
      return res.end(fs.readFileSync(path.join(ROOT, 'formatter.js')));
    }
    if (p === '/__selftest') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.end(SELFTEST_HTML); }
    if (p === '/__demo') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.end(demoHtml(u.searchParams.get('platform') || 'wechat')); }

    /* --- 封面 / 媒体配图读取与防盗链图片预览代理 --- */
    if (p.indexOf('/api/cover/') === 0 && req.method === 'GET') {
      const name = decodeURIComponent(p.slice('/api/cover/'.length));
      const cov = IMP.resolveCoverFile(DATA, name);
      if (!cov) return reply({ ok: false, error: '封面不存在' }, 404);
      res.setHeader('Content-Type', cov.mime);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.end(fs.readFileSync(cov.filePath));
    }
    if (p.indexOf('/api/media/') === 0 && p !== '/api/media/stats' && req.method === 'GET') {
      const name = decodeURIComponent(p.slice('/api/media/'.length));
      const med = IMP.resolveMediaFile(DATA, name);
      if (!med) return reply({ ok: false, error: '图片不存在' }, 404);
      res.setHeader('Content-Type', med.mime);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.end(fs.readFileSync(med.filePath));
    }
    if (p === '/api/media/keep' && req.method==='POST') {
      const b=await body(req);
      if (!Array.isArray(b.keepUrls)) throw invalid('缺少暂存图片清单');
      recentDraftFiles(b.keepUrls);
      return reply({ok:true});
    }
    if (p === '/api/media/stats' && (req.method === 'GET' || req.method === 'POST')) {
      const b=req.method==='POST'?await body(req):{};
      return reply({ok:true,stats:mediaPlan(Array.isArray(b.keepUrls)?b.keepUrls:[]).stats});
    }
    if (['/api/media/cleanup','/api/media/restore','/api/media/purge'].includes(p) && req.method==='POST') {
      const b=await body(req);
      return reply(changeMedia(p.split('/').pop(),b,Array.isArray(b.keepUrls)?b.keepUrls:[]));
    }
    if (p === '/api/backups' && req.method === 'GET') {
      return reply({ ok: true, backups: listBackups() });
    }
    if (p === '/api/backups/now' && req.method === 'POST') {
      const created = createBackup('manual');
      return reply({ ok: true, created: created, backups: listBackups() });
    }
    if (p === '/api/backups/restore' && req.method === 'POST') {
      const b = await body(req);
      const name = String((b && b.name) || '').trim();
      if (!/^[A-Za-z0-9._-]+\.json$/.test(name)) return reply({ ok: false, error: '无效的备份文件名' }, 400);
      const fp = path.join(BACKUP_DIR, name);
      if (!fs.existsSync(fp)) return reply({ ok: false, error: '找不到该备份文件' }, 404);
      checkRevision(b);
      return reply(restoreBackup(load(fp, null), true, b));
    }
    if (p === '/api/media/upload' && req.method === 'POST') {
      const b = await body(req, 36 * 1024 * 1024);
      const med = IMP.saveMediaFromDataUrl(DATA, b.dataUrl);
      return reply({ ok: true, media: { name: med.name, url: med.url, size: med.size, mime: med.mime } });
    }
    if (p === '/api/media/upload-raw' && req.method === 'POST') {
      const ct = String(req.headers['content-type'] || 'image/png');
      const buf = await rawBody(req, 26 * 1024 * 1024);
      const med = IMP.saveMediaBuffer(DATA, buf, ct);
      return reply({ ok: true, media: { name: med.name, url: med.url, size: med.size, mime: med.mime } });
    }
    if (p === '/api/img-proxy' && req.method === 'GET') {
      const target = u.searchParams.get('url');
      if (!target) return reply({ ok: false, error: '缺少 url 参数' }, 400);
      const img = await IMP.proxyImage(target);
      res.setHeader('Content-Type', img.mime);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.end(img.buffer);
    }
    if (p === '/api/cover/upload' && req.method === 'POST') {
      const b = await body(req, 36 * 1024 * 1024);
      const cov = IMP.saveCoverFromDataUrl(DATA, b.dataUrl);
      return reply({ ok: true, cover: { name: cov.name, url: cov.url, size: cov.size, mime: cov.mime } });
    }
    if (p === '/api/import/url' && req.method === 'POST') {
      const b = await body(req);
      if (!b || !b.url) return reply({ ok: false, error: '请填写要导入的文章链接' }, 400);
      const article = await IMP.importFromUrl(DATA, b.url, cdp);
      return reply({ ok: true, article: article });
    }
    if (p === '/api/ai/presets' && req.method === 'GET') {
      return reply({ ok: true, providers: AI.AI_PROVIDERS, modes: AI.AI_MODES });
    }
    if (p === '/api/ai/test' && req.method === 'POST') {
      const b = await body(req);
      const cfg = mergeAi(store.settings.ai, b.config);
      const r = await AI.testConnection(cfg);
      return reply(r);
    }
    if (p === '/api/ai/format' && req.method === 'POST') {
      const b = await body(req, 8 * 1024 * 1024);
      const cfg = mergeAi(store.settings.ai, b.config);
      const r = await AI.formatArticle(cfg, {
        title: (b && b.title) || '',
        raw: (b && b.raw) || '',
        mode: (b && b.mode) || cfg.mode || 'preserve',
        customPrompt: b && b.customPrompt !== undefined ? b.customPrompt : cfg.customPrompt,
        withMeta: !!(b && b.withMeta)
      });
      return reply(Object.assign({ ok: true }, r));
    }
    if (p === '/api/ai/meta' && req.method === 'POST') {
      const b = await body(req, 4 * 1024 * 1024);
      const cfg = mergeAi(store.settings.ai, b.config);
      const r = await AI.generateMeta(cfg, {
        title: (b && b.title) || '',
        raw: (b && b.raw) || ''
      });
      return reply(Object.assign({ ok: true }, r));
    }
    if (p === '/api/ai/shorten-title' && req.method === 'POST') {
      const b = await body(req, 2 * 1024 * 1024);
      const rawTitle = String((b && b.title) || '').trim();
      const limit = Math.max(12, Math.min(40, Number((b && b.limit) || 30)));
      if (!rawTitle) return reply({ ok: false, error: '请先填写主标题' }, 400);
      const cfg = mergeAi(store.settings.ai, b.config);
      const prov = AI.getProvider(cfg.provider);
      const aiReady = !!(cfg.baseUrl && cfg.model && (!prov.needKey || cfg.apiKey));
      if (aiReady) {
        try {
          const ar = await AI.shortenTitle(cfg, { title: rawTitle, raw: (b && b.raw) || '', limit: limit });
          return reply({ ok: true, via: 'ai', model: ar.model, elapsedMs: ar.elapsedMs, titles: ar.titles });
        } catch (ae) {
          console.log('[稿流] AI 短标题浓缩降级为本地规则:', ae.message);
        }
      }
      const cands = FMT.buildShortTitleCandidates(rawTitle, limit).map(function (t, i) {
        return { style: i === 0 ? '推荐浓缩' : ('方案 ' + (i + 1)), title: t };
      });
      return reply({ ok: true, via: 'local', titles: cands });
    }
    if (p === '/api/style/extract' && req.method === 'POST') {
      const b = await body(req, 8 * 1024 * 1024);
      let style = null;
      if (b && b.url && String(b.url).trim()) {
        style = await SC.extractStyleFromUrl(b.url, cdp);
      } else if (b && b.html && String(b.html).trim()) {
        style = await SC.extractStyleFromHtmlSmart(b.html, { via: 'paste-html', sourceName: (b.name || '').trim() }, cdp);
      } else {
        return reply({ ok: false, error: '请粘贴文章链接或富文本片段' }, 400);
      }
      // 可选：若用户勾选了 AI 结构分析且已配置模型，用 AI 进一步提炼对方的写作与排版结构节奏
      if (b && b.withAi && style.samplePlainText) {
        try {
          const aiCfg = Object.assign({}, DEFAULT_SETTINGS.ai, store.settings.ai || {});
          const prov = AI.getProvider(aiCfg.provider);
          if (aiCfg.baseUrl && aiCfg.model && (!prov.needKey || aiCfg.apiKey)) {
            const ar = await AI.formatArticle(aiCfg, {
              title: '风格分析',
              raw: '请忽略常规排版，仅用一句话（40~80字）总结下面这篇文章的排版结构与段落节奏习惯，以便后续模仿：\n\n' + style.samplePlainText.slice(0, 1800),
              mode: 'preserve'
            });
            if (ar && ar.markdown && ar.markdown.length >= 12 && ar.markdown.length <= 180) {
              style.aiStyleHint = ar.markdown.replace(/^#+\s*/gm, '').replace(/\n+/g, ' ').trim();
            }
          }
        } catch (e) { /* AI 节奏提炼失败不影响核心视觉样式提取 */ }
      }
      delete style.samplePlainText;
      return reply({ ok: true, style: style });
    }
    if ((p === '/api/accounts/check' && req.method === 'POST') || p === '/api/syncnow') {
      return reply(accountCheckResponse(await syncAll()));
    }

    /* --- 元信息 --- */
    if (p === '/api/platforms') return reply({ ok: true, platforms: PF.PLATFORMS });
    if (p === '/api/status') {
      const alive = await cdp.reachable();
      let tabs = 0, platformTabs = [];
      if (alive) {
        try {
          const pages = await cdp.pages(); tabs = pages.length;
          platformTabs = pages.map(pg=>realPlatform(pg.url)?.key).filter(Boolean);
        } catch (e) {}
      }
      const bks = listBackups();
      const activeJob = Array.from(pushJobs.values()).find(job => job.status === 'running');
      return reply({
        activeJob, serverTime:Date.now(), incrementalTasks:true,
        ok: true, service: true, version:'2.7.3', tasksRevision, busy:fillBusy, browser: alive, browserName: browserName, tabs: tabs,
        dockerMode: DOCKER_MODE, vncPort: VNC_PORT, authEnabled: auth.enabled,
        vncProtected: !!VNC_PORT && auth.enabled,
        backupCount: bks.length, lastBackupAt: bks.length ? bks[0].mtime : 0,
        platformTabs: Array.from(new Set(platformTabs)),
        accounts: verifiedAccountKeys.size,
        pending: store.tasks.filter(function (t) { return t.status === 'pending'; }).length,
        draftSaved: store.tasks.filter(t => t.status === 'draft_saved').length,
        draftUnknown: store.tasks.filter(t => t.status === 'draft_unknown').length,
        filled: store.tasks.filter(function (t) { return t.status === 'filled'; }).length,
        lastSync: lastSync, lastError: lastError, cdpPort: CDP_PORT
      });
    }
    if (p === '/api/accounts') return reply({ ok:true, accounts:publicAccounts(), verifiedKeys:[...verifiedAccountKeys], lastSync });

    /* --- 业务数据：服务端持久化。tasks 是服务端单一权威，禁止前端整包覆盖，
       否则自动补填写入的状态会被前端旧快照冲掉 --- */
    if (p === '/api/store' && req.method === 'GET') return reply({...storeResponse(),user:auth.user()});
    if (p === '/api/rules' && req.method === 'GET') return reply({ ok:true, rules });
    if (p === '/api/store' && req.method === 'POST') {
      const b = await body(req, 36 * 1024 * 1024);
      checkRevision(b);
      checkCollections(b);
      const next = { ...store };
      for (const key of ['docs','topics','materials','schedule']) if (b[key]) next[key] = b[key];
      if (b.settings) next.settings = normalizeSettings(store.settings, b.settings);
      const publishChanged = !!store.settings.allowPublish !== !!next.settings.allowPublish;
      commitStore(next);
      if (publishChanged) auth.audit(req,next.settings.allowPublish?'开启一键发布权限':'关闭一键发布权限');
      return reply({ ok:true, revision:editableRevision(store), hasKey:!!store.settings.ai.apiKey });
    }
    if (p === '/api/backup/import' && req.method === 'POST') {
      const b = await body(req, 96 * 1024 * 1024);
      checkRevision(b);
      return reply(restoreBackup(b, false, b));
    }
    if (p === '/api/tasks' && req.method === 'GET') return reply({ok:true, ...ledgerUpdate(u.searchParams.get('since'))});
    if (p === '/api/task-focus' && req.method === 'POST') {
      const b = await body(req);
      const t = store.tasks.find(x=>x.id===b.id);
      if (!t) throw invalid('任务不存在',404);
      return reply(await withEditorLock(()=>locatePlatformDraft(t)));
    }
    if (p === '/api/task-status' && req.method === 'POST') {
      const b = await body(req);
      requireIdle();
      checkTasksRevision(b);
      const t = store.tasks.find(x => x.id === b.id);
      if (!t) throw invalid('任务不存在', 404);
      const before = { ...t };
      if (b.status === 'verified' && t.delivery==='draft' && t.status==='draft_unknown') {
        t.status='draft_saved';
        t.manualDraftAt=Date.now();
      } else if (b.status==='unverify' && t.delivery==='draft' && t.status==='draft_saved' && t.manualDraftAt) {
        t.status='draft_unknown';
        delete t.manualDraftAt;
      } else if (b.status === 'done' && ['pending','filled','draft_saved','draft_unknown','publish_unknown'].includes(t.status)) {
        t.previousStatus = t.status;
        t.status = 'done';
      } else if (b.status === 'undo' && t.status === 'done') {
        t.status = t.previousStatus || (t.filledAt ? 'filled' : 'pending');
        delete t.previousStatus;
      } else throw invalid('任务状态已变更，请刷新后核对', 409);
      t.updatedAt = Date.now();
      try { save(F_STORE, store); }
      catch (err) {
        for (const k of Object.keys(t)) if (!(k in before)) delete t[k];
        Object.assign(t,before);
        throw err;
      }
      return reply({ ok:true, tasks:store.tasks, tasksRevision });
    }
    if (p === '/api/accounts/manual' && req.method === 'POST') {
      const b = await body(req);
      if (PF.pBy(b.key)) {
        if (!accounts[b.key]) accounts[b.key] = { platform: b.key, works: [], worksCount: 0 };
        accounts[b.key].account = b.name || '';
        if ('followers' in b) accounts[b.key].followers = b.followers;
        save(F_ACCOUNTS, accounts);
      }
      return reply({ ok: true, accounts: publicAccounts() });
    }

    /* --- 打开发布页 --- */
    if (p === '/api/open') {
      const key = u.searchParams.get('platform');
      const pl = PF.pBy(key);
      if (!pl) return reply({ ok: false, error: '未知平台' }, 400);
      if (!(await cdp.reachable())) {
        await ensureBrowser();
        if (!(await cdp.reachable())) return reply({ ok: false, error: '浏览端窗口没启动' });
      }
      const demo = u.searchParams.get('demo') === '1';
      const relogin = key === 'wechat' && accounts.wechat?.loginExpired;
      const url = demo ? ('http://127.0.0.1:' + PORT + '/__demo?platform=' + key)
        : relogin ? pl.url : ((store.settings.urls && store.settings.urls[key]) || pl.url);
      if (!demo && realPlatform(url)?.key !== key) throw invalid('请在设置中核对该平台的创作页地址');
      const exist = demo ? await cdp.findPage(pg => pg.url === url) : await pageFor(key, true);
      if (exist && (demo || !String(exist.url).includes('/__demo'))) { await cdp.activate(exist.id); return reply({ ok: true, reused: true }); }
      await cdp.openTab(url);
      if (!demo) { opened[key] = 1; save(F_OPENED, opened); }
      return reply({ ok: true, opened: url, demo: demo });
    }

    if (p === '/api/demo/rehearse' && req.method === 'POST') {
      const {platform} = await body(req);
      return reply(await withEditorLock(()=>rehearseDemo(platform)));
    }
    if ((p === '/api/tasks/start' || p === '/api/tasks') && req.method === 'POST') {
      const b = await body(req, 36 * 1024 * 1024);
      const incoming = prepareIncoming(b);
      if (p === '/api/tasks') {
        const results = await runPush(incoming, b.autoOpen, null, req);
        return reply({ ok:true, results, tasks:store.tasks, tasksRevision });
      }
      const job = createPushJob(incoming);
      runPush(incoming, b.autoOpen, job, req).catch(() => {
        job.status = 'failed';
        job.error = '处理已中断，请核对台账和平台草稿箱。剩余任务未自动重试。';
        job.finishedAt = Date.now();
        lastError = job.error;
      });
      return reply({ ok:true, jobId:job.id, job, serverTime:Date.now(),
        ...(b.incrementalTasks && b.tasksRevision ? ledgerUpdate(b.tasksRevision) : {}) });
    }
    if (p === '/api/tasks/skip' && req.method === 'POST') {
      const {jobId,id}=await body(req,4096);
      const job=pushJobs.get(jobId);
      const item=job?.items.find(it=>it.id===id);
      if (job?.status!=='running'||item?.state!=='running'||!item.canSkip||item.skipRequested||item.delivery!=='draft')
        throw invalid('当前步骤已变化，无法跳过。请查看最新进度。',409);
      Object.assign(item,{skipRequested:true,canSkip:false,step:'正在等已发出的配图请求结束，随后跳过本站…',stepAt:Date.now()});
      return reply({ok:true});
    }
    if (p === '/api/push-progress' && req.method === 'GET') {
      const job = pushJobs.get(u.searchParams.get('jobId'));
      if (!job) throw invalid('找不到推送任务进度', 404);
      return reply({ ok:true, job, serverTime:Date.now(),
        ...(job.status==='running'||u.searchParams.get('summary')==='1' ? {tasksRevision} : ledgerUpdate(u.searchParams.get('since'))) });
    }
    if (p === '/api/fill-pending' && req.method === 'POST') {
      const b=await body(req);
      checkTasksRevision(b);
      const result = await fillPending(true);
      return reply({ ok:true, tasks:store.tasks, tasksRevision, ...result });
    }
    if (p === '/api/reopen') {
      if (!(await cdp.reachable())) return reply({ ok: false, error: '浏览端窗口未连接' });
      const url = 'http://127.0.0.1:' + PORT + '/';
      const exist = await cdp.findPage(function (x) { return (x.url || '').indexOf('127.0.0.1:' + PORT) >= 0; });
      if (exist) await cdp.activate(exist.id); else await cdp.openTab(url);
      return reply({ ok: true });
    }
    /* 只清除自检创作页和演示账号，保留正式台账。 */
    if (p === '/api/demo/cleanup' && req.method === 'POST') {
      requireIdle();
      const pages = await cdp.pages();
      for (const pg of pages) {
        if ((pg.url || '').startsWith('http://127.0.0.1:' + PORT + '/__demo?')) {
          try { await cdp.browserCommand('Target.closeTarget', { targetId: pg.id }); } catch (e) {}
        }
      }
      Object.keys(accounts).forEach(function (k) {
        if (accounts[k].demo || (accounts[k].url || '').indexOf('/__demo') >= 0) delete accounts[k];
      });
      save(F_ACCOUNTS, accounts);
      return reply({ ok: true, accounts: publicAccounts(), tasks: store.tasks });
    }
    if (p === '/api/tasks/clear' && req.method === 'POST') {
      const b = await body(req);
      requireIdle();
      checkTasksRevision(b);
      createBackup('pre_restore');
      commitStore({ ...store, tasks:[] });
      draftTabs.clear();
      return reply({ ok:true, tasks:[], tasksRevision });
    }

    /* --- 一键发布：必须总开关打开 + 前端二次确认 + 内容已填入 --- */
    if ((p === '/api/publish' || p === '/api/publish/batch') && req.method === 'POST') {
      const b = await body(req);
      if (store.settings.allowPublish !== true) throw invalid('一键发布总开关未打开', 403);
      if (b.confirm !== true) throw invalid('缺少二次确认');
      const single = p === '/api/publish';
      const ids = single ? [b.id] : b.ids;
      if (!Array.isArray(ids) || !ids.length) throw invalid('没有待发布的任务');
      const results = await withEditorLock(async () => {
        const out = [];
        if (!single) {
          // 开始第一篇前先查整批指定封面。排队期间仍可能换图，逐项发布前还会复核。
          for (const id of new Set(ids)) {
            const t = store.tasks.find(x=>x.id===id);
            if (t?.coverFile && !manualOnly(t) && (!await verifiedCover(t) || !await verifiedTaskTab(t)))
              throw invalid('有指定封面未通过核对，已停止整批发布，请检查原编辑页',409);
          }
        }
        for (const id of new Set(ids)) {
          const t = store.tasks.find(x => x.id === id);
          if (!t || manualOnly(t) || t.status !== 'filled' || !store.settings.allowPublish) {
            const reason = !t ? '任务不存在' : manualOnly(t) ? '草稿任务只能由你手动发布' : '仅支持发布已填入且开启发布的任务，请核对平台';
            if (single) throw invalid(reason, t ? 409 : 404);
            out.push({ id, ok:false, reason });
            continue;
          }
          const r = await publishOne(t);
          applyPublishResult(t, r);
          auth.audit(req,PF.pBy(t.platform).name+' · '+(r.confirmed?'平台确认发布':'平台发布未确认'),!!r.confirmed);
          save(F_STORE, store);
          out.push({ ...r, id });
        }
        return out;
      });
      const result = results[0];
      return reply(single ? { ok:result.ok, result, error:result.ok ? undefined : result.reason, tasks:store.tasks } :
        { ok:true, results, tasks:store.tasks });
    }

    /* --- 字段点选校准（优先定位编辑页并按 pageId 绑定，避免多标签页错位） --- */
    if (p === '/api/pick/start') {
      const key = u.searchParams.get('platform');
      const rawField = u.searchParams.get('field') || 'title';
      // 统一成 title / body / cover / publish，避免前端传 editorTitle 被误判成正文框
      const field = (rawField === 'title' || rawField === 'editorTitle') ? 'title'
        : (rawField === 'publish' ? 'publish'
        : (rawField === 'cover' || rawField === 'coverInput') ? 'cover' : 'body');
      const page = await pageFor(key, true);
      if (!page) return reply({ ok: false, error: '请先在浏览端打开这个平台的页面（点卡片右上角 ↗）' });
      try {
        await cdp.evaluate(page, PF.pickStartExpr(field), 9000);
        pickState = { platform: key, field: field, pageId: page.id, startedAt: Date.now() };
        await cdp.activate(page.id);
        const hintTarget = field === 'title' ? '标题输入框' : field === 'publish' ? '发布按钮（校准不会真的发布）' : field === 'cover' ? '封面上传控件' : '正文输入框';
        return reply({ ok: true, hint: '回到浏览端窗口，点一下' + hintTarget });
      } catch (e) { return reply({ ok: false, error: e.message }); }
    }
    if (p === '/api/pick/result') {
      if (!pickState) return reply({ ok: true, done: false });
      const pagesNow = await cdp.pages().catch(function () { return []; });
      const page = (pickState.pageId && pagesNow.find(function (x) { return x.id === pickState.pageId; })) || await pageFor(pickState.platform, true);
      if (!page) return reply({ ok: true, done: false, error: '页面已关闭' });
      try {
        const r = await cdp.evaluate(page, PF.PICK_READ, 9000);
        if (!r || !r.selector) return reply({ ok: true, done: false });
        const k = pickState.platform, f = pickState.field;
        rules[k] = rules[k] || {};
        if (f === 'publish') {
          // 发布常常是「点发表 → 弹窗里再点确认」，所以按顺序存多步，最多 4 步
          const cur = Array.isArray(rules[k].publish) ? rules[k].publish : [];
          rules[k].publish = cur.concat([r.selector]).slice(0, 4);
        } else if (f === 'cover') {
          rules[k].coverInput = r.selector;
        } else {
          rules[k][f === 'title' ? 'editorTitle' : 'editorBody'] = r.selector;
        }
        rules[k].updatedAt = Date.now();
        save(F_RULES, rules);
        pickState = null;
        return reply({ ok: true, done: true, field: f, selector: r.selector, tag: r.tag, text: r.text, rules: rules });
      } catch (e) { return reply({ ok: true, done: false, error: e.message }); }
    }
    if (p === '/api/pick/cancel') {
      if (pickState) {
        const pagesNow = await cdp.pages().catch(function () { return []; });
        const page = (pickState.pageId && pagesNow.find(function (x) { return x.id === pickState.pageId; })) || await pageFor(pickState.platform, true);
        if (page) { try { await cdp.evaluate(page, PF.PICK_CANCEL, 9000); } catch (e) {} }
      }
      pickState = null; return reply({ ok: true });
    }
    if (p === '/api/rules' && req.method === 'POST') {
      const b = await body(req);
      if (b.rules && typeof b.rules === 'object') { rules = b.rules; save(F_RULES, rules); }
      return reply({ ok: true, rules: rules });
    }
    if (p === '/api/rules/reset' && req.method === 'POST') {
      const b = await body(req);
      if (b.platform && rules[b.platform]) { delete rules[b.platform]; save(F_RULES, rules); }
      return reply({ ok: true, rules: rules });
    }
    if (p === '/api/rules/publish' && req.method === 'POST') {
      const b = await body(req), k = b.platform;
      if (k && rules[k]) {
        if (b.clear === true) delete rules[k].publish;
        else if (Number.isInteger(b.remove) && Array.isArray(rules[k].publish)) rules[k].publish.splice(b.remove, 1);
        save(F_RULES, rules);
      }
      return reply({ ok: true, rules: rules });
    }

    /* --- 功能自检：真的往一个模拟编辑器里写字，再读回来比对 --- */
    if (p === '/api/selftest') {
      if (!(await cdp.reachable())) return reply({ ok: false, error: '浏览端窗口未连接' });
      const testUrl = 'http://127.0.0.1:' + PORT + '/__selftest';
      let page = await cdp.findPage(function (x) { return (x.url || '').indexOf('/__selftest') >= 0; });
      if (!page) {
        await cdp.openTab(testUrl);
        for (let i = 0; i < 12; i++) {
          await new Promise(function (r) { setTimeout(r, 300); });
          page = await cdp.findPage(function (x) { return (x.url || '').indexOf('/__selftest') >= 0; });
          if (page) break;
        }
      }
      if (!page) return reply({ ok: false, error: '自测页没打开' });
      const task = { title: '稿流自测标题', body: '第一段：这是浏览端自动写入的正文。\n第二段：用来验证填表闭环确实生效。' };
      const rule = { editorTitle: ['#title'], editorBody: ['#editor'] };
      let fill = null, verify = null, pass = false;
      for (let i = 0; i < 12; i++) {
        try {
          fill = await cdp.evaluate(page, PF.fillExpr(task, rule), 9000);
          verify = await cdp.evaluate(page, '(function(){var a=document.querySelector("#title"),b=document.querySelector("#editor");return {title:a?a.value:"",body:b?b.innerText:""};})()', 9000);
          pass = !!(verify && verify.title === task.title && String(verify.body).indexOf('浏览端自动写入') >= 0);
          if (pass) break;
        } catch (e) { /* 页面还没渲染完，下一轮再试 */ }
        await new Promise(function (r) { setTimeout(r, 350); });
      }
      // 顺带验证「点选校准」能否生成可用选择器
      let pick = null;
      try {
        await cdp.evaluate(page, PF.pickStartExpr('title'), 9000);
        await cdp.evaluate(page, '(function(){var e=document.querySelector("#title");if(e)e.dispatchEvent(new MouseEvent("click",{bubbles:true}));})()', 9000);
        pick = await cdp.evaluate(page, PF.PICK_READ, 9000);
      } catch (e) { pick = { error: e.message }; }
      return reply({ ok: true, pass: pass, fill: fill, verify: verify, pick: pick, pickPass: !!(pick && pick.selector) });
    }

    return reply({ ok: false, error: 'not found' }, 404);
  } catch (e) {
    if (e.statusCode===409 && e.duplicateDrafts)
      return reply({ok:false,error:e.message,duplicateDrafts:e.duplicateDrafts,tasksRevision},409);
    return reply({ ok: false, error: e.message }, e.statusCode || 500);
  }
});

/* 启动后把上次打开过的平台创作页重新开回来。
   登录态一直留在本机 profile 里，这里只是把标签页恢复，
   免得首页 8 张卡片全空、被误以为「又要重新登录」。 */
async function restoreTabs() {
  if (store.settings.restoreTabs === false) return;
  const keys = Object.keys(opened || {}).filter(function (k) { return opened[k] && PF.pBy(k); });
  if (!keys.length) return;
  const urls = (store.settings && store.settings.urls) || {};
  let n = 0;
  for (const k of keys) {
    try {
      if (await pageFor(k, false)) continue;
      await cdp.openTab(urls[k] || PF.pBy(k).url);
      n++;
      await new Promise(function (r) { setTimeout(r, 350); });
    } catch (e) { /* 单个平台打不开不影响其它 */ }
  }
  if (n) console.log('[稿流] 已恢复上次打开的 ' + n + ' 个平台页（沿用本机登录态，无需重登）');
}

server.on('upgrade',remote.upgrade);
server.on('error', function (err) {
  if (err && err.code === 'EADDRINUSE') {
    console.error('[稿流] 端口 ' + PORT + ' 已被占用，请检查是否已启动另一个实例，或通过环境变量 PORT 指定其他端口。');
  } else {
    console.error('[稿流] 服务启动失败:', err && err.message ? err.message : err);
  }
  process.exit(1);
});

server.listen(PORT, HOST, async function () {
  console.log('');
  console.log('  稿流 · 自媒体工作台');
  console.log('  工作台地址: http://' + (HOST === '0.0.0.0' ? '0.0.0.0' : HOST) + ':' + PORT + '/');
  console.log('  数据目录:   ' + DATA);
  console.log('  浏览端调试: http://127.0.0.1:' + CDP_PORT + ' (仅容器/本机内部)');
  if (VNC_PORT) console.log('  远程浏览器: 通过工作台登录后访问');
  if (auth.enabled) console.log('  访问鉴权:   单管理员模式');
  console.log('');
  if (process.env.NO_BROWSER !== '1') {
    try {
      await ensureBrowser();
      if (await cdp.reachable()) await restoreTabs();
    } catch (err) { lastError = '浏览端启动失败：' + err.message; }
    const scheduledSync = () => syncAll().catch(err => { lastError = '同步失败：' + err.message; });
    setInterval(scheduledSync, 12000);
    setTimeout(scheduledSync, 2500);
  }
  setTimeout(ensureDailyBackup, 3000);
  setInterval(ensureDailyBackup, 6 * 3600 * 1000);
});

function shutdown() {
  remote.close();
  if (browserChild && !browserChild.killed) { try { browserChild.kill(); } catch (e) {} }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
