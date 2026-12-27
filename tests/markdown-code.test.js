'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../formatter');
const P = require('../platform');

test('开头的缩进注释只属于代码，不能单独提取或覆盖题名', () => {
  for (const prefix of ['    ','\t',' \t','  \t','   \t']) {
    const raw = prefix+'# 调试注释\n'+prefix+'print("Hello")\n\n这里是正文。';
    for (const options of [{},{plain:true,fallback:'导入的文件'},{title:'调试注释'},{force:true}]) {
      assert.deepEqual(F.splitArticleTitle('\uFEFF'+raw.replace(/\n/g,'\r\n'), options),
        {title:options.title||options.fallback||'',raw});
    }
    assert.deepEqual(F.parseMarkdown(raw),[
      {type:'code',lang:'',text:'# 调试注释\nprint("Hello")'},
      {type:'p',text:'这里是正文。'}
    ]);
    const cover='![封面](/api/media/p.png)\n\n';
    assert.deepEqual(F.splitArticleTitle(cover+raw),{title:'',raw:cover+raw});
    assert.deepEqual(F.splitArticleTitle('# 使用说明\n\n'+raw),{title:'使用说明',raw});
    assert.equal(F.generate({raw},P.pBy('wechat')).title,'未命名稿件');
  }
});

test('中文自然段、正常标题和缩进列表沿用原来结构', () => {
  for (const raw of ['    这是一段中文。','\t普通中文首段','　　普通首段。','正文\n    普通中文续行。','    AI 第三节（下）',
      '    今天用 print() 看看结果。','    当温度 > 35 ℃ 时请注意散热。']) {
    assert.equal(F.parseMarkdown(raw)[0].type,'p');
    assert.equal(F.splitArticleTitle(raw).title,'');
  }
  for (const raw of ['    - 项目一\n    - 项目二','\t1. 项目一\n\t2. 项目二']) {
    assert.deepEqual(F.parseMarkdown(raw)[0].items,['项目一','项目二']);
  }
  assert.equal(F.splitArticleTitle('   # 编辑说明\n\n内容').title,'编辑说明');
  assert.equal(F.splitArticleTitle('　　标题：编辑说明\n\n内容').title,'编辑说明');
  assert.equal(F.parseMarkdown('    ---')[0].type,'hr');
  assert.equal(F.parseMarkdown('    | ID | Value |\n    | --- | --- |\n    | 1 | 2 |')[0].type,'table');
  assert.equal(F.parseMarkdown('    # 注释\n\n    这里是正文。')[1].type,'p');
  assert.equal(F.parseMarkdown('介绍段落\n    print("续行")').length,1);
});

test('一键排版只规整代码外的空白，长围栏和波浪线围栏不被短围栏提前结束', () => {
  const text='# 这里是Python3注释  \n\tif True:\n\n\n\t    print(1)';
  const indented=text.split('\n').map(line=>line?'    '+line:'').join('\n');
  for (const raw of [indented,'~~~py\n'+text+'\n~~~','```python\n'+text+'\n```']) {
    const original=raw+'\n\n\n普通Python3段落。';
    assert.equal(F.autoFormatMarkdown(original),raw+'\n\n普通 Python3 段落。');
    assert.equal(F.parseMarkdown(F.autoFormatMarkdown(original))[0].text,text);
  }
  const nested='```python\n# 代码\n```';
  const md='正文\n````md\n'+nested+'\n````\n结尾';
  const parsed=F.parseMarkdown(md);
  assert.deepEqual(parsed[1],{type:'code',text:nested,lang:'md'});
  assert.deepEqual(F.parseMarkdown(F.renderMarkdown(parsed,{})),parsed);
  assert.equal(F.parseMarkdown(F.htmlToMarkdown('<pre>'+nested+'</pre>'))[0].text,nested);
});

test('21 个预设从标题分离、排版到最终输出保留代码内部的空行、缩进和顺序', () => {
  const code='  # 中文注释\n  def play():\n      if True:\n\t\tprint(42)\n\n\n  play()';
  const raw='# 测试文章\n\n'+code.split('\n').map(line=>line?'    '+line:'').join('\n')+'\n\n## 小节\n\n收尾。';
  for (const p of P.PLATFORMS) {
    const r=F.generate({raw:F.autoFormatMarkdown(raw)},p);
    assert.equal(r.title,'测试文章',p.key);
    assert.ok(r.body.startsWith(p.format==='markdown'?'```\n'+code+'\n```':code),p.key);
    assert.ok(r.body.includes('收尾。'),p.key);
    if (p.format!=='rich') continue;
    const rendered=p.key==='yidian'?code.replace(/\n/g,'<br>'):code;
    assert.ok(r.bodyHtml.includes(rendered),p.key);
    assert.equal(F.parseMarkdown(r.source)[0].text,code,p.key);
    F.editRichResult(r,r.source.replace('收尾','结束'),p,{});
    assert.ok(r.bodyHtml.includes(rendered)&&r.bodyHtml.includes('结束。'),p.key);
  }
});
