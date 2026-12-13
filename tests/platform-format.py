"""Offline simulated editor regression. Run python3 tests/platform-format.py with Playwright + Chrome."""
from base64 import b64decode
import json
from pathlib import Path
import subprocess
from playwright.sync_api import sync_playwright

src = Path(__file__).resolve().parents[1]
article = {
    "title": "这是文章标题", "platform":"toutiao", "rich":True,
    "body":"章节标题\n第一段重点\n第二段",
    "bodyHtml":'<h2 style="color:#463;font-size:18px">章节标题</h2><p>第一段<strong>重点</strong></p><p>第二段</p>'
}
rule = {"editorTitle":["#title"],"editorBody":["#editor"]}

def node(script, arg=None):
    return json.loads(subprocess.check_output(["node","-e",
        "const P=require('./platform');const input=JSON.parse(require('fs').readFileSync(0,'utf8'));" + script],
        input=json.dumps(arg), text=True, cwd=src))

def run():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome",headless=True)
        page = browser.new_page()
        page.route("**/*", lambda r:r.abort())
        gif = b64decode("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==")
        page.route("https://example.invalid/test.gif", lambda r:r.fulfill(content_type="image/gif",body=gif))
        title = '<input id="title" placeholder="请输入标题" value="原始标题">'
        body = '<div id="editor" contenteditable="true"><p>旧稿件</p></div>'
        textarea = '<textarea id="editor">原稿</textarea>'
        cases = []
        def check(name, handler="", task=article, expected="", html=title+body, before="", selectors=rule,
                  paste_count=None, expect_detail="", speed=0.025):
            page.set_content('<meta charset="utf-8"><style>div,textarea{min-height:24px}</style>'+html)
            page.evaluate("""(speed) => {
                window.cases = 0;
                window.originalWait ||= window.setTimeout;
                window.setTimeout = (fn,ms) => originalWait(fn, ms*speed);
            }""", speed)
            page.evaluate('() => {const el=document.getElementById("editor");'+before+"""
                if(!el) return;
                el.addEventListener("paste", event => {
                    window.cases++;
                    const rich = event.clipboardData.getData("text/html");
                    const text = event.clipboardData.getData("text/plain");
                    """+handler+"""
                });
            }""")
            expr = node('console.log(JSON.stringify(P.fillExpr(input.task,input.selectors)))',
                        {"task":task,"selectors":selectors})
            result = page.evaluate(expr)
            assert bool(result.get("bodyWritten")) == (not expected), (name,result,page.locator("#editor").evaluate("el=>[el.innerText,el.innerHTML]"))
            assert expected in result.get("reason",""), (name,result)
            assert expect_detail in ''.join(result["detail"]), (name,result)
            if paste_count is not None:
                assert page.evaluate("window.cases")==paste_count, name
            cases.append(name)

        accept = 'event.preventDefault(); el.innerHTML=rich;'
        check("保留完整排版",accept,paste_count=1,expect_detail="加粗 1 处")
        readback = node("console.log(JSON.stringify(P.readbackExpr(input.task,input.selectors)))",
                        {"task":article,"selectors":rule})
        assert page.evaluate(readback)["verified"]
        page.evaluate("() => document.querySelector('strong').outerHTML='重点'")
        result = page.evaluate(readback)
        assert not result["verified"] and "加粗" in result["reason"]
        assert not page.locator('strong').count() and page.evaluate("window.cases")==1
        cases.append("只读复核不修改用户页面")
        check("浏览器原生替换选区",paste_count=1)
        assert "旧稿件" not in page.locator('#editor').inner_text()
        table = {**article, "bodyHtml":'<p style="color:#463">表格</p><table><tr><th style="font-weight:700">项目</th><th style="font-weight:700">结果</th></tr><tr><td>图文</td><td>已保留</td></tr></table>'}
        check("原生粘贴自动移除表头冗余字重",task=table,expect_detail="加粗 2 处")
        check("平台样式表清除表头字重",accept+"el.querySelectorAll('th').forEach(th=>th.style.fontWeight='normal')",task=table,expected="加粗保留 0/2")
        check("未消费且延时写入",'setTimeout(()=>el.innerHTML=rich,200)',paste_count=1)
        check("被接管后慢速写入",'event.preventDefault();setTimeout(()=>el.innerHTML=rich,900)',paste_count=1)
        check("平台按语义替换样式",accept+"""
            el.querySelector('h2').outerHTML='<div style="color:#463"><strong>章节标题</strong></div>';
            el.querySelector('p strong').outerHTML='<span style="font-weight:700">重</span><b>点</b>';""",
            expect_detail="外观可能变化")
        check("保留标题与加粗但样式被全部过滤",accept+"el.querySelector('h2').removeAttribute('style')",
              expected="全部内联排版样式")
        styled = {**article, "bodyHtml":article["bodyHtml"].replace("<p>",'<p style="font-size:15px;color:#463;line-height:1.6;margin-bottom:12px">')}
        check("标题样式仍在但正文样式被过滤",accept+"el.querySelector('p').removeAttribute('style')",
              task=styled,expect_detail="正文颜色、字号、行高、段间距已变化")
        readback = node("console.log(JSON.stringify(P.readbackExpr(input.task,input.selectors)))",
                        {"task":styled,"selectors":rule})
        assert not page.evaluate(readback)["verified"]
        check("只保留标题和首句",accept+'el.lastChild.remove();',expected="不一致",paste_count=1)
        check("中间段落消失",accept+"el.querySelector('p').remove()",expected="不一致")
        check("粘贴被吞",'event.preventDefault()',expected="未粘贴",paste_count=1)
        assert page.locator("#editor").inner_text()=="旧稿件"
        assert page.locator("#title").input_value()=="原始标题"
        check("正文重复",accept+'el.innerHTML+=rich;',expected="重复",paste_count=1)
        check("正文降成纯文本",'event.preventDefault();el.textContent=text;',expected="分段",paste_count=1)
        check("仅剩空壳样式",accept+"""el.querySelector('strong').outerHTML='<span style="opacity:1">重点</span>';""",
              expected="加粗")
        check("写入稍后样式消失",accept+"setTimeout(()=>el.querySelector('strong').outerHTML='重点',350)",
              expected="加粗",speed=0.25)
        check("正文仅依赖视觉样式时全被过滤",accept+"el.firstChild.removeAttribute('style')",
              task={**article,"bodyHtml":'<p style="font-size:19px">正常正文</p>'},expected="内联排版")
        check("图片被过滤",accept+"el.querySelector('img').remove()",
              task={**article,"bodyHtml":article["bodyHtml"]+'<img src="https://example.invalid/i">'},expected="配图")
        check("重复图片也要逐张保留",accept,task={**article,"bodyHtml":article["bodyHtml"]+
             '<section><img src="https://example.invalid/test.gif"></section>'*2},expect_detail="配图 2 张")
        check("图片链接失效",accept,task={**article,"bodyHtml":article["bodyHtml"]+
             '<img src="https://example.invalid/broken.gif">'},expected="有效配图 0/1")
        check("内联图片尚未转存",accept,task={**article,"bodyHtml":article["bodyHtml"]+
             '<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==">'},expected="临时地址")
        check("图片为空",accept,task={**article,"bodyHtml":article["bodyHtml"]+'<img src="">'},
              expected="未准备",paste_count=0)
        check("少一个本地图片",accept,task={**article,"bodyHtml":article["bodyHtml"]+'<img src="/api/media/a.jpg">'},
              expected="未准备",paste_count=0)
        check("富文本框退化为文本框",html=title+textarea,expected="不支持富文本")
        assert page.locator("#editor").input_value()=="原稿"
        check("只有一个框时避免标题覆盖正文",html=body,selectors={"editorTitle":["#editor"],"editorBody":["#editor"]},
              expected="独立可写",paste_count=0)
        check("隐藏编辑框不写入",html=title+'<div hidden>'+body+'</div>',expected="独立可写",paste_count=0)
        check("标题框被裁剪",accept,before="document.querySelector('#title').oninput=e=>e.target.value='被裁剪';",
              expected="标题回读")
        check("跨 iframe 正常替换",html=title+'<iframe id="editor" srcdoc="<body contenteditable=true>旧稿件</body>"></iframe>')
        check("一点号原生 API",task={**article,"platform":"yidian"},paste_count=0,
              before="el.__vue__={editor:{setContent(data){el.innerHTML=data}}};",expect_detail="平台编辑器")
        md = {"platform":"juejin","title":"标题","markdown":True,"body":"## 章节\r\n\r\n**重点**\r\n\r\n尾段"}
        check("Markdown 换行",task=md,html=title+textarea,expect_detail="Markdown")
        check("Markdown 被截断",task=md,html=title+textarea,before="el.oninput=()=>el.value=el.value.slice(0,9);",
              expected="Markdown 原文与原稿不一致")
        check("CodeMirror 隐藏文本框",task=md,html=title+'<div class="CodeMirror"><textarea hidden id="editor"></textarea></div>',
              before="el.parentElement.CodeMirror={setValue(s){this.s=s},getValue(){return this.s}}")
        check("单个纯文本框",task={"platform":"xiaohongshu","title":"标题","body":"第一段\n\n第二段"},
              html=body,selectors={"editorBody":["#editor"],"editorTitle":["#editor"]},expect_detail="纯文本")
        check("复刻主题编号合入标题",accept+"el.querySelector('section').outerHTML='<h2>01章节标题</h2>'",
              task={**article,"bodyHtml":'<section><span>01</span><h2>章节标题</h2></section><p>正文</p>'})
        check("表格结构被剥离",accept+"el.querySelector('table').outerHTML='<p>列一</p><p>列二</p>'",
              task={**article,"bodyHtml":'<table><tr><td>列一</td><td>列二</td></tr></table>'},expected="表格")
        blank='<input id="title"><div id="editor" contenteditable="true"></div>'
        img='<img src="https://example.invalid/test.gif">'
        cards={
            "toutiao":'<div contenteditable="false"><div class="pgc-img-wrapper">'+img+
                '<div class="editor-image-menu"><a class="editor-image-menu-item">编辑</a><a class="editor-image-menu-item">搜图</a></div></div>'
                '<div class="pgc-img-caption-wrapper"><pre class="caption-textarea-pre"></pre></div></div>',
            "smzdm":'<div contenteditable="false"><div class="image-view__body">'+img+
                '</div><div class="img-desc"><span class="desc-counter">3/100</span></div></div>',
            "zhihu":'<figure class="Editable-styled" contenteditable="false"><img class="Image" src="https://example.invalid/test.gif">'
                '<figcaption class="Image-caption is-placeholder">添加图片注释，不超过 140 字（可选）</figcaption></figure>',
        }
        for platform, card in cards.items():
            task={**article,"platform":platform,"delivery":"draft","bodyHtml":"<p>甲</p>"+img+"<p>乙</p>"}
            handler=accept+'el.querySelector("img").outerHTML='+json.dumps(card)+';'
            check(platform+" 排除配图提示",handler,task=task,html=blank,paste_count=1)
            read=node("console.log(JSON.stringify(P.readbackExpr(input, "+json.dumps(rule)+")))",task)
            assert page.evaluate(read)["verified"]
            page.evaluate("editor.querySelector('[contenteditable=false]').append('真实说明')")
            assert "不一致" in page.evaluate(read)["reason"]
            page.evaluate("editor.querySelector('img').remove()")
            assert "有效配图" in page.evaluate(read)["reason"]
        for platform in ["toutiao","xiaoheihe"]:
            task={**article,"platform":platform,"delivery":"draft","bodyHtml":'<p style="color:red">段落</p><pre>if a:\n    run()\n\nend</pre>'}
            check(platform+" 保留代码换行缩进",accept+"el.firstChild.removeAttribute('style')",task=task,html=blank)
            read=node("console.log(JSON.stringify(P.readbackExpr(input, "+json.dumps(rule)+")))",task)
            result=page.evaluate(read)
            assert result["verified"] and '代码块转为' in result["layoutWarning"] and '样式' in result["layoutWarning"],result
            page.evaluate("editor.lastChild.innerHTML=editor.lastChild.innerHTML.replaceAll('&nbsp;', '')")
            assert "代码块" in page.evaluate(read)["reason"]
            check(platform+" 不放行正文漏字",accept+"el.firstChild.textContent='段'",task=task,html=blank,expected="不一致")
        nested={**article,"platform":"zhihu","delivery":"draft","bodyHtml":"<pre>  x</pre>"}
        check("知乎嵌套代码块只计一次",accept+"el.firstChild.innerHTML='<pre>  x</pre>'",task=nested,html=blank)
        check("知乎嵌套代码仍校验空白",accept+"el.firstChild.innerHTML='<pre>x</pre>'",task=nested,html=blank,expected="代码块")
        check("代码缩进丢失",accept+"el.querySelector('pre').textContent='return'",
              task={**article,"bodyHtml":'<pre>   return</pre>'},expected="代码块")
        tasks = node("""
          const F = require('./formatter');
          console.log(JSON.stringify(P.PLATFORMS.map(p=>({
            ...F.generate({title:"示例标题",raw:input},p,{
              theme:"copied",customThemes:[{key:"copied",accent:"#234567",
                blueprints:{h2Tpl:'<section><span>{{NUM2}}</span><p style="color:#234567">{{TEXT}}</p></section>'}}]
            }),
            platform:p.key,rich:p.format==='rich'
          }))));
        ""","## 小标题\n\n这是一段**加粗**的正文。\n\n> 引用文字\n\n- 第一项\n- 第二项\n\n"
            "### 另一个标题\n\n|维度|结果|\n|---|---|\n|一|好|\n\n```js\n  console.log(1)\n```\n\n"
            "![图注](https://example.invalid/test.gif)")
        for task in tasks:
            if task["rich"]:
                assert '<span>01</span>' in task['bodyHtml'], task['platform']
            check("模拟编辑页 "+task["platform"],accept if task["rich"] else "",task=task,
                  html=title+(textarea if task["markdown"] else body),selectors=node("console.log(JSON.stringify(P.pBy(input)))",task["platform"]))
        print(f"PASS {len(cases)} offline Chrome checks including {len(tasks)} platform presets")
        browser.close()

if __name__ == "__main__":
    run()
