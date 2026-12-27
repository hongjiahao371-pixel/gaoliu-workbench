"""封面与暂存故障注入。只使用本地服务，阻断真实推送。"""
import json
from browser_smoke import isolated, click, goto
from playwright.sync_api import sync_playwright
def run(url,data):
    with sync_playwright() as pw:
        b=pw.chromium.launch(headless=True,channel="chrome")
        ctx=b.new_context(viewport={'width':1420,'height':962},service_workers='block')
        covers=[]; captures=[]; errors=[]; dialogs=[]
        def route(r):
            p=r.request.url
            if not p.startswith(url+'/'):return r.abort()
            if p==url+'/api/tasks/start':
                captures.append(r.request.post_data_json['tasks'][0])
                return r.fulfill(status=409,json={'ok':False,'error':'隔离拦截，请核对台账'})
            if p==url+'/api/cover/upload':
                covers.append(r);return
            if p.startswith((url+'/api/publish',url+'/api/open',url+'/api/tasks?')) or (p==url+'/api/tasks' and r.request.method=='POST'):
                errors.append('unexpected dispatch');return r.abort()
            return r.continue_()
        ctx.route('**/*',route)
        p=ctx.new_page();p.set_default_timeout(4800)
        p.on('pageerror',lambda e:errors.append(str(e)))
        def dialog(d):
            dialogs.append(d.message)
            if d.type=='beforeunload':
                d.accept()
            else: d.dismiss()
        p.on('dialog',dialog)
        p.goto(url)
        p.wait_for_function('revision && PLATFORMS.length && conn.ok')
        goto(p,'workbench');p.fill('#wbTitle','假数据封面核查');p.fill('#wbRaw','第一段正文。\n\n这是尾段。')
        p.evaluate("()=>{wbSelected={wechat:true};paintWorkbenchSites()}")
        def upload(k):
            n=len(covers)
            p.locator('#wbCoverFile').set_input_files({'name':k+'.png','mimeType':'image/png','buffer':b'synthetic'+k.encode()})
            for i in range(30):
                p.wait_for_timeout(25)
                if n+1==len(covers):return
            assert False,'cover request'
        def finish(k,i):
            covers[i].fulfill(json={'ok':True,'cover':{'url':'/api/cover/'+k+'.png','name':k+'.png'}})
            p.wait_for_function("k=>wbDraft.coverFile===k+'.png'",arg=k)
        pasted=[]
        p.route(url+'/api/media/upload',lambda r:pasted.append(r))
        def paste():
            n=len(pasted)
            p.evaluate('''() => {
              const el=document.getElementById('wbRaw'),data=new DataTransfer();
              el.select();
              data.setData('text/html','<p>原粘贴</p><img src="data:image/png;base64,YWJj">');
              el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
            }''')
            for i in range(30):
                p.wait_for_timeout(25)
                if n+1==len(pasted):return
            assert False,'paste upload'
        def reply():
            pasted[-1].fulfill(json={'ok':True,'media':{'url':'/api/media/a.png','name':'a.png'}})
            p.wait_for_timeout(160)
        paste()
        p.fill('#wbRaw','粘贴后继续写')
        reply()
        assert p.evaluate("wbDraft.raw==='粘贴后继续写' && !wbDraft.coverFile")
        paste()
        upload('cancel')
        click(p,'wb-cover-clear')
        late_upload=covers.pop()
        late_upload.fulfill(status=503,json={'ok':False})
        reply()
        assert p.evaluate("wbDraft.raw.includes('/api/media/a.png') && !wbDraft.coverFile")
        upload('A');finish('A',0)
        upload('B')
        assert p.locator('#btnWbPush').is_disabled()
        assert p.locator('[data-act="wb-save-doc"]').is_disabled()
        p.fill('#wbRaw','上传时继续编辑')
        finish('B',1)
        assert p.input_value('#wbRaw')=='上传时继续编辑'
        click(p,'wb-push-now')
        p.wait_for_function('!isPushing')
        assert [c['coverFile'] for c in captures]==['B.png']
        def late(k,i):
            covers[i].fulfill(json={'ok':True,'cover':{'url':'/api/cover/'+k+'.png','name':k+'.png'}})
            p.wait_for_timeout(150)
        upload('C');upload('D')
        finish('D',3);late('C',2)
        assert p.evaluate('wbDraft.coverFile')=='D.png'
        upload('E')
        click(p,'wb-cover-clear')
        late('E',4)
        assert p.evaluate('wbDraft.coverFile')==''
        upload('F')
        covers[5].fulfill(status=503,json={'ok':False,'error':'模拟失败'})
        p.wait_for_function('wbDraft.coverPending && !pendingCover')
        assert p.locator('#btnWbPush').is_disabled()
        click(p,'wb-cover-clear')
        click(p,'wb-save-doc');p.wait_for_function('!unsaved&&wbDraft.docId')
        p.fill('#wbRaw','会议记录，重要修改尚未写入')
        def fail(r):
            if r.request.method=='POST':return r.fulfill(status=503,json=dict(ok=False,error='模拟写入失败'))
            return r.continue_()
        p.route(url+'/api/store',fail)
        click(p,'wb-save-doc');p.wait_for_selector('#saveWarning:visible')
        assert p.evaluate('draftChanged() && unsaved')
        p.click('#btnNew')
        assert p.evaluate('wbDraft.raw')=='会议记录，重要修改尚未写入'
        assert p.evaluate('JSON.parse(localStorage.getItem(draftCacheKey)).raw')==p.evaluate('wbDraft.raw')
        assert json.loads((data/'store.json').read_text())['docs'][0]['raw']=='上传时继续编辑'
        p.reload()
        p.wait_for_function('revision && PLATFORMS.length && conn.ok')
        goto(p,'workbench')
        assert p.input_value('#wbRaw')=='会议记录，重要修改尚未写入'
        click(p,'wb-save-doc');p.wait_for_selector('#saveWarning:visible')
        p.fill('#wbRaw','重试之前又有补充')
        p.unroute(url+'/api/store')
        click(p,'save-retry')
        p.wait_for_function('!unsaved&&!draftChanged()')
        assert json.loads((data/'store.json').read_text())['docs'][0]['raw']=='重试之前又有补充'
        assert not errors, errors
        b.close()
    print('封面乱序、撤销、失败保护及暂存恢复通过')
if __name__=='__main__':
    isolated(run)
