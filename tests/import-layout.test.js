'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../formatter');
const P = require('../platform');

test('带说明的首图可和主标题分离，图注随平台稿、预览和回粘保留', () => {
  const cover='![封面](https://example.org/a.jpg "独立封面")';
  const raw=cover+'\n\n# 家庭服务器指南\n\n使用方法。';
  const article=F.splitArticleTitle(raw,{fallback:'测试稿'});
  assert.deepEqual(article,{title:'家庭服务器指南',raw:cover+'\n\n使用方法。'});
  for(const p of P.PLATFORMS) {
    const result=F.generate(article,p);
    assert.equal(result.title,'家庭服务器指南',p.key);
    assert.doesNotMatch(result.body,/家庭服务器指南/);
    if(p.format==='rich'){
      assert.match(result.bodyHtml,/alt="封面" title="独立封面"/);
      assert.match(result.bodyHtml,/>独立封面<\/p>/);
      assert.equal(result.source,article.raw,p.key);
    }
  }
  const html=F.renderHtml(F.parseMarkdown(article.raw),null,'','','clean',{previewProxy:true,editableMeta:true});
  assert.equal(F.htmlToMarkdown(html),article.raw);
  assert.equal(F.htmlToMarkdown(html.replace('>独立封面<','>编辑后的图注<')),article.raw.replace('独立封面','编辑后的图注'));
  assert.equal(F.splitArticleTitle(raw,{title:'已填题名'}).raw,raw);
  assert.equal(F.splitArticleTitle('说明 '+raw).title,'');
});

test('图片地址嵌套、转义括号和查询参数完整，代码和行内格式不受影响', () => {
  for(const path of ['登录(1).png','登录(第(1)版)测试A.png','登录\\(1\\).png','登录%281%29.png','登录\\).png']){
    const url='https://example.org/'+path+'?v=2&size=4';
    const image='![按钮]('+url+' "示意图")';
    const dest=url.replace(/\\/g,'');
    const raw='正文\n'+image+'\n说明';
    assert.equal(F.autoFormatMarkdown(raw),raw);
    const blocks=F.parseMarkdown(raw);
    assert.deepEqual(blocks.map(b=>b.type),['p','img','p']);
    assert.equal(blocks[1].src,dest);
    assert.equal(blocks[1].title,'示意图');
    const inline='左'+image+'右';
    assert.equal(F.inlinePlain(inline),'左按钮右');
    assert.ok(F.inlineHtml(inline).includes('src="'+dest.replace('&','&amp;')+'"'));
    assert.ok(F.inlineHtml(inline,false,true).includes('/api/img-proxy?url='+encodeURIComponent(dest)));
    assert.ok(F.inlineHtml(inline).endsWith('>右'));
    assert.equal(F.splitArticleTitle(image+'\n\n# 正题\n\n正文').title,'正题');
    assert.doesNotMatch(F.inlineHtml('`'+image+'`'),/<img /);
    assert.equal(F.renderMarkdown(blocks,{}),'正文\n\n'+image+'\n\n说明');
    const round=F.parseMarkdown(F.renderMarkdown(blocks,{}));
    assert.equal(round[1].src,dest);
  }
  assert.equal(F.inlinePlain('前![一](a(1))、![二](b(2))后'),'前一、二后');
  assert.equal(F.parseMarkdown('![不完整](a(b.png)')[0].type,'p');
  assert.equal(F.parseMarkdown('![图](<https://example.test/file (1).png> "说明")')[0].src,'https://example.test/file%20(1).png');
  assert.doesNotMatch(F.inlineHtml('`<tag>` 甲 <span>乙'),/<tag>|<span>/);
});

test('图和代码间隔的步骤保留起始编号，显式从 1 重排，覆盖全部平台和编号模板', () => {
  const md=['1. 下载\n2. 安装','![安装图](/api/media/p.png)','3. 登录\n4. 选择','```bash\ngit status\n```','5. 检查\n6. 退出','1. 新任务'].join('\n\n');
  for(const p of P.PLATFORMS) {
    const r=F.generate({raw:md,title:'使用说明'},p);
    assert.deepEqual([...r.body.matchAll(/^(\d+)\. /gm)].map(m=>m[1]),['1','2','3','4','5','6','1'],p.key);
    if(p.format!=='rich')continue;
    assert.equal(r.source,md,p.key);
    assert.deepEqual([...r.bodyHtml.matchAll(/<ol start="(\d+)"/g)].map(m=>m[1]),['3','5'],p.key);
    F.editRichResult(r,md.replace('登录','登入'),p,{});
    assert.match(r.bodyHtml,/<ol start="3"[^>]*>.*?登入/);
  }
  F.registerCustomThemes([{key:'custom',blueprints:{olZeroPad:true}}]);
  for (const start of [0,1,4,9,100]) {
    const fromHtml=F.htmlToMarkdown('<ol start="'+start+'"><li>登录</li><li>配置</li></ol>');
    assert.equal(fromHtml,start+'. 登录\n'+(start+1)+'. 配置');
    for(const theme of ['clean','custom']) {
      const html=F.renderHtml(F.parseMarkdown(fromHtml),null,'','',theme,{editableMeta:true});
      if(theme==='custom')assert.ok(html.includes('>'+String(start).padStart(2,'0')+'.&nbsp;'));
      assert.equal(F.htmlToMarkdown(html),fromHtml);
    }
  }
  assert.equal(F.renderMarkdown(F.parseMarkdown('1. 第一\n1. 第二'),{}),'1. 第一\n2. 第二');
  F.registerCustomThemes([]);
});

test('逐行 code 标签保留行首、行间、行尾空行，整块 code 不增加换行', () => {
  const code='\ndef demo():\n\n\n    print(1)\n';
  const html='<pre>'+code.split('\n').map(line=>'<code>'+line+'</code>').join('\n  ')+'</pre>';
  assert.equal(F.parseMarkdown(F.htmlToMarkdown(html))[0].text,code);
  const preview=F.renderHtml([{type:'code',text:code}],null,'','','clean',{editableMeta:true});
  assert.equal(F.parseMarkdown(F.htmlToMarkdown(preview))[0].text,code);
  for(const source of ['<code>a</code><code><br></code><code>  b</code>','<code>a\n\n  b</code>']){
    assert.equal(F.parseMarkdown(F.htmlToMarkdown('<pre>'+source+'</pre>'))[0].text,'a\n\n  b');
  }
});
