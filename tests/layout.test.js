'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../formatter');
const P = require('../platform');
const importer = require('../importer');
const split = F.splitArticleTitle;

test('只在开头分离主标题，保留文中一级标题、标记和封面图', () => {
  assert.deepEqual(split('\uFEFF  # **科技周报** ###\r\n\r\n## 新闻\r\n\r\n正文'), {title:'科技周报',raw:'## 新闻\n\n正文'});
  assert.deepEqual(split('![封面](/api/media/a.jpg)\n\n# 标题\n\n正文'), {title:'标题',raw:'![封面](/api/media/a.jpg)\n\n正文'});
  assert.deepEqual(split('第一期\n===\n第一段'),{title:'第一期',raw:'第一段'});
  assert.deepEqual(split('主标题：文档导入\n\n内文'),{title:'文档导入',raw:'内文'});
  assert.deepEqual(split('## 普通小节\n\n正文',{fallback:'文稿'}),{title:'文稿',raw:'## 普通小节\n\n正文'});
  for(const raw of ['前言。\n\n# 后来的章节','```md\n# 代码\n```','![图片](/api/media/test.jpg)','## 原标题\n\n正文','|标题|内容|\n|--|--|']) {
    assert.deepEqual(split(raw,{title:'用户填写的标题'}),{title:'用户填写的标题',raw});
  }
});

test('纯文本文件及人工提升能够区分题名和一般首段', () => {
  const options = {plain:true,fallback:'来自文件名'};
  assert.equal(split('等一场秋雨\n\n山里的雨来得有点迟，叶子已经转黄。', options).title, '等一场秋雨');
  for(const raw of ['今天不错。\n\n接下来有更多内容描述这段话。','第一章 简介\n\n接下来有更多内容描述这段话。','一段引言没有标点\n下一行仍然是正文的一部分。']) {
    assert.deepEqual(split(raw,options), {title:options.fallback,raw});
  }
  assert.deepEqual(split('## 需要手动提为主标题\n\n下文',{force:true}),{title:'需要手动提为主标题',raw:'下文'});
  assert.deepEqual(split('**文 稿**\n\n内容',{title:'文稿'}),{title:'文稿',raw:'内容'});
  assert.deepEqual(split('中文',{title:'中文'}),{title:'中文',raw:'中文'});
});

test('网页链接和剪贴板的文章标题只出现一次，真实小节保留', () => {
  const body = '<h1>文章题名</h1><h2>小节</h2><p>第一行</p>';
  const page = importer.parseArticleHtml('<meta property="og:title" content="文章题名"><article>'+body+'</article>', 'https://example.test/');
  assert.equal(page.title,'文章题名');
  assert.equal(page.markdown,'## 小节\n\n第一行');
  assert.deepEqual(split(F.htmlToMarkdown(body)), {title:page.title,raw:page.markdown});
  const old = F.generate({title:'文章题名',raw:'## **文章题名**\n\n## 公众号排版分析\n\n> 公众号内容'},P.pBy('wechat'),{drain:'公众号'});
  assert.doesNotMatch(old.bodyHtml,/文章题名/);
  assert.match(old.bodyHtml,/公众号排版分析/);
});

const settings = {
  theme:'imported',typo:{fontSize:17,lineHeight:1.9,paraGap:18},drain:'公众号',
  templates:{enabled:true, defaultHeader:'片头内容', defaultFooter:'片尾内容'},
  customThemes:[{key:'imported',name:'样例主题',accent:'#2255aa',fontFamily:'serif',blueprints:{
    h2Tpl:'<section><span style="color:#2255aa">{{NUM2}}</span><p style="color:#2255aa"><span>{{TEXT}}</span></p></section>',
    h3Tpl:'<section style="color:#2255aa"><span>{{TEXT}}</span></section>',
    hrTpl:'<section style="border-bottom:2px solid #2255aa">···</section>',
    codeTpl:'<section><span>{{LANG}}</span><pre>{{CODE}}</pre></section>',
    endTpl:'<section>文末署名 {{AUTHOR}}</section>'
  }}]
};
const doc = {title:'标题分离',author:'作者甲',summary:'测试摘要',tags:'图文',
  raw:['# 标题分离','## 公众号排版分析','正文**强调**。','### 细节','> 关键引用','1. 第一项\n2. 第二项',
    '![图注](/api/media/demo.jpg)','| 年份 | 结果 |\n|---|---|\n|2026|完整|','```js\n  console.log(2)\n\n\n  done()\n```','---'].join('\n\n')};

test('公众号预览、复制和成稿只把渐变高亮改成纯色，保留主题、正文和其他站排版', () => {
  const grad = 'linear-gradient(rgba(0, 0, 0, 0) 50%, rgb(209, 250, 229) 50%)';
  const strongCss = 'font-weight:700;color:#111827;background-image:' + grad;
  const opts = {theme:'marker',customThemes:[{key:'marker',blueprints:{strongCss}}]};
  const wx = P.pBy('wechat'), other = P.pBy('zhihu');
  const article = {title:'高亮测试',raw:'段落**强调**。\n\n![图](/api/media/demo.png)'};
  const result = F.generate(article,wx,opts);
  function check(html) {
    assert.match(html, /<strong style="font-weight:700;color:#111827;background-color:rgb\(209, 250, 229\)">强调/);
    assert.match(html, /<img src="\/api\/media\/demo.png"/);
    assert.doesNotMatch(html,/gradient\(/);
    assert.equal(F.wechatSafeHtml(html),html);
  }
  check(result.bodyHtml);
  check(F.renderHtml(F.parseMarkdown(result.source),wx,'','',opts.theme,{copyMeta:true}));
  F.editRichResult(result,result.source.replace('段落','改后'),wx,opts);
  check(result.bodyHtml);
  assert.ok(F.generate(article,other,opts).bodyHtml.includes(grad));
  assert.ok(F.renderHtml(F.parseMarkdown(article.raw),null,'','',opts.theme).includes(grad));
  const sample = '<p title="文字 style=\'background:linear-gradient(#fff,#000)\'" style="background-color:#eee;background-image:' + grad + ';padding:2px">CSS ' + grad + '</p>';
  assert.equal(F.wechatSafeHtml(sample),sample.replace('background-image:' + grad,''));
});

test('21 个渠道按输入格式生成，复刻主题用于全部富文本渠道，Markdown 与纯文本分别适配', () => {
  const count={rich:0,markdown:0,plain:0};
  for(const p of P.PLATFORMS) {
    const r=F.generate(doc,p,settings);
    count[p.format]++;
    assert.equal(r.title,doc.title);
    assert.doesNotMatch(r.body,/标题分离/);
    assert.ok(r.body.includes('公众号排版分析'),p.key);
    if(p.format==='rich'){
      const html=r.bodyHtml;
      for(const value of ['#2255aa','font-size:17px','line-height:1.9','margin:0 0 18px','<h2','>01<','<strong','文末署名 作者甲','<img src="/api/media/demo.jpg"','<blockquote','<ol','2026','完整','done()'])assert.ok(html.includes(value),p.key+': '+value);
      assert.doesNotMatch(html, /contenteditable=|data-gl-|标题分离|font-family:"/);
      if(p.key==='yidian')assert.doesNotMatch(html,/<h3|<pre|<table/);
      else for(const tag of ['<h3','<pre','<table'])assert.ok(html.includes(tag),p.key+tag);
    }else if(p.format==='markdown'){
      for(const segment of ['## 公众号排版分析','**强调**','![图注](/api/media/demo.jpg)','```js','| 年份'])assert.ok(r.body.includes(segment));
      assert.ok(r.warns.some(s=>s.includes('本地图片')));
    }else{
      assert.doesNotMatch(r.body,/<img|<p>|\/api\/media\/|\*\*强调|· 1\./);
      assert.ok(r.warns.some(s=>s.includes('图片')));
    }
  }
  assert.deepEqual(count,{rich:13,markdown:3,plain:5});
});

test('13 个富文本渠道微调一字不会丢图、样式、代码空行，也不重复摘要、署名与片头片尾', () => {
  for(const p of P.PLATFORMS.filter(p=>p.format==='rich')){
    const r=F.generate(doc,p,settings), orig=r.bodyHtml;
    F.editRichResult(r,r.source.replace('正文','改后'),p,settings);
    assert.equal(r.bodyHtml,orig.replace('正文','改后'),p.key);
    assert.ok(r.body.includes('改后'));
    F.editRichResult(r,r.origSource,p,settings);
    assert.equal(r.bodyHtml,orig);
    assert.equal(r.body,r.origBody);
  }
});
