"""Offline protection for existing drafts. Requires Playwright and Chrome."""
import json
from pathlib import Path
import subprocess
from playwright.sync_api import sync_playwright

src = Path(__file__).resolve().parents[1]
article = dict(platform="toutiao", delivery="draft", title="我的文章", body="新内容", bodyHtml="<p>新内容</p>", rich=True)
markdown = dict(platform="juejin", delivery="draft", title="我的文章", body="新内容", markdown=True)
post = dict(platform="weibo", delivery="draft", title="", body="新内容")
rule = dict(editorTitle=["#title"], editorBody=["#editor"])

def expressions(task, selectors=rule, pending=None):
    return json.loads(subprocess.check_output(['node','-e',"""
        const {task,rule,pending}=JSON.parse(require('fs').readFileSync(0,'utf8'));
        const P=require('./platform'), G=require('./draft_guard');
        const r=rule || P.pBy(task.platform);
        console.log(JSON.stringify([G.guardExpr(task,r),P.fillExpr(task,r,pending ?? undefined),P.readbackExpr(task,r)]));
    """], cwd=src, input=json.dumps(dict(task=task,rule=selectors,pending=pending)), text=True))

def run():
    guard, fill, readback = expressions(article)
    md_guard, md_fill, _ = expressions(markdown)
    assert '我的文章' not in guard and '新内容' not in guard
    assert 'function checkEmpty' not in readback
    _, legacy_fill, _ = expressions({**article, 'delivery':'fill'})
    assert 'function checkEmpty' not in legacy_fill
    count = 0
    title = '<input id="title" placeholder="请输入标题">'
    def editor(text=''):
        return '<div id="editor" contenteditable="true">'+text+'</div>'
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome", headless=True)
        page=browser.new_page()
        page.route('**/*', lambda r:r.abort())
        def check(html, empty, expr=guard, before=''):
            nonlocal count
            page.set_content('<meta charset="utf-8"><style>div,textarea {min-height:25px}</style>'+html)
            if before:
                page.evaluate('() => {'+before+'}')
            page.evaluate("""() => {
                window.changes = 0;
                window.events = [];
                new MutationObserver(()=>window.changes++).observe(document.body, {attributes:true,childList:true,subtree:true,characterData:true});
                for (const type of ['focus','input','change','paste','click']) {
                    document.body['on'+type]=()=>window.events.push(type);
                }
            }""")
            content=page.content()
            result=page.evaluate(expr)
            assert result['empty']==empty, (html,result)
            assert empty or result.get('reason'), result
            assert '我的文章' not in result.get('reason',''), result
            assert page.content()==content and page.evaluate('!changes && !events.length')
            count+=1

        # Through the same selectors as writing, including ProseMirror and an iframe.
        check(title+editor('<p><br></p>'),True)
        check(title+editor('<p>&nbsp;\u200b\ufeff<br class=ProseMirror-trailingBreak></p>'),True)
        check(title+editor('<p><img class="ProseMirror-separator" alt=""><br></p>'),True)
        check(title+editor('<p class="is-editor-empty" data-placeholder="请输入正文"><br></p>'), True)
        check(title+editor('<p><span class="syl-placeholder ProseMirror-widget" contenteditable="false">请输入正文</span><br></p>'),True)
        check(title+editor('<div data-contents=true><div data-block=true><span><br></span></div></div>'),True)
        check('<div contenteditable="true" id="title"><p><br></p></div>'+editor(),True)
        check('<input id="title" value="我的文章">'+editor(),False)
        check('<div contenteditable="true" id="title"><p>我的文章</p></div>'+editor(),False)
        check('<input id="title" disabled>'+editor(),False)
        check('<textarea id="title" readonly></textarea>'+editor(),False)
        check('<input id="title" hidden>'+editor(),False)
        check(title,False)
        check(editor(),False)
        check(title+title+editor(),False)
        check(title+editor()+editor('另一份稿'),False)
        assert not page.evaluate(fill)['bodyWritten']
        assert page.locator('#editor').last.inner_text()=='另一份稿'
        check(title+'<div class="ProseMirror" contenteditable=true></div><div contenteditable=true>无关输入区</div>',
              True,expressions(article,None)[0])
        check(title+'<div id="editor" aria-readonly=true contenteditable="true"></div>',False)
        check(title+'<div id="editor" aria-busy=true contenteditable="true"></div>',False)
        check(title+editor('<p>请输入正文</p>'),False)
        check(title+editor('<span class="syl-placeholder ProseMirror-widget">输入标题</span>'),False)
        check(title+editor('<div hidden>原稿</div>'),False)
        check(title+editor('<span style="display:none">旧内容</span>'),False)
        for markup in ['<img>', '<img class="ProseMirror-separator" src="data:,">', '<img data-src="original">',
                       '<iframe></iframe>', '<video></video>', '<audio></audio>', '<svg></svg>',
                       '<canvas></canvas>', '<div class="card" contenteditable="false"></div>',
                       '<span style="background-image:url(data:,)"></span>', '<hr>', '<table></table>']:
            check(title+editor(markup),False)
        check(title+'<textarea id="editor"></textarea>',False)
        check(title+'<textarea id="editor"></textarea>',True,md_guard)
        check(title+'<textarea id="editor">已有内容</textarea>',False,md_guard)
        check('<textarea id="editor" placeholder="新鲜事"></textarea>',True,expressions(post)[0])
        check(title+'<iframe id="editor" srcdoc="<body contenteditable=true><p><br></p>"></iframe>',True)
        check(title+'<iframe id="editor" srcdoc="<body contenteditable=true>原稿"></iframe>',False)
        check(title+'<iframe sandbox id="editor" srcdoc="<body contenteditable=true></iframe>"></iframe>',False)
        mirror=title+'<div class="CodeMirror"><textarea hidden id="editor"></textarea></div>'
        for source,empty in [('return ""',True),('return "旧草稿"',False),('return null',False),('throw Error("读取失败")',False)]:
            check(mirror,empty,md_guard,'document.querySelector(".CodeMirror").CodeMirror={setValue(){},getValue(){'+source+'}}')
        for key, body in [
            ('wechat','<div id="ueditor_0"><div class="ProseMirror" contenteditable=true><p><br></p></div></div>'),
            ('zhihu','<div class="public-DraftEditor-content" contenteditable=true><div data-block=true><br></div></div>'),
            ('toutiao','<div class="ProseMirror" contenteditable=true><p><span contenteditable=false class="syl-placeholder ProseMirror-widget">请输入正文</span><br></p></div>'),
            ('baijiahao','<iframe id="ueditor_0" srcdoc="<body contenteditable=true><br>"></iframe>'),
            ('yidian','<div class="medium-editor-element" contenteditable=true><p><br></p></div>'),
            ('xiaoheihe','<div class="article__edit-content--inner"><div class="ProseMirror" contenteditable=true></div></div>'),
            ('smzdm',editor())
        ]:
            check(title+body,True,expressions({**article,'platform':key},None)[0])

        # WeChat's blank rich-text editor renders a real, non-editable text widget.
        wx = {**article, 'platform':'wechat'}
        wx_guard, wx_fill, wx_read = expressions(wx, None)
        widget = ('<div class="editor_content_placeholder edui-default ProseMirror-widget" '
                  'contenteditable="false" style="position:absolute;pointer-events:none;user-select:none;'
                  'font-size:14px;z-index:-1;left:4px">从这里开始写正文</div>')
        def wechat_page(contents, title_html=title):
            return title_html + ('<div id="ueditor_0"><div class="ProseMirror ProseMirror-focused" '
                    'contenteditable="true">' + contents +
                    '<section><span leaf=""><br class="ProseMirror-trailingBreak"></span></section></div></div>')
        ready = wechat_page(widget)
        check(ready, True, wx_guard)
        for content in [widget+'已有正文', widget+'<img src="data:,">', widget+'<div hidden>恢复的稿件</div>',
                        '<p>从这里开始写正文</p>', widget.replace('false','true'),
                        widget.replace('从这里开始写正文','这是真实稿件'),widget.replace('edui-default','other'),
                        widget.replace('</div>','<img src="data:,"></div>'),
                        widget.replace('left:4px','background-image:url(data:,)')]:
            check(wechat_page(content), False, wx_guard)
        check(wechat_page(widget, '<input id="title" value="草稿">'), False, wx_guard)
        check(ready, False, expressions(article,dict(editorTitle=['#title'],editorBody=['.ProseMirror']))[0])
        # The same guard must allow the simulated paste, but catch a delayed restore before paste.
        check(ready, True, wx_guard)
        page.evaluate("""() => {
            const body = document.querySelector('#ueditor_0 .ProseMirror');
            body.onpaste = e => {e.preventDefault(); body.innerHTML = e.clipboardData.getData('text/html');};
        }""")
        result = page.evaluate(wx_fill)
        assert result['bodyWritten'] and result['titleWritten'], result
        assert page.evaluate(wx_read)['verified']
        check(ready, True, wx_guard)
        page.evaluate("""() => {
            const body = document.querySelector('#ueditor_0 .ProseMirror');
            body.onfocus = () => {body.append('恢复的稿件');};
        }""")
        assert not page.evaluate(wx_fill)['bodyWritten']
        assert not page.input_value('#title') and not page.evaluate('events.includes("paste")')
        assert '恢复的稿件' in page.locator('#ueditor_0 .ProseMirror').inner_text()

        # The same placeholder must not pollute rich-text readback if it lingers after paste.
        tt_widget = '<p><span class="syl-placeholder ProseMirror-widget" contenteditable="false">请输入正文</span><br></p>'
        for task, hint in [(article, tt_widget), (wx, widget)]:
            g, write, read = expressions(task)
            markup = title + '<div id="editor" contenteditable="true" class="ProseMirror">'+hint+'</div>'
            check(markup, True, g)
            page.evaluate("""() => {const el=document.querySelector('#editor');
                el.onpaste=e=>{e.preventDefault(); el.insertAdjacentHTML('beforeend',e.clipboardData.getData('text/html'));};
            }""")
            result = page.evaluate(write)
            assert result['bodyWritten'] and result['titleWritten'], result
            assert page.evaluate(read)['verified']
            page.evaluate("""() => document.querySelector('.ProseMirror-widget').textContent='真正的旧稿'""")
            assert not page.evaluate(read)['verified']
        for content in [tt_widget.replace('请输入正文','旧稿'), tt_widget+'<img>', tt_widget+'<div hidden>旧内容</div>',
                        tt_widget.replace('请输入正文','请输入正文<img>'),tt_widget.replace('false','true')]:
            check(title+editor(content),False)
        check(title+editor(tt_widget),False,expressions(wx)[0])
        # The 17 article adapters accept ordinary placeholder attributes but never editable hints.
        platforms = json.loads(subprocess.check_output(['node','-e',"""
          console.log(JSON.stringify(require('./platform').PLATFORMS.filter(p=>p.kind==='article')))
        """], cwd=src,text=True))
        assert len(platforms)==17
        for pf in platforms:
            task = dict(article,platform=pf['key'],rich=pf['format']=='rich')
            group = expressions(task)[0]
            check(title+editor('<p data-placeholder="请输入正文"><br></p>'),True,group)
            check(title+editor('<p>请输入正文</p>'),False,group)
            check(title+editor('<p><span contenteditable=false class="ProseMirror-widget">卡片</span></p>'),False,group)
            check(title+editor('<p><img data-src="photo"></p>'),False,group)
        # Realistic structures from editors that restored an older article on opening.
        for key, heading, body in [
            ('yidian','<input class="post-title" value="恢复的旧标题">','<div class="editor-content medium-editor-element" contenteditable=true>旧稿<img></div>'),
            ('baijiahao','<div class="input-box"><div contenteditable="true"><p><span>旧标题</span></p></div></div>',
             '<iframe id="ueditor_0" srcdoc="<body contenteditable=true>旧文<img></body>"></iframe>')]:
            g, w, _=expressions(dict(article,platform=key),None)
            check(heading+body,False,g)
            assert not page.evaluate(w)['bodyWritten'] and not page.evaluate('events.includes("paste")')

        # A pending fill checks the same editor without entering draft-save mode.
        origin = page.evaluate('performance.timeOrigin')
        pending = dict(article,delivery='fill')
        _, auto_fill, auto_read = expressions(pending,pending=origin)
        assert 'function checkEmpty' in auto_fill and '"draft":false' in auto_fill
        assert 'function checkEmpty' not in auto_read
        for previous in [title+editor('保留这段旧稿'),title+editor('<img data-src="old">'),
                         '<input id="title" value="已有标题">'+editor()]:
            check(previous,False)
            assert not page.evaluate(auto_fill)['bodyWritten']
            assert page.evaluate('!changes && !events.length')
        check(title+editor(),True)
        stale = expressions(pending,pending=origin-100)[1]
        assert '页面已切换' in page.evaluate(stale)['reason']
        assert page.evaluate('!changes && !events.length')
        assert page.evaluate(auto_fill)['bodyWritten']
        assert page.evaluate(auto_read)['verified']
        assert not page.evaluate(auto_fill)['bodyWritten']

        # First check is not a reservation. Delayed restores after focus and during native-paste fallback must be protected.
        for write, delay in [(fill,0),(fill,180),(auto_fill,0),(auto_fill,180)]:
            check(title+editor(),True)
            page.evaluate("""delay => {
                const el=document.getElementById("editor");
                el.addEventListener('focus',()=>setTimeout(()=>el.textContent='自动恢复的旧稿',delay),{once:true});
            }""", delay)
            r=page.evaluate(write)
            assert not r['bodyWritten'] and page.locator('#editor').inner_text()=='自动恢复的旧稿',r
            assert not page.input_value('#title')
        check(title+editor(),True)
        page.evaluate("""() => {
            document.querySelector('#editor').onpaste=ev=>{
                ev.preventDefault();
                document.querySelector('#title').value='正在输入的标题';
                ev.target.innerHTML=ev.clipboardData.getData('text/html');
            };
        }""")
        assert not page.evaluate(fill)['titleWritten'] and page.input_value('#title')=='正在输入的标题'
        check(title+editor(),True)
        assert page.evaluate(fill)['bodyWritten']
        assert page.evaluate(readback)['verified']
        assert not page.evaluate(guard)['empty']
        assert not page.evaluate(fill)['bodyWritten']
        assert page.locator('#editor').inner_text()=='新内容'
        assert page.evaluate(legacy_fill)['bodyWritten']
        check(title+'<textarea id="editor">旧稿</textarea>',False,md_guard)
        assert not page.evaluate(md_fill)['bodyWritten'] and page.input_value('#editor')=='旧稿'
        md_pending = expressions(dict(markdown,delivery='fill'),pending=origin)[1]
        assert not page.evaluate(md_pending)['bodyWritten'] and page.input_value('#editor')=='旧稿'
        # Same-document navigation on focus is earlier than the paste. No payload may follow it.
        page.route('**/*',lambda r:r.fulfill(content_type='text/html;charset=utf-8',body='<body></body>'))
        url='https://mp.toutiao.com/profile_v4/graphic/publish'
        page.goto(url)
        check(title+editor(),True)
        page.evaluate("()=>{editor.onfocus=()=>history.replaceState({},'',location.pathname+'?article_id=404')}")
        assert not page.evaluate(fill)['bodyWritten']
        assert not page.input_value('#title') and not page.evaluate('events.includes("paste")')
        assert page.locator('#editor').inner_text()==''
        check('<div id="title" contenteditable=true></div>'+editor(),True)
        page.evaluate("""()=>{
            document.querySelector('#title').onfocus=()=>editor.textContent='用户修改的另一稿';
            editor.onpaste=e=>{e.preventDefault();editor.innerHTML=e.clipboardData.getData('text/html')};
        }""")
        assert not page.evaluate(fill)['titleWritten'] and not page.locator('#title').inner_text()
        assert page.locator('#editor').inner_text()=='用户修改的另一稿'
        check(title+editor(),True)
        assert page.evaluate(fill)['bodyWritten']
        page.evaluate("document.body.insertAdjacentHTML('beforeend','<input id=title><div id=editor contenteditable=true>用户的另一稿</div>')")
        assert not page.evaluate(readback).get('verified')
        # Only the tested initial new-draft assignment may occur during paste.
        for key,start,end,ok in [
            ('toutiao',url,url+'?old=1',False),
            ('toutiao',url+'?article_id=1',url+'?article_id=2',False),
            ('toutiao',url,url+'?article_id=1',True),
            ('zhihu','https://zhuanlan.zhihu.com/write','https://zhuanlan.zhihu.com/p/123/edit',True),
            ('zhihu','https://zhuanlan.zhihu.com/write','https://zhuanlan.zhihu.com/p/123/edit?old=456',False),
            ('xiaoheihe','https://creator.xiaoheihe.cn/creator/editor/draft/article/123',
             'https://creator.xiaoheihe.cn/creator/editor/draft/article/123?draft_session_id=abcdef',True),
            ('xiaoheihe','https://creator.xiaoheihe.cn/creator/editor/draft/article/123',
             'https://creator.xiaoheihe.cn/creator/editor/draft/article/456?draft_session_id=abcdef',False)
        ]:
            page.goto(start)
            check(title+editor()+('<div class="DraftStatusTip">刚刚 · 草稿</div>' if key=='zhihu' else ''),True)
            page.evaluate("""end=>{editor.onpaste=e=>{
                e.preventDefault();editor.innerHTML=e.clipboardData.getData('text/html');history.replaceState({},'',end);
            }}""",end)
            res=page.evaluate(expressions(dict(article,platform=key))[1])
            assert bool(res.get('titleWritten'))==ok and page.input_value('#title')==(article['title'] if ok else ''),(key,res)
        # Bind the original controls across the real CDP boundary. Changes between a
        # successful readback and the save command must still prevent the click.
        bound = json.loads(subprocess.check_output(['node','-e',"""
          const {task,rule,href}=JSON.parse(require('fs').readFileSync(0,'utf8'));
          const P=require('./platform'),{draftExpr}=require('./drafts');
          const baseline=draftExpr(task.platform,'baseline');
          const binding={href,id:baseline.match(/"id":"([a-f0-9-]+)"/)[1]};
          console.log(JSON.stringify({
            baseline,fill:P.fillExpr(task,rule,undefined,binding),
            read:P.readbackExpr(task,rule,binding),save:draftExpr(task.platform,'save',binding)
          }));
        """], cwd=src,input=json.dumps(dict(task=article,rule=rule,href=url)),text=True))
        for mutate,clicks in [
            ('',1),
            ("editor.innerHTML='<p>换稿</p>'",0),
            ("title.value='换稿'",0),
            ("editor.replaceWith(editor.cloneNode(true))",0),
            ("document.body.insertAdjacentHTML('beforeend','<div id=editor contenteditable=true>另一篇</div>')",0),
            ("history.replaceState({},'',location.pathname+'?old=1')",0),
        ]:
            page.goto(url)
            check(title+editor()+'<button type=button onclick="window.clicks++">存草稿</button>',True)
            page.evaluate("""()=>{window.clicks=0;editor.onpaste=e=>{
                e.preventDefault();editor.innerHTML=e.clipboardData.getData('text/html');
            }}""")
            assert page.evaluate(bound['baseline'])['state']=='ready'
            assert page.evaluate(bound['fill'])['bodyWritten']
            assert page.evaluate(bound['read'])['verified']
            page.evaluate('()=>{'+mutate+'}')
            saved=page.evaluate(bound['save'])
            assert page.evaluate('window.clicks')==clicks and saved['clicked']==bool(clicks),(mutate,saved)
        print('PASS',count,'offline draft guards including pending fills, delayed restores, readback and legacy filling')
        browser.close()

if __name__=='__main__':
    run()
