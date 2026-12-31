"""Queue UI on the isolated local service. All dispatch and platform requests intercepted."""
import os
from pathlib import Path
from time import time
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright, expect
from browser_smoke import click, goto, isolated


def run(url, data):
    starts, skips, errors, reads = [], [], [], []
    ledger = []
    mode = 'progress'
    channels = ['wechat', 'zhihu', 'toutiao', 'baijiahao', 'smzdm', 'xiaoheihe']
    now = int(time()*1000)
    step = '知乎配图 12/32 · 第 13 张等待转码，第 14 张上传原图，第 15 张申请上传凭证'
    job = {}
    rev = None
    verified = ['wechat','zhihu']
    cached = {k:dict(account=k+'昵称',loggedIn=True) for k in verified}

    def change(task, item, status, note, elapsed=5000):
        task.update(status=status, note=note)
        item.update(state='done' if status=='draft_saved' else 'failed', outcome=status,
                    canSkip=False, detail=note, startedAt=now-elapsed, finishedAt=now)

    def route(r):
        nonlocal rev, mode
        req = r.request
        if not req.url.startswith(url+'/'):
            return r.abort()
        path = urlsplit(req.url).path
        if path=='/api/accounts':
            return r.fulfill(json=dict(ok=True,accounts=cached,verifiedKeys=verified))
        if path=='/api/accounts/check':
            verified.remove('wechat')
            return r.fulfill(json=dict(ok=True,accounts=cached,states={
                'wechat':dict(status='unverified'),'zhihu':dict(status='logged_in')},message='1 个未能核对'))
        if path == '/api/tasks/start':
            body = req.post_data_json
            starts.append(body)
            assert body['incrementalTasks']
            if 'retryId' in body:
                assert body['retryId']==ledger[1]['id'] and 'tasks' not in body
                batch=[ledger[1]]
                assert body['tasksRevision']==rev
            else:
                ledger[:] = body['tasks']
                assert [t['platform'] for t in ledger]==channels
                batch=ledger
            rev = 'accepted'+str(len(starts))
            items=[dict(platform=t['platform'], id=t['id'], delivery='draft', state='queued') for t in batch]
            job.update(id='run'+str(len(starts)), status='running', startedAt=now-95000,
                       items=items, total=len(batch), done=1 if len(batch)>1 else 0)
            for t in batch:
                t.update(status='pending',note='任务已接收')
            if len(batch)>1:
                change(batch[0],items[0],'draft_saved','已确认存稿；微信配图内容及顺序已核对',29000)
                items[0].update(startedAt=now-95000,finishedAt=now-66000)
            items[job['done']].update(state='running',startedAt=now-65000,stepAt=now-35000,
                                      step=step,canSkip=len(batch)>1)
            return r.fulfill(json=dict(ok=True,jobId=job['id'],job=job,serverTime=now,
                                       changedTasks=batch,since=body['tasksRevision'],tasksRevision=rev))
        if path=='/api/tasks/skip':
            skips.append(req.post_data_json)
            job['items'][1].update(canSkip=False,skipRequested=True,step='正在等待配图请求结束，随后跳过本站')
            return r.fulfill(json=dict(ok=True))
        if path=='/api/status' and job:
            return r.fulfill(json=dict(ok=True,browser=True,incrementalTasks=True,serverTime=now,
                tasksRevision=rev,busy=job['status']=='running',activeJob=job if job['status']=='running' else None))
        if path=='/api/push-progress':
            reads.append(req.url)
            if mode=='offline':
                mode='progress'
                return r.abort()
            if mode=='finish':
                before=rev
                rev='done'+str(len(starts))
                job.update(status='done',done=job['total'],finishedAt=now)
                if len(starts)==1:
                    for i,(t,it) in enumerate(zip(ledger,job['items'])):
                        if i==1:
                            change(t,it,'pending','已按要求跳过本站，未写入编辑器。')
                            it.update(state='skipped')
                        elif i==2:
                            change(t,it,'draft_unknown','远程浏览器响应超时，未能确认平台存稿，请核对原页面和草稿箱')
                            it.update(lastStep='已点存草稿，正在等待保存回执…')
                        elif i==3:
                            change(t,it,'pending','第 8/32 张配图远程浏览器响应超时。未写入编辑器')
                            it.update(lastStep='正在传输配图 7/32…')
                        elif i>=4:
                            change(t,it,'draft_saved','平台已确认存稿，请手动发布')
                    clock=job['startedAt']
                    for it,duration in zip(job['items'],[29,70,45,21,12,42]):
                        it.update(startedAt=clock,finishedAt=clock+duration*1000)
                        clock=it['finishedAt']
                    job['finishedAt']=clock
                    changed=ledger
                else:
                    change(ledger[1],job['items'][0],'draft_saved','知乎草稿箱核对通过')
                    changed=[ledger[1]]
                    job['items'][0]['startedAt']=job['startedAt']
                mode='done'
                return r.fulfill(json=dict(ok=True,job=job,since=before,tasksRevision=rev,changedTasks=changed))
            return r.fulfill(json=dict(ok=True,job=job,serverTime=now+len(reads)*1000,tasksRevision=rev))
        if path.startswith(('/api/tasks','/api/publish','/api/open','/api/fill')):
            errors.append(path)
            return r.abort()
        return r.continue_()

    with sync_playwright() as pw:
        b=pw.chromium.launch(channel='chrome',headless=True)
        ctx=b.new_context(viewport={'width':1440,'height':960},service_workers='block')
        ctx.route('**/*',route)
        p=ctx.new_page()
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.on('dialog',lambda d:d.accept())
        p.set_default_timeout(9000)
        p.goto(url)
        p.wait_for_function('revision && conn.ok')
        goto(p,'workbench')
        wx=p.locator('[data-wb-site="wechat"] .scard-st')
        expect(wx).to_have_text('wechat昵称')
        click(p,'wb-check-accounts')
        expect(wx).to_contain_text('待核对')
        click(p,'wb-select-logged')
        assert p.evaluate("JSON.stringify(selectedOrderedKeys(wbSelected))==='[\"zhihu\"]'")
        verified.append('wechat')
        p.evaluate('poll()')
        expect(wx).to_have_text('wechat昵称')
        p.fill('#wbTitle','离线测试')
        p.fill('#wbRaw','这是一篇合成稿件。')
        p.evaluate('keys=>{wbSelected=Object.fromEntries(keys.map(k=>[k,true]));paintWorkbenchSites()}',channels)
        click(p,'wb-push-now')
        pane=p.locator('#pushResultBody')
        expect(pane).to_contain_text(step)
        expect(pane).to_contain_text('没有新进度')
        expect(pane).to_contain_text('4 个排队')
        assert p.evaluate("state.tasks.length===6&&tasksRevision==='accepted1'")
        p.evaluate("window.oldJob=lastPushJob; window.oldRow=$('pushResultBody').querySelector('.receipt')")
        def shot(name):
            if os.getenv('SHOT_DIR'):
                p.locator('#pushResultModal .mbox').screenshot(path=str(Path(os.getenv('SHOT_DIR'))/name),animations='disabled')
        shot('running.png')
        p.wait_for_function('lastPushJob!==oldJob')
        assert p.evaluate('oldRow.isConnected')
        mode='offline'
        expect(pane).to_contain_text('正在重新连接')
        expect(pane.locator('[data-act="push-skip"]')).to_have_count(0)
        expect(pane).to_contain_text('各平台依次')
        click(p,'push-skip')
        expect(pane).to_contain_text('随后跳过本站')
        assert skips==[{'jobId':'run1','id':ledger[1]['id']}] and len(starts)==1
        click(p,'pushres-close')
        goto(p,'schedule')
        p.fill('#schTitle','切到其他页面后仍然保留录入内容')
        mode='finish'
        p.wait_for_function('!isPushing')
        expect(p.locator('#schTitle')).to_have_value('切到其他页面后仍然保留录入内容')
        click(p,'pushres-reopen')
        expect(pane).to_contain_text('3 个已存草稿 · 1 个待核对 · 1 个未完成 · 1 个已跳过')
        expect(pane).to_contain_text('第 8/32 张配图')
        expect(pane).to_contain_text('平台可能已自动保存')
        expect(pane.locator('.receipt').filter(has_text='今日头条').locator('[data-act="task-retry"]')).to_have_count(0)
        shot('result.png')
        p.set_viewport_size({'width':390,'height':760})
        assert p.evaluate("$('pushResultBody').scrollWidth<=$('pushResultBody').clientWidth+1")
        shot('phone.png')
        p.set_viewport_size({'width':1440,'height':960})
        pane.locator('.receipt').filter(has_text='知乎').locator('[data-act="task-retry"]').click()
        expect(pane).to_contain_text(step)
        expect(pane.locator('.receipt')).to_have_count(1)
        mode='finish'
        p.wait_for_function("!isPushing && tasksRevision==='done2'")
        assert p.evaluate("state.tasks.length===6&&state.tasks[0].platform==='zhihu'&&state.tasks[0].status==='draft_saved'")
        assert len(starts)==2 and not errors,errors
        print('OK 六平台进度、重连不重推、跳过、后台录入、回执和单站重试，未调用发布接口')
        b.close()

if __name__=='__main__':
    isolated(run)
