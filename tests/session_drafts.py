"""Two tabs share an account and its cookie, but must not lose or swap unsaved edits."""
import secrets
from unittest.mock import patch

from playwright.sync_api import expect, sync_playwright

import account_ui


def check_tabs(url, code):
    password = secrets.token_urlsafe(24)
    title = '周末散步'
    raw = '## 沿河的路\n\n这段文字只在第二个标签里编辑，未保存到稿件库。'
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        context = browser.new_context(viewport={'width': 1366, 'height': 768}, service_workers='block')
        context.route('**/*', lambda route: route.continue_() if route.request.url.startswith(url + '/') else route.abort())

        def tab():
            page = context.new_page()
            page.set_default_timeout(6000)
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.on('dialog', lambda dialog: dialog.accept())
            page.goto(url)
            return page

        def login(page):
            page.fill('#username', 'local_admin')
            page.fill('#password', password)
            page.click('#authSubmit')
            page.wait_for_selector('#accountButton')

        def logout(page):
            page.click('#accountButton')
            page.wait_for_selector('#accountNickname')
            page.click('#accountLogout')
            page.wait_for_selector('#authSubmit')

        def editor(page):
            page.click('.nav-item[data-view="workbench"]')
            page.wait_for_selector('#wbRaw')

        idle = tab()
        idle.fill('#setupKey', code)
        idle.fill('#confirmPassword', password)
        login(idle)
        writing = tab()
        editor(writing)
        writing.fill('#wbTitle', title)
        writing.fill('#wbRaw', raw)
        # Reproduce the original loss after the debounce has finished, not while typing.
        writing.wait_for_function('() => draftChanged() && !wbSaveTimer && !localDraftFailed')
        assert not idle.evaluate('draftChanged()')
        logout(idle)
        writing.wait_for_selector('#authSubmit', timeout=15000)
        assert writing.request.get(url + '/api/store').status == 401
        login(writing)
        editor(writing)
        assert writing.input_value('#wbTitle') == title, '另一个标签退出后，当前稿件的标题丢失'
        assert writing.input_value('#wbRaw') == raw, '另一个标签退出后，当前稿件的正文丢失'
        assert writing.request.get(url + '/api/store').json()['store']['docs'] == []
        # Logging back in on the writing tab restores the shared session, not a shared draft.
        idle.reload()
        editor(idle)
        expect(idle.locator('#wbTitle')).to_have_value('')
        expect(idle.locator('#wbRaw')).to_have_value('')
        expect(writing.locator('#wbRaw')).to_have_value(raw)
        # An explicit logout and confirmed discard in the editing tab itself is different.
        logout(writing)
        login(writing)
        editor(writing)
        expect(writing.locator('#wbTitle')).to_have_value('')
        expect(writing.locator('#wbRaw')).to_have_value('')
        assert not errors, errors
        print('OK 双标签退出后原标签重新登录保留稿件，主动退出标签不串稿，确认丢弃后清空')
        browser.close()


if __name__ == '__main__':
    with patch.object(account_ui, 'check_ui', check_tabs):
        account_ui.run()
