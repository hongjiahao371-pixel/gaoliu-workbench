"""Run locally on synthetic data with python3 tests/browser_smoke.py. Requires Playwright and Chrome."""
from pathlib import Path
import json, os, shutil, socket, subprocess, tempfile, time, urllib.request
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

src=Path(__file__).resolve().parents[1]
def click(page, act):
    page.locator('[data-act="'+act+'"]:visible').first.click()
def goto(page, name):
    page.locator('.nav-item[data-view="'+name+'"]').click()
def run(url, data):
    def snapshot():
        return json.loads((data/'store.json').read_text())
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',headless=True)
        context=browser.new_context(viewport={'width':1280,'height':720})
        context.route('**/*',lambda r:r.continue_() if urlsplit(r.request.url).hostname=='127.0.0.1' else r.abort())
        errors=[]
        requests=[]
        def open_page():
            page=context.new_page()
            page.set_default_timeout(5000)
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.on('request',lambda r:requests.append(urlsplit(r.url).path))
            page.on('dialog',lambda d:d.accept())
            page.goto(url)
            page.wait_for_function('revision && PLATFORMS.length > 0 && conn.ok')
            return page
        page=open_page()
        stale=open_page()
        goto(page,'workbench')
        original='这是一篇标题长度超过三十个汉字的稿件，用来验证短标题和草稿箱之间是否能来回切换'
        page.fill('#wbTitle',original)
        page.fill('#wbShortTitle','独立短标题')
        page.fill('#wbRaw','第一段。\n\n第二段主题。')
        click(page,'wb-save-doc')
        page.wait_for_function("wbDraft.docId && !unsaved")
        assert snapshot()['docs'][0]['shortTitle']=='独立短标题'
        page.locator('#btnNew').click()
        goto(page,'docs')
        click(page,'doc-to-wb')
        assert page.input_value('#wbShortTitle')=='独立短标题'
        assert page.input_value('#wbTitle')==original
        print('OK 手动保存与跨页短标题')
        goto(page,'topics')
        page.fill('#tpTitle','第二个选题')
        page.fill('#tpNote','新稿内容')
        click(page,'topic-add')
        page.wait_for_function('!unsaved && state.topics.length===1')
        click(page,'topic-draft')
        assert not page.evaluate('wbDraft.docId||wbDraft.shortTitle||wbDraft.coverUrl')
        click(page,'wb-save-doc')
        page.wait_for_function('!unsaved && state.docs.length===2')
        assert snapshot()['docs'][1]['title']==original
        page.fill('#wbRaw','刚输入还没有手动保存的修改。')
        page.select_option('#wbFromDoc',snapshot()['docs'][1]['id'])
        page.wait_for_function("wbDraft.title.length > 30")
        assert snapshot()['docs'][0]['raw']=='刚输入还没有手动保存的修改。'
        print('OK 选题与原稿隔离、切换持久化')
        page.locator('#btnNew').click()
        click(page,'wb-preview-edit')
        page.locator('#wbPreviewInner').press_sequentially('abc')
        page.locator('#wbPreviewInner').press('Tab')
        assert page.input_value('#wbRaw')=='abc',page.input_value('#wbRaw')
        page.fill('#wbRaw','立即刷新也要保留')
        page.reload()
        page.wait_for_function('revision && conn.ok')
        goto(page,'workbench')
        assert page.input_value('#wbRaw')=='立即刷新也要保留'
        print('OK 富文本空编辑和临时稿刷新恢复')
        goto(page,'schedule')
        page.fill('#schTitle','排期录入不应被后台刷新清空')
        page.evaluate("async()=>{acctSig='stale';taskSig='stale';await poll();await poll()}")
        assert page.input_value('#schTitle')=='排期录入不应被后台刷新清空'
        assert requests.count('/api/tasks')==0,requests
        print('OK 轮询未重复拉取台账或打断表单')
        goto(stale,'workbench')
        stale.fill('#wbTitle','过期页面')
        click(stale,'wb-save-doc')
        stale.locator('#saveWarning').wait_for(state='visible')
        assert '导出' in stale.locator('#saveReason').inner_text()
        assert len(snapshot()['docs'])==2
        assert not stale.locator('#retrySave').is_visible()
        print('OK 双标签冲突只保留本地副本')
        goto(page,'workbench')
        page.route('**/api/store',lambda r:r.abort(),times=1)
        click(page,'wb-save-doc')
        page.locator('#saveWarning').wait_for(state='visible')
        assert len(snapshot()['docs'])==2
        click(page,'save-retry')
        page.locator('#saveWarning').wait_for(state='hidden')
        assert len(snapshot()['docs'])==3
        print('OK 模拟断网，未误报成功，重试写入一次')
        goto(page,'settings')
        page.fill('#setAiKey','synthetic-value')
        click(page,'ai-save')
        page.wait_for_function("state.settings.ai.hasKey && !unsaved")
        assert page.input_value('#setAiKey')==''
        assert snapshot()['settings']['ai']['apiKey']=='synthetic-value'
        with page.expect_download() as evt:
            click(page,'export')
        assert 'synthetic-value' not in evt.value.path().read_text()
        print('OK 密钥留在服务端，JSON 下载无明文密钥')
        goto(page,'workbench')
        page.route('**/api/tasks/start',lambda r:r.abort())
        click(page,'wb-push-now')
        page.wait_for_function("!isPushing && document.querySelector('#toast').textContent.includes('核对')")
        assert requests.count('/api/tasks/start')==1 and requests.count('/api/tasks')==0
        assert not snapshot()['tasks']
        print('OK 推送响应中断未重复提交')
        assert not errors,errors
        browser.close()

def isolated(run):
    with tempfile.TemporaryDirectory(prefix='gaoliu-ui-') as directory:
        root=Path(directory)
        for f in [*src.glob('*.js'),*src.glob('*.html')]: shutil.copy2(f,root/f.name)
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0))
            port=sock.getsockname()[1]
        url='http://127.0.0.1:'+str(port)
        proc=subprocess.Popen(['node','app.js'],cwd=root,stdout=subprocess.DEVNULL,
            env=dict(os.environ,NO_BROWSER='1',GL_TEST_OPEN='1',GL_REQUIRE_AUTH='0',DOCKER_MODE='0',CDP_PORT='1',HOST='127.0.0.1',PORT=str(port),AUTH_PASSWORD=''))
        try:
            for _ in range(50):
                try:
                    with urllib.request.urlopen(url,timeout=1): break
                except OSError: time.sleep(.1)
            run(url,root/'data')
        finally:
            proc.terminate()
            proc.wait(timeout=5)

if __name__ == '__main__':
    isolated(run)
