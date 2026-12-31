"""本地合成稿件验证。控制真实保存请求的放行时机，禁止外部请求。"""
import json

from playwright.sync_api import sync_playwright
from browser_smoke import click, goto, isolated


def run(url, data):
    def docs():
        return json.loads((data / 'store.json').read_text())['docs']

    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        page = browser.new_page(viewport={'width': 1440, 'height': 900})
        page.set_default_timeout(6000)
        held, errors = [], []

        def route(request):
            r = request.request
            if not r.url.startswith(url + '/'):
                return request.abort()
            if r.method == 'POST':
                if r.url == url + '/api/store':
                    held.append(request)
                    return
                errors.append(r.url)
                return request.abort()
            return request.continue_()

        page.route('**/*', route)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(url)
        page.wait_for_function('revision && PLATFORMS.length && conn.ok')
        goto(page, 'workbench')
        title = '测' * 30
        body = '\n\n'.join('第%d段。' % n + '原稿正文。' * 12 for n in range(65))
        page.fill('#wbTitle', title)
        page.fill('#wbRaw', body)
        page.wait_for_function("document.querySelectorAll('#wbPreviewInner p').length >= 60")
        assert page.locator('#wbShortTitle').is_hidden()
        page.evaluate("""() => {
          window.testTitle = $('wbTitle');
          window.testRaw = $('wbRaw');
          window.testPreview = document.querySelector('.preview-stage');
          testTitle.focus();
          testTitle.setSelectionRange(7,7);
          testRaw.scrollTop=500;
          testPreview.scrollTop=800;
        }""")
        page.keyboard.insert_text('甲')
        page.keyboard.insert_text('乙')
        middle = title[:7] + '甲乙' + title[7:]
        page.wait_for_function("title => document.querySelector('#wbPreviewInner h1')?.textContent===title", arg=middle)
        assert page.locator('#wbShortTitle').is_visible()
        assert page.evaluate("""testTitle===document.activeElement && testTitle.selectionStart===9 &&
          testPreview.isConnected && testPreview.scrollTop===800 && testRaw.scrollTop===500""")
        page.keyboard.press('Backspace')
        page.keyboard.press('Backspace')
        assert page.input_value('#wbTitle') == title
        assert page.locator('#wbShortTitle').is_hidden()
        assert page.evaluate('testTitle===document.activeElement && testTitle.selectionStart===7')
        print('OK 标题跨过 30 字时保留插入位置与预览滚动位置')

        def hold_save(action='wb-save-doc'):
            with page.expect_request(lambda r: r.method == 'POST' and r.url == url + '/api/store'):
                click(page, action)
            page.wait_for_function('unsaved')
            assert len(held) == 1

        def resume():
            held.pop().continue_()
            page.wait_for_function('!unsaved')

        hold_save()
        page.locator('#wbRaw').focus()
        page.keyboard.press('Control+End')
        page.keyboard.insert_text('新输入甲')
        resume()
        assert page.evaluate('testRaw===document.activeElement && draftChanged()')
        assert '再次保存' in page.inner_text('#toast')
        assert docs()[0]['raw'] == body
        page.keyboard.insert_text('新输入乙')
        latest = body + '新输入甲新输入乙'
        assert page.input_value('#wbRaw') == latest
        assert page.input_value('#wbFromDoc') == docs()[0]['id']
        hold_save()
        resume()
        assert len(docs()) == 1 and docs()[0]['raw'] == latest
        assert page.evaluate('!draftChanged()')
        print('OK 保存回执不夺取正文焦点，后续输入明确提示未提交，再次保存更新原稿')

        hold_save('wb-save-doc-new')
        goto(page, 'schedule')
        page.fill('#schTitle', '正在写排期')
        resume()
        assert len(docs()) == 2
        assert page.input_value('#schTitle') == '正在写排期'
        assert not errors, errors
        browser.close()
        print('OK 另存时切换页面，保存回执不清空其他表单')


if __name__ == '__main__':
    isolated(run)
