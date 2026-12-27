'use strict';
/* 稿流 · URL 抓取导入、封面本地存储与防盗链图片预览代理
   零外部依赖（Node 22+ 原生 fetch / dns / fs / crypto）。
   安全约束：
   - 所有外链请求（文章抓取、封面下载、图片代理）均做公网地址校验（SSRF 防护），禁止访问内网/回环/元数据 IP。
   - 封面文件读写严格限定在 data/covers 目录，文件名仅允许安全字符，防止路径穿越。
*/
const fs = require('fs');
const path = require('path');
const dns = require('dns').promises;
const net = require('net');
const crypto = require('crypto');
const FMT = require('./formatter');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_HTML_BYTES = 8 * 1024 * 1024;

/* ---------------- SSRF 防护：仅允许公网 http/https ---------------- */
function isPrivateIPv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(function (n) { return isNaN(n) || n < 0 || n > 255; })) return true;
  if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
  if (parts[0] === 169 && parts[1] === 254) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  if (parts[0] >= 224) return true;
  return false;
}
function isPrivateIP(ip) {
  const kind = net.isIP(ip);
  if (kind === 4) return isPrivateIPv4(ip);
  if (kind === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:')) return true;
    if (lower.startsWith('::ffff:')) return isPrivateIPv4(lower.slice(7));
    return false;
  }
  return true;
}

function normalizeInputUrl(rawUrl) {
  let s = String(rawUrl || '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  if (!s) return '';
  // 兼容微信客户端复制的「标题 + 链接」混合文本，自动提取其中的 http/https 链接
  const hit = s.match(/https?:\/\/[^\s<>"'，。！？；）】》」』]+/i);
  if (hit) {
    s = hit[0];
  } else if (/^(mp\.weixin\.qq\.com|www\.|zhuanlan\.zhihu\.com|juejin\.cn|blog\.csdn\.net)/i.test(s)) {
    s = 'https://' + s.split(/\s+/)[0];
  }
  // 还原被复制转义的 &amp; 并剥离尾部意外粘上的中文标点
  s = s.replace(/&amp;/gi, '&').replace(/[，。！？；）】》」』,.;!?]+$/, '');
  return s;
}

async function assertPublicHttpUrl(rawUrl) {
  const cleaned = normalizeInputUrl(rawUrl);
  let u;
  try { u = new URL(cleaned); } catch (e) { throw new Error('无效的 URL 地址（请确认包含完整链接）'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('仅支持 http / https 链接');
  }
  const host = u.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('安全拦截：禁止访问本地或内网地址');
  }
  if (net.isIP(host)) {
    if (isPrivateIP(host)) throw new Error('安全拦截：禁止访问私网 IP');
    return u;
  }
  let records;
  try { records = await dns.lookup(host, { all: true }); }
  catch (e) { throw new Error('域名解析失败: ' + host); }
  if (!records || !records.length) throw new Error('域名无有效解析记录');
  for (const rec of records) {
    if (isPrivateIP(rec.address)) throw new Error('安全拦截：目标域名解析到内网地址');
  }
  return u;
}

async function safeFetch(rawUrl, opts) {
  opts = opts || {};
  let current = await assertPublicHttpUrl(rawUrl);
  for (let hop = 0; hop < 8; hop++) {
    // 超时应覆盖正文下载。fetch 在响应头到达时就会返回。
    const res = await fetch(current.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(opts.timeoutMs || 15000),
      headers: Object.assign({
        'User-Agent': UA,
        'Accept': opts.accept || '*/*',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
      }, opts.headers || {})
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return res;
      if (res.body) await res.body.cancel();
      current = await assertPublicHttpUrl(new URL(loc, current).toString());
      continue;
    }
    return res;
  }
  throw new Error('重定向次数过多');
}

async function readLimitedBuffer(res, maxBytes) {
  const len = Number(res.headers.get('content-length') || 0);
  if (len && len > maxBytes) {
    if (res.body) await res.body.cancel();
    throw new Error('远程资源超过大小限制');
  }
  if (!res.body) return Buffer.alloc(0);
  const chunks = [];
  let total = 0;
  for await (const chunk of res.body) {
    total += chunk.length;
    if (total > maxBytes) throw new Error('远程资源超过大小限制');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/* ---------------- 封面图本地存储 ---------------- */
const MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp'
};
const EXT_TO_MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp'
};

function ensureSubDir(dataDir, sub) {
  const dir = path.join(dataDir, sub);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function ensureCoversDir(dataDir) { return ensureSubDir(dataDir, 'covers'); }
function ensureMediaDir(dataDir) { return ensureSubDir(dataDir, 'media'); }

function detectImageMime(buf, hintMime) {
  const cleanHint = String(hintMime || '').split(';')[0].trim().toLowerCase();
  if (buf && buf.length >= 12) {
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'image/gif';
    if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 && buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) return 'image/webp';
    if (buf[0] === 0x42 && buf[1] === 0x4d) return 'image/bmp';
  }
  if (MIME_TO_EXT[cleanHint]) return cleanHint;
  return '';
}

function saveImageBuffer(dataDir, sub, prefix, urlBase, buf) {
  if (!buf || !buf.length) throw new Error('图片内容为空');
  if (buf.length > MAX_IMAGE_BYTES) throw new Error('图片不能超过 25MB');
  const cleanMime = detectImageMime(buf);
  if (!cleanMime) throw new Error('图片内容无效或格式不受支持，请使用 JPG、PNG、WebP、GIF 或 BMP');
  const ext = MIME_TO_EXT[cleanMime];
  const dir = ensureSubDir(dataDir, sub);
  // 按内容 SHA-256 命名，同一张图重复导入天然去重不占额外磁盘空间
  const hash16 = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
  const name = prefix + '_' + hash16 + ext;
  const fullPath = path.join(dir, name);
  if (!fs.existsSync(fullPath)) fs.writeFileSync(fullPath, buf);
  return { name: name, url: urlBase + name, filePath: fullPath, size: buf.length, mime: cleanMime };
}

function saveMediaBuffer(dataDir, buf) {
  return saveImageBuffer(dataDir, 'media', 'img', '/api/media/', buf);
}

function saveCoverBuffer(dataDir, buf) {
  return saveImageBuffer(dataDir, 'covers', 'cover', '/api/cover/', buf);
}

function saveImageFromDataUrl(dataDir, sub, prefix, urlBase, dataUrl) {
  const m = String(dataUrl || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!m) throw new Error('无效的图片 DataURL 格式');
  const mime = m[1].toLowerCase();
  if (!MIME_TO_EXT[mime]) throw new Error('仅支持 jpg / png / webp / gif / bmp 图片');
  const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  return saveImageBuffer(dataDir, sub, prefix, urlBase, buf);
}

function saveCoverFromDataUrl(dataDir, dataUrl) {
  return saveImageFromDataUrl(dataDir, 'covers', 'cover', '/api/cover/', dataUrl);
}

function saveMediaFromDataUrl(dataDir, dataUrl) {
  return saveImageFromDataUrl(dataDir, 'media', 'img', '/api/media/', dataUrl);
}

async function downloadCoverFromUrl(dataDir, imgUrl) {
  const res = await safeFetch(imgUrl, { accept: 'image/*,*/*;q=0.8', timeoutMs: 12000 });
  if (!res.ok) throw new Error('下载封面图失败: HTTP ' + res.status);
  const ct = String(res.headers.get('content-type') || '').toLowerCase();
  if (ct && !ct.startsWith('image/') && !ct.includes('octet-stream')) {
    throw new Error('目标地址不是图片');
  }
  const buf = await readLimitedBuffer(res, MAX_IMAGE_BYTES);
  return saveCoverBuffer(dataDir, buf);
}

async function downloadMediaFromUrl(dataDir, imgUrl) {
  const res = await safeFetch(imgUrl, { accept: 'image/jpeg,image/png,image/webp,image/gif,image/bmp,*/*;q=0.5', timeoutMs: 12000 });
  if (!res.ok) throw new Error('下载配图失败: HTTP ' + res.status);
  const ct = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (ct && !ct.startsWith('image/') && ct !== 'application/octet-stream') throw new Error('目标地址不是图片');
  const buf = await readLimitedBuffer(res, MAX_IMAGE_BYTES);
  return saveMediaBuffer(dataDir, buf);
}

/* 把 URL 导入正文中的外部图片批量下载落地为本地 /api/media/...（最多 30 张，4 并发），
   彻底绕开公众号防盗链，并确保推送到微信/知乎/头条/百家号/值得买时配图全自动转存不丢失。 */
async function localizeMarkdownImages(dataDir, markdown) {
  const re = /!\[([^\]\n]*)\]\((https?:\/\/[^)\s]+)(\s+"[^"]*")?\)/gi;
  const urls = [];
  const seen = {};
  let m;
  while ((m = re.exec(markdown))) {
    if (!seen[m[2]]) { seen[m[2]] = 1; urls.push(m[2]); }
  }
  if (!urls.length) return { markdown: markdown, localized: 0, total: 0, firstMedia: null };
  const map = {};
  const total = urls.length;
  if (total > 30) urls.length = 30;
  let localized = 0, cursor = 0;
  async function worker() {
    while (cursor < urls.length) {
      const idx = cursor++;
      const u = urls[idx];
      try {
        const med = await downloadMediaFromUrl(dataDir, u);
        map[u] = med;
        localized++;
      } catch (e) { /* 单张失败保留原 URL，不阻断整体导入 */ }
    }
  }
  const workers = [];
  for (let w = 0; w < Math.min(4, urls.length); w++) workers.push(worker());
  await Promise.all(workers);
  // 以正文顺序选首张下载成功的配图，避免封面随网速改变。保留普通链接。
  const firstMedia = map[urls.find(function (u) { return map[u]; })] || null;
  const out = markdown.replace(re, function (all, alt, url, title) {
    return map[url] ? '![' + alt + '](' + map[url].url + (title || '') + ')' : all;
  });
  return { markdown: out, localized: localized, total: total, firstMedia: firstMedia };
}

function resolveSafeFile(dataDir, sub, fileName) {
  const clean = String(fileName || '');
  if (!/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp|gif|bmp)$/i.test(clean)) return null;
  const dir = ensureSubDir(dataDir, sub);
  // 回收站保留原地址，离线暂存稿重新打开时仍能显示、推送和恢复。
  let full = path.join(dir, clean);
  if (!fs.existsSync(full)) full = path.join(dataDir,'media-trash',sub,clean);
  if (!fs.existsSync(full) || !fs.lstatSync(full).isFile()) return null;
  const ext = path.extname(clean).toLowerCase();
  return { filePath: full, mime: EXT_TO_MIME[ext] || 'image/jpeg' };
}

function resolveCoverFile(dataDir, fileName) {
  return resolveSafeFile(dataDir, 'covers', fileName) || resolveSafeFile(dataDir, 'media', fileName);
}

function resolveMediaFile(dataDir, fileName) {
  return resolveSafeFile(dataDir, 'media', fileName);
}

/* ---------------- 防盗链图片代理 ---------------- */
async function proxyImage(rawUrl) {
  const res = await safeFetch(rawUrl, { accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8', timeoutMs: 12000 });
  if (!res.ok) {
    const err = new Error('图片拉取失败: HTTP ' + res.status);
    err.statusCode = 502;
    throw err;
  }
  const ct = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!ct.startsWith('image/')) {
    const err = new Error('目标资源不是图片类型');
    err.statusCode = 415;
    throw err;
  }
  const buf = await readLimitedBuffer(res, MAX_IMAGE_BYTES);
  return { buffer: buf, mime: ct };
}

/* ---------------- 文章 HTML 提取与公众号专项解析 ---------------- */
async function fetchArticlePage(url) {
  const res = await safeFetch(url, { accept: 'text/html,application/xhtml+xml,*/*;q=0.8', timeoutMs: 15000 });
  if (!res.ok) {
    if (res.body) await res.body.cancel();
    throw new Error('拉取页面失败: HTTP ' + res.status);
  }
  const buf = await readLimitedBuffer(res, MAX_HTML_BYTES);
  const charset = /charset\s*=\s*["']?([a-z\d_-]+)/i;
  const declared = charset.exec(res.headers.get('content-type') || '') || charset.exec(buf.toString('ascii', 0, 4096));
  let html;
  try { html = new TextDecoder(declared ? declared[1] : 'utf-8').decode(buf); }
  catch (e) { html = buf.toString('utf8'); }
  return { html, url: res.url || url };
}

function metaContent(html, key) {
  const tags = /<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  let tag;
  while ((tag = tags.exec(html))) {
    const name = tag[0].match(/\s(?:property|name)\s*=\s*(["'])(.*?)\1/i);
    if (!name || name[2].toLowerCase() !== key) continue;
    const content = tag[0].match(/\scontent\s*=\s*(["'])([\s\S]*?)\1/i);
    if (content) return FMT.decodeEntities(content[2]).trim();
  }
  return '';
}

function resolveArticleLinks(html, sourceUrl) {
  if (!sourceUrl || !html) return html;
  return html.replace(/<(?:img|a)\b[^>]*>/gi, function (tag) {
    return tag.replace(/\s(data-src|data-original|src|href)\s*=\s*(["'])(.*?)\2/gi, function (all, name, q, val) {
      if (!val || /^(?:data:|#|mailto:|tel:)/i.test(val)) return all;
      try {
        const url = new URL(FMT.decodeEntities(val), sourceUrl);
        return /^https?:$/.test(url.protocol) ? ' ' + name + '="' + url.href.replace(/&/g, '&amp;') + '"' : all;
      } catch (e) { return all; }
    });
  });
}

function extractBalancedElement(html, idAttr) {
  const re = new RegExp('<([a-zA-Z0-9]+)[^>]*\\sid\\s*=\\s*["\']' + idAttr + '["\'][^>]*>', 'i');
  const m = re.exec(html);
  if (!m) return '';
  const tag = m[1].toLowerCase();
  const start = m.index + m[0].length;
  const tokenRe = new RegExp('<(\\/?)' + tag + '\\b[^>]*>', 'gi');
  tokenRe.lastIndex = start;
  let depth = 1, tok;
  while ((tok = tokenRe.exec(html))) {
    if (tok[1] === '/') {
      depth--;
      if (depth === 0) return html.slice(start, tok.index);
    } else if (!/\/>$/.test(tok[0])) {
      depth++;
    }
  }
  return html.slice(start, start + 200000);
}

function isWechatBlockedHtml(html) {
  const s = String(html || '');
  return /wappoc_appmsgcaptcha|secitptpage|环境异常|当前环境异常|完成验证后即可继续访问|请在微信客户端打开链接/i.test(s) && !/id=["']js_content["']/i.test(s);
}

function extractWechatPictureList(html) {
  const urls = [];
  const seen = {};
  const m = String(html || '').match(/picture_page_info_list\s*=\s*\[([\s\S]*?)\]\.slice\(/i) ||
    String(html || '').match(/picture_page_info_list\s*=\s*\[([\s\S]*?)\];/i);
  const scope = m ? m[1] : '';
  if (!scope) return urls;
  const re = /cdn_url\s*:\s*JsDecode\(['"]([^'"]+)['"]\)|cdn_url\s*:\s*['"](https?:\/\/[^'"]+)['"]/gi;
  let r;
  while ((r = re.exec(scope))) {
    const raw = (r[1] || r[2] || '').replace(/\\x26/g, '&').replace(/\\\//g, '/').replace(/&amp;/gi, '&').trim();
    if (/^https?:\/\//i.test(raw) && !seen[raw]) { seen[raw] = 1; urls.push(raw); }
  }
  return urls;
}

function parseArticleHtml(html, sourceUrl) {
  const isWechat = /mp\.weixin\.qq\.com/i.test(sourceUrl || '');
  const blocked = isWechat && isWechatBlockedHtml(html);
  let title = metaContent(html, 'og:title') || metaContent(html, 'twitter:title');
  let author = metaContent(html, 'author') || metaContent(html, 'og:article:author');
  let summary = metaContent(html, 'description') || metaContent(html, 'og:description');
  let cover = metaContent(html, 'og:image') || metaContent(html, 'twitter:image');
  let contentHtml = '';

  if (isWechat) {
    if (!title) {
      const tm = html.match(/var\s+msg_title\s*=\s*['"]([^'"]+)['"]/) || html.match(/<h1[^>]*id=["']activity-name["'][^>]*>([\s\S]*?)<\/h1>/i);
      if (tm) title = FMT.decodeEntities(tm[1].replace(/<[^>]+>/g, '')).trim();
    }
    if (!author) {
      const am = html.match(/var\s+nickname\s*=\s*htmlDecode\(["']([^"']+)["']\)/) ||
        html.match(/var\s+nickname\s*=\s*["']([^"']+)["']/) ||
        html.match(/<a[^>]*id=["']js_name["'][^>]*>([\s\S]*?)<\/a>/i);
      if (am) author = FMT.decodeEntities(am[1].replace(/<[^>]+>/g, '')).trim();
    }
    if (!summary) {
      const dm = html.match(/var\s+msg_desc\s*=\s*htmlDecode\(["']([^"']+)["']\)/) ||
        html.match(/var\s+msg_desc\s*=\s*["']([^"']+)["']/);
      if (dm) summary = FMT.decodeEntities(dm[1]).trim();
    }
    if (!cover) {
      const cm = html.match(/var\s+msg_cdn_url\s*=\s*["']([^"']+)["']/);
      if (cm) cover = FMT.decodeEntities(cm[1]).trim();
    }
    contentHtml = extractBalancedElement(html, 'js_content');
    // 兼容微信公众号「图片/小绿书」文章（无 #js_content，图文存在 picture_page_info_list 与 #js_image_desc / content_noencode）
    if (!contentHtml || FMT.htmlToMarkdown(contentHtml).trim().length < 5) {
      const pics = extractWechatPictureList(html);
      const descEl = extractBalancedElement(html, 'js_image_desc') || '';
      const noEnc = html.match(/content_noencode\s*:\s*JsDecode\(['"]([\s\S]*?)['"]\)/i);
      const textPart = descEl ? descEl : (noEnc ? '<p>' + FMT.decodeEntities(noEnc[1].replace(/\\x0a|\\n/g, '<br>').replace(/\\x26/g, '&')) + '</p>' : (summary ? '<p>' + summary + '</p>' : ''));
      if (pics.length || textPart) {
        contentHtml = pics.map(function (u) { return '<p><img src="' + u + '" alt="配图"></p>'; }).join('') + textPart;
        if (!cover && pics.length) cover = pics[0];
      }
    }
  } else {
    if (!title) {
      const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      if (h1) title = FMT.decodeEntities(h1[1].replace(/<[^>]+>/g, '')).trim();
    }
    const art = html.match(/<article[^>]*>([\s\S]*?)<\/article>/i) || html.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
    contentHtml = art ? art[1] : (html.match(/<body[^>]*>([\s\S]*?)<\/body>/i) || ['', html.replace(/<(head|title)\b[^>]*>[\s\S]*?<\/\1>/gi, '')])[1];
  }

  contentHtml = resolveArticleLinks(contentHtml, sourceUrl);
  if (cover && sourceUrl && !/^https?:/i.test(cover)) {
    try { cover = new URL(cover, sourceUrl).toString(); } catch (e) {}
  }

  const markdown = blocked ? '' : FMT.htmlToMarkdown(contentHtml);
  const article = FMT.splitArticleTitle(markdown, { title });
  return { title: article.title, author: author || '', summary: summary || '', coverUrl: cover || '', markdown: article.raw, sourceUrl: sourceUrl, blocked: blocked };
}

/* CDP 兜底抓取：当直连 fetch 遇到反爬或前端渲染页时，用本机独立浏览端后台抓 DOM 后立即关掉标签 */
async function scrapeViaCDP(cdp, targetUrl) {
  if (!cdp || !(await cdp.reachable())) return null;
  const tabId = await cdp.openTab(targetUrl);
  if (!tabId) return null;
  try {
    let page = null;
    for (let i = 0; i < 20; i++) {
      await new Promise(function (r) { setTimeout(r, 400); });
      const pages = await cdp.pages();
      page = pages.find(function (p) { return p.id === tabId; });
      if (!page) continue;
      const ready = await cdp.evaluate(page, '(function(){return {rs:document.readyState,hasWx:!!(document.querySelector("#js_content")||document.querySelector("#js_image_desc"))};})()', 5000).catch(function () { return null; });
      if (ready && (ready.hasWx || (ready.rs === 'complete' && i >= 3))) {
        await new Promise(function (r) { setTimeout(r, 800); });
        break;
      }
    }
    if (!page) return null;
    const expr = '(function(){' +
      'function m(k){var e=document.querySelector("meta[property=\'"+k+"\'],meta[name=\'"+k+"\']");return e?(e.getAttribute("content")||"").trim():"";}' +
      'var bodyTxt=(document.body&&document.body.innerText)||"";' +
      'var isWx=/mp\\.weixin\\.qq\\.com/i.test(location.href);' +
      'var hasWxBox=!!(document.querySelector("#js_content")||document.querySelector("#js_image_desc"));' +
      'if(isWx && !hasWxBox && /环境异常|完成验证|链接已失效|内容已被发布者删除|请在微信客户端打开/.test(bodyTxt)){' +
        'return {blocked:true,msg:bodyTxt.replace(/\\s+/g," ").trim().slice(0,80)};' +
      '}' +
      'var title=(document.querySelector("#activity-name,h1")&&document.querySelector("#activity-name,h1").innerText.trim())||m("og:title")||document.title;' +
      'var author=(document.querySelector("#js_name,[rel=author]")&&document.querySelector("#js_name,[rel=author]").innerText.trim())||m("author")||"";' +
      'var summary=m("description")||m("og:description")||"";' +
      'var cover=m("og:image")||"";' +
      'var box=document.querySelector("#js_content,#js_image_desc,.Post-RichTextContainer,.markdown-body,#content_views,.article-detail,.article-content,.post-content,article,main")||document.body;' +
      'var clone=box.cloneNode(true);' +
      'clone.querySelectorAll("img").forEach(function(im){var s=im.getAttribute("data-src")||im.getAttribute("data-original")||im.src;if(s)im.setAttribute("src",s);});' +
      'var picHtml="";' +
      'if(isWx && !document.querySelector("#js_content") && Array.isArray(window.picture_page_info_list)){' +
        'picHtml=window.picture_page_info_list.map(function(x){return x&&x.cdn_url?("<p><img src=\\""+x.cdn_url+"\\" alt=\\"配图\\"></p>"):"";}).join("");' +
      '}' +
      'return {title:title,author:author,summary:summary,coverUrl:cover,base:document.baseURI,html:picHtml+clone.innerHTML};' +
      '})()';
    const data = await cdp.evaluate(page, expr, 12000);
    if (data && data.blocked) return { blocked: true, blockedMsg: data.msg || '微信触发了安全验证或链接已失效' };
    if (!data || !data.html) return null;
    const base = data.base || targetUrl;
    let cover = data.coverUrl || '';
    if (cover) { try { cover = new URL(cover, base).href; } catch (e) {} }
    const article = FMT.splitArticleTitle(FMT.htmlToMarkdown(resolveArticleLinks(data.html, base)), {title: data.title});
    return {
      title: article.title,
      author: data.author || '',
      summary: data.summary || '',
      coverUrl: cover,
      markdown: article.raw,
      sourceUrl: targetUrl,
      via: 'cdp'
    };
  } finally {
    await cdp.closeTab(tabId);
  }
}

async function importFromUrl(dataDir, rawUrl, cdp) {
  const u = await assertPublicHttpUrl(rawUrl);
  let parsed = null;
  let fetchErr = null;
  try {
    const page = await fetchArticlePage(u.toString());
    parsed = parseArticleHtml(page.html, page.url);
    parsed.via = 'fetch';
  } catch (e) {
    fetchErr = e;
  }

  // 若直连未拿到有效正文或遇到微信反爬验证页，尝试走 CDP 浏览端兜底
  let blockedReason = (parsed && parsed.blocked) ? '微信拦截了直连抓取（环境异常验证）' : '';
  if ((!parsed || parsed.blocked || !parsed.markdown || parsed.markdown.length < 30) && cdp) {
    try {
      const cdpRes = await scrapeViaCDP(cdp, u.toString());
      if (cdpRes && cdpRes.blocked) {
        blockedReason = cdpRes.blockedMsg || '微信触发了安全验证或该预览链接已失效';
      } else if (cdpRes && cdpRes.markdown && cdpRes.markdown.length >= (parsed && !parsed.blocked ? parsed.markdown.length : 0)) {
        parsed = cdpRes;
        blockedReason = '';
      }
    } catch (e) { /* CDP 兜底失败时保留 fetch 结果 */ }
  }

  if (!parsed || parsed.blocked || !parsed.markdown) {
    const why = blockedReason || (fetchErr ? fetchErr.message : '链接可能需要登录、已失效或正文为空');
    throw new Error('未能从该链接提取到正文（' + why + '）。若是未发布的公众号预览链接或触发微信验证，建议直接全选复制文章后点「剪贴板导入」');
  }

  // 把正文中的外链配图下载到本地 data/media/，避免防盗链并在推送多平台时自动上传
  let imgLocalized = { markdown: parsed.markdown, localized: 0, total: 0, firstMedia: null };
  if (parsed.markdown && /!\[[^\]]*\]\(https?:\/\//i.test(parsed.markdown)) {
    try {
      imgLocalized = await localizeMarkdownImages(dataDir, parsed.markdown);
    } catch (e) {}
  }

  // 若提取到了封面图，自动下载存到本地 data/covers/，既避开防盗链又能直接供 CDP 封面自动填入使用
  let localCover = null;
  if (parsed.coverUrl) {
    try {
      localCover = await downloadCoverFromUrl(dataDir, parsed.coverUrl);
    } catch (e) { /* 下载封面失败不影响正文导入 */ }
  }
  if (!localCover && imgLocalized.firstMedia) {
    localCover = imgLocalized.firstMedia;
  }

  return {
    title: parsed.title,
    author: parsed.author,
    summary: parsed.summary,
    raw: imgLocalized.markdown,
    coverUrl: localCover ? localCover.url : parsed.coverUrl,
    coverFile: localCover ? localCover.name : '',
    localizedImages: imgLocalized.localized,
    totalImages: imgLocalized.total,
    via: parsed.via || 'fetch'
  };
}

module.exports = {
  assertPublicHttpUrl,
  detectImageMime,
  saveCoverFromDataUrl,
  saveMediaFromDataUrl,
  saveMediaBuffer,
  downloadMediaFromUrl,
  downloadCoverFromUrl,
  localizeMarkdownImages,
  resolveCoverFile,
  resolveMediaFile,
  proxyImage,
  fetchArticlePage,
  metaContent,
  extractBalancedElement,
  parseArticleHtml,
  importFromUrl
};
