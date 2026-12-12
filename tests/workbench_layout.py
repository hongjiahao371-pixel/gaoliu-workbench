"""Full workbench flow with a temporary store. Blocks external traffic and intercepts task submission."""
from base64 import b64decode
from io import BytesIO
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
from docx import Document
from docx.shared import Inches
from browser_smoke import click, goto, isolated

def run(url, data):
    pic=b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+2iVmOQAAAABJRU5ErkJggg==')
    errors, sent=[],[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome', headless=True)
        page=browser.new_page(viewport={'width':1440,'height':900})
        page.set_default_timeout(5000)
        page.on('pageerror',lambda e: errors.append(str(e)))
        page.on('dialog',lambda d:d.accept())
        def route(r):
            req=r.request
            if not req.url.startswith(url+'/'):return r.abort()
            if urlsplit(req.url).path in ['/api/tasks/start','/api/tasks'] and req.method=='POST':
                sent.extend(req.post_data_json['tasks'])
                return r.fulfill(status=409,json={'ok':False,'error':'模拟结束'})
            return r.continue_()
        page.route('**/*',route)
        page.goto(url)
        page.wait_for_function('revision && conn.ok && PLATFORMS.length===21')
        goto(page,'workbench')
        def shot(name):
            if os.getenv('SHOT_DIR'):
                page.wait_for_function("!document.querySelector('#toast').classList.contains('show')")
                page.wait_for_timeout(300)
                page.screenshot(path=str(Path(os.getenv('SHOT_DIR'))/name),animations='disabled')
        doc=Document()
        doc.add_heading('城市之中，留下一片树荫',0)
        doc.add_heading('清晨的第一站',1)
        doc.add_paragraph('在老街拐角等一束光。')
        doc.add_heading('随身物品',2)
        doc.add_paragraph('一台相机，一只水壶。')
        doc.add_picture(BytesIO(pic),width=Inches(1))
        file=data/'与标题无关的文件名.docx'
        doc.save(file)
        def check_word(target):
            page.set_input_files('#'+target,file)
            q='wb' if target=='wbDocFile' else 'd'
            page.wait_for_function("q=>document.querySelector('#'+q+'Title').value==='城市之中，留下一片树荫'",arg=q)
            raw=page.input_value('#'+q+'Raw')
            assert '城市之中' not in raw and '## 清晨' in raw and '### 随身' in raw and '/api/media/' in raw,raw
            return raw
        raw=check_word('wbDocFile')
        page.fill('#wbTitle','林荫下的一天')
        page.wait_for_function("document.querySelector('#wbPreviewInner h1')?.textContent==='林荫下的一天'")
        assert '城市之中' not in page.locator('#wbPreviewInner').inner_text()
        page.evaluate('openModal()')
        check_word('dFile')
        page.evaluate('closeModal()')
        print('OK Word 主入口和成稿入口，题名、两级章节、改题与图片')
        page.set_input_files('#wbDocFile',{'name':'识别.md','mimeType':'text/markdown','buffer':'# **真正的标题**\n\n## 章节\n\n测试正文。'.encode()})
        page.wait_for_function('wbDraft.title==="真正的标题"')
        assert page.input_value('#wbRaw').startswith('## 章节')
        page.set_input_files('#wbDocFile',{'name':'识别.txt','mimeType':'text/plain','buffer':'山中旧事\n\n山里的故事从一个夏日开始。'.encode()})
        page.wait_for_function('wbDraft.title==="山中旧事"')
        page.fill('#wbRaw','## 用户选定的题目\n\n正文保留。')
        click(page,'wb-promote')
        assert page.input_value('#wbTitle')=='用户选定的题目' and page.input_value('#wbRaw')=='正文保留。'
        print('OK Markdown、TXT 导入和手动提升首行')
        html='<h1>周末的城市散步</h1><h2 style="color:#275399;border-left:4px solid #275399">沿河的老街</h2><p style="line-height:1.9;font-size:16px">沿着河边走，路旁有一排<strong style="color:#275399">香樟树</strong>。</p>'
        paste="""(el,h)=>{let dt=new DataTransfer();dt.setData('text/html',h);dt.setData('text/plain','纯文本回退');el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));}"""
        for target in ['#clipPasteBox','#wbRaw']:
            page.locator('#btnNew').click()
            page.locator(target).evaluate(paste, html)
            page.wait_for_function("wbDraft.title==='周末的城市散步' && wbDraft.raw.includes('**香樟树**')")
            assert page.input_value('#wbRaw').startswith('## 沿河的老街')
        click(page,'wb-pasted-style')
        page.wait_for_function("!styleExtracting && document.querySelector('#styleViaBadge').textContent.includes('已提取')")
        page.fill('#scName','湖蓝笔记')
        click(page,'style-save')
        page.wait_for_function("state.settings.theme.startsWith('custom_') && !unsaved")
        print('OK 两个粘贴入口、从粘贴内容提取样式并保存为主题')
        page.fill('#wbRaw',page.input_value('#wbRaw')+'\n\n> 走慢一点，抬头看看树叶。\n\n### 旅行清单\n\n1. 带上相机\n2. 备好饮用水\n\n|路段|用时|\n|---|---|\n|老街|15 分钟|\n\n'+raw[raw.index('!['):]+'\n\n```js\n  const n = 3;\n```')
        page.evaluate("""()=>{wbSelected={wechat:true,zhihu:true,toutiao:true,smzdm:true,yidian:true,juejin:true,weibo:true};paintWorkbenchSites()}""")
        page.wait_for_function("document.querySelector('#wbPreviewInner table')")
        page.locator('#wbRaw').evaluate('el=>{el.blur();el.scrollTop=0}')
        assert page.evaluate("parseFloat(getComputedStyle(document.querySelector('#wbPreviewInner h1')).fontSize)>parseFloat(getComputedStyle(document.querySelector('#wbPreviewInner h2')).fontSize)")
        shot('sample-workbench.png')
        click(page,'wb-compare')
        page.locator('[data-res=zhihu] .htmlview table').wait_for()
        assert page.locator('[data-res] .htmlview').count()==5
        assert page.locator('[data-res=yidian] .htmlview table').count()==0
        assert page.locator('[data-res=zhihu] .htmlview img').count()==1
        shot('sample-compare.png')
        card=page.locator('[data-res=zhihu]')
        def action(name):
            card.locator('[data-act="'+name+'"]').click()
        action('rpreview')
        editor=card.locator('.r-body')
        source=editor.input_value()
        editor.fill(source.replace('沿着河边','顺着小河'))
        action('rpreview')
        assert '顺着小河' in card.inner_text()
        action('rreset')
        assert '沿着河边' in card.inner_text()
        action('rpreview')
        editor.fill(source.replace('沿着河边','顺着小河'))
        page.evaluate('window.copyRich=async (h,t)=>{window.copiedHtml=await inlineLocalImages(h)}')
        action('rcopy')
        page.wait_for_function("window.copiedHtml && copiedHtml.includes('data:image/') && copiedHtml.includes('顺着小河')")
        assert page.evaluate('FMT.htmlToMarkdown(copiedHtml).includes("**香樟树**")')
        page.locator('#mNext').click()
        assert page.evaluate('view==="workbench" && !state.docs.length')
        click(page,'wb-push-now')
        page.wait_for_function("!isPushing && document.querySelector('#toast').textContent.includes('模拟结束')")
        assert len(sent)==7,len(sent)
        for t in sent:
            assert t['title']=='周末的城市散步'
            assert ('顺着小河' in t['body'])==(t['platform']=='zhihu')
            if t['rich']:
                for part in ['<img ','<strong','<pre' if t['platform']!='yidian' else '<blockquote','<h2','/api/media/','#275399']:
                    assert part in t['bodyHtml'],(t['platform'],part)
                assert 'data:image/' not in t['bodyHtml']
        print('OK 逐平台预览、改字、还原、复制带图、返回工作台后提交，拦截的 7 个平台任务均符合预期')
        click(page,'wb-compare')
        page.set_viewport_size({'width':390,'height':844})
        page.locator('[data-res=zhihu]').wait_for()
        assert page.evaluate('document.querySelector("#mbody").scrollWidth<=document.querySelector("#mbody").clientWidth+2')
        shot('sample-mobile.png')
        assert not errors,errors
        print('OK 窄屏对比，无 JS 运行错误')
        browser.close()

if __name__=='__main__':
    isolated(run)
