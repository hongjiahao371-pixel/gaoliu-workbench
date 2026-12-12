'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const FMT = require('../formatter');
const IMP = require('../importer');
const AI = require('../ai');
const SC = require('../style_cloner');

// 所有网络入口均由测试替身接管，不使用真实账号、第三方服务、图片或稿件。
function mockPage(t, fetch) {
  t.mock.method(require('node:dns').promises, 'lookup', async () => [{ address: '203.0.113.5', family: 4 }]);
  t.mock.method(global, 'fetch', fetch);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gaoliu-content-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('URL 导入保留中文、标题单引号、引号内空格、表情、转义代码和实际加粗边界', () => {
  const article = IMP.parseArticleHtml(
    '<meta content="Today\'s 记录 &#x1F64C;" property="og:title">' +
    '<article><p>按键 <code>&lt;section&gt;正文&lt;/section&gt;</code><br>下一段有<b>重点</b>。</p>' +
    '<p>示例 &amp;lt; &#128512; 1&lt;2&gt;3</p></article>', 'https://example.test/a');
  assert.equal(article.title, "Today's 记录 🙌");
  assert.equal(article.markdown, '按键 `<section>正文</section>`\n下一段有**重点**。\n\n示例 &lt; 😀 1<2>3');
  assert.equal(FMT.inlinePlain('1<2>3'), '1<2>3');
  assert.equal(FMT.decodeEntities('&#x110000;'), '�');
});

test('微信正文嵌套、相对懒加载图片、链接图片、图注和带括号的 URL 保持有效', () => {
  const article = IMP.parseArticleHtml(
    '<div id="js_content"><div><p>正文</p></div>' +
    '<a href="./original"><img data-original = "../photo (1).png?a=1&amp;b=2" src="lazy.jpg" alt="海报"></a>' +
    '<p><img data-src="" src="/two.png"></p><p>结尾</p></div><p>页尾</p>', 'https://mp.weixin.qq.com/s/article');
  assert.match(article.markdown, /结尾$/);
  assert.ok(article.markdown.includes('[![海报](https://mp.weixin.qq.com/photo%20%281%29.png?a=1&b=2)](https://mp.weixin.qq.com/s/original)'));
  assert.ok(article.markdown.includes('![image](https://mp.weixin.qq.com/two.png)'));
  const rich = FMT.generate({raw: article.markdown}, {key:'wechat',format:'rich'}, {}).bodyHtml;
  assert.equal((rich.match(/<img /g) || []).length, 2);
  assert.ok(rich.includes('a=1&amp;b=2'));
  assert.doesNotMatch(rich, /&amp;amp;|[\uE200\uE201]/);
});

test('表格内的竖线、图片和最后一列在 HTML → Markdown → 富文本往返中保留', () => {
  const src = '<table><tr><th>甲|乙</th><th>末列</th></tr><tr><td>左|右</td><td><img src="/api/media/a.jpg"></td></tr></table>';
  const md = FMT.htmlToMarkdown(src);
  const rows = FMT.parseMarkdown(md);
  assert.deepEqual(rows[0].headers, ['甲|乙', '末列']);
  assert.deepEqual(rows[0].rows[0], ['左|右', '![image](/api/media/a.jpg)']);
  assert.equal(FMT.renderMarkdown(rows, {}), md);
  assert.match(FMT.renderHtml(rows), /<img src="\/api\/media\/a.jpg"/);
  assert.equal(FMT.parseMarkdown('| 列 |\n| --- |\n| 单列 |')[0].type, 'table');
});

test('多参数 URL 在预览代理中只编码一次，行内图在禁外链富文本平台保留', () => {
  const url = 'https://example.test/图?a=1&b=2';
  const md = '左 ![图](' + url + ') 右';
  assert.ok(FMT.inlineHtml(md, false, true).includes('/api/img-proxy?url=' + encodeURIComponent(url)));
  assert.match(FMT.inlineHtml(md, true, false), /<img src="https:\/\/example.test\/图\?a=1&amp;b=2"/);
});

test('编辑模式保留原始链接，导出才渲染脚注，紧邻正文的分隔线独立成块', () => {
  const src = FMT.parseMarkdown('前文\n---\n[链接](https://example.test/1)');
  assert.deepEqual(src.map(x => x.type), ['p','hr','p']);
  const edit = FMT.renderHtml(src, null, '', '', 'clean', {editableMeta:true, linkToFootnotes:true});
  assert.match(edit, /<a href="https:\/\/example.test\/1"/);
  assert.doesNotMatch(edit, /<sup/);
  const final = FMT.renderHtml(src, null, '', '', 'clean', {linkToFootnotes:true});
  assert.match(final, /<sup/);
  assert.match(final, /参考链接/);
});

test('短句引流过滤不误删示例代码和整张配图', () => {
  const r = FMT.generate({raw:'关注我\n\n```html\n<b>公众号</b>\n```\n\n图 ![公众号](/api/media/a.jpg)'}, {key:'zhihu',format:'rich',noLink:true},{drain:'关注我,公众号'});
  assert.doesNotMatch(r.body, /关注我/);
  assert.ok(r.body.includes('<b>公众号</b>'));
  assert.match(r.bodyHtml, /<img/);
});

test('并发下载首图慢时仍按正文顺序选封面，失败保留外链，普通超链接不改写', async (t) => {
  const seen = [];
  const dir = mockPage(t, async url => {
    const file = new URL(url).pathname;
    seen.push(file);
    if (file === '/broken.jpg') return new Response('远端错误页', {headers:{'Content-Type':'image/jpeg'}});
    if (file === '/first.gif') await new Promise(r => setTimeout(r, 20));
    // 1x1 GIF
    const b = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','base64');
    if (file === '/second.gif') b[13] = 127;
    return new Response(b, { headers:{'Content-Type':'image/gif'} });
  });
  const first = 'https://img.test/first.gif';
  const r = await IMP.localizeMarkdownImages(dir, [
    '![丢失](https://img.test/broken.jpg)',
    '![封面](' + first + ' "图注")',
    '![第二张](https://img.test/second.gif)',
    '![重复](' + first + ')',
    '[原图链接](' + first + ')'
  ].join('\n\n'));
  assert.equal(r.localized, 2);
  assert.equal(r.total, 3);
  assert.equal(seen.length, 3);
  assert.ok(r.markdown.includes('![封面](' + r.firstMedia.url + ' "图注")'));
  assert.ok(r.markdown.includes('![丢失](https://img.test/broken.jpg)'));
  assert.ok(r.markdown.includes('[原图链接](' + first + ')'));
  assert.equal(fs.readdirSync(path.join(dir,'media')).length, 2);
});

test('抓取文章和采样风格都能按声明的 GBK 字符集解码，并限制资源大小', async t => {
  const dir = mockPage(t, async url => {
    if (url.endsWith('/too-large')) return new Response('oversized', {headers:{'Content-Length': String(9 * 1024 * 1024)}});
    const body = Buffer.concat([Buffer.from('<meta charset="gbk"><meta property="og:title" content="'), Buffer.from('d6d0cec4','hex'),
      Buffer.from('"><article><p>'), Buffer.from('d6d0cec4','hex'), Buffer.from('</p></article>')]);
    return new Response(body, {headers:{'Content-Type':'text/html'}});
  });
  const article = await IMP.importFromUrl(dir, 'https://example.test/news');
  assert.equal(article.title, '中文');
  assert.equal(article.raw, '中文');
  const style = await SC.extractStyleFromUrl('https://example.test/news');
  assert.equal(style.sourceTitle, '中文');
  await assert.rejects(IMP.fetchArticlePage('https://example.test/too-large'), /超过大小限制/);
});

test('仅有标题且无正文的 URL 不返回成功，防止清空现有稿件', async t => {
  const dir = mockPage(t, async () => new Response('<title>访问受限</title><body></body>'));
  await assert.rejects(IMP.importFromUrl(dir, 'https://example.test/'), /未能.*正文/);
});

test('AI 保护混合 HTML 和 Markdown 图片，重复路径按位置还原并修复漏图和错序', () => {
  const p = AI.protectImages('内容<img src="a.png">正文 ![二](https://img.test/f(2).png) 中 <img src="a.png">');
  assert.deepEqual(p.images, ['<img src="a.png">', '![二](https://img.test/f(2).png)', '<img src="a.png">']);
  const r = AI.restoreImages('开头 [[IMG_2]] 中间 [[IMG_2]] 末尾', p.images);
  assert.equal(r.missingRecovered, 2);
  assert.ok(r.text.includes(p.images.join('\n\n')));
  assert.equal(AI.restoreImages('[[IMG_3]][[IMG_2]][[IMG_1]]', p.images).text, p.images.join('\n\n'));
  assert.equal(AI.restoreImages('正文', p.images).missingRecovered, 3);
  const bad = '![未完成](https://img.test/' + 'a'.repeat(10000);
  assert.equal(AI.protectImages(bad).text, bad);
});

test('无空行长文切片保序、每片满足上限、不会拆开表情', () => {
  const text = '壹贰叁肆伍陆柒😀结尾'.repeat(21);
  const chunks = AI.splitIntoChunks(text, 8);
  assert.equal(chunks.join(''), text);
  assert.ok(chunks.every(x => x.length <= 8 && x.isWellFormed()));
});

test('模型截断、过滤或只返回思考内容时，禁止用不完整正文覆盖原稿', async t => {
  const outputs = [
    { finish_reason:'length',message:{content:'不完整'} },
    { finish_reason:'content_filter',message:{content:'部分内容'} },
    { finish_reason:'stop',message:{content:'<think>推理</think>'} },
    { finish_reason:'stop',message:{content:'<think>推理</think>\n正常正文'} }
  ];
  mockPage(t, async () => Response.json({choices:[outputs.shift()]}));
  const format = () => AI.formatArticle({provider:'custom', baseUrl:'https://example.test', model:'mock'}, {raw:'中文稿件'});
  await assert.rejects(format(), /长度上限/);
  await assert.rejects(format(), /完整内容/);
  await assert.rejects(format(), /返回为空/);
  assert.equal((await format()).markdown, '正常正文');
});

test('脚注中不会残留链接图片或链接代码的内部标记', () => {
  const doc = {raw:'[![图](/api/media/a.jpg)](https://example.test/) 和 [`样例`](https://example.test/2)'};
  const r = FMT.generate(doc, {key:'zhihu', format:'rich', noLink:true}, {linkToFootnotes:true});
  assert.doesNotMatch(r.bodyHtml, /[\uE200\uE201]/);
  assert.match(r.bodyHtml, /<img /);
  assert.match(r.bodyHtml, /样例：https:\/\/example.test\/2/);
});

test('AI 切片保持完整代码与表格，不给半张表格重新排版', () => {
  const code = '```sh\necho 1\n\necho 2\n```';
  const table = '| 名称 | 金额 |\n| --- | --- |\n| 样品 | 200 |';
  const r = AI.splitIntoChunks(['前文', code, table, '后文'].join('\n\n'), 16);
  assert.deepEqual(r, ['前文', code, table, '后文']);
});

test('封面和上传的配图均校验文件头，无效内容不落盘', t => {
  const dir = mockPage(t, () => { throw new Error('禁止联网'); });
  const b = Buffer.from('<!DOCTYPE html><title>下载失败</title>');
  assert.throws(() => IMP.saveMediaBuffer(dir, b, 'image/png'), /图片内容无效/);
  assert.throws(() => IMP.saveCoverFromDataUrl(dir, 'data:image/jpeg;base64,' + b.toString('base64')), /图片内容无效/);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('微信文章按真实 id 取正文，不误选 data-id，纯标题空壳不作为正文', () => {
  const wx = IMP.parseArticleHtml('<div data-id="js_content">引导</div><section id = "js_content"><p>中文内容测试</p></section>','https://mp.weixin.qq.com/s/example');
  assert.equal(wx.markdown, '中文内容测试');
  assert.equal(IMP.parseArticleHtml('<head><title>空标题</title></head>', 'https://example.test/').markdown, '');
});
