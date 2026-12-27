"""Offline Chrome DOM checks. Run with python3 tests/clipboard_smoke.py."""
import subprocess
from pathlib import Path

from playwright.sync_api import sync_playwright


SOURCE = Path(__file__).resolve().parents[1]
BODY = '\n\n'.join([
    '## 第一节',
    '### 小标题',
    '短句',
    '正文 **强调** 与 [链接](https://example.test/read?x=1&y=2)。\n第二行',
    '> 多行引用\n> 下一行',
    '1. **有序**\n2. 原始网址 https://example.test/raw?id=3&ref=4',
    '- 无序\n- 左 ![行内图](https://example.test/photo.jpg) 右',
    '| 标识 | 内容 |\n| :---: | ---: |\n| 甲\\|乙 | **值** |',
    '```js\n  x < y  \n\n\n  z\n```',
    '---',
    '![配图说明](https://example.test/cover.jpg)',
])


def check_copy_feedback(page):
    html = (SOURCE / 'index.html').read_text()
    page.add_script_tag(content=html[html.index('var mediaDataUrlCache='):html.index('function download(')])
    # 模拟浏览器拒绝写入的各种返回方式，不读写系统剪贴板。
    outcomes = page.evaluate("""async () => {
        const outcomes = {};
        const messages = [];
        window.toast = text => messages.push(text);
        Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{}});
        async function attempt(name, command, rich=false) {
            messages.length = 0;
            document.execCommand = command;
            if (rich) await copyRich('<p>新稿</p>', '新稿');
            else await copyText('新稿');
            outcomes[name] = [...messages];
            if (document.body.children.length !== 1 || document.querySelector('textarea')) {
                throw new Error('复制后残留临时选区 ' + name);
            }
        }
        const denied = () => { throw new Error('denied'); };
        await attempt('plainFalse', () => false);
        await attempt('plainThrow', denied);
        await attempt('plainOk', () => true);
        await attempt('richFalse', () => false, true);
        await attempt('richThrow', denied, true);
        await attempt('richOk', () => {
            const data = new DataTransfer();
            document.dispatchEvent(new ClipboardEvent('copy', {clipboardData:data, cancelable:true}));
            return data.getData('text/html') === '<p>新稿</p>' && data.getData('text/plain') === '新稿';
        }, true);
        await attempt('fallback', () => document.activeElement.value === '新稿', true);
        navigator.clipboard.writeText = async () => denied();
        await attempt('asyncFalse', () => false);
        await attempt('asyncFallback', () => true);
        navigator.clipboard.writeText = async () => {};
        await attempt('asyncOk', denied);
        return outcomes;
    }""")
    for case in ('plainFalse', 'plainThrow', 'richFalse', 'richThrow', 'asyncFalse'):
        assert len(outcomes[case]) == 1 and '复制失败' in outcomes[case][0], (case, outcomes)
    for case in ('plainOk', 'asyncFallback', 'asyncOk'):
        assert outcomes[case] == ['已复制到剪贴板'], (case, outcomes)
    assert outcomes['richOk'] == ['已复制富文本，粘贴后请核对图片和样式'], outcomes
    assert outcomes['fallback'] == ['富文本复制未成功，已回退复制纯文本'], outcomes
    print(f'Clipboard feedback OK: {len(outcomes)} simulated browser outcomes')


def check_import_layout(page):
    html = (SOURCE / 'index.html').read_text()
    page.add_script_tag(content='var FMT = GLFormatter;\n' +
                        html[html.index('function fileArticle('):html.index('function wordArticle(')])
    cover = '![封面](https://example.org/a.jpg "独立封面")'
    article = page.evaluate("src=>fileArticle(src,'测试稿.md')",cover+'\n\n# 家庭服务器指南\n\n使用方法。')
    assert article == {'title':'家庭服务器指南','raw':cover+'\n\n使用方法。'}, article
    # 让真实的图像转换器绘制代码，并核对传给画布的行号、文本和缩进。
    source = '<pre><code></code><code>def demo():</code><code></code><code></code><code>    print(1)</code></pre>'
    markup = page.evaluate("""src=>{
        const md=FMT.htmlToMarkdown(src);
        return FMT.generate({raw:md},{format:'rich',key:'toutiao'}).bodyHtml;
    }""",source)
    expr = subprocess.check_output(['node','-e',
        "process.stdout.write(require('./platform').codeCardsExpr(require('node:fs').readFileSync(0,'utf8'),'import-test'))"],
        cwd=SOURCE, text=True, input=markup)
    page.evaluate("""()=>{
        window.rows=[];
        const proto=CanvasRenderingContext2D.prototype;
        window.originalFill=proto.fillText;
        proto.fillText=function(value,...args){
            rows.push(value);
            return originalFill.call(this,value,...args);
        };
    }""")
    try:
        cards=page.evaluate(expr)
        assert cards.get('count')==1 and 'data-gl-card=' in cards['html'],cards
        assert page.evaluate('rows')==['1','','2','def demo():','3','','4','','5','    print(1)']
    finally:
        page.evaluate("()=>{CanvasRenderingContext2D.prototype.fillText=originalFill;}")
    print('Markdown file heading and rich code card line positions OK')


def check():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        page = browser.new_page()
        page.route('**/*', lambda route: route.abort())
        page.set_content('<main contenteditable="true"></main>')
        page.add_script_tag(path=str(SOURCE / 'formatter.js'))
        keys = page.evaluate("""() => {
            GLFormatter.registerCustomThemes([{key:'custom', fontFamily:'serif', blueprints:{
                h2Tpl:'<section>第{{NUM2}}章 <strong>{{TEXT}}</strong></section>',
                h3Tpl:'<section>⟪{{TEXT}}⟫</section>',
                quoteTpl:'<div>「{{CONTENT}}」</div>',
                olZeroPad:true, codeTpl:'<section>{{LANG}}<div>{{CODE}}</div></section>',
                hrTpl:'<p>● ● ●</p>', endTpl:'<p>完</p>'
            }}]);
            return [...GLFormatter.BUILTIN_THEME_KEYS,'custom'];
        }""")
        for key in keys:
            result = page.evaluate("""([key, md]) => {
                const F = GLFormatter;
                const blocks = F.parseMarkdown(md);
                const base = {includeHeader:true,title:'文章标题',author:'作者',linkToFootnotes:true};
                const root = document.querySelector('main');
                root.innerHTML = F.renderHtml(blocks, null, '话题', '摘要', key,
                    {...base, editableMeta:true, previewProxy:true});
                const style = [...root.querySelectorAll('p')].find(el => el.textContent === '短句').style;
                const typography = [style.fontFamily, style.fontSize, style.lineHeight, style.color];
                const draft = F.previewDomToDraft(root);
                root.querySelector('[data-gl-block=title]').textContent = '改过的主标题';
                const sub = root.querySelector('[data-gl-block=h2]');
                (sub.querySelector('[data-gl-role=text]') || sub).textContent = '改过的章节';
                root.querySelector('[data-gl-role=figcaption]').textContent = '新图注';
                const changed = F.previewDomToDraft(root);
                const transfer = new DataTransfer();
                transfer.setData('text/html', F.renderHtml(blocks, null, '话题', '摘要', key,
                    {...base, copyMeta:true}));
                const copied = transfer.getData('text/html');
                const back = F.htmlToMarkdown(copied);
                return {draft, changed, back, typography,
                    footnotes:copied.includes('参考链接'), locked:copied.includes('contenteditable=')};
            }""", [key, BODY])
            assert result['draft'] == {'title': '文章标题', 'markdown': BODY}, (key, result['draft'])
            assert result['changed'] == {
                'title': '改过的主标题', 'markdown': BODY.replace('第一节', '改过的章节').replace('配图说明', '新图注')
            }, (key, result['changed'])
            assert result['back'] == '# 文章标题\n\n' + BODY, (key, result['back'])
            assert result['footnotes'] and not result['locked'], key
            assert all(result['typography'][1:]), (key, result['typography'])
            if key in ('zen', 'custom'):
                assert 'Songti SC' in result['typography'][0], (key, result['typography'])
        sample = page.evaluate("""() => GLFormatter.htmlToMarkdown(
            '<h2 id="activity-name">主标题</h2><p>普通短句</p><p class="MsoHeading2">章节</p>' +
            '<p><span style="font-weight:750">重点</span></p><p hidden>隐藏</p>')""")
        assert sample == '# 主标题\n\n普通短句\n\n## 章节\n\n**重点**', sample
        check_import_layout(page)
        check_copy_feedback(page)
        print(f'Chrome offline DOM OK: {len(keys)} themes, preview edits, rich HTML, footnotes and import headings')
        browser.close()


if __name__ == '__main__':
    check()
