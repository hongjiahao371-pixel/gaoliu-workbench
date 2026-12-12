'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../formatter');

test('网页、Word、ARIA 及公众号标题按语义识别，普通短句和加粗段落不自动提升', () => {
  const html = '<b style="font-weight:normal"><h1><strong>主标题</strong></h1>' +
    '<p>短句</p><p style="font-size:28px;font-weight:750">加粗句</p>' +
    '<p class="MsoHeading2"><b>章节</b></p>' +
    '<div role="heading" aria-level="3">小节</div><h5>附注</h5></b>';
  assert.equal(F.htmlToMarkdown(html), '# 主标题\n\n短句\n\n**加粗句**\n\n## 章节\n\n### 小节\n\n##### 附注');
  assert.equal(F.htmlToMarkdown('<p class=MsoTitle>标题</p><p>内文</p>'), '# 标题\n\n内文');
  assert.equal(F.htmlToMarkdown('<h2 id="activity-name">微信文章</h2>'), '# 微信文章');
  assert.equal(F.htmlToMarkdown('<h2>非主标题</h2>'), '## 非主标题');
});

test('嵌套格式、图片、引用、编号和表格对齐不被剥除', () => {
  const rich = '<ol start="3"><li><p><b>重点</b> <a href="https://example.test/a?u=1&amp;v=2">链接</a></p></li>' +
    '<li>插图<img data-original="https://example.test/photo (1).jpg" alt="图">位于句中</li></ol>' +
    '<blockquote><p>引言 <em>一</em></p><p>引言 <strike>二</strike></p></blockquote>' +
    '<table><tr><th style="text-align: center">左</th><th align="right">右</th></tr>' +
    '<tr><td>甲|乙</td><td><span style="font-weight: bold"><span leaf="">保留</span></span></td></tr></table>';
  assert.equal(F.htmlToMarkdown(rich), [
    '3. **重点** [链接](https://example.test/a?u=1&v=2)\n4. 插图![图](https://example.test/photo%20%281%29.jpg)位于句中',
    '> 引言 *一*\n>\n> 引言 ~~二~~',
    '| 左 | 右 |\n| :---: | ---: |\n| 甲\\|乙 | **保留** |'
  ].join('\n\n'));
});

test('图注不重复，编辑追加图片不会被第一张覆盖，代理地址解码一次', () => {
  const url = 'https://example.test/img?a=1&b=2';
  const image = '<img src="/api/img-proxy?url=' + encodeURIComponent(url) + '" alt="图一">';
  assert.equal(F.htmlToMarkdown('<figure>' + image + '<figcaption>图一</figcaption></figure>'), '![图一](' + url + ')');
  assert.equal(F.htmlToMarkdown('<section data-gl-block="img">' + image + '<img src="/api/media/b.jpg" alt="图二"></section>'),
    '![图一](' + url + ')\n\n![图二](/api/media/b.jpg)');
});

test('代码空行和缩进保留，语言徽标、隐藏内容不混入正文', () => {
  const html = '<p hidden>隐藏</p><script>test()</script><p style="display:none">广告</p>' +
    '<div data-gl-block="code" data-gl-lang="js"><span>JS</span>' +
    '<div data-gl-role="code">  x &lt; y  <br><br><br>  z</div></div><hr style="height:2px">' +
    '<pre><code class="language-html">&lt;p&gt;</code><code>&lt;/p&gt;</code></pre>';
  assert.equal(F.htmlToMarkdown(html), ['```js\n  x < y  \n\n\n  z\n```', '---', '```html\n<p>\n</p>\n```'].join('\n\n'));
});

test('7 个内置主题和带装饰编号的复刻主题可还原标题及正文结构', () => {
  const md = [
    '## 第一节', '### 小节', '正文 **加粗** *斜体* ~~删除~~\n换行',
    '> 引用\n> **重点**', '1. **有序**\n2. 条目', '- 无序\n- 左 ![图](https://example.test/a?a=1&b=2) 右',
    '```js\n  1  \n\n\n  2\n```', '---', '| 表头 | 对齐 |\n| :---: | ---: |\n| 甲\\|乙 | **值** |',
    '![插图](https://example.test/p.jpg)'
  ].join('\n\n');
  F.registerCustomThemes([{key:'custom',fontFamily:'serif',blueprints:{
    h2Tpl:'<section>第{{NUM2}}章 <strong>{{TEXT}}</strong></section>',
    h3Tpl:'<section>⟪{{TEXT}}⟫</section>', quoteTpl:'<div>「{{CONTENT}}」</div>',
    olZeroPad:true, codeTpl:'<section>{{LANG}}<pre>{{CODE}}</pre></section>',
    hrTpl:'<p>● ● ●</p>', endTpl:'<p>完</p>'
  }}]);
  for (const key of [...F.BUILTIN_THEME_KEYS, 'custom']) {
    const html = F.renderHtml(F.parseMarkdown(md), null, '话题', '摘要', key, {
      includeHeader:true, editableMeta:true, previewProxy:true, title:'文章标题', author:'作者'
    });
    assert.equal(F.htmlToMarkdown(html), '# 文章标题\n\n' + md, key);
  }
});

test('复制时显示脚注，粘贴时还原图片链接、命名链接和裸 URL，重复脚注不混入正文', () => {
  const md = '参见[说明](https://example.test/a?x=1&y=2)和[同页](https://example.test/a?x=1&y=2)，' +
    '[![图](/api/media/a.jpg)](https://example.test/photo)。\n\n原始链接 https://example.test/raw?id=3&ref=4';
  const html = F.renderHtml(F.parseMarkdown(md), null, '', '', 'clean', {linkToFootnotes:true, copyMeta:true});
  assert.match(html, /参考链接/);
  assert.equal((html.match(/<sup\b/g) || []).length, 4);
  assert.equal((html.match(/\[3\]/g) || []).length, 2);
  assert.doesNotMatch(html, /<a |contenteditable=|[\uE200\uE201]/);
  assert.equal(F.htmlToMarkdown(html), md);
  const bad = '<p><span data-gl-role="link" data-gl-href="javascript:alert(1)">普通文字</span>' +
    '<sup data-gl-role="url" data-gl-href="data:text/html,foo">[1]</sup></p>';
  assert.equal(F.htmlToMarkdown(bad), '普通文字[1]');
});

test('微信拆分字重的主标题、内嵌列表、懒加载图片和链接边界完整保留', () => {
  const html = '<h2 class="rich_media_title"><b>主</b><strong>标题</strong></h2>' +
    '<ol><li>第一项<ul><li>明细一</li><li>明细二</li></ul></li><li>第二项</li></ol>' +
    '<p><img data-src="https://example.test/pic" style="display:none"></p>' +
    '<p>Open<a href="https://example.test/"> link </a>here</p>';
  assert.equal(F.htmlToMarkdown(html), [
    '# 主标题', '1. 第一项\n   - 明细一\n   - 明细二\n2. 第二项',
    '![image](https://example.test/pic)', 'Open [link](https://example.test/) here'
  ].join('\n\n'));
});
