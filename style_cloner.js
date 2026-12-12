'use strict';
/* 稿流 · 他人排版风格 1:1 DOM 骨架克隆引擎 v2（零外部依赖）
   核心升级：
   1) 不再只是近似猜颜色/选模板，而是直接对目标文章执行「真·1:1 DOM 骨架捕获 + 全节点 Computed Style 内联化」
   2) 自动向上包住公众号（秀米 / 135 / 原生编辑）多层 <section> 装饰标题盒、自动识别 01/02/一/二 编号转为递增占位符 {{NUM2}}/{{NUM}}/{{CN_NUM}}
   3) 同步捕获最多 3 组候选 H2 标题骨架、引用/导语卡片骨架、装饰分割线骨架、正文两端对齐/行距/字间距、重点加粗与图注真实 CSS
   4) 兼容两种入口：文章 URL（浏览端 CDP 真实像素采样 + 直连 HTML 兜底）与直接 Ctrl+V 粘贴富文本
*/
const IMP = require('./importer');

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

function parseColorToRgb(str) {
  const s = String(str || '').trim().toLowerCase();
  if (!s || s === 'transparent' || s === 'inherit' || s === 'initial' || s === 'none') return null;
  let m = s.match(/^#([0-9a-f]{3})$/i);
  if (m) return [parseInt(m[1][0] + m[1][0], 16), parseInt(m[1][1] + m[1][1], 16), parseInt(m[1][2] + m[1][2], 16), 1];
  m = s.match(/^#([0-9a-f]{6})$/i);
  if (m) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16), 1];
  m = s.match(/^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)(?:\s*[,/]\s*([0-9.]+))?\s*\)/i);
  if (m) {
    const a = m[4] !== undefined ? Number(m[4]) : 1;
    if (a < 0.15) return null;
    return [clamp(Math.round(Number(m[1])), 0, 255), clamp(Math.round(Number(m[2])), 0, 255), clamp(Math.round(Number(m[3])), 0, 255), a];
  }
  return null;
}

function rgbToHex(r, g, b) {
  function h(n) { const x = clamp(Math.round(n), 0, 255).toString(16); return x.length < 2 ? '0' + x : x; }
  return '#' + h(r) + h(g) + h(b);
}

function colorSaturationAndLum(rgb) {
  const r = rgb[0] / 255, g = rgb[1] / 255, b = rgb[2] / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  return { sat: s, lum: l };
}

function isGoodAccent(rgb) {
  if (!rgb) return false;
  const sl = colorSaturationAndLum(rgb);
  return sl.sat >= 0.22 && sl.lum >= 0.12 && sl.lum <= 0.78;
}
function isDarkText(rgb) {
  if (!rgb) return false;
  const sl = colorSaturationAndLum(rgb);
  return sl.lum <= 0.45 && sl.sat <= 0.35;
}
function isLightBg(rgb) {
  if (!rgb) return false;
  const sl = colorSaturationAndLum(rgb);
  return sl.lum >= 0.88;
}

function pickTopKey(map, fallback) {
  let best = fallback || '', bestW = 0;
  Object.keys(map).forEach(function (k) {
    if (map[k] > bestW) { bestW = map[k]; best = k; }
  });
  return best;
}

function buildRhythmHint(stats) {
  const parts = [];
  const avg = Number(stats && stats.avgParaChars) || 0;
  if (avg > 0 && avg <= 55) parts.push('采用极短段落（每段约 ' + Math.round(avg) + ' 字，1~2 句话）');
  else if (avg > 55 && avg <= 105) parts.push('采用清爽中短段（每段约 ' + Math.round(avg) + ' 字，2~3 句话）');
  else if (avg > 105) parts.push('保持沉稳深度段落节奏（每段约 ' + Math.round(avg) + ' 字）');
  if (stats && stats.hasEmojiHeading) parts.push('二级小标题前可适度搭配简洁符号/Emoji 引导');
  if (stats && stats.hasQuote) parts.push('核心金句与章节导语使用引用块（> ）突出');
  if (stats && stats.hasStrong) parts.push('每段用 **加粗** 突出 1 处核心数据或结论');
  if (stats && stats.hasList) parts.push('并列要点优先用无序/有序列表梳理');
  if (!parts.length) return '保持清晰层级小标题、短段呼吸感与重点加粗突出';
  return parts.join('；') + '。';
}

/* 静态 HTML 骨架提取（用于 Ctrl+V 粘贴富文本片段与直连 HTML 兜底） */
function extractStaticBlueprints(contentHtml) {
  const bp = { h2Tpl: '', h3Tpl: '', quoteTpl: '', hrTpl: '', pAlign: '', strongCss: '', imgCss: '', figcaptionCss: '' };
  const h2Candidates = [];
  const seenSig = {};

  function cleanAttrs(html) {
    return String(html || '')
      .replace(/<(script|style|iframe|object|embed|form)\b[\s\S]*?<\/\1>/gi, '')
      .replace(/\s+(?:class|id|data-[a-z0-9_-]+|on[a-z]+)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .trim();
  }

  // 1) 从带 style 的 h2 / h3 抽标题骨架
  const hRe = /<(h2|h3)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let hm;
  while ((hm = hRe.exec(contentHtml))) {
    const tag = hm[1].toLowerCase();
    const attrs = hm[2] || '';
    const inner = hm[3] || '';
    const plain = inner.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (!plain || plain.length < 2 || plain.length > 36) continue;
    if (/关注|点赞|在看|往期|推荐阅读|免责声明/.test(plain)) continue;
    const styleM = attrs.match(/style\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (!styleM) continue;
    const st = styleM[1] || styleM[2] || '';
    const tpl = '<' + tag + ' style="' + st.replace(/"/g, "'") + '">{{TEXT}}</' + tag + '>';
    if (tag === 'h2' && !seenSig[st] && h2Candidates.length < 3) {
      seenSig[st] = 1;
      h2Candidates.push({ label: '原样标题 · ' + plain.slice(0, 10), tpl: tpl, sample: plain });
    } else if (tag === 'h3' && !bp.h3Tpl) {
      bp.h3Tpl = tpl;
    }
  }
  if (h2Candidates.length) bp.h2Tpl = h2Candidates[0].tpl;

  // 2) 从带 style 的 blockquote 抽引用卡片骨架
  const qm = contentHtml.match(/<blockquote\b([^>]*)>([\s\S]*?)<\/blockquote>/i);
  if (qm) {
    const sm = (qm[1] || '').match(/style\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (sm) {
      bp.quoteTpl = '<blockquote style="' + (sm[1] || sm[2]).replace(/"/g, "'") + '">{{CONTENT}}</blockquote>';
    }
  }

  // 3) 从带 style 的 hr 抽分割线骨架
  const hrm = contentHtml.match(/<hr\b([^>]*)\/?>/i);
  if (hrm) {
    const sm = (hrm[1] || '').match(/style\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (sm) bp.hrTpl = '<hr style="' + (sm[1] || sm[2]).replace(/"/g, "'") + '">';
  }

  // 4) 抽正文对齐、加粗、图片真实样式
  const alignM = contentHtml.match(/<p\b[^>]*style="[^"]*text-align\s*:\s*(justify|left|center)/i);
  if (alignM) bp.pAlign = alignM[1].toLowerCase();

  const strongM = contentHtml.match(/<(?:strong|b)\b[^>]*style="([^"]+)"/i);
  if (strongM && strongM[1].length < 220) bp.strongCss = strongM[1];

  const imgM = contentHtml.match(/<img\b[^>]*style="([^"]+)"/i);
  if (imgM && /border-radius|box-shadow|border:/i.test(imgM[1]) && imgM[1].length < 240) {
    bp.imgCss = 'max-width:100%;display:block;margin:0 auto;' + imgM[1].replace(/width\s*:\s*[^;]+;?/gi, '').replace(/height\s*:\s*[^;]+;?/gi, '');
  }

  return { blueprints: bp, h2Candidates: h2Candidates };
}

/* 静态高精度 HTML 样式分析（用于 Ctrl+V 粘贴富文本片段与直连 HTML 兜底） */
function extractStyleFromHtml(html, meta) {
  meta = meta || {};
  const raw = String(html || '');
  if (!raw.trim()) throw new Error('未检测到有效的富文本内容');

  let contentHtml = raw;
  const wxMatch = raw.match(/<div[^>]+id=["']js_content["'][^>]*>([\s\S]*?)<\/div>\s*(?:<script|<div[^>]+id=["']js_tags|<div[^>]+class=["']ct_mpda)/i);
  if (wxMatch) contentHtml = wxMatch[1];

  const accentWeights = {}, textWeights = {}, bgWeights = {};
  const fsWeights = {}, lhWeights = {}, lsWeights = {}, pgWeights = {}, radiusWeights = {};
  let serifScore = 0, sansScore = 0, indentScore = 0;
  const h2Votes = { bar: 0, pill: 0, underline: 0, center: 0, card: 0, clean: 0 };
  const quoteVotes = { 'left-bar': 0, card: 0, dashed: 0, minimal: 0 };
  const strongVotes = { color: 0, highlight: 0, underline: 0, bold: 0 };
  let imgShadowScore = 0, imgCount = 0;

  function addW(map, key, w) { if (key) map[key] = (map[key] || 0) + w; }

  const tagRe = /<([a-z0-9]+)\b([^>]*)>/gi;
  let m;
  while ((m = tagRe.exec(contentHtml))) {
    const tag = m[1].toLowerCase();
    const attrs = m[2] || '';
    const sm = attrs.match(/style\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (tag === 'img') imgCount++;
    if (!sm) continue;
    const st = sm[1] || sm[2] || '';

    const props = {};
    st.split(';').forEach(function (pair) {
      const idx = pair.indexOf(':');
      if (idx < 0) return;
      const k = pair.slice(0, idx).trim().toLowerCase();
      const v = pair.slice(idx + 1).trim();
      if (k && v) props[k] = v;
    });

    const isHeadingTag = /^h[1-4]$/.test(tag);
    const isStrongTag = tag === 'strong' || tag === 'b';
    const isQuoteTag = tag === 'blockquote';
    const isImgTag = tag === 'img';
    const isParaTag = tag === 'p' || tag === 'section' || tag === 'div' || tag === 'span';

    if (props['font-family']) {
      if (/songti|simsun|stsong|serif|georgia|fangsong|kaiti/i.test(props['font-family']) && !/sans-serif/i.test(props['font-family'])) serifScore += 2;
      else sansScore += 1;
    }
    if (isParaTag && props['font-size']) {
      const fm = props['font-size'].match(/^([0-9.]+)\s*px$/i);
      if (fm) {
        const fv = Number(fm[1]);
        if (fv >= 13 && fv <= 19) addW(fsWeights, String(Math.round(fv * 2) / 2), tag === 'p' ? 3 : 1);
      }
    }
    if (isParaTag && props['line-height']) {
      const lv = props['line-height'];
      const lnum = lv.match(/^([0-9.]+)$/);
      const lpx = lv.match(/^([0-9.]+)\s*px$/i);
      if (lnum) {
        const n = Number(lnum[1]);
        if (n >= 1.4 && n <= 2.3) addW(lhWeights, String(Math.round(n * 20) / 20), 2);
      } else if (lpx) {
        const ratio = Number(lpx[1]) / 15.5;
        if (ratio >= 1.4 && ratio <= 2.3) addW(lhWeights, String(Math.round(ratio * 20) / 20), 1);
      }
    }
    if (isParaTag && props['letter-spacing']) {
      const lsm = props['letter-spacing'].match(/^([0-9.]+)\s*px$/i);
      if (lsm && Number(lsm[1]) <= 2.5) addW(lsWeights, String(Math.round(Number(lsm[1]) * 10) / 10), 2);
    }
    if ((tag === 'p' || tag === 'section') && props['margin-bottom']) {
      const mb = props['margin-bottom'].match(/^([0-9.]+)\s*px$/i);
      if (mb && Number(mb[1]) >= 8 && Number(mb[1]) <= 28) addW(pgWeights, String(Math.round(Number(mb[1]))), 2);
    }
    if (tag === 'p' && props['text-indent'] && /[1-9]/.test(props['text-indent'])) indentScore += 2;

    const cRgb = parseColorToRgb(props['color']);
    const bgRgb = parseColorToRgb(props['background-color'] || props['background']);
    const blColor = props['border-left-color'] || (props['border-left'] && (props['border-left'].match(/#[0-9a-f]{3,6}|rgba?\([^)]+\)/i) || [])[0]);
    const bbColor = props['border-bottom-color'] || (props['border-bottom'] && (props['border-bottom'].match(/#[0-9a-f]{3,6}|rgba?\([^)]+\)/i) || [])[0]);
    const blRgb = parseColorToRgb(blColor);
    const bbRgb = parseColorToRgb(bbColor);

    if (cRgb) {
      const hex = rgbToHex(cRgb[0], cRgb[1], cRgb[2]);
      if (isGoodAccent(cRgb)) addW(accentWeights, hex, isHeadingTag ? 6 : isStrongTag ? 4 : 2);
      else if (isDarkText(cRgb) && isParaTag) addW(textWeights, hex, tag === 'p' ? 3 : 1);
    }
    if (bgRgb) {
      const bhex = rgbToHex(bgRgb[0], bgRgb[1], bgRgb[2]);
      if (isGoodAccent(bgRgb)) addW(accentWeights, bhex, isHeadingTag ? 7 : 3);
      else if (isLightBg(bgRgb) && (tag === 'section' || tag === 'div' || tag === 'article')) addW(bgWeights, bhex, 1);
    }
    if (blRgb && isGoodAccent(blRgb)) addW(accentWeights, rgbToHex(blRgb[0], blRgb[1], blRgb[2]), 6);
    if (bbRgb && isGoodAccent(bbRgb)) addW(accentWeights, rgbToHex(bbRgb[0], bbRgb[1], bbRgb[2]), 5);

    const fsNum = props['font-size'] ? Number((props['font-size'].match(/^([0-9.]+)/) || [])[1] || 0) : 0;
    const looksLikeHeading = isHeadingTag || (fsNum >= 17 && /bold|[6-9]00/i.test(props['font-weight'] || ''));
    if (looksLikeHeading) {
      if (props['text-align'] === 'center') h2Votes.center += 4;
      if (bgRgb && isGoodAccent(bgRgb)) h2Votes.pill += 5;
      else if (props['border-left'] && props['border']) h2Votes.card += 4;
      else if (props['border-left']) h2Votes.bar += 5;
      else if (props['border-bottom']) h2Votes.underline += 5;
      else h2Votes.clean += 2;
    }
    if (isQuoteTag || (tag === 'section' && props['border-left'] && !looksLikeHeading)) {
      if (/dashed/i.test(props['border'] || '')) quoteVotes.dashed += 4;
      else if (props['border'] && props['border-left']) quoteVotes.card += 4;
      else if (bgRgb) quoteVotes['left-bar'] += 4;
      else quoteVotes.minimal += 3;
    }
    if (isStrongTag) {
      if (bgRgb && !isGoodAccent(bgRgb) && isLightBg(bgRgb)) strongVotes.highlight += 4;
      else if (props['border-bottom']) strongVotes.underline += 4;
      else if (cRgb && isGoodAccent(cRgb)) strongVotes.color += 4;
      else strongVotes.bold += 2;
    }
    if (isImgTag) {
      if (props['border-radius']) {
        const rm = props['border-radius'].match(/^([0-9.]+)\s*px$/i);
        if (rm) addW(radiusWeights, String(clamp(Math.round(Number(rm[1])), 0, 24)), 3);
      }
      if (props['box-shadow'] && props['box-shadow'] !== 'none') imgShadowScore += 2;
    }
  }

  const plainParas = [];
  const pMatches = contentHtml.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) || [];
  pMatches.forEach(function (seg) {
    const t = seg.replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
    if (t.length >= 12) plainParas.push(t);
  });
  const avgParaChars = plainParas.length
    ? Math.round(plainParas.reduce(function (a, b) { return a + b.length; }, 0) / plainParas.length)
    : 65;
  const hasEmojiHeading = /<h[23][^>]*>[^<]*[\u{1F300}-\u{1FAFF}✨⚡🔥💡📌🎯]/u.test(contentHtml);
  const hasQuote = /<blockquote\b/i.test(contentHtml) || quoteVotes['left-bar'] + quoteVotes.card + quoteVotes.dashed > 0;
  const hasStrong = /<(strong|b)\b/i.test(contentHtml);
  const hasList = /<(ul|ol)\b/i.test(contentHtml);

  const accent = pickTopKey(accentWeights, '#0f7a5a');
  const textColor = pickTopKey(textWeights, '#262b29');
  const bgColor = pickTopKey(bgWeights, '#ffffff');
  const fontSize = Number(pickTopKey(fsWeights, '15.5')) || 15.5;
  const lineHeight = Number(pickTopKey(lhWeights, '1.82')) || 1.82;
  const letterSpacing = Number(pickTopKey(lsWeights, '0.3'));
  const paraGap = Number(pickTopKey(pgWeights, '15')) || 15;
  const imgRadius = Number(pickTopKey(radiusWeights, '8'));
  const h2Style = pickTopKey(h2Votes, 'bar');
  const quoteStyle = pickTopKey(quoteVotes, 'left-bar');
  const strongStyle = pickTopKey(strongVotes, 'color');
  const staticBp = extractStaticBlueprints(contentHtml);

  const sourceName = String(meta.sourceName || meta.author || '').trim();
  const sugName = sourceName ? (sourceName.slice(0, 10) + '风') : '复刻风格';

  return {
    name: sugName,
    accent: accent,
    origAccent: accent,
    bgColor: bgColor,
    textColor: textColor,
    fontFamily: serifScore > sansScore + 2 ? 'serif' : 'sans',
    fontSize: fontSize,
    lineHeight: lineHeight,
    letterSpacing: isFinite(letterSpacing) ? letterSpacing : 0.3,
    paraGap: paraGap,
    textIndent: indentScore >= 4,
    h2Style: h2Style,
    quoteStyle: quoteStyle,
    strongStyle: strongStyle,
    imgRadius: isFinite(imgRadius) ? imgRadius : 8,
    imgShadow: imgShadowScore > 0 || imgCount === 0,
    codeTheme: bgColor === '#fcf9f2' ? 'light' : 'dark',
    useBlueprints: true,
    blueprints: staticBp.blueprints,
    h2Candidates: staticBp.h2Candidates,
    sourceUrl: String(meta.sourceUrl || ''),
    sourceTitle: String(meta.sourceTitle || ''),
    aiStyleHint: buildRhythmHint({ avgParaChars: avgParaChars, hasEmojiHeading: hasEmojiHeading, hasQuote: hasQuote, hasStrong: hasStrong, hasList: hasList }),
    summary: {
      via: meta.via || 'html',
      avgParaChars: avgParaChars,
      sampledImages: imgCount,
      captured: {
        h2: !!staticBp.blueprints.h2Tpl,
        h3: !!staticBp.blueprints.h3Tpl,
        quote: !!staticBp.blueprints.quoteTpl,
        hr: !!staticBp.blueprints.hrTpl,
        strong: !!staticBp.blueprints.strongCss,
        img: !!staticBp.blueprints.imgCss
      },
      detectedColors: Object.keys(accentWeights).sort(function (a, b) { return accentWeights[b] - accentWeights[a]; }).slice(0, 6)
    },
    samplePlainText: plainParas.slice(0, 20).join('\n\n').slice(0, 2600)
  };
}

/* 浏览器内运行的 1:1 DOM 骨架克隆 + 全节点 Computed Style 精确内联化脚本 */
const CDP_BLUEPRINT_SAMPLER_SCRIPT = (function () {
  return '(' + (function () {
    var root = document.querySelector('#js_content,.Post-RichTextContainer,.article-content,.article-detail,article,main') || document.body;
    if (!root) return null;
    var title = (document.querySelector('#activity-name,h1,.Post-Title,.article-title') || {}).innerText || document.title || '';
    var author = (document.querySelector('#js_name,.AuthorInfo-name,.author-name') || {}).innerText || '';

    function rgb(s) {
      if (!s || s === 'transparent' || s === 'rgba(0, 0, 0, 0)') return null;
      var m = s.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      if (!m) return null;
      if (m[4] !== undefined && Number(m[4]) < 0.15) return null;
      return [Number(m[1]), Number(m[2]), Number(m[3])];
    }
    function hex(a) {
      return '#' + a.map(function (n) {
        var s = Math.max(0, Math.min(255, Math.round(n))).toString(16);
        return s.length < 2 ? '0' + s : s;
      }).join('');
    }
    function satLum(a) {
      var r = a[0] / 255, g = a[1] / 255, b = a[2] / 255;
      var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
      return { sat: d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1)), lum: l };
    }
    function aw(m, k, w) { if (k) m[k] = (m[k] || 0) + w; }
    function cleanText(el) { return (el && el.innerText ? el.innerText : '').replace(/\s+/g, ' ').trim(); }

    /* 把真实 DOM 子树序列化为 100% 内联样式的干净骨架 HTML（保留嵌套装饰与内联 SVG） */
    var SAFE_TAGS = { section: 1, div: 1, span: 1, p: 1, h1: 1, h2: 1, h3: 1, h4: 1, strong: 1, b: 1, em: 1, i: 1, blockquote: 1, hr: 1, br: 1, svg: 1, path: 1, circle: 1, rect: 1, line: 1, polygon: 1, polyline: 1, ellipse: 1, g: 1 };
    var SVG_TAGS = { svg: 1, path: 1, circle: 1, rect: 1, line: 1, polygon: 1, polyline: 1, ellipse: 1, g: 1 };
    var SVG_ATTRS = ['viewBox', 'width', 'height', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'points', 'transform', 'opacity'];

    function escAttr(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }
    function escTxt(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

    function extractEssentialCss(el, isRootNode) {
      var cs = getComputedStyle(el);
      var out = [];
      function add(prop, val) { if (val) out.push(prop + ':' + val); }
      var disp = cs.display;
      if (disp && disp !== 'inline') add('display', disp);
      if (disp === 'flex' || disp === 'inline-flex') {
        if (cs.flexDirection && cs.flexDirection !== 'row') add('flex-direction', cs.flexDirection);
        if (cs.alignItems && cs.alignItems !== 'normal') add('align-items', cs.alignItems);
        if (cs.justifyContent && cs.justifyContent !== 'normal') add('justify-content', cs.justifyContent);
        if (cs.gap && cs.gap !== 'normal' && cs.gap !== '0px') add('gap', cs.gap);
      }
      if (isRootNode) {
        var mt = parseFloat(cs.marginTop) || 0, mb = parseFloat(cs.marginBottom) || 0;
        add('margin', Math.min(36, Math.max(14, Math.round(mt))) + 'px 0 ' + Math.min(28, Math.max(10, Math.round(mb))) + 'px');
      } else {
        if (cs.margin && (cs.margin !== '0px' || el.tagName === 'P')) add('margin', cs.margin);
      }
      if (cs.padding && cs.padding !== '0px') add('padding', cs.padding);
      if (cs.boxSizing === 'border-box') add('box-sizing', 'border-box');
      if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent') add('background-color', cs.backgroundColor);
      if (cs.backgroundImage && cs.backgroundImage !== 'none' && /^linear-gradient|^radial-gradient/i.test(cs.backgroundImage)) add('background-image', cs.backgroundImage);
      ['Top', 'Right', 'Bottom', 'Left'].forEach(function (side) {
        var bw = parseFloat(cs['border' + side + 'Width']) || 0;
        var bs = cs['border' + side + 'Style'];
        var bc = cs['border' + side + 'Color'];
        if (bw > 0 && bs && bs !== 'none') add('border-' + side.toLowerCase(), bw + 'px ' + bs + ' ' + bc);
      });
      if (cs.borderRadius && cs.borderRadius !== '0px') add('border-radius', cs.borderRadius);
      if (cs.boxShadow && cs.boxShadow !== 'none') add('box-shadow', cs.boxShadow);
      if (cs.color) add('color', cs.color);
      // 保留显著字体族（如 Georgia 水印数字、Consolas 等宽代码、宋体）
      if (cs.fontFamily && /georgia|times new roman|serif|consolas|menlo|monaco|courier|monospace|songti|kaiti|fangsong/i.test(cs.fontFamily) && !/^"?(system-ui|-apple-system|microsoft yahei|pingfang)/i.test(cs.fontFamily.trim())) {
        add('font-family', cs.fontFamily.replace(/"/g, "'"));
      }
      if (cs.fontSize) add('font-size', cs.fontSize);
      if (cs.fontWeight && cs.fontWeight !== '400' && cs.fontWeight !== 'normal') add('font-weight', cs.fontWeight);
      if (cs.fontStyle && cs.fontStyle !== 'normal') add('font-style', cs.fontStyle);
      if (cs.lineHeight && cs.lineHeight !== 'normal') add('line-height', cs.lineHeight);
      if (cs.letterSpacing && cs.letterSpacing !== 'normal' && cs.letterSpacing !== '0px') add('letter-spacing', cs.letterSpacing);
      if (cs.textAlign && cs.textAlign !== 'start' && cs.textAlign !== 'left') add('text-align', cs.textAlign);
      if (cs.textIndent && cs.textIndent !== '0px') add('text-indent', cs.textIndent);
      if (cs.verticalAlign && cs.verticalAlign !== 'baseline') add('vertical-align', cs.verticalAlign);
      if (cs.maxHeight && cs.maxHeight !== 'none') add('max-height', cs.maxHeight);
      if (cs.overflowY === 'auto' || cs.overflowY === 'scroll') add('overflow-y', cs.overflowY);
      if (cs.overflowX === 'auto') add('overflow-x', cs.overflowX);
      if (cs.transform && cs.transform !== 'none') add('transform', cs.transform);
      if (cs.opacity && cs.opacity !== '1') add('opacity', cs.opacity);
      // 保留装饰条/色块的小尺寸（不写死大容器固定像素宽，防止移动端撑破）
      var rc = el.getBoundingClientRect();
      var txtLen = cleanText(el).length;
      if (txtLen === 0 && rc.width > 0 && rc.height > 0 && rc.width <= 180 && rc.height <= 48) {
        add('width', Math.round(rc.width) + 'px');
        add('height', Math.round(rc.height) + 'px');
        if (disp === 'flex' || disp === 'block' || disp === 'inline-block') add('flex', 'none');
      } else if (txtLen === 0 && rc.height > 0 && rc.height <= 8 && rc.width > 180) {
        add('height', Math.round(rc.height) + 'px');
      }
      return out.join(';');
    }

    function serializeNode(node, isRootNode, textReplaceMap, depth) {
      if (depth > 9) return '';
      if (node.nodeType === 3) {
        var raw = node.nodeValue || '';
        if (!raw.trim()) return '';
        if (textReplaceMap && textReplaceMap.has(node)) return textReplaceMap.get(node);
        return escTxt(raw);
      }
      if (node.nodeType !== 1) return '';
      var tag = node.tagName.toLowerCase();
      if (!SAFE_TAGS[tag]) {
        if (tag === 'img') return '';
        // 未知容器标签展开子节点
        var inner0 = '';
        for (var k = 0; k < node.childNodes.length; k++) inner0 += serializeNode(node.childNodes[k], false, textReplaceMap, depth + 1);
        return inner0;
      }
      if (SVG_TAGS[tag]) {
        var sattrs = [];
        SVG_ATTRS.forEach(function (a) {
          var v = node.getAttribute(a);
          if (v != null && v !== '') sattrs.push(a + '="' + escAttr(v) + '"');
        });
        var sInner = '';
        for (var j = 0; j < node.childNodes.length; j++) sInner += serializeNode(node.childNodes[j], false, null, depth + 1);
        return '<' + tag + (sattrs.length ? (' ' + sattrs.join(' ')) : '') + '>' + sInner + '</' + tag + '>';
      }
      if (tag === 'br' || tag === 'hr') {
        var sCss = extractEssentialCss(node, isRootNode);
        return '<' + tag + (sCss ? (' style="' + escAttr(sCss) + '"') : '') + '>';
      }
      var css = extractEssentialCss(node, isRootNode);
      var outTag = isRootNode ? (tag === 'blockquote' ? 'blockquote' : 'section') : (tag === 'h1' ? 'h2' : tag);
      var children = '';
      for (var i = 0; i < node.childNodes.length; i++) {
        children += serializeNode(node.childNodes[i], false, textReplaceMap, depth + 1);
      }
      // 空且无背景无边框无尺寸的节点丢弃，保持骨架干净
      if (!children && css.indexOf('border') < 0 && css.indexOf('background') < 0 && css.indexOf('height:') < 0) return '';
      return '<' + outTag + (css ? (' style="' + escAttr(css) + '"') : '') + '>' + children + '</' + outTag + '>';
    }

    function collectTextNodes(el, list) {
      list = list || [];
      for (var i = 0; i < el.childNodes.length; i++) {
        var ch = el.childNodes[i];
        if (ch.nodeType === 3 && (ch.nodeValue || '').trim()) list.push(ch);
        else if (ch.nodeType === 1 && !SVG_TAGS[ch.tagName.toLowerCase()]) collectTextNodes(ch, list);
      }
      return list;
    }

    function buildHeadingTemplate(el) {
      // 向上查找外层装饰容器（如秀米/135 多层 section 标题盒、66px 大水印数字 + 叠压标题盒）
      var box = el;
      for (var up = 0; up < 4; up++) {
        var par = box.parentElement;
        if (!par || par === root || par === document.body) break;
        var pTxt = cleanText(par);
        var pRc = par.getBoundingClientRect();
        if (pTxt.length > 48 || pRc.height > 210 || par.querySelector('img')) break;
        if (par.querySelectorAll('p').length > 2) break;
        box = par;
      }
      var tNodes = collectTextNodes(box);
      if (!tNodes.length) return null;
      // 找出标题正文节点与可选编号节点（排除 Final / END 这种纯结尾词被当作编号）
      var numNode = null, mainNode = null, maxLen = -1;
      tNodes.forEach(function (tn) {
        var s = tn.nodeValue.trim();
        if (/^(?:0\d|\d{1,2}|[一二三四五六七八九十])[.、：:\/]?$/.test(s) && !numNode) {
          numNode = tn;
        } else if (/^(?:PART|CHAPTER|NO\.?|SECTION)\s*0?\d+$/i.test(s) && !numNode) {
          numNode = tn;
        } else if (/^[▎▍▌▋▊█◆◇■□●○▸▹➤✦★☆#｜|•·\-—]+$/.test(s)) {
          // 前缀装饰符号保留原样，不当作主标题也不当作编号
        } else if (s.length > maxLen) {
          maxLen = s.length;
          mainNode = tn;
        }
      });
      if (!mainNode) { mainNode = tNodes[tNodes.length - 1]; if (numNode === mainNode) numNode = null; }
      var map = new Map();
      var mainTxt = mainNode.nodeValue.trim();
      // 如果编号直接拼在主标题开头（如 "01 为什么..." 或 "一、..."）
      if (!numNode && /^(0\d)\s+(.{2,})$/.test(mainTxt)) {
        map.set(mainNode, '{{NUM2}} {{TEXT}}');
      } else if (!numNode && /^(\d{1,2})[.、]\s*(.{2,})$/.test(mainTxt)) {
        var sep = mainTxt.match(/^\d{1,2}([.、]\s*)/)[1];
        map.set(mainNode, '{{NUM}}' + sep + '{{TEXT}}');
      } else if (!numNode && /^([一二三四五六七八九十])、\s*(.{2,})$/.test(mainTxt)) {
        map.set(mainNode, '{{CN_NUM}}、{{TEXT}}');
      } else {
        map.set(mainNode, '{{TEXT}}');
      }
      if (numNode) {
        var ns = numNode.nodeValue.trim();
        if (/^0\d/.test(ns)) map.set(numNode, ns.replace(/0\d/, '{{NUM2}}'));
        else if (/^\d{1,2}/.test(ns)) map.set(numNode, ns.replace(/\d{1,2}/, '{{NUM}}'));
        else if (/^[一二三四五六七八九十]/.test(ns)) map.set(numNode, ns.replace(/[一二三四五六七八九十]/, '{{CN_NUM}}'));
        else map.set(numNode, ns.replace(/0?\d+/, '{{NUM2}}'));
      }
      // 清空多余辅助长文字节点（保留极短装饰符号如 "|", "/", "·", "▎"）
      tNodes.forEach(function (tn) {
        if (map.has(tn)) return;
        var s = tn.nodeValue.trim();
        if (s.length > 4) map.set(tn, '');
      });
      var tpl = serializeNode(box, true, map, 0);
      if (!tpl || tpl.indexOf('{{TEXT}}') < 0 || tpl.length > 9000) return null;
      var boxRc = box.getBoundingClientRect();
      var mainFs = parseFloat(getComputedStyle(mainNode.parentElement || box).fontSize) || 18;
      var hasNum = tpl.indexOf('{{NUM') >= 0 || tpl.indexOf('{{CN_NUM}}') >= 0;
      var hasLeadSym = /[▎▍▌▋▊█◆◇■□●○▸▹➤✦★☆]/.test(tpl);
      return {
        tpl: tpl,
        sample: cleanText(box).slice(0, 26),
        hasNum: hasNum,
        hasLeadSym: hasLeadSym,
        mainFs: mainFs,
        boxHeight: Math.round(boxRc.height || 0)
      };
    }

    function buildCodeCardTemplate(el) {
      // 捕获带顶栏（如「提示词」「鼠标滚动」）+ 等宽/可滚动正文区的精致卡片
      var children = Array.prototype.slice.call(el.children || []);
      if (children.length < 2) return null;
      var header = children[0], body = children[1];
      var bcs = getComputedStyle(body);
      var bFirstP = body.querySelector('p,pre,code') || body;
      var pfcs = getComputedStyle(bFirstP);
      var isMono = /consolas|menlo|monaco|courier|monospace/i.test(pfcs.fontFamily || '') || /consolas|menlo|monaco|courier|monospace/i.test(bcs.fontFamily || '');
      var isScroll = bcs.overflowY === 'auto' || bcs.overflowY === 'scroll' || (bcs.maxHeight && bcs.maxHeight !== 'none');
      if (!isMono && !isScroll) return null;
      var hNodes = collectTextNodes(header);
      var hMap = new Map();
      if (hNodes.length) {
        hMap.set(hNodes[0], '{{LANG}}');
      }
      var outerCss = extractEssentialCss(el, true);
      var headerHtml = serializeNode(header, false, hMap, 1);
      var bodyCss = extractEssentialCss(body, false);
      var pCss = extractEssentialCss(bFirstP, false);
      if (!headerHtml || !bodyCss) return null;
      var tpl = '<section style="' + escAttr(outerCss) + '">' + headerHtml +
        '<section style="' + escAttr(bodyCss) + '"><pre style="margin:0;white-space:pre-wrap;word-break:break-word;' + escAttr(pCss) + '">{{CODE}}</pre></section></section>';
      return tpl.length < 9000 ? tpl : null;
    }

    function buildEndCardTemplate(el) {
      var tNodes = collectTextNodes(el);
      if (!tNodes.length) return null;
      var map = new Map();
      tNodes.forEach(function (tn) {
        var s = tn.nodeValue.trim();
        if (/^(?:作者|文|撰文|编辑|By)\s*[：:]/i.test(s)) {
          map.set(tn, s.replace(/([：:]\s*).+$/, '$1{{AUTHOR}}'));
        }
      });
      var tpl = serializeNode(el, true, map, 0);
      return (tpl && tpl.length < 5000) ? tpl : null;
    }

    function buildQuoteTemplate(el) {
      var tNodes = collectTextNodes(el);
      if (!tNodes.length) return null;
      // 找到最长正文文本节点替换为 {{CONTENT}}，其余非短引号文字清空
      var mainNode = tNodes[0];
      tNodes.forEach(function (tn) { if (tn.nodeValue.trim().length > mainNode.nodeValue.trim().length) mainNode = tn; });
      var map = new Map();
      map.set(mainNode, '{{CONTENT}}');
      tNodes.forEach(function (tn) {
        if (tn === mainNode) return;
        var s = tn.nodeValue.trim();
        // 保留装饰性引号（“ ” 「 」 ❝）或极短标签（如 导语 / 小结）
        if (s.length > 4) map.set(tn, '');
      });
      var tpl = serializeNode(el, true, map, 0);
      if (!tpl || tpl.indexOf('{{CONTENT}}') < 0 || tpl.length > 8000) return null;
      return tpl;
    }

    /* ================= 全面统计视觉参数 + 捕获 1:1 骨架 ================= */
    var accW = {}, txtW = {}, bgW = {}, fsW = {}, lhW = {}, lsW = {}, pgW = {}, radW = {}, alignW = {};
    var serif = 0, sans = 0, indent = 0, shadow = 0, imgN = 0;
    var h2V = { bar: 0, pill: 0, underline: 0, center: 0, card: 0, clean: 0 };
    var qV = { 'left-bar': 0, card: 0, dashed: 0, minimal: 0 };
    var sV = { color: 0, highlight: 0, underline: 0, bold: 0 };
    var strongCssW = {}, imgCssBest = '', figcaptionCssBest = '';

    var rcs = getComputedStyle(root);
    var rbg = rgb(rcs.backgroundColor);
    if (rbg && satLum(rbg).lum >= 0.88) aw(bgW, hex(rbg), 5);

    var paras = [], hasEmojiH = false;
    var headingRawCands = [], quoteCands = [], hrCands = [], codeCardCand = '', endCardCand = '';
    var olZeroPadScore = 0, olMarkerColor = '';
    var nodes = Array.prototype.slice.call(root.querySelectorAll('p,section,div,h1,h2,h3,h4,blockquote,strong,b,span,img,hr')).slice(0, 520);

    nodes.forEach(function (el) {
      var tag = el.tagName.toLowerCase();
      var cs = getComputedStyle(el);
      var rc = el.getBoundingClientRect();
      if (tag !== 'img' && (rc.width < 2 || rc.height < 1)) return;
      var tx = cleanText(el);

      // 文末 END 签章卡片识别（如 "— END — / 作者：xxx"）
      if (!endCardCand && (tag === 'section' || tag === 'div') && tx.length >= 3 && tx.length <= 48 && !el.querySelector('img') && /(?:^|\s)[—\-·*]*\s*END\s*[—\-·*]*(?:\s|$)/i.test(tx)) {
        var ebg = rgb(cs.backgroundColor);
        if (ebg || parseFloat(cs.borderTopWidth) > 0 || cs.textAlign === 'center') {
          var et = buildEndCardTemplate(el);
          if (et) endCardCand = et;
        }
      }

      // 带顶栏 + 等宽/滚动区的代码块/提示词卡片识别
      if (!codeCardCand && (tag === 'section' || tag === 'div') && el.children.length === 2 && !el.querySelector('img') && tx.length >= 40) {
        var cbg = rgb(cs.backgroundColor);
        var cbw = parseFloat(cs.borderTopWidth) || 0;
        if (cbg || cbw >= 1) {
          var ct = buildCodeCardTemplate(el);
          if (ct) codeCardCand = ct;
        }
      }

      // 自定义编号列表识别（如 01. 悬挂缩进绿字列表）
      if (tag === 'p' && tx.length >= 6 && tx.length <= 160 && /^0[1-9][.、]\s*/.test(tx) && parseFloat(cs.paddingLeft) >= 14 && parseFloat(cs.textIndent) <= -10) {
        olZeroPadScore++;
        var firstSpan = el.querySelector('span');
        if (firstSpan) {
          var fc = rgb(getComputedStyle(firstSpan).color);
          if (fc && satLum(fc).sat >= 0.2) { olMarkerColor = hex(fc); aw(accW, hex(fc), 5); }
        }
      }

      // 分割线候选打分捕获（装饰符号如 · · · / ✦ / SVG / 渐变条远优于普通 0.5px 灰 <hr>）
      if (tag === 'hr' || ((tag === 'section' || tag === 'div') && rc.height <= 42 && rc.width >= 60 && tx.length <= 8 && !el.querySelector('img'))) {
        var isSymHr = /^[·•*—\-~✦◆◇■□\s]{2,8}$/.test(tx);
        var hasGradHr = !!(cs.backgroundImage && /gradient/i.test(cs.backgroundImage));
        var hasSvgHr = !!el.querySelector('svg');
        var hasLineHr = parseFloat(cs.borderTopWidth) > 0 || parseFloat(cs.borderBottomWidth) > 0 || (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && rc.height <= 6);
        if (isSymHr || hasGradHr || hasSvgHr || hasLineHr) {
          var htpl = serializeNode(el, true, null, 0);
          if (htpl && htpl.length < 3000) {
            var hrScore = (isSymHr ? 12 : 0) + (hasSvgHr ? 10 : 0) + (hasGradHr ? 9 : 0) + (tag === 'hr' ? 2 : 3);
            hrCands.push({ tpl: htpl, score: hrScore });
          }
        }
      }

      if (tag === 'img') {
        imgN++;
        var rad = parseFloat(cs.borderRadius) || 0;
        if (rad <= 24) aw(radW, String(Math.round(rad)), 2);
        if (cs.boxShadow && cs.boxShadow !== 'none') shadow++;
        var bw0 = parseFloat(cs.borderTopWidth) || 0;
        var imgScore = (rad > 0 ? 3 : 0) + (cs.boxShadow && cs.boxShadow !== 'none' ? 4 : 0) + (bw0 > 0 ? 3 : 0);
        if ((!imgCssBest || imgScore > 0) && (rc.width >= 120 || imgScore >= 4)) {
          var ip = ['max-width:100%', 'display:block', 'margin:0 auto'];
          if (rad > 0 && rad <= 24) ip.push('border-radius:' + Math.round(rad) + 'px');
          if (cs.boxShadow && cs.boxShadow !== 'none') ip.push('box-shadow:' + cs.boxShadow);
          if (bw0 > 0 && cs.borderTopStyle !== 'none') ip.push('border:' + bw0 + 'px ' + cs.borderTopStyle + ' ' + cs.borderTopColor);
          if (cs.padding && cs.padding !== '0px') ip.push('padding:' + cs.padding);
          if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)') ip.push('background:' + cs.backgroundColor);
          if (!imgCssBest || ip.length > imgCssBest.split(';').length) imgCssBest = ip.join(';');
        }
        return;
      }

      var c = rgb(cs.color), bg = rgb(cs.backgroundColor), bl = rgb(cs.borderLeftColor), bb = rgb(cs.borderBottomColor);
      var blw = parseFloat(cs.borderLeftWidth) || 0, bbw = parseFloat(cs.borderBottomWidth) || 0, btw = parseFloat(cs.borderTopWidth) || 0;
      var fs = parseFloat(cs.fontSize) || 15.5, fw = parseInt(cs.fontWeight, 10) || 400;

      // 图注捕获（小号浅灰居中文字）
      if (!figcaptionCssBest && (tag === 'p' || tag === 'figcaption' || tag === 'section') && tx.length >= 3 && tx.length <= 45 && fs >= 11 && fs <= 13.5 && cs.textAlign === 'center' && c && satLum(c).lum >= 0.42 && !/^[·•*—\-~✦◆◇\s]+$/.test(tx) && !/END|作者：/i.test(tx)) {
        figcaptionCssBest = 'text-align:center;font-size:' + Math.round(fs) + 'px;color:' + hex(c) + ';margin-top:6px' + (cs.letterSpacing && cs.letterSpacing !== 'normal' ? (';letter-spacing:' + cs.letterSpacing) : '');
      }

      if (tag === 'p' && tx.length >= 16 && !/^0[1-9][.、]/.test(tx) && !/consolas|menlo|monaco|courier|monospace/i.test(cs.fontFamily || '')) {
        paras.push(tx);
        if (fs >= 13 && fs <= 19) aw(fsW, String(Math.round(fs * 2) / 2), 3);
        var lh = parseFloat(cs.lineHeight);
        if (lh && fs) { var lr = lh / fs; if (lr >= 1.4 && lr <= 2.3) aw(lhW, String(Math.round(lr * 20) / 20), 2); }
        var ls = parseFloat(cs.letterSpacing);
        if (!isNaN(ls) && ls >= 0 && ls <= 2.5) aw(lsW, String(Math.round(ls * 10) / 10), 2);
        var mb = parseFloat(cs.marginBottom);
        if (mb >= 8 && mb <= 28) aw(pgW, String(Math.round(mb)), 2);
        if (parseFloat(cs.textIndent) >= 20) indent++;
        if (cs.textAlign === 'justify' || cs.textAlign === 'left') aw(alignW, cs.textAlign, 2);
        if (/songti|simsun|stsong|serif|georgia/i.test(cs.fontFamily) && !/sans-serif/i.test(cs.fontFamily)) serif++; else sans++;
        if (c && satLum(c).lum <= 0.45 && satLum(c).sat <= 0.35) aw(txtW, hex(c), 3);
      }

      // 二级/三级标题识别（不仅限 h2/h3，全面覆盖公众号短句装饰小标题；排除 <13px 的微型徽标如“提示词”）
      var isH = (/^h[2-4]$/.test(tag) && tx.length >= 2 && tx.length <= 36) ||
        ((tag === 'section' || tag === 'p' || tag === 'span') && fs >= 13.5 && tx.length >= 2 && tx.length <= 34 && el.children.length <= 4 && !el.querySelector('img') && (
          (fs >= 16.5 && fw >= 600) ||
          (fw >= 600 && (blw >= 2 || bbw >= 1.5 || (bg && satLum(bg).sat >= 0.2)))
        ));
      if (isH && !/关注|点赞|在看|往期|推荐阅读|免责声明|点击蓝字|公众号|作者：|编辑：|END|提示词|鼠标滚动/i.test(tx) && !(tag === 'span' && el.closest('p') && cleanText(el.closest('p')).length > tx.length + 6)) {
        if (/[\u{1F300}-\u{1FAFF}✨⚡🔥💡📌🎯]/u.test(tx)) hasEmojiH = true;
        var score = 1;
        if (/^h2$/i.test(tag)) score += 6;
        if (fs >= 20) score += 6;
        else if (fs >= 17) score += 3;
        if (fw >= 600) score += 2;
        if (bg && satLum(bg).sat >= 0.2) { aw(accW, hex(bg), 8); h2V.pill += 5; score += 6; }
        else if (cs.textAlign === 'center') { h2V.center += 4; score += 3; }
        if (blw >= 2 && btw >= 1) { if (bl && satLum(bl).sat >= 0.2) aw(accW, hex(bl), 7); h2V.card += 5; score += 5; }
        else if (blw >= 2) { if (bl && satLum(bl).sat >= 0.2) aw(accW, hex(bl), 7); h2V.bar += 5; score += 5; }
        else if (bbw >= 1.5) { if (bb && satLum(bb).sat >= 0.2) aw(accW, hex(bb), 6); h2V.underline += 5; score += 4; }
        else h2V.clean += 2;
        if (c && satLum(c).sat >= 0.22 && satLum(c).lum >= 0.12 && satLum(c).lum <= 0.78) { aw(accW, hex(c), 7); score += 3; }
        headingRawCands.push({ el: el, score: score, tag: tag, fs: fs });
      }

      // 引用/导语卡片识别（排除代码块与 END 卡片）
      var isCodeLike = /consolas|menlo|monaco|courier|monospace/i.test(cs.fontFamily || '') || !!el.querySelector('pre,code') || (el.children.length === 2 && /提示词|鼠标滚动|CODE/i.test(cleanText(el.children[0])));
      var isQuoteCard = !isCodeLike && (tag === 'blockquote' || ((tag === 'section' || tag === 'div') && tx.length >= 22 && tx.length <= 260 && !el.querySelector('img') && (blw >= 2 || (bg && satLum(bg).lum >= 0.85 && satLum(bg).lum < 0.995 && (parseFloat(cs.paddingLeft) || 0) >= 8))));
      if (isQuoteCard && !/关注|点赞|在看|往期|免责声明|END/i.test(tx)) {
        if (bl && satLum(bl).sat >= 0.22) aw(accW, hex(bl), 6);
        if (cs.borderTopStyle === 'dashed') qV.dashed += 4;
        else if (btw >= 1 && blw >= 2) qV.card += 4;
        else if (bg) qV['left-bar'] += 4;
        else qV.minimal += 3;
        quoteCands.push({ el: el, score: (tag === 'blockquote' ? 10 : 5) + (blw >= 2 ? 4 : 0) + (bg ? 3 : 0) + (btw >= 1 ? 2 : 0) });
      }

      // 加粗/荧光笔重点样式识别（兼容 strong/b 以及段落内的装饰高亮 span！）
      var hasGradBg = !!(cs.backgroundImage && /^linear-gradient/i.test(cs.backgroundImage));
      var isInlineHighlightSpan = (tag === 'span' && tx.length >= 2 && tx.length <= 48 && el.closest('p') && cleanText(el.closest('p')).length > tx.length + 4 && (hasGradBg || bbw >= 1.5 || (bg && satLum(bg).lum >= 0.72 && satLum(bg).lum < 0.995)));
      if (tag === 'strong' || tag === 'b' || isInlineHighlightSpan) {
        var scParts = ['font-weight:' + (fw >= 600 ? fw : 700)];
        if (c && satLum(c).sat >= 0.22 && satLum(c).lum >= 0.12 && satLum(c).lum <= 0.78) {
          aw(accW, hex(c), 5); sV.color += 4; scParts.push('color:' + hex(c));
        } else if (c) {
          scParts.push('color:' + hex(c));
        }
        if (hasGradBg) {
          sV.highlight += 8;
          scParts.push('background-image:' + cs.backgroundImage);
          var gCols = cs.backgroundImage.match(/rgba?\([^)]+\)|#[0-9a-f]{3,6}/gi) || [];
          gCols.forEach(function (gc) { var gr = rgb(gc); if (gr && satLum(gr).sat >= 0.2 && satLum(gr).lum <= 0.85) aw(accW, hex(gr), 3); });
        } else if (bg && satLum(bg).lum >= 0.74 && satLum(bg).lum < 0.995) {
          sV.highlight += 5;
          scParts.push('background-color:' + hex(bg));
        }
        if (bbw >= 1.5) {
          sV.underline += 5;
          scParts.push('border-bottom:' + bbw + 'px ' + (cs.borderBottomStyle || 'solid') + ' ' + cs.borderBottomColor);
          if (bb && satLum(bb).sat >= 0.2) aw(accW, hex(bb), 7);
        } else if (!hasGradBg && !(bg && satLum(bg).lum >= 0.74 && satLum(bg).lum < 0.995)) {
          sV.bold += 2;
        }
        if (cs.padding && cs.padding !== '0px') scParts.push('padding:' + cs.padding);
        else if (hasGradBg || (bg && satLum(bg).lum >= 0.74 && satLum(bg).lum < 0.995)) scParts.push('padding:0 3px');
        if (cs.borderRadius && cs.borderRadius !== '0px') scParts.push('border-radius:' + cs.borderRadius);
        var sw = (hasGradBg ? 6 : 0) + (bbw >= 1.5 ? 5 : 0) + (bg ? 3 : 0) + 1;
        if (tx.length >= 2 && tx.length <= 48) aw(strongCssW, scParts.join(';'), sw);
      }
    });

    // 提炼去重后的高质量 1:1 H2 / H3 标题骨架（大号带编号优先 H2，次一级带前缀符号如 ▎ 自动分配 H3）
    headingRawCands.sort(function (a, b) { return b.score - a.score; });
    var builtList = [], seenTpl = {};
    for (var hi = 0; hi < headingRawCands.length && builtList.length < 6; hi++) {
      var built = buildHeadingTemplate(headingRawCands[hi].el);
      if (!built) continue;
      var sig = built.tpl.replace(/\{\{[^}]+\}\}/g, '').slice(0, 180);
      if (seenTpl[sig]) { seenTpl[sig].count++; continue; }
      built.tag = headingRawCands[hi].tag;
      built.rawScore = headingRawCands[hi].score + (built.hasNum ? 14 : 0) + (built.boxHeight >= 55 ? 8 : 0);
      built.count = 1;
      seenTpl[sig] = built;
      builtList.push(built);
    }
    builtList.sort(function (a, b) { return b.rawScore - a.rawScore; });
    var h2Candidates = [], h3Tpl = '';
    builtList.forEach(function (b) {
      if (h2Candidates.length < 3) {
        h2Candidates.push({
          label: (b.hasNum ? '带编号骨架 · ' : '原样标题 · ') + b.sample.slice(0, 10),
          tpl: b.tpl,
          sample: b.sample,
          hasNum: b.hasNum
        });
      }
    });
    // 挑出最适合做 H3 的次一级标题骨架（h3 标签，或无大编号且字号/高度略小于 H2、或带 ▎ 前缀符号的重复标题）
    if (builtList.length >= 2) {
      var topH2 = builtList[0];
      var h3Pick = builtList.slice(1).find(function (b) {
        return b.tag === 'h3' || (!b.hasNum && (b.hasLeadSym || b.mainFs < topH2.mainFs || b.boxHeight < topH2.boxHeight * 0.8));
      });
      if (h3Pick) h3Tpl = h3Pick.tpl;
    }

    // 提炼最优装饰分割线（高分优先，重复出现加权）
    var hrCand = '';
    if (hrCands.length) {
      var hrScoreMap = {};
      hrCands.forEach(function (x) { hrScoreMap[x.tpl] = (hrScoreMap[x.tpl] || 0) + x.score; });
      hrCand = Object.keys(hrScoreMap).sort(function (a, b) { return hrScoreMap[b] - hrScoreMap[a]; })[0] || '';
    }

    // 提炼最优 1:1 引用卡片骨架
    quoteCands.sort(function (a, b) { return b.score - a.score; });
    var quoteTpl = '';
    for (var qi = 0; qi < quoteCands.length; qi++) {
      var qt = buildQuoteTemplate(quoteCands[qi].el);
      if (qt) { quoteTpl = qt; break; }
    }

    return {
      title: title.trim(),
      author: author.trim(),
      accW: accW, txtW: txtW, bgW: bgW, fsW: fsW, lhW: lhW, lsW: lsW, pgW: pgW, radW: radW, alignW: alignW,
      serif: serif, sans: sans, indent: indent, shadow: shadow, imgN: imgN,
      h2V: h2V, qV: qV, sV: sV,
      paras: paras.slice(0, 25), hasEmojiH: hasEmojiH,
      hasList: !!root.querySelector('ul,ol') || olZeroPadScore >= 2,
      hasQuote: !!root.querySelector('blockquote') || !!quoteTpl,
      h2Candidates: h2Candidates,
      blueprints: {
        h2Tpl: h2Candidates[0] ? h2Candidates[0].tpl : '',
        h3Tpl: h3Tpl,
        quoteTpl: quoteTpl,
        hrTpl: hrCand,
        codeTpl: codeCardCand,
        endTpl: endCardCand,
        olZeroPad: olZeroPadScore >= 2,
        olMarkerColor: olMarkerColor,
        pAlign: (function () { var b = '', w = 0; Object.keys(alignW).forEach(function (k) { if (alignW[k] > w) { w = alignW[k]; b = k; } }); return b; })(),
        strongCss: (function () { var b = '', w = 0; Object.keys(strongCssW).forEach(function (k) { if (strongCssW[k] > w) { w = strongCssW[k]; b = k; } }); return b; })(),
        imgCss: imgCssBest,
        figcaptionCss: figcaptionCssBest
      }
    };
  }).toString() + ')()';
})();

/* 通过浏览端 CDP 在真实渲染页面中执行 1:1 DOM 骨架克隆与像素级采样 */
async function extractStyleViaCdp(url, cdp) {
  if (!cdp || !(await cdp.reachable())) return null;
  const tid = await cdp.openTab(url);
  if (!tid) return null;
  try {
    let target = null;
    for (let i = 0; i < 28; i++) {
      await sleep(450);
      const pages = await cdp.pages();
      target = pages.find(function (p) { return p.id === tid; });
      if (!target || !target.url || target.url === 'about:blank') continue;
      const ready = await cdp.evaluate(target, '(function(){' +
        'var rs=document.readyState;' +
        'var root=document.querySelector("#js_content,.Post-RichTextContainer,.article-content,.article-detail,article,main")||document.body;' +
        'var len=root?(root.innerText||"").trim().length:0;' +
        'return rs==="complete"&&len>120;' +
        '})()', 4000).catch(function () { return false; });
      if (ready) { await sleep(400); break; }
    }
    if (!target) return null;

    const sampled = await cdp.evaluate(target, CDP_BLUEPRINT_SAMPLER_SCRIPT, 16000).catch(function () { return null; });
    if (!sampled) return null;
    // 防微信/站点环境异常拦截页误采
    const joinedCheck = (sampled.title || '') + ' ' + (sampled.paras || []).join(' ') + ' ' + ((sampled.h2Candidates || []).map(function (c) { return c.sample; }).join(' '));
    if (/环境异常|完成验证后即可继续访问|wappoc_appmsgcaptcha|访问过于频繁|请在微信客户端打开/i.test(joinedCheck)) {
      return null;
    }
    if (/mp\.weixin\.qq\.com/i.test(url) && !sampled.author && (!sampled.paras || sampled.paras.length < 2)) {
      return null;
    }

    const avgParaChars = sampled.paras.length
      ? Math.round(sampled.paras.reduce(function (a, b) { return a + b.length; }, 0) / sampled.paras.length)
      : 65;
    const accent = pickTopKey(sampled.accW, '#0f7a5a');
    const textColor = pickTopKey(sampled.txtW, '#262b29');
    const bgColor = pickTopKey(sampled.bgW, '#ffffff');
    const fontSize = Number(pickTopKey(sampled.fsW, '15.5')) || 15.5;
    const lineHeight = Number(pickTopKey(sampled.lhW, '1.82')) || 1.82;
    const letterSpacing = Number(pickTopKey(sampled.lsW, '0.3'));
    const paraGap = Number(pickTopKey(sampled.pgW, '15')) || 15;
    const imgRadius = Number(pickTopKey(sampled.radW, '8'));
    const h2Style = pickTopKey(sampled.h2V, 'bar');
    const quoteStyle = pickTopKey(sampled.qV, 'left-bar');
    const strongStyle = pickTopKey(sampled.sV, 'color');
    const sourceName = String(sampled.author || '').trim() || (new URL(url).hostname.replace(/^www\./, '').split('.')[0]);
    const bp = sampled.blueprints || {};

    return {
      name: (sourceName ? sourceName.slice(0, 10) + '风' : '复刻风格'),
      accent: accent,
      origAccent: accent,
      bgColor: bgColor,
      textColor: textColor,
      fontFamily: sampled.serif > sampled.sans ? 'serif' : 'sans',
      fontSize: fontSize,
      lineHeight: lineHeight,
      letterSpacing: isFinite(letterSpacing) ? letterSpacing : 0.3,
      paraGap: paraGap,
      textIndent: sampled.indent >= 3,
      h2Style: h2Style,
      quoteStyle: quoteStyle,
      strongStyle: strongStyle,
      imgRadius: isFinite(imgRadius) ? imgRadius : 8,
      imgShadow: sampled.shadow > 0 || sampled.imgN === 0,
      codeTheme: bgColor === '#fcf9f2' ? 'light' : 'dark',
      useBlueprints: true,
      blueprints: bp,
      h2Candidates: sampled.h2Candidates || [],
      sourceUrl: url,
      sourceTitle: String(sampled.title || '').slice(0, 80),
      aiStyleHint: buildRhythmHint({
        avgParaChars: avgParaChars,
        hasEmojiHeading: sampled.hasEmojiH,
        hasQuote: sampled.hasQuote,
        hasStrong: (sampled.sV.color + sampled.sV.highlight + sampled.sV.underline + sampled.sV.bold) > 0,
        hasList: sampled.hasList
      }),
      summary: {
        via: 'cdp-blueprint',
        avgParaChars: avgParaChars,
        sampledImages: sampled.imgN,
        captured: {
          h2: !!bp.h2Tpl,
          h3: !!bp.h3Tpl,
          quote: !!bp.quoteTpl,
          hr: !!bp.hrTpl,
          code: !!bp.codeTpl,
          end: !!bp.endTpl,
          list: !!bp.olZeroPad,
          strong: !!bp.strongCss,
          img: !!bp.imgCss
        },
        detectedColors: Object.keys(sampled.accW).sort(function (a, b) { return sampled.accW[b] - sampled.accW[a]; }).slice(0, 6)
      },
      samplePlainText: sampled.paras.slice(0, 18).join('\n\n').slice(0, 2600)
    };
  } finally {
    await cdp.closeTab(tid).catch(function () {});
  }
}

function normalizeStyleUrl(raw) {
  let s = String(raw || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/&amp;/gi, '&').trim();
  if (!s) return '';
  const m = s.match(/https?:\/\/[^\s"'<>，。；！？、）】》]+/i);
  if (m) s = m[0];
  else if (/^(?:mp\.weixin\.qq\.com|zhuanlan\.zhihu\.com|www\.|sspai\.com)/i.test(s)) s = 'https://' + s.split(/\s+/)[0];
  return s.replace(/[)\]}>,，。；！？]+$/, '');
}

/* 给离屏渲染用的 HTML 注入不改变 CSS 样式的轻巧 SVG 占位图，确保懒加载 data-src 图片正常撑开并读出圆角/边框/阴影 */
function prepareHtmlForOfflineSampling(html) {
  const placeholderSvg = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#eef2f6"/></svg>');
  return String(html || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, '')
    .replace(/<img\b([^>]*)>/gi, function (full, attrs) {
      let a = String(attrs || '').replace(/\s+src\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
      return '<img src="' + placeholderSvg + '"' + a + '>';
    });
}

/* 从任意文章链接提取他人排版风格（公众号直抓完整 #js_content + 本地离屏 Chromium 1:1 渲染采样，避开环境异常拦截） */
async function extractStyleFromUrl(rawUrl, cdp) {
  const url = normalizeStyleUrl(rawUrl);
  if (!url || !/^https?:\/\//i.test(url)) throw new Error('请粘贴有效的文章链接（支持微信公众号 / 知乎 / 网页）');
  await IMP.assertPublicHttpUrl(url);

  // 微信公众号优先直抓真实完整 HTML，再注入 about:blank 跑 Chromium 1:1 计算样式采样（既避开微信自动化环境异常，又保留 100% 像素级骨架）
  if (/mp\.weixin\.qq\.com/i.test(url)) {
    try {
      const html = (await IMP.fetchArticlePage(url)).html;
      const jsContent = IMP.extractBalancedElement(html, 'js_content');
      if (jsContent && jsContent.length > 200) {
        const titleM = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
          || html.match(/var\s+msg_title\s*=\s*['"]([^'"]+)['"]/i)
          || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const authorM = html.match(/var\s+nickname\s*=\s*htmlDecode\(["']([^"']+)["']\)/i)
          || html.match(/<a[^>]+id=["']js_name["'][^>]*>([\s\S]*?)<\/a>/i);
        const meta = {
          via: 'wx-blueprint',
          sourceUrl: url,
          sourceTitle: IMP.metaContent(html, 'og:title').slice(0, 80) || (titleM ? titleM[1].replace(/<[^>]+>/g, '').trim().slice(0, 80) : ''),
          sourceName: authorM ? authorM[1].replace(/<[^>]+>/g, '').trim().slice(0, 24) : '公众号'
        };
        const smart = await extractStyleFromHtmlSmart(jsContent, meta, cdp);
        if (smart) {
          smart.sourceUrl = url;
          if (meta.sourceTitle) smart.sourceTitle = meta.sourceTitle;
          if (smart.summary) smart.summary.via = 'cdp-blueprint';
          return smart;
        }
      }
    } catch (e) {}
  }

  try {
    const cdpRes = await extractStyleViaCdp(url, cdp);
    if (cdpRes) return cdpRes;
  } catch (e) {}

  const html = (await IMP.fetchArticlePage(url)).html;
  const wxBody = IMP.extractBalancedElement(html, 'js_content') || html;
  const titleM = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const authorM = html.match(/var\s+nickname\s*=\s*htmlDecode\(["']([^"']+)["']\)/i) || html.match(/<a[^>]+id=["']js_name["'][^>]*>([\s\S]*?)<\/a>/i);
  const meta = {
    via: 'direct-html',
    sourceUrl: url,
    sourceTitle: IMP.metaContent(html, 'og:title').slice(0, 80) || (titleM ? titleM[1].replace(/<[^>]+>/g, '').trim().slice(0, 80) : ''),
    sourceName: authorM ? authorM[1].replace(/<[^>]+>/g, '').trim().slice(0, 24) : new URL(url).hostname.replace(/^www\./, '').split('.')[0]
  };
  const smart = await extractStyleFromHtmlSmart(wxBody, meta, cdp);
  if (smart) {
    smart.sourceUrl = url;
    if (meta.sourceTitle) smart.sourceTitle = meta.sourceTitle;
    return smart;
  }
  return extractStyleFromHtml(wxBody, meta);
}

/* 从 Ctrl+V 粘贴的富文本 HTML 或直抓正文 HTML 中走 CDP 真实渲染 1:1 DOM 骨架采样（无浏览器时自动回退静态解析） */
async function extractStyleFromHtmlSmart(html, meta, cdp) {
  meta = meta || {};
  if (cdp && (await cdp.reachable())) {
    const tid = await cdp.openTab('about:blank');
    if (tid) {
      try {
        await sleep(250);
        const pages = await cdp.pages();
        const target = pages.find(function (p) { return p.id === tid; });
        if (target) {
          const safeHtml = prepareHtmlForOfflineSampling(html);
          await cdp.evaluate(target, 'document.body.innerHTML=' + JSON.stringify('<div id="js_content" style="max-width:677px;margin:0 auto;background:#fff;padding:16px;font-family:-apple-system,BlinkMacSystemFont,PingFang SC,Microsoft YaHei,sans-serif">' + safeHtml + '</div>') + ';true', 10000);
          await sleep(260);
          const sampled = await cdp.evaluate(target, CDP_BLUEPRINT_SAMPLER_SCRIPT, 15000).catch(function () { return null; });
          if (sampled && (sampled.h2Candidates.length || (sampled.blueprints && (sampled.blueprints.quoteTpl || sampled.blueprints.strongCss || sampled.blueprints.codeTpl)))) {
            const avgParaChars = sampled.paras.length
              ? Math.round(sampled.paras.reduce(function (a, b) { return a + b.length; }, 0) / sampled.paras.length)
              : 65;
            const accent = pickTopKey(sampled.accW, '#0f7a5a');
            const textColor = pickTopKey(sampled.txtW, '#262b29');
            const bgColor = pickTopKey(sampled.bgW, '#ffffff');
            const fontSize = Number(pickTopKey(sampled.fsW, '15.5')) || 15.5;
            const lineHeight = Number(pickTopKey(sampled.lhW, '1.82')) || 1.82;
            const letterSpacing = Number(pickTopKey(sampled.lsW, '0.3'));
            const paraGap = Number(pickTopKey(sampled.pgW, '15')) || 15;
            const imgRadius = Number(pickTopKey(sampled.radW, '8'));
            const bp = sampled.blueprints || {};
            const sourceName = String(meta.sourceName || sampled.author || '').trim();
            return {
              name: sourceName ? (sourceName.slice(0, 10) + '风') : '复刻风格',
              accent: accent, origAccent: accent, bgColor: bgColor, textColor: textColor,
              fontFamily: sampled.serif > sampled.sans ? 'serif' : 'sans',
              fontSize: fontSize, lineHeight: lineHeight,
              letterSpacing: isFinite(letterSpacing) ? letterSpacing : 0.3,
              paraGap: paraGap, textIndent: sampled.indent >= 3,
              h2Style: pickTopKey(sampled.h2V, 'bar'),
              quoteStyle: pickTopKey(sampled.qV, 'left-bar'),
              strongStyle: pickTopKey(sampled.sV, 'color'),
              imgRadius: isFinite(imgRadius) ? imgRadius : 8,
              imgShadow: sampled.shadow > 0 || sampled.imgN === 0,
              codeTheme: bgColor === '#fcf9f2' ? 'light' : 'dark',
              useBlueprints: true, blueprints: bp, h2Candidates: sampled.h2Candidates || [],
              sourceUrl: String(meta.sourceUrl || ''),
              sourceTitle: String(meta.sourceTitle || sampled.title || '').slice(0, 80),
              aiStyleHint: buildRhythmHint({
                avgParaChars: avgParaChars, hasEmojiHeading: sampled.hasEmojiH,
                hasQuote: sampled.hasQuote, hasStrong: (sampled.sV.color + sampled.sV.highlight + sampled.sV.underline + sampled.sV.bold) > 0,
                hasList: sampled.hasList
              }),
              summary: {
                via: meta.via === 'wx-blueprint' ? 'cdp-blueprint' : 'paste-blueprint',
                avgParaChars: avgParaChars, sampledImages: sampled.imgN,
                captured: {
                  h2: !!bp.h2Tpl, h3: !!bp.h3Tpl, quote: !!bp.quoteTpl, hr: !!bp.hrTpl,
                  code: !!bp.codeTpl, end: !!bp.endTpl, list: !!bp.olZeroPad,
                  strong: !!bp.strongCss, img: !!bp.imgCss
                },
                detectedColors: Object.keys(sampled.accW).sort(function (a, b) { return sampled.accW[b] - sampled.accW[a]; }).slice(0, 6)
              },
              samplePlainText: sampled.paras.slice(0, 18).join('\n\n').slice(0, 2600)
            };
          }
        }
      } catch (e) {
      } finally {
        await cdp.closeTab(tid).catch(function () {});
      }
    }
  }
  return extractStyleFromHtml(html, meta);
}

module.exports = {
  extractStyleFromHtml,
  extractStyleFromHtmlSmart,
  extractStyleFromUrl
};
