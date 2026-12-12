"""Local single-owner exercise with a new data directory. Never accesses the NAS."""
import os,shutil,socket,subprocess,tempfile,secrets,time,urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
src=Path(__file__).resolve().parents[1]
def run():
    with tempfile.TemporaryDirectory(prefix="gaoliu-auth-") as tmp:
        for f in [*src.glob('*.js'),*src.glob('*.html')]:shutil.copy(f,tmp)
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0)); port=sock.getsockname()[1]
        url='http://127.0.0.1:'+str(port)
        code=subprocess.check_output(['node','auth-cli.js','init'],cwd=tmp,text=True).strip()
        env=dict(os.environ,HOST='127.0.0.1',PORT=str(port),CDP_PORT='1',NO_BROWSER='1',GL_REQUIRE_AUTH='1',VNC_PORT='0')
        proc=subprocess.Popen(['node','app.js'],cwd=tmp,env=env,stdout=subprocess.DEVNULL)
        try:
            for _ in range(60):
                try:
                    with urllib.request.urlopen(url,timeout=1):break
                except OSError:time.sleep(.1)
            check_ui(url,code)
        finally:proc.terminate();proc.wait(timeout=5)
def check_ui(url,code):
    errors=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',headless=True)
        def tab(w,h):
            page=browser.new_page(viewport={'width':w,'height':h},service_workers='block')
            page.set_default_timeout(6000)
            page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url+'/') else r.abort())
            page.on('dialog',lambda d:d.accept())
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.goto(url);page.wait_for_selector('#authSubmit')
            return page
        def shot(page,name):
            page.wait_for_timeout(200)
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
            if os.environ.get("SHOT_DIR"):page.screenshot(path=str(Path(os.environ['SHOT_DIR'])/(name+'.png')),animations='disabled')
        p=tab(1400,900)
        shot(p,'setup')
        pw1=secrets.token_urlsafe(22)
        pw2=secrets.token_urlsafe(22)
        def enter(page,password):
            page.fill('#username','local_admin')
            page.fill('#password',password)
            page.click('#authSubmit')
            page.wait_for_selector('#accountButton')
        p.fill('#setupKey',code)
        p.fill('#nickname','创作室')
        p.fill('#confirmPassword',pw1);enter(p,pw1)
        p.click('#accountButton');p.fill('#accountNickname','周末笔记')
        p.click('[data-avatar="2"]');p.click('#accountProfileForm button[type=submit]')
        expect(p.locator('#accountFeedback')).to_contain_text('已更新')
        shot(p,'profile')
        p.click('#accountClose')
        q=tab(390,844);shot(q,'mobile-login')
        q.check('#remember');enter(q,pw1)
        q.click('#accountButton');q.wait_for_selector('#accountNickname')
        assert q.input_value('#accountNickname')=='周末笔记'
        shot(q,'mobile-profile')
        p.click('#accountButton');p.wait_for_selector('#accountNickname')
        p.click('[data-account-tab=sessions]');p.wait_for_selector('[data-account-revoke]')
        shot(p,'devices');p.click('[data-account-revoke]')
        expect(p.locator('#accountFeedback')).to_contain_text('已退出')
        assert q.request.get(url+'/api/store').status==401
        q.wait_for_selector('#authSubmit',timeout=12000)
        p.click('[data-account-tab=password]')
        p.fill('#accountCurrentPassword',pw1);p.fill('#accountNewPassword',pw2);p.fill('#accountConfirmPassword',pw2)
        p.click('#accountPasswordForm button[type=submit]')
        expect(p.locator('#accountFeedback')).to_contain_text('密码已更新')
        p.click('[data-account-tab=events]')
        expect(p.locator('#accountCenter')).to_contain_text('撤销设备')
        shot(p,'activity');p.click('#accountLogout')
        p.wait_for_selector('#authSubmit');shot(p,'login')
        assert p.request.get(url+'/api/store').status==401
        enter(p,pw2)
        for view in ['home','workbench','docs','dispatch','data','schedule','topics','materials','settings']:
            p.locator('.nav-item[data-view="'+view+'"]').click()
            assert p.evaluate('view')==view
        p.click('[data-act=account-center]');p.wait_for_selector('#accountNickname')
        assert p.input_value('#accountNickname')=='周末笔记'
        assert not errors,errors
        print('OK 管理员初始化、桌面及手机登录、资料、设备撤销与失效、改密、操作日志、退出、重新登录及九个页面')
        browser.close()
if __name__=='__main__':run()
