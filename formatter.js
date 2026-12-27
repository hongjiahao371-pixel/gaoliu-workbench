/* 稿流 · 排版与多平台成稿适配引擎（前后端共用，零外部依赖）
   支持：
   - 7 套精美排版主题（内联样式，复制粘贴即保留）
   - Markdown 解析（含 GFM 表格、带语言标记的代码块、引用、列表、图片、分割线）
   - Mac 风格代码块（红黄绿圆点 + 语言徽标）
   - 一键排版（盘古之白中英文加空格、空行与行尾规整，跳过代码块与 URL）
   - HTML -> 干净 Markdown 转换（兼容浏览器 DOM 与 Node 纯解析）
   - 20 平台成稿生成（rich / markdown / plain）
*/
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GLFormatter = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ================= 7 套风格鲜明的排版主题（全内联样式，复制粘贴即保留） ================= */
  var THEMES = {
    clean: {
      name: '搜鱼绿', accent: '#0f7a5a', softBg: '#eef8f4',
      wrap: 'font-size:15.5px;line-height:1.82;color:#26302c;letter-spacing:0.25px;background:#ffffff;padding:4px 2px',
      h1: 'margin:0 0 14px;font-size:21px;font-weight:750;color:#15241e;line-height:1.4;padding-bottom:10px;border-bottom:2px solid #0f7a5a',
      author: 'margin:-6px 0 16px;font-size:12.5px;color:#5a7a6e',
      p: 'margin:0 0 15px',
      h: 'margin:28px 0 14px;font-size:17.5px;font-weight:700;color:#0b5e45;background:#eef8f4;border-left:4px solid #0f7a5a;padding:6px 12px;border-radius:0 6px 6px 0;line-height:1.45',
      h3: 'margin:20px 0 10px;font-size:16px;font-weight:700;color:#0f7a5a;padding-left:8px;border-left:3px solid #6cc4a6;line-height:1.45',
      strong: 'color:#0b6b4d;font-weight:700',
      quote: 'margin:16px 0;padding:12px 15px;background:#f2faf7;border-left:4px solid #0f7a5a;color:#3b574c;border-radius:0 8px 8px 0',
      li: 'margin:0 0 7px;padding-left:2px',
      img: 'max-width:100%;border-radius:10px;display:block;margin:0 auto;box-shadow:0 4px 14px rgba(15,122,90,0.12)',
      figcaption: 'text-align:center;font-size:12px;color:#6c857b;margin-top:7px',
      hr: 'border:none;height:2px;width:42%;margin:24px auto;background:linear-gradient(90deg,transparent,#0f7a5a,transparent)',
      thBg: '#e7f5ef', thColor: '#0b5e45', border: '#cfe4db', codeTheme: 'dark'
    },
    redwhite: {
      name: '红白色系', accent: '#d63638', softBg: '#fff4f4',
      wrap: 'font-size:15.5px;line-height:1.82;color:#262626;letter-spacing:0.2px;background:#ffffff;padding:4px 2px',
      h1: 'margin:0 0 14px;font-size:21px;font-weight:800;color:#1a1a1a;line-height:1.38;border-top:4px solid #d63638;padding-top:12px',
      author: 'margin:-4px 0 16px;font-size:12.5px;color:#b84446',
      p: 'margin:0 0 15px',
      h: 'margin:28px 0 14px;font-size:16.5px;font-weight:700;color:#ffffff;background:#d63638;padding:5px 14px;border-radius:4px;display:inline-block;line-height:1.45;box-shadow:0 2px 8px rgba(214,54,56,0.22)',
      h3: 'margin:20px 0 10px;font-size:16px;font-weight:700;color:#c02629;border-bottom:1.5px solid #f5c6c7;padding-bottom:4px;line-height:1.45',
      strong: 'color:#c42527;font-weight:700;background:#fff0f0;padding:0 3px;border-radius:3px',
      quote: 'margin:16px 0;padding:12px 15px;background:#fff6f6;border-left:4px double #d63638;color:#5c3536',
      li: 'margin:0 0 7px;padding-left:2px',
      img: 'max-width:100%;border-radius:3px;display:block;margin:0 auto;padding:4px;background:#fff;border:1px solid #f0d0d1;box-shadow:0 3px 10px rgba(0,0,0,0.06)',
      figcaption: 'text-align:center;font-size:12px;color:#996364;margin-top:7px',
      hr: 'border:none;border-top:1.5px solid #f2c8c9;margin:24px 0',
      thBg: '#d63638', thColor: '#ffffff', border: '#f0d4d4', codeTheme: 'dark'
    },
    graphite: {
      name: '石墨极简', accent: '#1f2328', softBg: '#f6f8fa',
      wrap: 'font-size:15px;line-height:1.88;color:#24292f;letter-spacing:0.3px;background:#ffffff;padding:4px 2px',
      h1: 'margin:0 0 14px;font-size:22px;font-weight:800;color:#111418;line-height:1.35;letter-spacing:-0.2px',
      author: 'margin:-4px 0 18px;font-size:12px;color:#6e7781;text-transform:uppercase;letter-spacing:0.6px',
      p: 'margin:0 0 16px',
      h: 'margin:30px 0 14px;font-size:18px;font-weight:750;color:#111418;border-bottom:2px solid #1f2328;padding-bottom:6px;line-height:1.4',
      h3: 'margin:20px 0 10px;font-size:15.5px;font-weight:700;color:#24292f;line-height:1.45',
      strong: 'color:#000000;font-weight:750;border-bottom:2px solid #d0d7de;padding-bottom:1px',
      quote: 'margin:18px 0;padding:10px 16px;background:#f6f8fa;border-left:3px solid #24292f;color:#57606a',
      li: 'margin:0 0 7px;padding-left:2px',
      img: 'max-width:100%;border-radius:4px;display:block;margin:0 auto;border:1px solid #d8dee4',
      figcaption: 'text-align:center;font-size:11.5px;color:#6e7781;margin-top:6px',
      hr: 'border:none;border-top:1px solid #d0d7de;margin:26px 0',
      thBg: '#f6f8fa', thColor: '#1f2328', border: '#d0d7de', codeTheme: 'light'
    },
    zen: {
      name: '留白禅意', accent: '#8c6d46', softBg: '#f5efe6',
      wrap: 'font-family:"Songti SC","Noto Serif SC","STSong","SimSun",Georgia,serif;font-size:15.5px;line-height:2.0;color:#3d352c;letter-spacing:0.6px;background:#fcf9f2;padding:18px 16px;border-radius:10px;border:1px solid #eee5d6',
      h1: 'margin:0 0 14px;font-size:21px;font-weight:700;color:#4a3928;text-align:center;line-height:1.45;letter-spacing:1px',
      author: 'margin:-4px 0 18px;font-size:12px;color:#96846d;text-align:center',
      p: 'margin:0 0 17px',
      h: 'margin:30px 0 16px;font-size:17.5px;font-weight:700;color:#5c452d;text-align:center;padding:8px 0;border-top:1px solid #dfd3c0;border-bottom:1px solid #dfd3c0;letter-spacing:1.2px;line-height:1.45',
      h3: 'margin:22px 0 10px;font-size:16px;font-weight:700;color:#7d6242;border-left:2.5px solid #bfa788;padding-left:10px;line-height:1.5',
      strong: 'color:#734b24;font-weight:700',
      quote: 'margin:18px 0;padding:10px 16px;background:#f7f1e6;border-left:2px solid #bfa788;color:#665847;font-style:italic',
      li: 'margin:0 0 8px;padding-left:2px',
      img: 'max-width:100%;border-radius:4px;display:block;margin:0 auto;padding:5px;background:#fffdf9;border:1px solid #e3d8c6',
      figcaption: 'text-align:center;font-size:12px;color:#96846d;font-style:italic;margin-top:7px',
      hr: 'border:none;border-top:1px dashed #d6c8b2;width:60%;margin:26px auto',
      thBg: '#f3ebde', thColor: '#5c452d', border: '#e3d8c6', codeTheme: 'light'
    },
    warm: {
      name: '曙光橙', accent: '#e86820', softBg: '#fff5ec',
      wrap: 'font-size:15.5px;line-height:1.85;color:#362d26;letter-spacing:0.25px;background:#fffdfb;padding:10px 8px;border-radius:10px',
      h1: 'margin:0 0 14px;font-size:21px;font-weight:800;color:#2b1f17;line-height:1.4;border-left:6px solid #e86820;padding-left:12px',
      author: 'margin:-4px 0 16px;font-size:12.5px;color:#b56b3d;padding-left:18px',
      p: 'margin:0 0 15px',
      h: 'margin:28px 0 14px;font-size:17.5px;font-weight:750;color:#c24d0e;background-color:#ffeedd;background-image:linear-gradient(90deg,#ffeedd,#fff9f3);border-left:5px solid #e86820;padding:7px 14px;border-radius:0 20px 20px 0;line-height:1.4',
      h3: 'margin:20px 0 10px;font-size:16px;font-weight:700;color:#d95b16;line-height:1.45',
      strong: 'color:#b54408;font-weight:700;background-color:#ffe7d1;padding:0 3px;border-radius:3px',
      quote: 'margin:16px 0;padding:12px 15px;background:#fff7ef;border:1px dashed #f0a875;border-left:4px solid #e86820;color:#6e4932;border-radius:8px',
      li: 'margin:0 0 7px;padding-left:2px',
      img: 'max-width:100%;border-radius:14px;display:block;margin:0 auto;box-shadow:0 6px 18px rgba(232,104,32,0.14)',
      figcaption: 'text-align:center;font-size:12px;color:#a8714f;margin-top:7px',
      hr: 'border:none;height:3px;width:48px;border-radius:3px;background:#e86820;margin:24px auto',
      thBg: '#ffe9d6', thColor: '#a63f08', border: '#f5d4b8', codeTheme: 'dark'
    },
    biz: {
      name: '经典蓝', accent: '#1a56db', softBg: '#eff5ff',
      wrap: 'font-size:15.5px;line-height:1.82;color:#27303f;letter-spacing:0.2px;background:#ffffff;padding:4px 2px',
      h1: 'margin:0 0 14px;font-size:21px;font-weight:750;color:#0f2f6b;line-height:1.4;background:#eff5ff;padding:12px 15px;border-radius:8px;border-left:5px solid #1a56db',
      author: 'margin:-4px 0 16px;font-size:12.5px;color:#526b96',
      p: 'margin:0 0 15px',
      h: 'margin:28px 0 14px;font-size:17.5px;font-weight:700;color:#123c8c;border-left:5px solid #1a56db;border-bottom:1.5px solid #d5e3fc;padding:4px 0 6px 11px;line-height:1.4',
      h3: 'margin:20px 0 10px;font-size:16px;font-weight:700;color:#1a56db;line-height:1.45',
      strong: 'color:#1342a3;font-weight:700',
      quote: 'margin:16px 0;padding:12px 15px;background:#f2f7ff;border-top:1px solid #d2e2fc;border-bottom:1px solid #d2e2fc;border-left:4px solid #1a56db;color:#374b6e',
      li: 'margin:0 0 7px;padding-left:2px',
      img: 'max-width:100%;border-radius:6px;display:block;margin:0 auto;border:1px solid #d6e2f5;box-shadow:0 3px 12px rgba(26,86,219,0.08)',
      figcaption: 'text-align:center;font-size:12px;color:#5f7499;margin-top:7px',
      hr: 'border:none;border-top:1.5px solid #d5e3fc;margin:24px 0',
      thBg: '#1a56db', thColor: '#ffffff', border: '#c9daf8', codeTheme: 'dark'
    },
    purple: {
      name: '以太紫', accent: '#7c3aed', softBg: '#f5f0ff',
      wrap: 'font-size:15.5px;line-height:1.84;color:#2c2738;letter-spacing:0.25px;background:#fdfcff;padding:10px 8px;border-radius:10px',
      h1: 'margin:0 0 14px;font-size:21px;font-weight:800;color:#3b1d7a;line-height:1.4;padding-bottom:10px;border-bottom:3px solid #7c3aed',
      author: 'margin:-4px 0 16px;font-size:12.5px;color:#7a67a3',
      p: 'margin:0 0 15px',
      h: 'margin:28px 0 14px;font-size:17.5px;font-weight:750;color:#5b21b6;background-color:#f3ecff;background-image:linear-gradient(90deg,#f3ecff,#fbf8ff);border-left:4px solid #7c3aed;padding:7px 14px;border-radius:8px;line-height:1.4',
      h3: 'margin:20px 0 10px;font-size:16px;font-weight:700;color:#7c3aed;line-height:1.45',
      strong: 'color:#6d28d9;font-weight:700;background:#f3edff;padding:1px 4px;border-radius:4px',
      quote: 'margin:16px 0;padding:12px 15px;background:#f7f3ff;border:1px solid #e3d7ff;border-left:4px solid #7c3aed;color:#4f3e73;border-radius:8px',
      li: 'margin:0 0 7px;padding-left:2px',
      img: 'max-width:100%;border-radius:12px;display:block;margin:0 auto;border:1px solid #e4d9ff;box-shadow:0 6px 18px rgba(124,58,237,0.13)',
      figcaption: 'text-align:center;font-size:12px;color:#7a67a3;margin-top:7px',
      hr: 'border:none;height:2px;background:linear-gradient(90deg,transparent,#7c3aed,transparent);margin:24px 0',
      thBg: '#ede5ff', thColor: '#4c1d95', border: '#ddd1fa', codeTheme: 'dark'
    }
  };

  var BUILTIN_THEME_KEYS = Object.keys(THEMES);

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function normHex(c, fallback) {
    var s = String(c || '').trim();
    if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
    if (/^#[0-9a-f]{3}$/i.test(s)) return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toLowerCase();
    return fallback || '#0f7a5a';
  }
  function hexToRgb(hex) {
    var h = normHex(hex, '#0f7a5a');
    return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  }
  function rgbToHex(r, g, b) {
    function h(n) { var s = clamp(Math.round(n), 0, 255).toString(16); return s.length < 2 ? '0' + s : s; }
    return '#' + h(r) + h(g) + h(b);
  }
  function mixHex(hexA, hexB, ratioB) {
    var a = hexToRgb(hexA), b = hexToRgb(hexB), t = clamp(Number(ratioB) || 0, 0, 1);
    return rgbToHex(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
  }
  function rgbaHex(hex, alpha) {
    var a = hexToRgb(hex);
    return 'rgba(' + a[0] + ',' + a[1] + ',' + a[2] + ',' + clamp(Number(alpha) || 0.12, 0, 1) + ')';
  }
  function sanitizeBlueprintHtml(html) {
    var s = String(html || '').trim();
    if (!s || s.length > 16000) return '';
    s = s.replace(/<(script|style|iframe|object|embed|form|input|textarea|button|link|meta|base)\b[\s\S]*?<\/\1>/gi, '');
    s = s.replace(/<(script|style|iframe|object|embed|form|input|textarea|button|link|meta|base)\b[^>]*\/?>/gi, '');
    s = s.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    s = s.replace(/javascript\s*:/gi, '');
    s = s.replace(/expression\s*\(/gi, '');
    return s.trim();
  }
  function recolorBlueprint(html, fromHex, toHex) {
    var s = String(html || '');
    if (!s || !fromHex || !toHex) return s;
    var f = normHex(fromHex, ''), t = normHex(toHex, '');
    if (!f || !t || f === t) return s;
    var fr = hexToRgb(f), tr = hexToRgb(t);
    s = s.replace(new RegExp(f.replace('#', '#?'), 'gi'), function (m) { return m.charAt(0) === '#' ? t : m; });
    var rgbRe = new RegExp('rgb\\(\\s*' + fr[0] + '\\s*,\\s*' + fr[1] + '\\s*,\\s*' + fr[2] + '\\s*\\)', 'gi');
    s = s.replace(rgbRe, 'rgb(' + tr[0] + ', ' + tr[1] + ', ' + tr[2] + ')');
    var rgbaRe = new RegExp('rgba\\(\\s*' + fr[0] + '\\s*,\\s*' + fr[1] + '\\s*,\\s*' + fr[2] + '\\s*,', 'gi');
    s = s.replace(rgbaRe, 'rgba(' + tr[0] + ', ' + tr[1] + ', ' + tr[2] + ',');
    return s;
  }
  function cnNum(n) {
    var d = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
    if (n <= 10) return d[n] || String(n);
    if (n < 20) return '十' + (n === 10 ? '' : d[n - 10]);
    return String(n);
  }
  function renderBlueprint(tpl, vars) {
    var s = String(tpl || '');
    if (!s) return '';
    return s.replace(/\{\{(TEXT|CONTENT|NUM2|NUM|CN_NUM|LANG|CODE|AUTHOR)\}\}/g, function (_, k) {
      return vars && vars[k] !== undefined ? String(vars[k]) : '';
    });
  }

  /* 根据复刻提取的结构化排版 DNA 合成完整内联主题，供各富文本渠道共用 */
  function buildCustomTheme(spec) {
    spec = spec || {};
    var name = String(spec.name || '复刻风格').trim().slice(0, 16) || '复刻风格';
    var accent = normHex(spec.accent, '#0f7a5a');
    var bgColor = normHex(spec.bgColor, '#ffffff');
    var textColor = normHex(spec.textColor, '#262b29');
    var softBg = normHex(spec.softBg, mixHex(accent, '#ffffff', 0.91));
    var border = normHex(spec.border, mixHex(accent, '#ffffff', 0.74));
    var deep = mixHex(accent, '#000000', 0.2);
    var muted = mixHex(textColor, '#ffffff', 0.45);
    var fs = clamp(Number(spec.fontSize) || 15.5, 13, 20);
    var lh = clamp(Number(spec.lineHeight) || 1.82, 1.4, 2.3);
    var ls = clamp(Number(spec.letterSpacing) >= 0 ? Number(spec.letterSpacing) : 0.3, 0, 2.5);
    var pg = clamp(Number(spec.paraGap) || 15, 8, 28);
    var indent = !!spec.textIndent;
    var serif = spec.fontFamily === 'serif';
    var h2Style = String(spec.h2Style || 'bar');
    var quoteStyle = String(spec.quoteStyle || 'left-bar');
    var strongStyle = String(spec.strongStyle || 'color');
    var imgRadius = clamp(Number(spec.imgRadius) >= 0 ? Number(spec.imgRadius) : 8, 0, 24);
    var imgShadow = spec.imgShadow !== false;
    var codeTheme = spec.codeTheme === 'light' ? 'light' : 'dark';

    var fontCss = serif
      ? 'font-family:"Songti SC","Noto Serif SC","STSong","SimSun",Georgia,serif;'
      : '';
    var padCss = bgColor !== '#ffffff' ? 'padding:14px 12px;border-radius:10px' : 'padding:4px 2px';
    var wrap = fontCss + 'font-size:' + fs + 'px;line-height:' + lh + ';color:' + textColor + ';letter-spacing:' + ls + 'px;background:' + bgColor + ';' + padCss;
    var pCss = 'margin:0 0 ' + pg + 'px' + (indent ? ';text-indent:2em' : '');

    var h1 = 'margin:0 0 14px;font-size:' + (fs + 5.5) + 'px;font-weight:750;color:' + deep + ';line-height:1.4;padding-bottom:10px;border-bottom:2px solid ' + accent;
    var h2 = 'margin:28px 0 14px;font-size:' + (fs + 2) + 'px;font-weight:700;color:' + deep + ';background:' + softBg + ';border-left:4px solid ' + accent + ';padding:6px 12px;border-radius:0 6px 6px 0;line-height:1.45';
    if (h2Style === 'pill') {
      h2 = 'margin:28px 0 14px;font-size:' + (fs + 1.5) + 'px;font-weight:700;color:#ffffff;background:' + accent + ';padding:5px 15px;border-radius:99px;display:inline-block;line-height:1.45;box-shadow:0 3px 10px ' + rgbaHex(accent, 0.24);
      h1 = 'margin:0 0 14px;font-size:' + (fs + 5.5) + 'px;font-weight:800;color:' + textColor + ';line-height:1.38;border-top:4px solid ' + accent + ';padding-top:12px';
    } else if (h2Style === 'underline') {
      h2 = 'margin:28px 0 14px;font-size:' + (fs + 2.5) + 'px;font-weight:750;color:' + textColor + ';border-bottom:2px solid ' + accent + ';padding-bottom:6px;line-height:1.4';
    } else if (h2Style === 'center') {
      h2 = 'margin:30px 0 16px;font-size:' + (fs + 2) + 'px;font-weight:750;color:' + deep + ';text-align:center;padding:8px 0;border-top:1px solid ' + border + ';border-bottom:1px solid ' + border + ';letter-spacing:0.8px;line-height:1.45';
      h1 = 'margin:0 0 14px;font-size:' + (fs + 5.5) + 'px;font-weight:750;color:' + deep + ';text-align:center;line-height:1.42';
    } else if (h2Style === 'card') {
      h2 = 'margin:28px 0 14px;font-size:' + (fs + 2) + 'px;font-weight:750;color:' + deep + ';background:' + softBg + ';border:1px solid ' + border + ';border-left:5px solid ' + accent + ';padding:8px 14px;border-radius:8px;line-height:1.45';
    } else if (h2Style === 'clean') {
      h2 = 'margin:28px 0 12px;font-size:' + (fs + 3) + 'px;font-weight:800;color:' + accent + ';line-height:1.4';
    }

    var h3 = 'margin:20px 0 10px;font-size:' + (fs + 0.5) + 'px;font-weight:700;color:' + accent + ';padding-left:8px;border-left:3px solid ' + border + ';line-height:1.45';

    var strong = 'color:' + deep + ';font-weight:700';
    if (strongStyle === 'highlight') {
      strong = 'color:' + deep + ';font-weight:700;background:' + softBg + ';padding:1px 4px;border-radius:3px';
    } else if (strongStyle === 'underline') {
      strong = 'color:' + textColor + ';font-weight:750;border-bottom:2px solid ' + accent + ';padding-bottom:1px';
    } else if (strongStyle === 'bold') {
      strong = 'color:' + textColor + ';font-weight:750';
    }

    var quote = 'margin:16px 0;padding:12px 15px;background:' + softBg + ';border-left:4px solid ' + accent + ';color:' + mixHex(textColor, deep, 0.25) + ';border-radius:0 8px 8px 0';
    if (quoteStyle === 'card') {
      quote = 'margin:16px 0;padding:12px 15px;background:' + softBg + ';border:1px solid ' + border + ';border-left:4px solid ' + accent + ';color:' + mixHex(textColor, deep, 0.25) + ';border-radius:8px';
    } else if (quoteStyle === 'dashed') {
      quote = 'margin:16px 0;padding:12px 15px;background:' + softBg + ';border:1px dashed ' + accent + ';color:' + mixHex(textColor, deep, 0.25) + ';border-radius:8px';
    } else if (quoteStyle === 'minimal') {
      quote = 'margin:16px 0;padding:6px 14px;background:transparent;border-left:3px solid ' + accent + ';color:' + muted + ';font-style:italic';
    }

    var img = 'max-width:100%;border-radius:' + imgRadius + 'px;display:block;margin:0 auto' +
      (imgShadow ? (';box-shadow:0 5px 16px ' + rgbaHex(accent, 0.14)) : (';border:1px solid ' + border));

    var rawBp = (spec.useBlueprints !== false && spec.blueprints && typeof spec.blueprints === 'object') ? spec.blueprints : null;
    var origAccent = normHex(spec.origAccent || accent, accent);
    var bp = null;
    if (rawBp) {
      var prep = function (s) {
        var c = sanitizeBlueprintHtml(s);
        return c ? recolorBlueprint(c, origAccent, accent) : '';
      };
      bp = {
        h2Tpl: prep(rawBp.h2Tpl),
        h3Tpl: prep(rawBp.h3Tpl),
        quoteTpl: prep(rawBp.quoteTpl),
        hrTpl: prep(rawBp.hrTpl),
        codeTpl: prep(rawBp.codeTpl),
        endTpl: prep(rawBp.endTpl),
        olZeroPad: !!rawBp.olZeroPad,
        olMarkerColor: rawBp.olMarkerColor ? recolorBlueprint(String(rawBp.olMarkerColor), origAccent, accent) : accent
      };
      if (rawBp.pAlign && /^(left|justify|center)$/i.test(rawBp.pAlign)) {
        pCss += ';text-align:' + rawBp.pAlign;
      }
      if (rawBp.strongCss) {
        strong = recolorBlueprint(String(rawBp.strongCss).replace(/["<>]/g, ''), origAccent, accent);
      }
      if (rawBp.imgCss) {
        img = recolorBlueprint(String(rawBp.imgCss).replace(/["<>]/g, ''), origAccent, accent);
      }
    }

    return {
      name: name,
      accent: accent,
      softBg: softBg,
      wrap: wrap,
      h1: h1,
      author: 'margin:-6px 0 16px;font-size:12.5px;color:' + muted + (h2Style === 'center' ? ';text-align:center' : ''),
      p: pCss,
      h: h2,
      h3: h3,
      strong: strong,
      quote: quote,
      li: 'margin:0 0 7px;padding-left:2px',
      img: img,
      figcaption: (rawBp && rawBp.figcaptionCss) ? String(rawBp.figcaptionCss).replace(/["<>]/g, '') : ('text-align:center;font-size:12px;color:' + muted + ';margin-top:7px'),
      hr: 'border:none;height:2px;width:44%;margin:24px auto;background:linear-gradient(90deg,transparent,' + accent + ',transparent)',
      thBg: softBg,
      thColor: deep,
      border: border,
      codeTheme: codeTheme,
      blueprints: bp,
      isCustom: true,
      spec: Object.assign({
        name: name, accent: accent, origAccent: origAccent, bgColor: bgColor, textColor: textColor, softBg: softBg, border: border,
        fontSize: fs, lineHeight: lh, letterSpacing: ls, paraGap: pg, textIndent: indent,
        fontFamily: serif ? 'serif' : 'sans', h2Style: h2Style, quoteStyle: quoteStyle,
        strongStyle: strongStyle, imgRadius: imgRadius, imgShadow: imgShadow, codeTheme: codeTheme,
        useBlueprints: spec.useBlueprints !== false,
        blueprints: spec.blueprints || null,
        h2Candidates: Array.isArray(spec.h2Candidates) ? spec.h2Candidates : [],
        sourceUrl: String(spec.sourceUrl || ''), sourceTitle: String(spec.sourceTitle || ''),
        aiStyleHint: String(spec.aiStyleHint || '')
      }, {})
    };
  }

  function registerCustomThemes(list) {
    Object.keys(THEMES).forEach(function (k) {
      if (BUILTIN_THEME_KEYS.indexOf(k) < 0) delete THEMES[k];
    });
    (Array.isArray(list) ? list : []).forEach(function (item) {
      if (!item || !item.key) return;
      var k = String(item.key).replace(/[^a-zA-Z0-9_-]/g, '');
      if (!k || BUILTIN_THEME_KEYS.indexOf(k) >= 0) return;
      THEMES[k] = buildCustomTheme(item);
      THEMES[k].key = k;
    });
  }

  function resolveThemeKey(key) {
    if (key === 'plain') return 'graphite';
    return THEMES[key] ? key : 'clean';
  }
  function getTheme(key) { return THEMES[resolveThemeKey(key)]; }

  /* ================= Markdown 解析（含表格与带语言代码块） ================= */
  function splitTableRow(line) {
    var s = String(line || '').trim();
    if (s.charAt(0) === '|') s = s.slice(1);
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
    return s.split(/(?<!\\)\|/).map(function (c) { return c.trim().replace(/\\\|/g, '|'); });
  }
  function escapeTableCell(cell) {
    return String(cell || '').replace(/\|/g, '\\|');
  }
  function isTableSep(line) {
    var s = String(line || '').trim();
    if (s.indexOf('|') < 0 && s.indexOf('-') < 0) return false;
    var cells = splitTableRow(s);
    return (cells.length >= 2 || /^\|.*\|$/.test(s)) && cells.every(function (c) { return /^:?-{2,}:?$/.test(c); });
  }
  function parseTableAligns(line) {
    return splitTableRow(line).map(function (c) {
      if (c.charAt(0) === ':' && c.charAt(c.length - 1) === ':') return 'center';
      if (c.charAt(c.length - 1) === ':') return 'right';
      return 'left';
    });
  }

  // Markdown 的第一层缩进是四列。仅去掉这一层，后面的空格和制表符属于代码。
  var codeIndent = /^(?: {4}| {0,3}\t)/;
  var codeFence = /^( {0,3})(`{3,}|~{3,})(.*)$/;
  function startsIndentedCode(line) {
    if (!codeIndent.test(line)) return false;
    var content = line.trim();
    // 原稿也可能来自按 Tab 缩进的中文文档，保留普通段落和已有的列表等结构。
    if (!content || /^(?:[-*+]\s+|\d+\.\s+|>|!\[|\||([-*_])\1{2,}$)/.test(content)) return false;
    return !/[\u3400-\u9fff]/.test(content) ||
      /^(?:#|\/\/|\/\*|[{}<]|[\w$.]+\(|(?:const|let|var|return|echo|print|export)\s|[\w$.]+\s*=)/.test(content);
  }

  // 解析和一键排版共用结束位置。围栏内的短围栏、空行和字面 Markdown 不能再次解析。
  function readCodeBlock(lines, start) {
    var open = codeFence.exec(lines[start]), buf = [], i = start;
    if (open) {
      i++;
      while (i < lines.length) {
        var line = lines[i++], end = codeFence.exec(line);
        if (end && end[2][0] === open[2][0] && end[2].length >= open[2].length && !end[3].trim()) break;
        var n = 0;
        while (n < open[1].length && line[n] === ' ') n++;
        buf.push(line.slice(n));
      }
    } else {
      if (!startsIndentedCode(lines[start])) return null;
      var last = start;
      for (; i < lines.length; i++) {
        if (lines[i].trim()) {
          if (!codeIndent.test(lines[i]) || (i > last + 1 && !startsIndentedCode(lines[i]))) break;
          last = i;
        }
      }
      i = last + 1;
      buf = lines.slice(start, i).map(function (s) { return s.replace(codeIndent, ''); });
    }
    return { end:i, block:{type:'code', lang:open ? open[3].trim().slice(0,24) : '', text:buf.join('\n')} };
  }

  function fencedCode(text, lang) {
    var size = 3;
    var runs = text.match(/`{3,}/g) || [];
    runs.forEach(function (run) { size = Math.max(size, run.length + 1); });
    var fence = '`'.repeat(size);
    return fence + (lang || '') + '\n' + text + '\n' + fence;
  }

  // 独立配图、行内图、标题提取和一键排版共用同一语法。文件名可带配对括号，
  // 反斜线转义的括号只是文件名字符。原来已编码的 %28 和 %29 不再编码。
  function imageAt(text, pos) {
    var prefix = /!\[((?:\\.|[^\[\]\\\r\n])*)\]\([ \t]*/y;
    prefix.lastIndex = pos;
    var m = prefix.exec(text);
    if (!m) return null;
    var i = prefix.lastIndex, angle = text[i] === '<';
    if (angle) i++;
    var start = i, depth = 0;
    for (; i < text.length; i++) {
      var ch = text[i];
      if (ch === '\\' && /[()<>\\]/.test(text[i + 1])) { i++; continue; }
      if (ch === '\n' || ch === '\r') return null;
      if (angle) {
        if (ch === '<') return null;
        if (ch === '>') break;
      } else if (ch === '(') {
        if (++depth > 64) return null;
      } else if (ch === ')') {
        if (!depth) break;
        depth--;
      } else if (/\s/.test(ch)) break;
    }
    if (i === start || depth || (angle && text[i] !== '>')) return null;
    var src = text.slice(start, i).replace(/\\([()<>\\])/g, '$1').replace(/ /g, '%20');
    var tail = /(?:[ \t]+(?:"((?:\\.|[^"\\\r\n])*)"|'((?:\\.|[^'\\\r\n])*)'|\(([^()\r\n]*)\)))?[ \t]*\)/y;
    tail.lastIndex = i + (angle ? 1 : 0);
    var end = tail.exec(text);
    if (!end) return null;
    var image = { type:'img', alt:m[1].replace(/\\([\[\]\\])/g, '$1'), src:src };
    // HTML 用解转义后的地址。导出 Markdown 时保留原先的括号转义和尖括号写法。
    if (angle || src !== text.slice(start, i)) image.destination = text.slice(prefix.lastIndex, i + (angle ? 1 : 0));
    var title = end[1] || end[2] || end[3];
    if (title) image.title = title.replace(/\\(["'\\])/g, '$1');
    return { block:image, end:tail.lastIndex };
  }
  function imageLine(line) {
    var text = line.trim();
    if (!text.startsWith('![')) return null;
    var image = imageAt(text, 0);
    return image && image.end === text.length ? image.block : null;
  }
  function replaceImages(text, replace) {
    var start = 0, pos = 0, out = '';
    while ((pos = text.indexOf('![', pos)) >= 0) {
      var image = imageAt(text, pos);
      if (!image) { pos += 2; continue; }
      out += text.slice(start, pos) + replace(image.block, text.slice(pos, image.end));
      start = pos = image.end;
    }
    return out + text.slice(start);
  }
  function imageMarkdown(alt, destination, title) {
    var desc = title ? ' "' + title.replace(/["\\]/g, '\\$&') + '"' : '';
    return '![' + alt.replace(/[\[\]\\]/g, '\\$&') + '](' + destination + desc + ')';
  }
  function listStart(b) {
    return Number.isSafeInteger(b.start) && b.start >= 0 ? b.start : 1;
  }

  function parseMarkdown(src) {
    var lines = String(src || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n'), b = [], i = 0;
    while (i < lines.length) {
      var line = lines[i];
      if (!line.trim()) { i++; continue; }

      var code = readCodeBlock(lines, i);
      if (code) {
        b.push(code.block);
        i = code.end;
        continue;
      }

      // 分割线
      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { b.push({ type: 'hr' }); i++; continue; }

      // 标题
      var hm = line.match(/^(#{1,6})\s+(.*)$/);
      if (hm) { b.push({ type: 'h', level: hm[1].length, text: hm[2].trim() }); i++; continue; }

      // 独立图片行
      var im = imageLine(line);
      if (im) { b.push(im); i++; continue; }

      // GFM 表格（当前行含 | 且下一行是分隔行）
      if (line.indexOf('|') >= 0 && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        var headers = splitTableRow(line);
        var aligns = parseTableAligns(lines[i + 1]);
        i += 2;
        var rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].indexOf('|') >= 0) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        b.push({ type: 'table', headers: headers, aligns: aligns, rows: rows });
        continue;
      }

      // 引用块
      if (/^\s*>/.test(line)) {
        var q = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) { q.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
        b.push({ type: 'quote', text: q.join('\n') });
        continue;
      }

      // 列表（严格区分有序与无序；兼容 Word/Markdown 常见“段间空一行”的松散有序列表，自动保持递增序号）
      if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
        var ordered = /^\s*\d+\.\s+/.test(line), items = [];
        var listRe = ordered ? /^\s*\d+\.\s+/ : /^\s*[-*+]\s+/;
        while (i < lines.length) {
          if (listRe.test(lines[i])) {
            items.push(lines[i].replace(listRe, ''));
            i++;
          } else if (!lines[i].trim() && i + 1 < lines.length && listRe.test(lines[i + 1])) {
            // 仅当下一行是同类型列表项（有序列表且不是重新从 1. 开始）时视为松散列表继续合并
            if (ordered && /^\s*1\.\s+/.test(lines[i + 1]) && items.length >= 1) break;
            i++;
          } else {
            break;
          }
        }
        var list = { type: 'list', ordered: ordered, items: items };
        var first = ordered && parseInt(line, 10);
        if (Number.isSafeInteger(first) && first !== 1) list.start = first;
        b.push(list);
        continue;
      }

      // 普通段落
      var pa = [line];
      i++;
      while (
        i < lines.length && lines[i].trim() &&
        !codeFence.test(lines[i]) &&
        !/^#{1,6}\s|^\s*>|^\s*(?:[-*+]|\d+\.)\s+|^\s*([-*_])\1{2,}\s*$/.test(lines[i]) &&
        !imageLine(lines[i]) &&
        !(lines[i].indexOf('|') >= 0 && i + 1 < lines.length && isTableSep(lines[i + 1]))
      ) {
        pa.push(lines[i]);
        i++;
      }
      b.push({ type: 'p', text: pa.join('\n') });
    }
    return b;
  }

  function imgSrcFor(url, proxyPreview) {
    var u = String(url || '').trim();
    if (!u) return '';
    if (proxyPreview && /^https?:\/\//i.test(u)) {
      return '/api/img-proxy?url=' + encodeURIComponent(u);
    }
    return u;
  }

  function pushLinkRef(refs, url, label) {
    if (!refs || !url) return 0;
    var u = String(url).trim();
    for (var i = 0; i < refs.length; i++) {
      if (refs[i].url === u) return i + 1;
    }
    refs.push({ url: u, label: String(label || '').trim() });
    return refs.length;
  }

  function inlineHtml(s, noLink, proxyPreview, theme, refs) {
    var t = String(s == null ? '' : s);
    var accent = (theme && theme.accent) || '#1d56b8';
    var strongStyle = (theme && theme.strong) || ('color:' + accent + ';font-weight:700');
    var codeBg = (theme && theme.softBg) || '#f2f4f3';
    var keepRefs = !!(theme && theme.editableMeta);
    // 用占位槽保护行内代码、图片与链接标签，防止后续裸链接/斜体/加粗正则破坏 HTML 属性或代码内容
    var slots = [];
    function hold(htmlStr) {
      slots.push(htmlStr);
      return '\uE200' + (slots.length - 1) + '\uE201';
    }
    t = t.replace(/`([^`]+)`/g, function (_, code) {
      var cBg = (theme && theme.isCustom) ? '#f1f5f9' : codeBg;
      var cFg = (theme && theme.isCustom) ? '#334155' : accent;
      var cBd = (theme && theme.isCustom) ? ';border:1px solid #e2e8f0' : '';
      return hold('<code style="background:' + cBg + ';color:' + cFg + cBd + ';padding:1px 5px;border-radius:4px;font-family:ui-monospace,Consolas,monospace;font-size:0.88em">' + esc(code) + '</code>');
    });
    t = replaceImages(t, function (image) {
      var u = image.src, a = esc(image.alt);
      var isLocal = /^\/api\/(media|cover)\//.test(u) || /^data:image\//i.test(u);
      if (noLink && !proxyPreview && !isLocal && !/^https?:\/\//i.test(u)) return hold('［配图：' + (a || '') + '］');
      var imgSt = (theme && theme.img) || 'max-width:100%;border-radius:8px;display:block;margin:10px auto';
      var title = image.title ? ' title="' + esc(image.title) + '"' : '';
      return hold('<img src="' + esc(imgSrcFor(u, proxyPreview)) + '"' + (theme && theme.editableMeta ? ' data-gl-role="inline-image"' : '') + ' alt="' + a + '"' + title + ' style="' + imgSt + '">');
    });
    t = esc(t);
    t = t.replace(/\[([^\]]+)\]\(([^)]+)\)/g, function (m, a, u) {
      if (/^(?:javascript|data|vbscript):/i.test(decodeEntities(u).replace(/[\x00-\x20]/g, ''))) return a;
      // 链接文字中可能还包含前一轮保护的图片或行内代码，先取回内层内容。
      var label = a.replace(/\uE200(\d+)\uE201/g, function (all, i) { return slots[Number(i)] || all; });
      if (noLink) {
        if (refs && /^https?:\/\//i.test(u)) {
          var idx = pushLinkRef(refs, decodeEntities(u), decodeEntities(stripTags(label)));
          // 复制仍显示脚注。回粘时用原始 URL 恢复链接，避免把 [1] 写进正文。
          var ref = '<sup' + (keepRefs ? ' data-gl-role="marker"' : '') + ' style="color:' + accent + ';font-size:0.76em;font-weight:700;margin-left:1px">[' + idx + ']</sup>';
          if (keepRefs) return hold('<span data-gl-role="link" data-gl-href="' + u + '">' + label + '</span>' + ref);
          return a + hold(ref);
        }
        return a;
      }
      return hold('<a href="' + u + '" style="color:' + accent + ';text-decoration:underline">' + label + '</a>');
    });
    if (noLink) {
      t = t.replace(/https?:\/\/[^\s<)"'\u3000-\u303F\uFF00-\uFFEF\uE200\uE201]+/g, function (u) {
        var cleanU = u.replace(/[.,;:!?]+$/, '');
        var trail = u.slice(cleanU.length);
        if (refs) {
          var idx = pushLinkRef(refs, decodeEntities(cleanU), '');
          var meta = keepRefs ? ' data-gl-role="url" data-gl-href="' + cleanU + '"' : '';
          return hold('<sup' + meta + ' style="color:' + accent + ';font-size:0.76em;font-weight:700">[' + idx + ']</sup>') + trail;
        }
        return trail;
      });
    }
    t = t
      .replace(/\*\*([^*]+)\*\*/g, '<strong style="' + strongStyle + '">$1</strong>')
      .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
      .replace(/~~([^~]+)~~/g, '<del>$1</del>');
    return t.replace(/\uE200(\d+)\uE201/g, function (_, idx) { return slots[Number(idx)]; });
  }

  function inlinePlain(s, noLink, refs) {
    var t = String(s == null ? '' : s);
    t = replaceImages(t, function (image) { return image.alt || image.title || ''; });
    t = t.replace(/\[([^\]]+)\]\(([^)]+)\)/g, function (_, a, u) {
      if (noLink && refs && /^https?:\/\//i.test(u)) {
        var idx = pushLinkRef(refs, u, a);
        return a + '[' + idx + ']';
      }
      return a;
    });
    if (noLink) {
      t = t.replace(/https?:\/\/[^\s)\u3000-\u303F\uFF00-\uFFEF]+/g, function (u) {
        var cleanU = u.replace(/[.,;:!?]+$/, '');
        var trail = u.slice(cleanU.length);
        if (refs) {
          var idx = pushLinkRef(refs, cleanU, '');
          return '[' + idx + ']' + trail;
        }
        return trail;
      });
    }
    return t
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/~~([^~]+)~~/g, '$1')
      .replace(/<\/?[a-z][a-z\d-]*(?:\s+[^>]*)?\/?>/gi, '');
  }

  /* ================= 引流词与内容清洗 ================= */
  var DRAIN_OK_NEXT = /^(登录|登陆|支付|授权|登记|点餐|乘车|入场|开门|签到|付款|开票|验票|借还|取件|核销)/;
  function drainWords(drainStr) {
    return String(drainStr || '').split(/[,，、\n]+/).map(function (s) { return s.trim(); }).filter(Boolean);
  }
  function drainHit(t, words) {
    for (var i = 0; i < words.length; i++) {
      var w = words[i], k = t.indexOf(w);
      if (k < 0) continue;
      if (DRAIN_OK_NEXT.test(t.slice(k + w.length))) continue;
      return w;
    }
    return '';
  }

  function blockTextForCheck(b) {
    if (b.type === 'list') return b.items.join(' ');
    if (b.type === 'table') return b.headers.join(' ') + ' ' + b.rows.map(function (r) { return r.join(' '); }).join(' ');
    return b.text || '';
  }

  function cleanBlocks(blocks, p, drainStr, opts) {
    opts = opts || {};
    var out = [], warns = [], words = drainWords(drainStr), hadLink = false, hadGif = false;
    function add(m) { if (warns.indexOf(m) < 0) warns.push(m); }
    blocks.forEach(function (b) {
      var t = blockTextForCheck(b);
      if (/https?:\/\/|\[[^\]]+\]\([^)]+\)/.test(t)) hadLink = true;
      if (p.key !== 'wechat' && words.length) {
        var hit = drainHit(t, words);
        if (hit) {
          if (b.type === 'p' && t.length <= 60 && !/!\[/.test(t) && (t.trim() === hit || /(?:关注我|扫码关注|欢迎关注|请关注|加我微信|搜索公众号|点击阅读原文)/.test(t))) {
            add('含引流词「' + hit + '」，已删整段');
            return;
          }
          add('含疑似引流词「' + hit + '」，未自动删除，请人工检查');
        }
      }
      if (b.type === 'img') {
        var isImgSrc = /^\/api\/(media|cover)\//.test(b.src || '') || /^data:image\//i.test(b.src || '') || /^https?:\/\//i.test(b.src || '');
        if (/\.gif(\?|$)|wx_fmt=gif/i.test(b.src || '')) hadGif = true;
        if (!opts.keepImages && !(isImgSrc && p && p.format === 'rich')) {
          add(p.key === 'wechat' ? '原文有图片，需上传到公众号素材库（正文已不放占位符）' : '原文有图片，需在该平台单独上传（正文已不放占位符）');
          return;
        }
      }
      out.push(b);
    });
    if (hadLink && (p.noLink || (opts.linkToFootnotes && p.key === 'wechat'))) {
      add(opts.linkToFootnotes ? '外链已转为文末参考链接' : '外链已自动去除');
    }
    if (hadGif && p.capabilityHint && p.capabilityHint.indexOf('不支持动图') >= 0) {
      add('正文含 GIF 动图，该平台不支持动图，请替换为静态图');
    }
    return { blocks: out, warns: warns };
  }

  function splitTopics(s, p) {
    var a = String(s || '').split(/[,，\s#、]+/).map(function (x) { return x.trim(); }).filter(Boolean);
    if (!a.length) return '';
    if (p.topics === 'hash') return a.map(function (t) { return '#' + t; }).join(' ');
    if (p.topics === 'label') return '标签：' + a.join('、');
    return '';
  }

  /* 智能浓缩长标题到平台字数上限（绝不简单截断丢失后半句）：
     1) 先去括号副注；
     2) 拆子句、去冗余口语词与中英多余空格，优先保留完整语义；
     3) 若整句仍超限，按「核心实体主句 + 结论/数字钩子尾句」重组，或生成多个完整语义候选。 */
  function tightenTitleClause(str, level) {
    var s = String(str || '').replace(/\s+/g, ' ').trim();
    // 去掉中英文/数字之间的空格，节省宝贵字符且阅读完全自然
    s = s.replace(/([\u4e00-\u9fa5])\s+([A-Za-z0-9])/g, '$1$2')
      .replace(/([A-Za-z0-9])\s+([\u4e00-\u9fa5])/g, '$1$2')
      .replace(/([0-9A-Za-z])\s+([0-9A-Za-z])/g, '$1 $2');
    // 第 1 档：清除不影响核心语义的口语填充词
    s = s.replace(/^(?:都说|听说|很多人说|大家都在说|其实|原来|没想到|说实话|实话实说|讲真|今天|最近|刚刚|终于|居然|竟然|拿|用|把|在|经过|通过|关于)/, '')
      .replace(/^(?:我发现了|我发现|我们发现了|我们发现|结果发现|实测发现|竟然发现|居然发现|总结了|整理了|测出了|挖出了)/, '')
      .replace(/(?:之后|以后|的时候|的话|后)$/, '')
      .trim();
    if (level >= 2) {
      s = s.replace(/主流游戏显卡|游戏显卡/g, '显卡')
        .replace(/硬核实测|深度实测|全面实测|真实实测|硬测/g, '实测')
        .replace(/反常识真相/g, '真相')
        .replace(/详细评测|深度评测|深度对比|对比评测/g, '对比')
        .replace(/完整指南|保姆级教程|超详细教程/g, '指南')
        .replace(/吊打/g, '对决')
        .replace(/实测/g, '测')
        .replace(/显卡/g, '显存')
        .replace(/真的|其实|到底|究竟|彻底|完全|直接|一次|一番|全网/g, '')
        .trim();
    }
    return s;
  }

  function buildShortTitleCandidates(rawTitle, limit) {
    var s = String(rawTitle || '').replace(/\s+/g, ' ').trim();
    if (!limit || s.length <= limit) return [s];
    var cands = [];
    function pushCand(t) {
      var x = String(t || '').replace(/\s+/g, ' ')
        .replace(/^[，。！？；：、|｜—\s]+|[，、；：|｜—\s]+$/g, '')
        .replace(/[：:]{2,}/g, '：')
        .replace(/[？！][：:]/g, function (m) { return m.charAt(0); })
        .trim();
      if (!x || x.length > limit || x.length < Math.min(8, Math.floor(limit * 0.4))) return;
      if (cands.indexOf(x) < 0) cands.push(x);
    }

    // 1) 去括号副注（如 “（附实测数据）”）
    var noParen = s.replace(/[（(][^）)]{2,28}[）)]/g, '').replace(/\s+/g, ' ').trim();
    pushCand(noParen);
    var noSpace = noParen.replace(/([\u4e00-\u9fa5])\s+([A-Za-z0-9])/g, '$1$2').replace(/([A-Za-z0-9])\s+([\u4e00-\u9fa5])/g, '$1$2');
    pushCand(noSpace);

    // 2) 按标点拆分子句，保留各句语义特征（是否含英文型号/数字/疑问）
    var parts = [];
    var re = /([^？！，；：|｜—]+)([？！，；：|｜—]*)/g;
    var m;
    while ((m = re.exec(noParen))) {
      var txt = (m[1] || '').trim();
      var sep = (m[2] || '').trim();
      if (txt) parts.push({ raw: txt, sep: sep });
    }
    if (parts.length >= 2) {
      var l1 = parts.map(function (p) { return tightenTitleClause(p.raw, 1); }).filter(Boolean);
      var l2 = parts.map(function (p) { return tightenTitleClause(p.raw, 2); }).filter(Boolean);
      // 尝试全句去口语词重组
      if (l1.length) pushCand(l1.join('，'));
      if (l1.length) pushCand(l1[0] + '：' + l1.slice(1).join('，'));
      if (l2.length) pushCand(l2[0] + '：' + l2.slice(1).join('，'));
      if (l2.length >= 3) {
        // 3 句以上：把“实体主句 + 结论尾句”做多组完整组合，既保留核心主体又不丢结尾结论
        var last1 = l1[l1.length - 1];
        var last2 = l2[l2.length - 1];
        var sep0 = (parts[0].sep && parts[0].sep.indexOf('？') >= 0) ? '？' : '：';
        // 优先尝试含硬件/模型规格的中间主句 + 结论尾句（信息密度最高）
        if (l1[1] && last1) pushCand(l1[1] + '：' + last1);
        if (l1[0] && last1) pushCand(l1[0] + sep0 + last1);
        if (l1[0] && l1[1]) pushCand(l1[0] + sep0 + l1[1]);
        if (l2[0] && l2[1] && last2) pushCand(l2[0] + '：' + l2[1] + '，' + last2);
        if (l2[0] && l2[1]) pushCand(l2[0] + '：' + l2[1]);
        if (l2[1] && last1) pushCand(l2[1] + '：' + last1);
        if (l2[0] && last1) pushCand(l2[0] + sep0 + last1);
        if (l1[1] && last2) pushCand(l1[1] + '：' + last2);
      } else if (l1.length === 2) {
        var sep2 = (parts[0].sep && parts[0].sep.indexOf('？') >= 0) ? '？' : '：';
        pushCand(l1[0] + sep2 + l1[1]);
        pushCand(l2[0] + sep2 + l2[1]);
        pushCand(l2[0] + sep2 + l1[1]);
        pushCand(l1[0] + sep2 + l2[1]);
      }
      // 尝试提取核心实体词 + 结论句兜底重组（确保包含最关键的对比型号/数据）
      var entities = noParen.match(/[A-Za-z][A-Za-z0-9._+-]{1,18}|\d+(?:\.\d+)?(?:GB|TB|MB|K|B|W|Hz|核|层)/gi) || [];
      var uniqEnt = [];
      entities.forEach(function (e) { if (uniqEnt.indexOf(e) < 0) uniqEnt.push(e); });
      var tailHook = l1[l1.length - 1] || l2[l2.length - 1] || '';
      if (uniqEnt.length >= 2 && tailHook && tailHook.length <= 12) {
        if (uniqEnt.length >= 4) {
          pushCand(uniqEnt[2] + '测' + uniqEnt[3] + '：' + uniqEnt[0] + '对比' + uniqEnt[1]);
        }
        pushCand(uniqEnt.slice(0, 3).join('/') + '实测：' + tailHook);
      }
    }

    // 3) 兜底：若仍无合适候选，按语义完整边界收缩且不在英文单词中间切断
    if (!cands.length) {
      var base = tightenTitleClause(noParen, 1);
      if (base.length <= limit) pushCand(base);
      if (!cands.length) {
        var base2 = tightenTitleClause(noParen, 2);
        if (base2.length <= limit) pushCand(base2);
      }
      if (!cands.length) {
        var work = noSpace.length < noParen.length ? noSpace : noParen;
        var cutPos = -1;
        for (var i = Math.min(limit, work.length) - 1; i >= Math.floor(limit * 0.55); i--) {
          if (/[？！：；，、|｜—]/.test(work.charAt(i))) { cutPos = i; break; }
        }
        if (cutPos > 0) {
          var ch = work.charAt(cutPos);
          var keepEnd = (ch === '？' || ch === '！') ? (cutPos + 1) : cutPos;
          pushCand(work.slice(0, keepEnd));
        }
      }
      if (!cands.length) {
        var slice = noSpace.slice(0, limit);
        if (noSpace.length > limit && /[A-Za-z0-9._-]/.test(noSpace.charAt(limit)) && /[A-Za-z0-9._-]/.test(slice.charAt(slice.length - 1))) {
          var trimmedEn = slice.replace(/[A-Za-z0-9._-]+$/, '').replace(/[，、：；\s]+$/g, '').trim();
          if (trimmedEn.length >= Math.floor(limit * 0.6)) slice = trimmedEn;
        }
        cands.push(slice.replace(/[，、：；\s]+$/g, '').trim());
      }
    }

    // 按信息完整度打分排序：优先同时含更多核心实体 + 接近上限（22~30字）且含结论句的候选
    var srcEnts = (s.match(/[A-Za-z][A-Za-z0-9._+-]{1,18}|\d+(?:\.\d+)?(?:GB|TB|K|B|个|项|步|招)/gi) || []);
    cands.sort(function (a, b) {
      function score(t) {
        var sc = 0;
        srcEnts.forEach(function (e) { if (t.indexOf(e) >= 0) sc += 12; });
        if (/[：？]/.test(t)) sc += 6; // 双半句结构比单截断句更完整
        if (t.length >= Math.floor(limit * 0.72) && t.length <= limit) sc += 10;
        else if (t.length >= Math.floor(limit * 0.55)) sc += 4;
        return sc;
      }
      return score(b) - score(a);
    });
    return cands.slice(0, 4);
  }

  function fitTitleLimit(rawTitle, limit) {
    var list = buildShortTitleCandidates(rawTitle, limit);
    return list[0] || String(rawTitle || '').slice(0, limit || 30);
  }

  function truncateSmart(text, n) {
    if (!n || text.length <= n) return text;
    var tail = '\n\n（已按该平台上限截断，完整版见原稿）', limit = Math.max(40, n - tail.length), parts = text.split('\n'), out = [], used = 0;
    for (var i = 0; i < parts.length; i++) {
      if (used + parts[i].length + 1 > limit) break;
      out.push(parts[i]);
      used += parts[i].length + 1;
    }
    if (!out.length) out.push(text.slice(0, limit));
    return out.join('\n').trim() + tail;
  }

  /* ================= Mac 风格代码块 & 表格 & 富文本渲染 ================= */
  function renderMacCode(b, S) {
    var lang = (b.lang || 'CODE').toUpperCase();
    var isLight = S && S.codeTheme === 'light';
    var barBg = isLight ? '#eef0f2' : '#21252b';
    var borderCol = isLight ? '#d8dee4' : '#2f3540';
    var preBg = isLight ? '#f6f8fa' : '#282c34';
    var preColor = isLight ? '#24292f' : '#abb2bf';
    var langColor = isLight ? '#57606a' : '#9da5b4';
    var bar = '<div style="display:flex;align-items:center;justify-content:space-between;padding:8px 12px;background:' + barBg + ';border-bottom:1px solid ' + borderCol + '">' +
      '<span style="display:inline-flex;align-items:center;gap:6px">' +
      '<span style="width:10px;height:10px;border-radius:50%;background:#ff5f56;display:inline-block"></span>' +
      '<span style="width:10px;height:10px;border-radius:50%;background:#ffbd2e;display:inline-block"></span>' +
      '<span style="width:10px;height:10px;border-radius:50%;background:#27c93f;display:inline-block"></span>' +
      '</span>' +
      '<span style="font-size:11px;font-weight:600;color:' + langColor + ';font-family:ui-monospace,Consolas,monospace;letter-spacing:0.5px">' + esc(lang) + '</span>' +
      '</div>';
    // HTML 解析器会主动去除紧跟 <pre> 的第一个换行，保留显式首行空行。
    var content = (b.text.startsWith('\n') ? '<span></span>' : '') + esc(b.text);
    var pre = '<pre style="margin:0;padding:13px 15px;background:' + preBg + ';color:' + preColor + ';overflow-x:auto;white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,Consolas,Monaco,monospace;font-size:13px;line-height:1.65">' + content + '</pre>';
    return '<section style="margin:16px 0;border-radius:8px;overflow:hidden;border:1px solid ' + borderCol + ';box-shadow:0 3px 10px rgba(0,0,0,0.06)">' + bar + pre + '</section>';
  }

  function renderTableHtml(b, S, noLink, proxyPreview, refs) {
    var border = S.border || '#dfe3e0';
    var thBg = S.thBg || '#f5f7f6';
    var thColor = S.thColor || '#222';
    var head = '<tr>' + b.headers.map(function (c, idx) {
      var al = (b.aligns && b.aligns[idx]) || 'left';
      return '<th style="text-align:' + al + ';padding:9px 11px;background:' + thBg + ';border:1px solid ' + border + ';font-weight:700;color:' + thColor + '">' + inlineHtml(c, noLink, proxyPreview, S, refs) + '</th>';
    }).join('') + '</tr>';
    var body = b.rows.map(function (row, rIdx) {
      var bg = rIdx % 2 === 1 ? (S.softBg || '#fafbfa') : '#fff';
      return '<tr>' + b.headers.map(function (_, idx) {
        var al = (b.aligns && b.aligns[idx]) || 'left';
        var val = row[idx] !== undefined ? row[idx] : '';
        return '<td style="text-align:' + al + ';padding:8px 11px;background:' + bg + ';border:1px solid ' + border + '">' + inlineHtml(val, noLink, proxyPreview, S, refs) + '</td>';
      }).join('') + '</tr>';
    }).join('');
    return '<section style="margin:16px 0;overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:14px;line-height:1.6"><thead>' + head + '</thead><tbody>' + body + '</tbody></table></section>';
  }

  function applyTypoOverrides(wrapStr, pStr, typo) {
    var w = String(wrapStr || '').replace(/"/g, "'"), p = String(pStr || '');
    if (!typo || typeof typo !== 'object') return { wrap: w, p: p };
    var fs = Number(typo.fontSize);
    if (fs >= 12 && fs <= 22) {
      w = /font-size:[^;]+/i.test(w) ? w.replace(/font-size:[^;]+/i, 'font-size:' + fs + 'px') : (w + ';font-size:' + fs + 'px');
    }
    var lh = Number(typo.lineHeight);
    if (lh >= 1.3 && lh <= 2.6) {
      w = /line-height:[^;]+/i.test(w) ? w.replace(/line-height:[^;]+/i, 'line-height:' + lh) : (w + ';line-height:' + lh);
    }
    var pg = Number(typo.paraGap);
    if (pg >= 4 && pg <= 36) {
      p = /margin:[^;]+/i.test(p) ? p.replace(/margin:[^;]+/i, 'margin:0 0 ' + pg + 'px') : (p + ';margin:0 0 ' + pg + 'px');
    }
    if (typo.textIndent) {
      p = p + ';text-indent:2em';
    }
    return { wrap: w, p: p };
  }

  function renderFootnotesHtml(refs, S, typoPrefix) {
    if (!refs || !refs.length) return '';
    var accent = (S && S.accent) || '#0f7a5a';
    var softBg = (S && S.softBg) || '#f5f7f6';
    var border = (S && S.border) || '#dfe3e0';
    var items = refs.map(function (r, idx) {
      var title = r.label ? (esc(r.label) + '：') : '';
      return '<p style="' + typoPrefix + 'margin:0 0 6px;font-size:12.5px;line-height:1.6;word-break:break-all;color:#555"><strong style="color:' + accent + '">[' + (idx + 1) + ']</strong> ' + title + esc(r.url) + '</p>';
    }).join('');
    return '<section style="margin:22px 0 12px;padding:12px 14px;background:' + softBg + ';border-left:3.5px solid ' + accent + ';border-radius:0 6px 6px 0;border-top:1px solid ' + border + ';border-right:1px solid ' + border + ';border-bottom:1px solid ' + border + '">' +
      '<p style="margin:0 0 8px;font-size:13px;font-weight:700;color:' + accent + '">参考链接</p>' + items + '</section>';
  }

  // 公众号的“内容结构检测”会在粘贴时拦住文字渐变。优先保留主题
  // 自带的底色，荧光笔式高亮则取第一个非透明色。只处理标签内的样式。
  function wechatSafeHtml(html) {
    if (!/gradient\s*\(/i.test(html)) return html;
    return html.replace(/<[a-z](?:"[^"]*"|'[^']*'|[^"'<>])*>/gi, function (tag) {
      if (/^<(?:img|hr)\b/i.test(tag)) return tag;
      return tag.replace(/(\sstyle\s*=\s*)?(?:"([^"]*)"|'([^']*)')/gi, function (attr, name, double, single) {
        if (!name) return attr;
        var quote = double == null ? "'" : '"';
        var css = double == null ? single : double;
        var hasBase = /(?:^|;)\s*background(?:-color)?\s*:\s*(?:#|rgba?\(|hsla?\()/i.test(css);
        var result = css.replace(/(^|;)\s*background(?:-image)?\s*:\s*(?:-webkit-)?(?:repeating-)?(?:linear|radial|conic)-gradient\([^;]*/gi, function (decl, sep) {
          var colors = decl.match(/#[\da-f]{3,8}\b|(?:rgb|hsl)a?\([\d\s.,%/+-]+\)/gi) || [];
          var solid = colors.find(function (c) {
            if (c[0] === '#') return !/^#(?:[\da-f]{3}0|[\da-f]{6}00)$/i.test(c);
            var parts = c.slice(c.indexOf('(') + 1, -1).trim().split(/[,\s/]+/);
            return parts.length !== 4 || parseFloat(parts[3]) !== 0;
          });
          return sep + (!hasBase && solid ? 'background-color:' + solid : '');
        });
        return name + quote + result + quote;
      });
    });
  }

  function renderHtml(blocks, p, topics, summary, themeKey, opts) {
    opts = opts || {};
    var proxyPreview = !!opts.previewProxy;
    var S = getTheme(themeKey);
    var plainS = {
      accent: '#8a8a8a', softBg: '#f7f8f7', thBg: '#f3f4f3', thColor: '#222', border: '#dfe3e0',
      wrap: 'font-size:15px;line-height:1.75;color:#333',
      h1: 'margin:0 0 12px;font-size:20px;font-weight:700;color:#222',
      author: 'margin:-4px 0 14px;font-size:12px;color:#888',
      p: 'margin:0 0 12px',
      h: 'margin:22px 0 12px;font-size:17px;font-weight:700;color:#222;border-left:3px solid #b9c2bc;padding-left:10px',
      h3: 'margin:18px 0 9px;font-size:15.5px;font-weight:700;color:#333',
      strong: 'font-weight:700;color:#222',
      quote: 'margin:14px 0;padding:8px 12px;background:#f7f8f7;border-left:3px solid #c8d0cb;color:#555',
      li: 'margin:0 0 5px;padding-left:2px',
      img: 'max-width:100%;border-radius:8px;display:block;margin:0 auto',
      figcaption: 'text-align:center;font-size:12px;color:#888;margin-top:6px',
      hr: 'border:none;border-top:1px solid #dfe3e0;margin:20px 0'
    };
    if (p && p.format === 'plain' && !opts.forceTheme) S = plainS;
    var em = !!(opts.editableMeta || opts.copyMeta);
    if (em) S = Object.assign({}, S, { editableMeta: true });
    var ov = applyTypoOverrides(S.wrap, S.p, opts.typo);
    var wrapCss = ov.wrap;
    var pBaseCss = ov.p;
    var ink = (String(wrapCss).match(/color:\s*(#[0-9a-fA-F]{3,8})/) || [])[1] || '#333';
    var accent = S.accent || '#0f7a5a';
    // 编辑时保留原始超链接，避免将脚注编号写回原稿、同时丢掉 URL。
    var useFootnotes = !opts.editableMeta && !!opts.linkToFootnotes && (!p || p.noLink || p.key === 'wechat');
    var noLink = useFootnotes ? true : (p ? !!p.noLink : false);
    var refs = useFootnotes ? [] : null;
    // 把基础文字样式下沉到每个段落/列表/引用，防止微信公众号剥掉外层容器样式导致风格消失
    var baseTypo = [];
    ['font-family', 'font-size', 'line-height', 'color', 'letter-spacing'].forEach(function (prop) {
      var mm = String(wrapCss || '').match(new RegExp(prop + ':[^;]+', 'i'));
      if (mm) baseTypo.push(mm[0]);
    });
    var typoPrefix = baseTypo.length ? (baseTypo.join(';') + ';') : '';
    var pStyle = typoPrefix + pBaseCss;
    var pNoIndent = typoPrefix + S.p;
    var h = '';

    if (opts.includeHeader) {
      var mMeta = em;
      if (opts.coverUrl) {
        h += '<p' + (mMeta ? ' data-gl-block="cover" contenteditable="false"' : '') + ' style="margin:0 0 16px"><img src="' + esc(imgSrcFor(opts.coverUrl, proxyPreview)) + '" alt="封面" style="' + (S.img || 'width:100%;border-radius:10px;display:block') + '"></p>';
      }
      if (opts.title) {
        h += '<h1' + (mMeta ? ' data-gl-block="title"' : '') + ' style="' + (S.h1 || 'margin:0 0 10px;font-size:21px;font-weight:750;color:#1a1e1c;line-height:1.4') + '">' + esc(opts.title) + '</h1>';
      }
      if (opts.author) {
        h += '<p' + (mMeta ? ' data-gl-block="author" contenteditable="false"' : '') + ' style="' + (S.author || 'margin:0 0 16px;font-size:12.5px;color:#8a9490') + '">作者：' + esc(opts.author) + '</p>';
      }
    }

    var h2Counter = 0;
    var isYidian = !!(p && p.key === 'yidian');
    var bp = S.blueprints;
    // 复刻保留原编号、边框及内联样式，同时给会过滤装饰容器的编辑器提供原生标题。
    function headingTemplate(tpl, level) {
      function promote(_, tag, attrs, body) {
        var nativeHeading = /^h[1-6]$/i.test(tag);
        var base = nativeHeading ? 'margin:20px 0 12px;line-height:1.45;' : 'margin:0;line-height:inherit;';
        if (!/font-size\s*:/i.test(tpl)) base += 'font-size:' + (level === 2 ? '18px;' : '16px;');
        else if (!nativeHeading) base += 'font-size:inherit;';
        if (!/font-weight\s*:/i.test(tpl)) base += 'font-weight:700;';
        else if (!nativeHeading) base += 'font-weight:inherit;';
        if (/\sstyle\s*=\s*["']/i.test(attrs)) attrs = attrs.replace(/(\sstyle\s*=\s*["'])/i, '$1' + base);
        else attrs += ' style="' + base + '"';
        return '<h' + level + attrs + '>' + body + '</h' + level + '>';
      }
      if (/<h[1-6]\b/i.test(tpl)) return tpl.replace(/<(h[1-6])\b([^>]*)>([\s\S]*?)<\/\1>/i, promote);
      var para = /<(p)\b([^>]*)>((?:(?!<\/?p\b)[\s\S])*?\{\{TEXT\}\}(?:(?!<\/?p\b)[\s\S])*?)<\/p>/i;
      if (para.test(tpl)) return tpl.replace(para, promote);
      if (!/<(?:p|div|section)\b/i.test(tpl.slice(tpl.indexOf('>') + 1))) {
        return tpl.replace(/^<(section|div)\b([^>]*)>([\s\S]+)<\/\1>$/i, promote);
      }
      return tpl;
    }
    function wrapGlBlock(type, htmlStr, extraAttr) {
      if (!em) return htmlStr;
      return '<div data-gl-block="' + type + '"' + (extraAttr ? (' ' + extraAttr) : '') + '>' + htmlStr + '</div>';
    }
    blocks.forEach(function (b) {
      switch (b.type) {
        case 'h': {
          // 防纯图片误被标记成标题（如 ### ![图片1](...)）
          var rawHTxt = String(b.text || '').trim();
          var pureImgM = imageLine(rawHTxt);
          if (pureImgM) {
            var pImgSrc = imgSrcFor(pureImgM.src, proxyPreview);
            h += '<section style="margin:16px 0;text-align:center"><img src="' + esc(pImgSrc) + '" alt="' + esc(pureImgM.alt) + '" style="' + S.img + '"></section>';
            break;
          }
          var lv = b.level <= 1 ? 2 : Math.min(4, b.level);
          var headingBlock = 'h' + b.level;
          var st = lv >= 3 ? (S.h3 || S.h) : S.h;
          var inner = inlineHtml(b.text, noLink, proxyPreview, S, refs);
          if (isYidian && lv >= 3) {
            h += '<p style="' + st + '"><strong>' + inner + '</strong></p>';
            break;
          }
          if (p && p.key === 'baijiahao' && !em) inner = '<strong>' + inner + '</strong>';
          var textVal = em ? ('<span data-gl-role="text">' + inner + '</span>') : inner;
          if (lv === 2) {
            h2Counter++;
            if (bp && bp.h2Tpl && bp.h2Tpl.indexOf('{{TEXT}}') >= 0) {
              h += wrapGlBlock(headingBlock, renderBlueprint(headingTemplate(bp.h2Tpl, lv), {
                TEXT: textVal,
                NUM: String(h2Counter),
                NUM2: h2Counter < 10 ? ('0' + h2Counter) : String(h2Counter),
                CN_NUM: cnNum(h2Counter)
              }));
              break;
            }
          } else if (lv >= 3 && bp && bp.h3Tpl && bp.h3Tpl.indexOf('{{TEXT}}') >= 0) {
            h += wrapGlBlock(headingBlock, renderBlueprint(headingTemplate(bp.h3Tpl, lv), { TEXT: textVal, NUM: String(h2Counter || 1), NUM2: (h2Counter < 10 ? '0' : '') + (h2Counter || 1), CN_NUM: cnNum(h2Counter || 1) }));
            break;
          }
          if (lv === 2 && st.indexOf('display:inline-block') >= 0) {
            h += wrapGlBlock(headingBlock, '<div style="margin:26px 0 14px;border-bottom:1.5px solid ' + (S.border || '#f0d4d4') + ';padding-bottom:6px"><h2 style="' + st.replace(/margin:[^;]+;?/, 'margin:0;') + '">' + textVal + '</h2></div>');
          } else {
            h += '<h' + lv + (em ? (' data-gl-block="' + headingBlock + '"') : '') + ' style="' + st + '">' + inner + '</h' + lv + '>';
          }
          break;
        }
        case 'p':
          h += '<p style="' + pStyle + '">' + inlineHtml(b.text, noLink, proxyPreview, S, refs).replace(/\n/g, '<br>') + '</p>';
          break;
        case 'quote': {
          var qInner = inlineHtml(b.text, noLink, proxyPreview, S, refs).replace(/\n/g, '<br>');
          if (bp && bp.quoteTpl && bp.quoteTpl.indexOf('{{CONTENT}}') >= 0) {
            var qVal = em ? ('<span data-gl-role="content">' + qInner + '</span>') : qInner;
            h += wrapGlBlock('quote', renderBlueprint(bp.quoteTpl, { CONTENT: qVal, TEXT: qVal }));
          } else {
            h += '<blockquote' + (em ? ' data-gl-block="quote"' : '') + ' style="' + typoPrefix + S.quote + '">' + qInner + '</blockquote>';
          }
          break;
        }
        case 'list': {
          var start = listStart(b);
          if (b.ordered && bp && bp.olZeroPad) {
            var mCol = bp.olMarkerColor || accent;
            h += '<section' + (em ? ' data-gl-block="ol" data-gl-start="' + start + '"' : '') + ' style="margin:12px 0">' + b.items.map(function (it, idx) {
              var numStr = (idx + start < 10 ? '0' : '') + (idx + start) + '.&nbsp;';
              return '<p' + (em ? ' data-gl-role="li"' : '') + ' style="' + typoPrefix + 'margin:0 0 8px;padding-left:24px;text-indent:-24px"><span' + (em ? ' data-gl-role="marker" contenteditable="false"' : '') + ' style="color:' + mCol + ';font-weight:700">' + numStr + '</span>' + (em ? '<span data-gl-role="item">' + inlineHtml(it, noLink, proxyPreview, S, refs) + '</span>' : inlineHtml(it, noLink, proxyPreview, S, refs)) + '</p>';
            }).join('') + '</section>';
            break;
          }
          var tag = b.ordered ? 'ol' : 'ul';
          h += '<' + tag + (b.ordered && start !== 1 ? ' start="' + start + '"' : '') + ' style="' + typoPrefix + 'margin:0 0 15px;padding-left:22px;color:' + accent + '">' +
            b.items.map(function (it) {
              return '<li style="' + S.li + '"><span style="color:' + ink + '">' + inlineHtml(it, noLink, proxyPreview, S, refs) + '</span></li>';
            }).join('') + '</' + tag + '>';
          break;
        }
        case 'code':
          if (isYidian) {
            // 一点号 MediumEditor 不支持 <pre><code>，转为独立引用块保留完整命令与换行
            h += '<blockquote style="' + typoPrefix + S.quote + ';white-space:pre-wrap"><p>' + esc(b.text).replace(/\n/g, '<br>') + '</p></blockquote>';
          } else if (bp && bp.codeTpl && bp.codeTpl.indexOf('{{CODE}}') >= 0) {
            h += wrapGlBlock('code', renderBlueprint(bp.codeTpl, {
              LANG: esc(b.lang || '提示词'),
              CODE: em ? '<span data-gl-role="code">' + esc(b.text) + '</span>' : esc(b.text)
            }), 'data-gl-lang="' + esc(b.lang || '') + '"');
          } else {
            h += wrapGlBlock('code', renderMacCode(b, S), 'data-gl-lang="' + esc(b.lang || '') + '"');
          }
          break;
        case 'table':
          if (isYidian) {
            // 一点号 MediumEditor 对复杂 <table> 容易丢列或吞段落，转为清晰无序要点列表
            h += '<ul style="' + typoPrefix + 'padding-left:22px">' + b.rows.map(function (row) {
              var pairs = b.headers.map(function (hd, idx) {
                return '<strong>' + inlineHtml(hd, noLink, proxyPreview, S, refs) + '</strong>：' + inlineHtml(row[idx] || '', noLink, proxyPreview, S, refs);
              });
              return '<li>' + pairs.join(' ｜ ') + '</li>';
            }).join('') + '</ul>';
          } else {
            h += renderTableHtml(b, S, noLink, proxyPreview, refs);
          }
          break;
        case 'img': {
          var isRenderable = /^\/api\/(media|cover)\//.test(b.src || '') || /^data:image\//i.test(b.src || '') || (/^https?:\/\//i.test(b.src || '') && (!p || p.format === 'rich'));
          if (noLink && !proxyPreview && !opts.keepImages && !isRenderable) {
            h += '<p style="' + pNoIndent + '">［配图：' + esc(b.alt || '') + '］</p>';
          } else {
            var caption = b.title || b.alt;
            var cap = caption && !/^(image|img|图片|配图)(\s*\d+)?$/i.test(caption.trim())
              ? '<p' + (em ? ' data-gl-role="figcaption"' : '') + ' style="' + (S.figcaption || 'text-align:center;font-size:12px;color:#8a9490;margin-top:6px') + '">' + esc(caption) + '</p>'
              : '';
            h += '<section' + (em ? ' data-gl-block="img"' : '') + ' style="margin:16px 0;text-align:center"><img src="' + esc(imgSrcFor(b.src, proxyPreview)) + '"' + (em ? (' data-gl-src="' + esc(b.src || '') + '"') : '') + ' alt="' + esc(b.alt || '') + '"' + (b.title ? ' title="' + esc(b.title) + '"' : '') + ' style="' + (S.img || 'max-width:100%;border-radius:8px;display:block;margin:0 auto') + '">' + cap + '</section>';
          }
          break;
        }
        case 'hr':
          if (bp && bp.hrTpl) h += wrapGlBlock('hr', bp.hrTpl, 'contenteditable="false"');
          else h += '<hr' + (em ? ' data-gl-block="hr" contenteditable="false"' : '') + ' style="' + (S.hr || 'border:none;border-top:1px solid ' + (S.border || '#dfe3e0') + ';margin:22px 0') + '">';
          break;
      }
    });

    if (summary && (opts.includeHeader || (p && (p.key === 'toutiao' || p.key === 'baijiahao')))) {
      var sm = summary || inlinePlain(blocks.map(function (b) { return b.text || ''; }).join(' ')).slice(0, 90);
      h = '<section' + (em ? ' data-gl-block="summary" contenteditable="false"' : '') + ' style="' + pNoIndent + ';background:' + (S.softBg || '#f7f8f7') + ';padding:11px 14px;border-left:3.5px solid ' + accent + ';color:#4d5753;border-radius:0 6px 6px 0"><strong>摘要</strong>　' + esc(sm) + '</section>' + h;
    }
    if (refs && refs.length) h += (em ? '<div data-gl-block="footnotes" contenteditable="false">' + renderFootnotesHtml(refs, S, typoPrefix) + '</div>' : renderFootnotesHtml(refs, S, typoPrefix));
    if (topics) h += '<p' + (em ? ' data-gl-block="topics" contenteditable="false"' : '') + (' style="' + pNoIndent + ';margin-top:18px;color:#8a9490;font-size:13.5px"') + '>' + esc(topics) + '</p>';
    if (bp && bp.endTpl && opts.includeEnd !== false) {
      var endAuthor = esc(opts.author || '');
      var endHtml = renderBlueprint(bp.endTpl, { AUTHOR: endAuthor || '原创作者' });
      if (!endAuthor) {
        endHtml = endHtml.replace(/<p\b[^>]*>(?:<[^>]+>)*[^<]*(?:作者|撰文|编辑)\s*[：:]\s*原创作者[\s\S]*?<\/p>/gi, '');
      }
      h += wrapGlBlock('end', endHtml, 'contenteditable="false"');
    }
    if (opts.copyMeta) h = h.replace(/ contenteditable="false"/g, '');
    if (isYidian) return h;
    var html = '<section style="' + wrapCss + '">' + h + '</section>';
    return p && p.key === 'wechat' ? wechatSafeHtml(html) : html;
  }

  function renderPlain(blocks, p, topics, summary, opts) {
    opts = opts || {};
    var parts = [], sep = p.shortLines ? '\n' : '\n\n';
    var useFootnotes = !!opts.linkToFootnotes && (p.noLink || p.key === 'wechat');
    var noLink = useFootnotes ? true : !!p.noLink;
    var refs = useFootnotes ? [] : null;
    blocks.forEach(function (b) {
      switch (b.type) {
        case 'h':
          parts.push(p.shortTitle ? '【' + inlinePlain(b.text, noLink, refs) + '】' : inlinePlain(b.text, noLink, refs));
          break;
        case 'p': {
          var s = inlinePlain(b.text, noLink, refs);
          if (p.shortLines) s = s.replace(/([。！？；])\s*/g, '$1\n').trim();
          parts.push(s);
          break;
        }
        case 'quote':
          parts.push('「' + inlinePlain(b.text, noLink, refs).replace(/\n/g, ' ') + '」');
          break;
        case 'list':
          b.items.forEach(function (it, i) {
            parts.push((b.ordered ? (i + listStart(b)) + '. ' : '· ') + inlinePlain(it, noLink, refs));
          });
          break;
        case 'table':
          b.rows.forEach(function (row) {
            var pairs = b.headers.map(function (hd, idx) {
              return inlinePlain(hd, noLink, refs) + '：' + inlinePlain(row[idx] || '', noLink, refs);
            });
            parts.push('· ' + pairs.join(' | '));
          });
          break;
        case 'code':
          parts.push(noLink && /https?:\/\//i.test(b.text) ? inlinePlain(b.text, true, refs) : b.text);
          break;
        case 'img':
          parts.push('［配图：' + (b.title || b.alt || '') + '］');
          break;
        case 'hr':
          parts.push('');
          break;
      }
    });
    if (refs && refs.length) {
      parts.push('参考链接：\n' + refs.map(function (r, idx) { return '[' + (idx + 1) + '] ' + (r.label ? (r.label + '：') : '') + r.url; }).join('\n'));
    }
    var out = parts.join(sep);
    // 纯文本也会用作平台回读对照，不能在整篇上截掉代码首行缩进和连续空行。
    if (!blocks.some(function (b) { return b.type === 'code'; })) out = out.replace(/\n{3,}/g, '\n\n').trim();
    if (summary && (p.key === 'toutiao' || p.key === 'baijiahao')) {
      out = '【摘要】' + summary + '\n\n' + out;
    }
    if (topics) out += '\n\n' + topics;
    return out;
  }

  function renderMarkdown(blocks, p, topics, summary) {
    var parts = [];
    if (summary) parts.push('> 摘要：' + summary);
    blocks.forEach(function (b) {
      switch (b.type) {
        case 'h':
          parts.push(new Array(Math.min(6, Math.max(2, b.level)) + 1).join('#') + ' ' + b.text);
          break;
        case 'p':
          parts.push(b.text);
          break;
        case 'quote':
          parts.push(b.text.split('\n').map(function (l) { return '> ' + l; }).join('\n'));
          break;
        case 'list':
          parts.push(b.items.map(function (it, i) { return (b.ordered ? (i + listStart(b)) + '. ' : '- ') + it; }).join('\n'));
          break;
        case 'code':
          parts.push(fencedCode(b.text, b.lang));
          break;
        case 'table': {
          var sep = b.headers.map(function (_, idx) {
            var a = (b.aligns && b.aligns[idx]) || 'left';
            return a === 'center' ? ':---:' : a === 'right' ? '---:' : '---';
          });
          var lines = [
            '| ' + b.headers.map(escapeTableCell).join(' | ') + ' |',
            '| ' + sep.join(' | ') + ' |'
          ].concat(b.rows.map(function (r) {
            return '| ' + b.headers.map(function (_, idx) { return escapeTableCell(r[idx]); }).join(' | ') + ' |';
          }));
          parts.push(lines.join('\n'));
          break;
        }
        case 'img':
          parts.push(imageMarkdown(b.alt || (b.title ? '' : 'image'), b.destination || b.src, b.title));
          break;
        case 'hr':
          parts.push('---');
          break;
      }
    });
    var out = parts.join('\n\n').trim();
    if (topics) out += '\n\n' + topics;
    return out;
  }

  function plainToHtml(text, themeKey, typo) {
    var S = getTheme(themeKey);
    var ov = applyTypoOverrides(S.wrap, S.p, typo);
    var baseTypo = [];
    ['font-family', 'font-size', 'line-height', 'color', 'letter-spacing'].forEach(function (prop) {
      var mm = String(ov.wrap || '').match(new RegExp(prop + ':[^;]+', 'i'));
      if (mm) baseTypo.push(mm[0]);
    });
    var pStyle = (baseTypo.length ? (baseTypo.join(';') + ';') : '') + ov.p;
    return '<section style="' + ov.wrap + '">' + String(text || '').split(/\n{2,}/).map(function (seg) {
      var t = seg.trim(); if (!t) return '';
      if (/^【.+】$/.test(t)) return '<h2 style="' + S.h + '">' + esc(t.slice(1, -1)) + '</h2>';
      return '<p style="' + pStyle + '">' + esc(t).replace(/\n/g, '<br>') + '</p>';
    }).join('') + '</section>';
  }

  function resolveTemplatesForPlatform(platformKey, settings) {
    var tpl = settings && settings.templates;
    if (!tpl || tpl.enabled === false) return { header: '', footer: '', customHeader: false, customFooter: false };
    var byP = (tpl.byPlatform && platformKey && tpl.byPlatform[platformKey]) || null;
    if (byP && byP.enabled === false) return { header: '', footer: '', customHeader: false, customFooter: false };
    var hasCustomH = !!(byP && typeof byP.header === 'string' && byP.header.trim());
    var hasCustomF = !!(byP && typeof byP.footer === 'string' && byP.footer.trim());
    var header = hasCustomH ? byP.header.trim() : String(tpl.defaultHeader || '').trim();
    var footer = hasCustomF ? byP.footer.trim() : String(tpl.defaultFooter || '').trim();
    return { header: header, footer: footer, customHeader: hasCustomH, customFooter: hasCustomF };
  }

  // 主标题只在文章开头识别。已有标题优先，避免把正文中途的一级标题或代码移出原文。
  function splitArticleTitle(raw, options) {
    var opt = options || {};
    var original = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    var known = String(opt.title || '').trim();
    var fallback = String(opt.fallback || '').trim();
    var unchanged = { title: known || fallback, raw: original };
    var lines = original.split('\n'), i = 0;
    while (i < lines.length && (!lines[i].trim() || imageLine(lines[i]))) i++;
    if (i === lines.length || startsIndentedCode(lines[i])) return unchanged;
    var line = lines[i].trim();
    var heading = /^(#{1,6})[ \t　]+(.+)$/.exec(line);
    if (!heading && /^(?:#{1,6}|>|[-+*]\s|\d+[.)、]\s|~~~|[|]|https?:\/\/)/i.test(line)) return unchanged;
    if (line.startsWith('```') || /!\[.*?\]\(/.test(line)) return unchanged;
    var label = /^(?:文章标题|主标题|标题)\s*[：:]\s*(.+)$/.exec(line);
    var setext = !heading && /^={2,}$/.test((lines[i + 1] || '').trim());
    var text = inlinePlain(heading ? heading[2].replace(/\s+#+$/, '') : (label ? label[1] : line), false).trim();
    if (!text) return unchanged;
    function normalize(t) { return t.normalize('NFKC').replace(/[\s\u200b-\u200d\ufeff]/g, ''); }
    var same = (known || fallback) && normalize(text) === normalize(known || fallback);
    var explicit = (heading && heading[1] === '#') || label || setext;
    var standalone = opt.plain && !heading && !codeIndent.test(lines[i]) && text.length >= 4 && text.length <= 70 &&
      !/[。；;，,：:…\.]$/.test(text) && !/^(?:第[一二三四五六七八九十百零\d]+[章节部分篇回]|[一二三四五六七八九十\d]+[、.．]|引言|前言|目录|摘要|导语)/.test(text) &&
      !(lines[i + 1] || '').trim() && lines.slice(i + 2).some(function (s) { return s.trim().length > text.length; });
    if (!opt.force && !heading && !explicit && !lines.slice(i+1).some(function (s) { return s.trim(); })) return unchanged;
    if (!opt.force && !same && (known || (!explicit && !standalone))) return unchanged;
    if (opt.force && text.length > 150) return unchanged;
    var prefix = lines.slice(0, i).join('\n').trim();
    var rest = lines.slice(i + (setext ? 2 : 1)).join('\n').replace(/^(?:[ \t]*\n)+/, '');
    return { title: opt.force ? text : (known || text), raw: [prefix, rest].filter(Boolean).join('\n\n') };
  }

  // 仅对平台成稿重新排版。片头、片尾已在 Markdown 内，摘要与话题只拼接一次。
  function editRichResult(result, source, p, settings) {
    if (!result || p.format !== 'rich') return;
    result.source = source;
    if (source === result.origSource) {
      result.body = result.origBody;
      result.bodyHtml = result.origHtml;
      return;
    }
    var blocks = parseMarkdown(source);
    var opts = { author: result.author, typo: settings.typo, linkToFootnotes: !!settings.linkToFootnotes };
    result.body = renderPlain(blocks, p, result.topics, result.summary, opts);
    result.bodyHtml = renderHtml(blocks, p, result.topics, result.summary, settings.theme, opts);
  }

  function generate(doc, p, settings) {
    settings = settings || {};
    if (Array.isArray(settings.customThemes)) registerCustomThemes(settings.customThemes);
    var themeKey = settings.theme || 'clean';
    var typo = settings.typo || null;
    var linkToFootnotes = !!settings.linkToFootnotes;
    var isMd = p.format === 'markdown';
    var article = splitArticleTitle(doc.raw, { title: doc.title });
    var c = cleanBlocks(parseMarkdown(article.raw), p, settings.drain, { keepImages: isMd, linkToFootnotes: linkToFootnotes });
    var warns = c.warns.slice(), blocks = c.blocks;
    var title = article.title || '未命名稿件';
    if (p.key === 'yidian' && blocks.some(function (b) { return b.type === 'code' || b.type === 'table' || (b.type === 'h' && b.level >= 3); })) {
      warns.push('一点号采用加粗小标题、列表式表格和引用式代码');
    }
    if (isMd && /!\[[^\]]*\]\((?:\/api\/|data:image\/)/i.test(article.raw)) warns.push('本地图片需换成平台能访问的链接再推送');
    // 拼接按平台片头/片尾模板（全局默认片头/片尾在非微信平台独立做引流词检查，防止误带公众号引流语）
    var tpl = resolveTemplatesForPlatform(p.key, settings);
    if (tpl.header) {
      var hBlocks = parseMarkdown(tpl.header);
      if (!tpl.customHeader && p.key !== 'wechat') hBlocks = cleanBlocks(hBlocks, p, settings.drain, { keepImages: isMd, linkToFootnotes: linkToFootnotes }).blocks;
      blocks = hBlocks.concat(blocks);
    }
    if (tpl.footer) {
      var fBlocks = parseMarkdown(tpl.footer);
      if (!tpl.customFooter && p.key !== 'wechat') fBlocks = cleanBlocks(fBlocks, p, settings.drain, { keepImages: isMd, linkToFootnotes: linkToFootnotes }).blocks;
      blocks = blocks.concat(fBlocks);
    }
    var customShort = String(doc.shortTitle || '').trim();
    if (p.shortTitle) {
      var stBase = (customShort && (!p.titleLimit || customShort.length <= p.titleLimit)) ? customShort : title;
      title = fitTitleLimit(String(stBase).replace(/[，。！？；：、,.!?;:]+$/g, ''), p.titleLimit);
    } else if (p.titleLimit && title.length > p.titleLimit) {
      if (customShort && customShort.length <= p.titleLimit) {
        title = customShort;
      } else {
        title = fitTitleLimit(title, p.titleLimit);
        warns.push('标题超过 ' + p.titleLimit + ' 字上限，已自动浓缩重组为「' + title + '」（' + title.length + ' 字）');
      }
    }
    var topics = splitTopics(doc.tags, p), summary = (doc.summary || '').trim();
    var body = isMd
      ? renderMarkdown(blocks, p, '', summary)
      : renderPlain(blocks, p, '', summary, { linkToFootnotes: linkToFootnotes });
    if (p.maxChars) {
      var reserve = topics ? topics.length + 4 : 0;
      if (body.length + reserve > p.maxChars) {
        body = truncateSmart(body, p.maxChars - reserve);
        warns.push('超过 ' + p.maxChars + ' 字上限，已按段落截断');
      }
    }
    if (topics) body += '\n\n' + topics;
    var result = { title: title, body: body, origBody: body, bodyHtml: '', warns: warns, markdown: isMd };
    if (p.format === 'rich') {
      result.author = doc.author || '';
      result.summary = summary;
      result.topics = topics;
      result.source = result.origSource = renderMarkdown(blocks, p, '', '');
      result.bodyHtml = result.origHtml = renderHtml(blocks, p, topics, summary, themeKey, {
        author: result.author, typo: typo, linkToFootnotes: linkToFootnotes
      });
    }
    return result;
  }

  /* ================= 一键排版规整（盘古之白 + 空行规整） ================= */
  function formatInlineLine(line) {
    // 跳过图片、链接与行内代码片段，避免破坏 URL 和代码
    var slots = [], images = [];
    var masked = replaceImages(line, function (_, raw) {
      return '\uE002' + (images.push(raw) - 1) + '\uE003';
    });
    masked = masked.replace(/(`[^`]+`|\[[^\]]+\]\([^)]+\)|https?:\/\/[^\s)]+)/g, function (m) {
      slots.push(m);
      return '\uE000' + (slots.length - 1) + '\uE001';
    });
    // 标题 # 后补空格（排除 #话题）
    masked = masked.replace(/^(#{1,6})([^\s#])/, '$1 $2');
    // 中文与英文/数字之间加空格（盘古之白）
    masked = masked.replace(/([\u4e00-\u9fa5])([A-Za-z0-9@&%$]+)/g, '$1 $2');
    masked = masked.replace(/([A-Za-z0-9%$]+)([\u4e00-\u9fa5])/g, '$1 $2');
    // 清除中文标点前后多余空格
    masked = masked.replace(/\s+([，。！？；：、）】》」』])/g, '$1');
    masked = masked.replace(/([（【《「『])\s+/g, '$1');
    // 还原占位符
    masked = masked.replace(/\uE000(\d+)\uE001/g, function (_, idx) { return slots[Number(idx)]; });
    masked = masked.replace(/\uE002(\d+)\uE003/g, function (m, idx) { return images[Number(idx)] || m; });
    return masked.replace(/[ \t]+$/g, '');
  }

  function autoFormatMarkdown(md) {
    var lines = String(md || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
    var out = [], blank = false;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (!line.trim()) { blank = true; continue; }
      if (blank && out.length) out.push('');
      blank = false;
      var code = readCodeBlock(lines, i);
      if (code) {
        out.push(lines.slice(i, code.end).join('\n'));
        i = code.end - 1;
      } else {
        out.push(formatInlineLine(line));
      }
    }
    return out.join('\n');
  }

  /* ================= HTML -> Markdown 转换 ================= */
  function decodeEntities(s) {
    var names = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    return String(s || '').replace(/&(nbsp|amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, function (_, key) {
      var k = key.toLowerCase();
      if (k[0] !== '#') return names[k];
      var n = k[1] === 'x' ? parseInt(k.slice(2), 16) : Number(k.slice(1));
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '\uFFFD';
    });
  }

  function markdownUrl(url) {
    return String(url || '').trim().replace(/[()\s|]/g, function (ch) {
      return ch === '(' ? '%28' : ch === ')' ? '%29' : encodeURIComponent(ch);
    });
  }

  /* 预览、富文本剪贴板与服务端网页导入共用同一套语义转换。
     先识别工作台标记，再识别外部编辑器的结构；字号、行长和加粗都不能单独决定标题。 */
  function htmlAttr(node, key) {
    return (node.getAttribute ? node.getAttribute(key) : node.attrs && node.attrs[key]) || '';
  }
  function htmlTag(node) { return String(node.tagName || '').toLowerCase(); }
  function htmlFind(node, tag, role) {
    for (var i = 0; i < node.childNodes.length; i++) {
      var child = node.childNodes[i];
      if (child.nodeType !== 1) continue;
      if ((tag && htmlTag(child) === tag) || (role && htmlAttr(child, 'data-gl-role') === role)) return child;
      var found = htmlFind(child, tag, role);
      if (found) return found;
    }
    return null;
  }
  function htmlText(node) {
    if (node.nodeType === 3) return node.nodeValue;
    if (node.nodeType !== 1 || /^(script|style|noscript|svg|iframe|template)$/.test(htmlTag(node))) return '';
    if (htmlTag(node) === 'br') return '\n';
    var s = '';
    for (var i = 0; i < node.childNodes.length; i++) {
      var child = node.childNodes[i];
      if ((/^(p|div|li)$/.test(htmlTag(child)) || (htmlTag(node) === 'pre' && htmlTag(child) === 'code')) && s && !s.endsWith('\n')) s += '\n';
      s += htmlText(child);
    }
    return s;
  }
  function preText(node, fromPreview) {
    // 部分编辑器用每行一个 code 的结构。空节点也占一行，节点间用于 HTML 缩进的空白不算代码。
    if (htmlTag(node) === 'pre') {
      var rows = Array.from(node.childNodes).filter(function (child) {
        return child.nodeType === 1 || (child.nodeType === 3 && child.nodeValue.trim());
      });
      if (rows.length > 1 && rows.every(function (row) { return htmlTag(row) === 'code'; })) {
        return rows.map(function (row) {
          return htmlText(row).replace(/\r\n?/g, '\n').replace(/\n$/, '');
        }).join('\n');
      }
    }
    var text = htmlText(node).replace(/\r\n?/g, '\n');
    return fromPreview ? text : text.replace(/^\n|\n$/g, '');
  }
  function htmlHeadingLevel(node, tag, block) {
    if (block === 'title' || htmlAttr(node, 'id') === 'activity-name') return 1;
    if (/^h[1-6]$/.test(block)) return Number(block[1]);
    if (htmlAttr(node, 'role') === 'heading' && /^[1-6]$/.test(htmlAttr(node, 'aria-level'))) {
      return Number(htmlAttr(node, 'aria-level'));
    }
    var cls = htmlAttr(node, 'class');
    if (/(?:^|\s)(?:MsoTitle|rich_media_title)(?:\s|$)/i.test(cls)) return 1;
    if (/^h[1-6]$/.test(tag)) return Number(tag[1]);
    var heading = cls.match(/\bMsoHeading([1-6])\b/i);
    return heading ? Number(heading[1]) : 0;
  }
  function htmlImageMd(node, caption) {
    var src = (htmlAttr(node, 'data-gl-src') || htmlAttr(node, 'data-src') || htmlAttr(node, 'data-original') || htmlAttr(node, 'src')).trim();
    var proxy = src.match(/^(?:https?:\/\/[^/]+)?\/api\/img-proxy\?url=([^&]+)/i);
    if (proxy) {
      try { src = decodeURIComponent(proxy[1]); } catch (e) {}
    }
    if (!src || /^(?:javascript:|vbscript:|data:(?!image\/)|data:image\/svg)/i.test(src.replace(/[\x00-\x20]/g, ''))) return '';
    var title = mdLine(htmlAttr(node, 'title'));
    var alt = mdLine((title ? '' : caption) || htmlAttr(node, 'alt')) || (title ? '' : 'image');
    return imageMarkdown(alt, markdownUrl(src), title && caption || title);
  }
  function mdBlock(text) { return text ? '\n\n' + text + '\n\n' : ''; }
  function mdLine(text) { return text.replace(/\s+/g, ' ').trim(); }
  function mdMark(text, mark) {
    var t = text.trim();
    if (!t || (t.startsWith(mark) && t.endsWith(mark))) return text;
    var at = text.indexOf(t);
    return text.slice(0, at) + mark + t + mark + text.slice(at + t.length);
  }

  function domNodeToMd(node, ctx, inline) {
    if (!node) return '';
    if (node.nodeType === 3) return node.nodeValue.replace(/\u00a0/g, ' ').replace(/[\n\r\t]+/g, ' ');
    if (node.nodeType !== 1) return '';
    var tag = htmlTag(node);
    var style = htmlAttr(node, 'style');
    var glBlock = htmlAttr(node, 'data-gl-block');
    var glRole = htmlAttr(node, 'data-gl-role');
    if (/^(head|title|script|style|noscript|svg|iframe|template|button|input|textarea|select)$/.test(tag)) return '';
    if (glRole === 'marker' || /^(cover|author|summary|end|topics)$/.test(glBlock)) return '';
    if (glBlock === 'footnotes' && (ctx.preview || ctx.refs)) return '';
    if (ctx.preview && glBlock === 'title') return '';
    if (node.hasAttribute ? node.hasAttribute('hidden') : node.attrs && node.attrs.hidden !== undefined) return '';
    var lazyImage = tag === 'img' && (htmlAttr(node, 'data-src') || htmlAttr(node, 'data-original'));
    if (!lazyImage && /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(style)) return '';

    function children(parent, inLine) {
      var s = '';
      for (var i = 0; i < parent.childNodes.length; i++) s += domNodeToMd(parent.childNodes[i], ctx, inLine);
      return s;
    }

    var level = htmlHeadingLevel(node, tag, glBlock);
    if (level) {
      var title = mdLine(children(htmlFind(node, '', 'text') || node, true));
      // Word 和平台编辑器常用 <h1><strong>…</strong></h1> 表示标题本身的字重。
      if (!glBlock && /^(?:\*\*[^*]+\*\*\s*)+$/.test(title)) title = title.replace(/\*\*/g, '');
      return title ? mdBlock('#'.repeat(level) + ' ' + title) : '';
    }
    if (tag === 'br') return '\n';
    if (tag === 'hr' || glBlock === 'hr') return mdBlock('---');
    if (glBlock === 'img' || tag === 'figure') {
      // 仅折叠一图一注。用户在图片后追加的段落或其它图片仍走正常的子节点遍历。
      var parts = Array.prototype.filter.call(node.childNodes, function (n) {
        return n.nodeType === 1 || (n.nodeType === 3 && n.nodeValue.trim());
      });
      if (parts.length === 2 && htmlTag(parts[0]) === 'img' &&
          (htmlTag(parts[1]) === 'figcaption' || htmlAttr(parts[1], 'data-gl-role') === 'figcaption') &&
          !htmlFind(parts[1], 'img')) {
        var caption = mdLine(htmlText(parts[1]));
        var alt = htmlAttr(parts[0], 'alt').trim();
        if (glBlock === 'img' || !alt || alt === caption || htmlAttr(parts[0], 'title') === caption) return mdBlock(htmlImageMd(parts[0], caption));
      }
    }
    if (tag === 'img') {
      var img = htmlImageMd(node);
      return inline || glRole === 'inline-image' ? img : mdBlock(img);
    }
    if (glRole === 'link' || glRole === 'url') {
      var original = htmlAttr(node, 'data-gl-href').trim();
      var visible = mdLine(children(node, true));
      if (!/^https?:\/\/[^\x00-\x20\x7F"'<>]+$/i.test(original)) return visible;
      ctx.refs = true;
      return glRole === 'url' ? markdownUrl(original) : '[' + visible + '](' + markdownUrl(original) + ')';
    }
    if (tag === 'a') {
      var href = htmlAttr(node, 'href').trim();
      var inner = children(node, true);
      var label = mdLine(inner);
      if (!label || !href || /^(?:javascript|data|vbscript):/i.test(href.replace(/[\x00-\x20]/g, ''))) return inner;
      return (/^ /.test(inner) ? ' ' : '') + '[' + label + '](' + markdownUrl(href) + ')' + (/ $/.test(inner) ? ' ' : '');
    }
    if (tag === 'pre' || glBlock === 'code') {
      var code = htmlFind(node, '', 'code') || htmlFind(node, 'pre') || node;
      var codeEl = htmlFind(code, 'code') || code;
      var cls = htmlAttr(codeEl, 'class') + ' ' + htmlAttr(code, 'class');
      var lm = cls.match(/(?:language-|lang-)([\w+#-]+)/i);
      var lang = htmlAttr(node, 'data-gl-lang') || htmlAttr(code, 'data-lang') || (lm && lm[1]) || '';
      var raw = preText(code, glBlock === 'code');
      // 保护代码里的连续空行与行尾空格，等普通段落完成规整再还原。
      ctx.code.push(fencedCode(raw, mdLine(lang).replace(/`/g, '')));
      return mdBlock('\u0000' + (ctx.code.length - 1) + '\u0000');
    }
    if (tag === 'code') {
      var ct = htmlText(node).trim();
      return ct ? '`' + ct.replace(/`/g, '') + '`' : '';
    }
    if (tag === 'blockquote' || glBlock === 'quote') {
      var qt = children(htmlFind(node, '', 'content') || node, true).trim();
      return qt ? mdBlock(qt.replace(/\n{3,}/g, '\n\n').split('\n').map(function (line) { return line.trim() ? '> ' + line.trim() : '>'; }).join('\n')) : '';
    }
    if (tag === 'ul' || tag === 'ol' || glBlock === 'ol') {
      var ordered = tag === 'ol' || glBlock === 'ol', lines = [];
      var idx = listStart({start:Number(htmlAttr(node, 'start') || htmlAttr(node, 'data-gl-start') || 1)});
      for (var k = 0; k < node.childNodes.length; k++) {
        var li = node.childNodes[k];
        if (htmlTag(li) !== 'li' && htmlAttr(li, 'data-gl-role') !== 'li') continue;
        var item = domNodeToMd(li, ctx, true).trim();
        if (!item) continue;
        var prefix = ordered ? idx++ + '. ' : '- ';
        var nested = item.split(/\n(?=(?:- |\d+\. ))/);
        lines.push(prefix + mdLine(nested.shift()));
        nested.forEach(function (line) { lines.push(' '.repeat(prefix.length) + mdLine(line)); });
      }
      return lines.length ? mdBlock(lines.join('\n')) : children(node, false);
    }
    if (tag === 'table') {
      var rows = [], aligns = [], cols = 0;
      function readRows(parent) {
        for (var r = 0; r < parent.childNodes.length; r++) {
          var tr = parent.childNodes[r];
          if (/^(thead|tbody|tfoot)$/.test(htmlTag(tr))) readRows(tr);
          if (htmlTag(tr) !== 'tr') continue;
          var row = [];
          for (var c = 0; c < tr.childNodes.length; c++) {
            var cell = tr.childNodes[c];
            if (!/^(td|th)$/.test(htmlTag(cell))) continue;
            if (!rows.length) {
              var css = htmlAttr(cell, 'style').match(/text-align\s*:\s*(center|right|left)/i);
              aligns.push(((css && css[1]) || htmlAttr(cell, 'align')).toLowerCase());
            }
            row.push(escapeTableCell(mdLine(domNodeToMd(cell, ctx, true))));
          }
          if (row.length) { rows.push(row); cols = Math.max(cols, row.length); }
        }
      }
      readRows(node);
      if (!rows.length) return children(node, false);
      var norm = rows.map(function (row) { while (row.length < cols) row.push(''); return '| ' + row.join(' | ') + ' |'; });
      var sep = '| ' + Array.from({ length: cols }, function (_, i) {
        return aligns[i] === 'center' ? ':---:' : aligns[i] === 'right' ? '---:' : '---';
      }).join(' | ') + ' |';
      return mdBlock([norm[0], sep].concat(norm.slice(1)).join('\n'));
    }
    var block = /^(p|div|section|article|figure|figcaption|li|main|header|footer)$/.test(tag);
    var text = children(node, /^(p|li|td|th)$/.test(tag) || (!block && inline));
    if (/^(p|span|b|strong|em|i|mark|del|s|strike)$/.test(tag) && text.indexOf('\n\n') < 0) {
      var bold = /font-weight\s*:\s*(?:bold(?:er)?|[6-9]\d\d|1000)\b|linear-gradient\s*\(/i.test(style);
      var boldTag = /^(strong|mark)$/.test(tag) || (tag === 'b' && !/font-weight\s*:\s*(?:normal|[1-5]\d\d)\b/i.test(style));
      if (boldTag || (bold && !/^\d{1,2}[.、]?$|^[▎▍▌▋▊█·•*—\-]+$/.test(text.trim()))) text = mdMark(text, '**');
      if (/^(i|em)$/.test(tag) || /font-style\s*:\s*italic/i.test(style)) text = mdMark(text, '*');
      if (/^(del|s|strike)$/.test(tag) || /text-decoration(?:-line)?\s*:[^;]*line-through/i.test(style)) text = mdMark(text, '~~');
    }
    return block ? mdBlock(text.trim()) : text;
  }

  /* Node 端没有 DOMParser。只构建语义转换需要的只读节点，避免先剥标签导致表格、
     列表、引用内部的内联格式丢失。文本和属性各解码一次，不再把转义的代码当标签。 */
  function stripTags(s) { return String(s || '').replace(/<[^>]+>/g, ''); }
  function htmlFragment(html) {
    function element(tag) {
      return { nodeType: 1, tagName: tag, attrs: Object.create(null), childNodes: [] };
    }
    var root = element('body'), stack = [root], pos = 0, match;
    var token = /<!--[\s\S]*?-->|<![^>]*>|<(\/?)([a-z][\w:-]*)\b(?:"[^"]*"|'[^']*'|[^"'<>])*>/gi;
    function addText(text) {
      if (text) stack[stack.length - 1].childNodes.push({ nodeType: 3, nodeValue: decodeEntities(text) });
    }
    while ((match = token.exec(html))) {
      addText(html.slice(pos, match.index));
      pos = token.lastIndex;
      if (!match[2]) continue;
      var tag = match[2].toLowerCase();
      if (match[1]) {
        for (var i = stack.length - 1; i > 0; i--) {
          if (stack[i].tagName === tag) { stack.length = i; break; }
        }
        continue;
      }
      if (/^(script|style|textarea|iframe|noscript|template)$/.test(tag)) {
        var close = new RegExp('</' + tag + '\\s*>', 'ig');
        close.lastIndex = pos;
        if (!close.exec(html)) return root;
        pos = token.lastIndex = close.lastIndex;
        continue;
      }
      var el = element(tag);
      match[0].replace(/\s([-\w:]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g, function (_, name, a, b, c) {
        el.attrs[name.toLowerCase()] = decodeEntities(a || b || c || '');
      });
      if (tag === 'p' && stack[stack.length - 1].tagName === 'p') stack.pop();
      stack[stack.length - 1].childNodes.push(el);
      if (stack.length < 128 && !/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(tag) && !/\/>$/.test(match[0])) stack.push(el);
    }
    addText(html.slice(pos));
    return root;
  }

  function htmlMarkdown(root, preview) {
    var ctx = { preview: preview, code: [] };
    return domNodeToMd(root, ctx, false)
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .replace(/\u0000(\d+)\u0000/g, function (s, i) { return ctx.code[i] || ''; });
  }
  function htmlToMarkdown(html) {
    var source = String(html || '').replace(/\u0000/g, '\uFFFD');
    var root;
    if (typeof DOMParser !== 'undefined') {
      try { root = new DOMParser().parseFromString(source, 'text/html').body; } catch (e) {}
    }
    return htmlMarkdown(root || htmlFragment(source), false);
  }

  /* 预览编辑将标题单独回填，剪贴板导入则保留 # 以供上层分离。 */
  function previewDomToDraft(rootEl) {
    if (!rootEl) return { title: null, markdown: '' };
    var titleEl = rootEl.querySelector ? rootEl.querySelector('[data-gl-block="title"]') : null;
    return {
      title: titleEl ? mdLine(htmlText(titleEl)) : null,
      markdown: htmlMarkdown(rootEl, true)
    };
  }

  return {
    THEMES: THEMES,
    BUILTIN_THEME_KEYS: BUILTIN_THEME_KEYS,
    buildCustomTheme: buildCustomTheme,
    registerCustomThemes: registerCustomThemes,
    resolveThemeKey: resolveThemeKey,
    getTheme: getTheme,
    parseMarkdown: parseMarkdown,
    fencedCode: fencedCode,
    inlineHtml: inlineHtml,
    inlinePlain: inlinePlain,
    cleanBlocks: cleanBlocks,
    splitTopics: splitTopics,
    fitTitleLimit: fitTitleLimit,
    buildShortTitleCandidates: buildShortTitleCandidates,
    truncateSmart: truncateSmart,
    renderHtml: renderHtml,
    wechatSafeHtml: wechatSafeHtml,
    renderPlain: renderPlain,
    renderMarkdown: renderMarkdown,
    plainToHtml: plainToHtml,
    resolveTemplatesForPlatform: resolveTemplatesForPlatform,
    splitArticleTitle: splitArticleTitle,
    editRichResult: editRichResult,
    generate: generate,
    autoFormatMarkdown: autoFormatMarkdown,
    htmlToMarkdown: htmlToMarkdown,
    previewDomToDraft: previewDomToDraft,
    decodeEntities: decodeEntities
  };
});
