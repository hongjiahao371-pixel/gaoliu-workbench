"""Local Chrome smoke test for draft handoff. Run python3 tests/draft_ui.py."""
import json
from unittest.mock import patch
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser_smoke import click, goto, isolated


DEFAULTS = ('wechat', 'zhihu', 'toutiao', 'baijiahao', 'smzdm', 'xiaoheihe', 'yidian')
DYNAMIC = ('weibo', 'xiaohongshu', 'bili_dynamic', 'juejin_pins')
MODES = dict(wechat='draft', toutiao='draft', zhihu='fill', weibo='fill')
WECHAT_RECEIPT = '已在微信草稿箱核对本次草稿编号和标题，请手动发布；微信配图内容及顺序已核对；标题已核对'


def run(url, data):
    # Use the isolated server for the app and its settings. No platform sessions or writes.
    errors, starts, focused, changes, dialogs = [], [], [], [], []
    tasks = []
    job = dict(id='draft-ui', status='running', done=0, items=[])

    def route(r):
        req = r.request
        if req.url.startswith(url+'/remote/vnc.html?'):
            return r.fulfill(content_type='text/html', body='<p>模拟远程浏览器</p>')
        if not req.url.startswith(url + '/'):
            return r.abort()
        path = urlsplit(req.url).path
        if path == '/api/accounts/check':
            return r.fulfill(json=dict(ok=True, accounts={}))
        if path == '/api/tasks/start':
            incoming = req.post_data_json['tasks']
            starts.append(incoming)
            tasks[:] = [dict(t) for t in incoming]
            job.update(total=len(tasks), items=[
                dict(id=t['id'], platform=t['platform'], delivery=t['delivery'], state='queued')
                for t in tasks
            ])
            return r.fulfill(json=dict(ok=True, jobId=job['id'], job=job))
        if path == '/api/push-progress':
            for t, item in zip(tasks, job['items']):
                status, note = {
                    'wechat': ('draft_saved', WECHAT_RECEIPT),
                    'toutiao': ('draft_unknown', '未收到保存回执，请核对草稿箱'),
                }.get(t['platform'], ('filled', '已写入编辑器'))
                t.update(status=status, note=note, filledAt=t['createdAt'])
                ok = status != 'draft_unknown'
                item.update(state='done' if ok else 'failed', outcome=status, detail=note, ok=ok)
            job.update(status='done', done=len(tasks), okCount=sum(i['ok'] for i in job['items']))
            return r.fulfill(json=dict(ok=True, job=job, tasks=tasks, tasksRevision='mock'))
        if path == '/api/tasks' and req.method == 'GET':
            return r.fulfill(json=dict(ok=True, tasks=tasks, tasksRevision='mock'))
        if path == '/api/task-focus':
            focused.append(req.post_data_json)
            if any(t['id'] == focused[-1]['id'] and t['platform'] == 'toutiao' for t in tasks):
                return r.fulfill(status=409, json=dict(ok=False, error='原标签页已关闭'))
            return r.fulfill(json=dict(ok=True))
        if path == '/api/task-status':
            body = req.post_data_json
            changes.append(body)
            task = next(t for t in tasks if t['id'] == body['id'])
            if body['status'] == 'done':
                task.update(previousStatus=task['status'], status='done')
            elif body['status'] == 'undo':
                task['status'] = task.pop('previousStatus')
            elif body['status'] == 'verified':
                task.update(status='draft_saved', manualDraftAt=task['createdAt'])
            elif body['status'] == 'unverify':
                task.pop('manualDraftAt')
                task['status'] = 'draft_unknown'
            return r.fulfill(json=dict(ok=True, tasks=tasks, tasksRevision='mock'))
        if path.startswith(('/api/publish', '/api/open', '/api/tasks', '/api/fill')):
            errors.append('unexpected request ' + path)
            return r.abort()
        return r.continue_()

    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        context = browser.new_context(viewport={'width': 1440, 'height': 900}, service_workers='block')
        context.route('**/*', route)
        page = context.new_page()
        page.set_default_timeout(5000)
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('dialog', lambda d: (dialogs.append(d.message), d.accept()))
        page.goto(url)
        page.wait_for_function('revision && PLATFORMS.length && conn.ok')
        goto(page, 'workbench')
        for key in DEFAULTS:
            expect(page.locator(f'select[data-delivery="{key}"]')).to_have_value('draft')
        for key in DYNAMIC:
            row = page.locator(f'[data-wb-site="{key}"]')
            expect(row.locator('select')).to_have_count(0)
            expect(row).to_contain_text('仅填入')
        zhihu = page.locator('select[data-delivery="zhihu"]')
        zhihu.select_option('fill')
        page.wait_for_function("state.settings.deliveryModes?.zhihu === 'fill' && !unsaved")
        assert json.loads((data / 'store.json').read_text())['settings']['deliveryModes']['zhihu'] == 'fill'
        page.reload()
        page.wait_for_function('revision && conn.ok')
        goto(page, 'workbench')
        expect(zhihu).to_have_value('fill')
        print('OK 七个平台默认存草稿，动态仅填入，知乎单独改为仅填入后刷新保留')

        page.locator('#wbChkAll').check()
        page.locator('#wbChkAll').uncheck()
        for key in MODES:
            page.locator(f'[data-act="channel-pick"][data-k="{key}"]').click()
        expect(page.locator('#wbDeliveryNote')).to_contain_text('2 个存草稿 · 2 个仅填入 · 不自动发布')
        page.fill('#wbTitle', '手动发布测试')
        page.fill('#wbRaw', '示例\n\n' + '\x60\x60\x60js\n  run()\n\x60\x60\x60')
        expect(page.locator('#wbDraftHint')).to_contain_text('今日头条存稿时将代码块转成高清图')
        expect(page.locator('#wbDraftHint')).to_contain_text('无法直接复制')
        page.fill('#wbRaw', '这是在本机临时服务生成的测试稿。')
        expect(page.locator('#wbDraftHint')).to_be_hidden()
        page.locator('#btnWbPush').click()
        receipt = page.locator('#pushResultBody')
        expect(receipt).to_contain_text('1 个已存草稿 · 1 个待核对 · 2 个仅填入')
        page.wait_for_function('!isPushing')
        expect(receipt.locator('.receipt').filter(has_text='微信公众号').locator('.pill.ok')).to_have_text('草稿保存成功')
        for item in ('封面', '排版', '排版和封面', '配图', '排版和配图', '配图和封面', '排版、配图和封面'):
            badge, action = page.evaluate("""note => [
                statusPill({platform:'wechat',status:'draft_saved',note}), draftAction(note)
            ]""", f'{item}待核对，检查平台预览；{WECHAT_RECEIPT}')
            assert f'已存草稿 · {item}待核对' in badge and 'pill warn' in badge
            assert action == f'去核对{item} ↗'
        for overrides, label in [
            ({'note': '排版待核对，2 张图经平台转存，请核对图片内容和顺序'}, '已存草稿 · 排版待核对'),
            ({'note': '微信编辑器已核对 2 张配图'}, '已存草稿 · 待我发布'),
            ({'note': '微信配图内容及顺序已核对失败'}, '已存草稿 · 待我发布'),
            ({'status': 'draft_unknown'}, '草稿待核对'),
            ({'manualDraftAt': 123}, '手动确认已存稿'),
            ({'platform': 'zhihu'}, '已存草稿 · 待我发布'),
        ]:
            task = dict(platform='wechat', status='draft_saved', note=WECHAT_RECEIPT)
            task.update(overrides)
            badge = page.evaluate('task => statusPill(task)', task)
            assert label in badge and '草稿保存成功' not in badge, badge
        assert len(starts) == 1 and len(starts[0]) == len(MODES), starts
        assert {t['platform']: t['delivery'] for t in starts[0]} == MODES
        ids = {t['platform']: t['id'] for t in tasks}
        for key, label in [('wechat', '去手动发布'), ('toutiao', '去核对'),
                           ('zhihu', '查看编辑器'), ('weibo', '查看编辑器')]:
            action = receipt.locator(f'[data-act="task-open"][data-id="{ids[key]}"]')
            expect(action).to_be_visible()
            expect(action).to_contain_text(label)
        receipt.locator(f'[data-act="task-open"][data-id="{ids["wechat"]}"]').click()
        expect(page.locator('#vncSub')).to_contain_text('已切回原标签')
        expect(page.locator('#vncSub')).to_contain_text('手动发布测试')
        click(page, 'vnc-close')
        assert focused == [{'id': ids['wechat']}]
        receipt.locator(f'[data-act="task-open"][data-id="{ids["zhihu"]}"]').click()
        expect(page.locator('#vncSub')).to_contain_text('已切回原编辑页')
        click(page, 'vnc-close')
        assert focused[-1] == {'id': ids['zhihu']}
        print('OK 混合推送、四站回执、按任务定位微信草稿和知乎仅填入稿')

        click(page, 'pushres-dispatch')
        ledger = page.locator('.ledger')

        def filter_rows(label, total):
            ledger.locator('[data-act="dispatch-filter"]').filter(has_text=label).click()
            expect(ledger.locator('tbody tr')).to_have_count(total)

        filter_rows('已填入', 2)
        filter_rows('待核对', 1)
        expect(ledger.locator('tbody')).to_contain_text('今日头条')
        expect(ledger.locator('[data-act="task-retry"]')).to_have_count(0)
        ledger.locator('[data-act="task-open"]').click()
        expect(page.locator('#vncSub')).to_contain_text('草稿箱按标题查找')
        expect(page.locator('#vncSub')).to_contain_text('请勿重复推送')
        click(page, 'vnc-close')
        assert focused[-1] == {'id': ids['toutiao']}
        filter_rows('待我发布', 1)
        expect(ledger.locator('tbody')).to_contain_text('微信公众号')
        expect(ledger.locator('tbody .pill.ok')).to_have_text('草稿保存成功')
        expect(ledger.locator('[data-act="task-open"]')).to_contain_text('去手动发布')
        expect(ledger.locator('[data-act="task-retry"]')).to_have_count(0)
        # 历史任务仍保留旧主题，复制到公众号时同样需要转换渐变，原记录保持不变。
        original = '<p style="background:linear-gradient(transparent 50%,#ffb700 50%)">高亮正文</p>'
        page.evaluate("""html => {
            state.tasks.find(t => t.platform==='wechat').bodyHtml=html;
            window.realCopy=copyRich;
            window.copyRich=async value => {window.copied=value};
        }""", original)
        ledger.locator('[data-act="task-copy"]').click()
        copied = page.evaluate('window.copied')
        assert 'gradient' not in copied and 'background-color:#ffb700' in copied and '高亮正文' in copied, copied
        assert page.evaluate("state.tasks.find(t => t.platform==='wechat').bodyHtml") == original
        page.evaluate('window.copyRich=window.realCopy')
        print('OK 从台账复制旧公众号任务时兼容高亮且不修改原始记录')
        ledger.locator('[data-act="task-done"]').click()
        expect(ledger.locator('tbody tr')).to_have_count(0)
        assert len(dialogs) == 1 and '手动发布' in dialogs[0], dialogs
        filter_rows('已发布', 1)
        ledger.locator('[data-act="task-done"]').filter(has_text='撤销标记').click()
        expect(ledger.locator('tbody tr')).to_have_count(0)
        filter_rows('待我发布', 1)
        expect(ledger.locator('tbody')).to_contain_text('微信公众号')
        assert changes == [{'id': ids['wechat'], 'status': s, 'tasksRevision': 'mock'} for s in ('done', 'undo')]
        goto(page, 'workbench')
        expect(page.locator('#wbInbox')).to_contain_text('1 篇待我发布')
        expect(page.locator('#wbInbox')).to_contain_text('1 篇需核对保存结果')
        click(page, 'draft-inbox')
        expect(ledger.locator('tbody tr')).to_have_count(2)
        for name in ('微信公众号', '今日头条'):
            expect(ledger.locator('tbody')).to_contain_text(name)
        assert "已存草稿 · 排版待核对" in page.evaluate(
            "()=>statusPill({status:'draft_saved',note:'排版待核对，加粗保留 2/3'})")
        ledger.locator('#ledgerQuery').fill('无此标题')
        expect(ledger.locator('tbody tr:visible')).to_have_count(0)
        ledger.locator('#ledgerQuery').fill('')
        ledger.locator('#ledgerPlatform').select_option('toutiao')
        expect(ledger.locator('tbody tr:visible')).to_have_count(1)
        ledger.locator('[data-act="task-verify"]').click()
        expect(ledger.locator('tbody tr:visible')).to_contain_text('手动确认已存稿')
        expect(ledger.locator('tbody tr:visible')).to_contain_text('未收到保存回执')
        ledger.locator('[data-act="task-verify"]').click()
        expect(ledger.locator('tbody tr:visible')).to_contain_text('草稿待核对')
        assert changes[-2:] == [dict(id=ids['toutiao'], status=s, tasksRevision='mock') for s in ('verified','unverify')]
        calls = page.evaluate('''async () => {
          const old=window.post, calls=[], id=state.tasks.find(t=>t.platform==='toutiao').id;
          try {
            window.post=async (_,data)=>{
              calls.push(structuredClone(data));
              return {ok:false,httpStatus:409,tasksRevision,duplicateDrafts:[id]};
            };
            await submitTasks('/api/tasks/start',{tasks:[{id:'new'}]});
            return calls;
          } finally {window.post=old;}
        }''')
        assert len(calls)==2 and 'confirmedCopies' not in calls[0]
        assert '再存一份' in dialogs[-1] and calls[1]['confirmedCopies']==[ids['toutiao']]
        wechat = next(it for it in job['items'] if it['platform'] == 'wechat')
        page.evaluate("""item => renderPushProgressModal({
            status:'done', done:1, total:1, items:[item]
        }, true)""", wechat)
        expect(receipt.locator('.pill.ok')).to_have_text('草稿保存成功')
        expect(receipt.locator('.receipt-banner')).to_contain_text('手动发布')
        expect(receipt).not_to_contain_text('待核对')
        expect(receipt.locator('.receipt .summary')).to_have_text('微信配图内容及顺序已核对')
        print('OK 微信配图核实后回执与台账显示保存成功，排版、封面、手工确认和历史状态保持区分')
        assert len(starts) == 1 and not errors, errors
        print('OK 台账筛选、原标签关闭提示、标记已发与撤销、草稿入口，未发布或重复推送')
        browser.close()


if __name__ == '__main__':
    with patch.dict('os.environ', VNC_PORT='6080'):
        isolated(run)
