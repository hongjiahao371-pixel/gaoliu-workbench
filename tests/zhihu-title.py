"""Offline Zhihu editor. All browser requests, including the simulated image, are intercepted."""
from base64 import b64decode
import json
from pathlib import Path
import subprocess

from playwright.sync_api import sync_playwright


SRC = Path(__file__).resolve().parents[1]
WRITE = 'https://zhuanlan.zhihu.com/write'
EDIT = 'https://zhuanlan.zhihu.com/p/1234/edit'
IMAGE = 'https://pic1.zhimg.com/offline-test.gif'
GIF = b64decode('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==')


def scripts(with_image):
    html = '<p>正文已经写入</p>'
    if with_image:
        html += '<img class="Image" src="' + IMAGE + '">'
    data = dict(platform='zhihu', delivery='draft', title='本次草稿标题',
                body='正文已经写入', rich=True, bodyHtml=html)
    return json.loads(subprocess.check_output(['node', '-e', r"""
        const task = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
        const P = require('./platform'), D = require('./drafts');
        const rule = P.pBy('zhihu');
        const baseline = D.draftExpr('zhihu','baseline');
        const binding = {href:rule.url, id:baseline.match(/"id":"([a-f0-9-]+)"/)[1]};
        console.log(JSON.stringify({baseline, fill:P.fillExpr(task,rule,undefined,binding),
          read:P.readbackExpr(task,rule,binding), dispose:D.draftExpr('zhihu','dispose',binding)}));
    """], input=json.dumps(data), cwd=SRC, text=True))


def run():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        page = browser.new_page(service_workers='block')

        def fixture(route):
            if route.request.url == WRITE:
                return route.fulfill(content_type='text/html;charset=utf-8', body="""
                    <!doctype html><meta charset="utf-8">
                    <textarea placeholder="请输入标题"></textarea>
                    <div class="public-DraftEditor-content" style="min-height:40px" contenteditable="true">
                      <div data-contents="true"><br></div>
                    </div>
                    <div class="DraftStatusTip">草稿加载中</div>
                    <div>字数：7</div>""")
            if route.request.url == IMAGE:
                return route.fulfill(content_type='image/gif', body=GIF)
            return route.abort()

        page.route('**/*', fixture)
        errors = []
        page.on('pageerror', lambda err: errors.append(str(err)))
        for case in ['article', 'no-image', 'saving-again', 'changed-id', 'dialog']:
            script = scripts(case != 'no-image')
            page.goto(WRITE)
            page.evaluate("""({caseName, edit}) => {
                const body = document.querySelector('.public-DraftEditor-content');
                const title = document.querySelector('textarea');
                const tip = document.querySelector('.DraftStatusTip');
                const trace = window.trace = {pastes:0, writes:[], clicks:0, persisted:''};
                const ready = () => {
                    tip.innerText = '刚刚 · 草稿';
                    trace.ready = performance.now();
                };
                const modal = () => {
                    const el = document.createElement('div');
                    el.className = 'Modal';
                    el.setAttribute('role','dialog');
                    el.innerHTML = '草稿加载中，请等待加载完成后再次修改。<button>确定</button>';
                    el.querySelector('button').onclick = () => trace.clicks++;
                    document.body.append(el);
                };
                title.oninput = () => {
                    const now = performance.now();
                    trace.writes.push({at:now, url:location.href, value:title.value});
                    // The local title can look correct even while the model still rejects it.
                    if (location.href !== edit || !trace.ready || now-trace.ready < 1199 ||
                        document.querySelector('[role=dialog]')) modal();
                    else trace.persisted = title.value;
                };
                body.onpaste = event => {
                    event.preventDefault();
                    trace.pastes++;
                    trace.start = performance.now();
                    body.innerHTML = event.clipboardData.getData('text/html');
                    setTimeout(() => {
                        history.replaceState(null,'',edit);
                        trace.assigned = performance.now();
                        setTimeout(ready,200);
                        if (caseName === 'changed-id') setTimeout(() =>
                            history.replaceState(null,'',edit.replace('1234','5678')),500);
                        if (caseName === 'dialog') setTimeout(modal,500);
                        if (caseName === 'saving-again') {
                            setTimeout(() => {tip.innerText='保存中';trace.ready=null;},600);
                            setTimeout(ready,1100);
                        }
                    },1500);
                };
            }""", dict(caseName=case, edit=EDIT))
            assert page.evaluate(script['baseline'])['state'] == 'ready'
            result = page.evaluate(script['fill'])
            trace = page.evaluate('window.trace')
            detail = (case, result, trace)
            assert not errors and trace['pastes'] == 1 and trace['clicks'] == 0, (errors, detail)
            if case in ('changed-id', 'dialog'):
                assert not result.get('titleWritten') and not trace['writes'], detail
                assert not page.input_value('textarea') and not trace['persisted'], detail
                if case == 'dialog':
                    assert page.locator('[role=dialog]').is_visible(), detail
                else:
                    assert page.url == EDIT.replace('1234', '5678'), detail
            else:
                assert result.get('titleWritten') and len(trace['writes']) == 1, detail
                assert trace.get('assigned') and trace['assigned']-trace['start'] >= 1499, detail
                assert trace.get('ready') and trace['writes'][0]['at']-trace['ready'] >= 1199, detail
                assert trace['writes'][0]['url'] == EDIT and trace['persisted'] == '本次草稿标题', detail
                assert page.evaluate(script['read']).get('verified'), detail
            page.evaluate(script['dispose'])
        browser.close()
        print('PASS 5 offline Zhihu title checks: late ID, image and text, timer reset, switched draft, blocking dialog')


if __name__ == '__main__':
    run()
