"""Offline Chrome draft tests. Requires Playwright, Chrome and Node. No external HTTP requests."""
import json
import subprocess
from pathlib import Path

from playwright.sync_api import sync_playwright

src = Path(__file__).resolve().parents[1]
# One synthetic session per platform. Use the same baseline that would be sent back via CDP.
expr = json.loads(subprocess.check_output(['node','-e',"""
const { draftExpr } = require('./drafts');
const { PLATFORMS } = require('./platform');
const result = {};
for(const {key} of PLATFORMS){
  const baseline=draftExpr(key,'baseline');
  const id=baseline.match(/"id":"([a-f0-9-]+)"/)[1];
  result[key]={baseline};
  for(const phase of ['save','check','dispose']) result[key][phase]=draftExpr(key,phase,{id});
}
console.log(JSON.stringify(result));
"""],text=True,cwd=src))

def run():
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',headless=True)
        page=browser.new_page()
        page.route('**/*',lambda r:r.fulfill(content_type='text/html;charset=utf-8',body='<meta charset=utf-8><body>'))
        page.goto('http://127.0.0.1/__demo?platform=wechat')
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        checks=[]
        status='<div role="status" id="draftState"></div>'
        save='<button id="btnSaveDraft" type="button">保存草稿</button>'
        def ev(script):return page.evaluate(script)
        def init(html='',key='wechat',expected='ready',url=''):
            if url:
                page.goto(url)
            else:
                ev('history.replaceState(null,"","/__demo?platform='+key+'")')
            page.set_content('<meta charset=utf-8><style>#editor{min-height:40px}</style>'
                '<input id=title><div id=editor contenteditable=true>原文</div>'
                '<button id=publish onclick="window.published++">发布</button>'+html)
            ev("""()=>{
                window.count=0;window.published=0;
                for (const el of document.querySelectorAll('button:not(#publish),a,[role=button],input[type=button]')){
                    el.addEventListener("click",()=>window.count++);
                }
            }""")
            scripts=expr[key]
            res=ev(scripts['baseline'])
            assert res['state']==expected,res
            page.fill('#editor','新正文')
            page.fill('#title','新标题')
            return scripts
        def check(label,scripts,state,clicks=0,phase='save'):
            res=ev(scripts[phase])
            assert res['state']==state,(label,res)
            assert ev('count')==clicks,(label,res,ev('count'))
            assert ev('published')==0,label
            checks.append(label)

        for key in expr:
            s=init(save+status,key)
            check('明确草稿按钮 '+key,s,'waiting',1)
            check('不重复点击 '+key,s,'waiting',1)
            ev('draftState.innerText="草稿保存成功"')
            check('确认草稿 '+key,s,'saved',1,'check')
            ev(s['dispose'])
            check('过期会话 '+key,s,'manual',1,'check')

        s=init(status+save)
        ev('draftState.innerText="草稿已自动保存"')
        check('自动保存替代显式按钮',s,'saved')
        page.fill('#title','最后修改标题')
        check('标题后改成功失效',s,'waiting',phase='check')
        ev('draftState.innerText="正在保存..."')
        ev('draftState.innerText="草稿已自动保存"')
        check('新提示生效',s,'saved',phase='check')
        ev("editor.innerHTML='<p>正文再改</p>'")
        check('正文改动失效',s,'waiting',phase='check')
        s=init(status+save)
        ev('()=>{draftState.textContent="草稿保存成功";title.value="修改";title.dispatchEvent(new Event("input",{bubbles:true}))}')
        check('微任务结束前又改标题',s,'waiting',phase='check')
        s=init('<span role=status>保存成功</span>'+save)
        check('旧通用成功文案',s,'waiting',1)
        check('旧通用成功文案不可再用',s,'waiting',1,'check')
        s=init('<span id=draftState>草稿已保存</span>'+save)
        check('常驻旧文案',s,'waiting',1)
        check('不凭点击确认成功',s,'waiting',1,'check')
        ev('draftState.hidden=true')
        ev('draftState.hidden=false')
        check('旧状态隐藏后重现',s,'waiting',1,'check')
        ev('draftState.textContent="保存失败，请稍后重试"')
        check('保存失败',s,'failed',1,'check')
        s=init(status)
        ev('editor.innerHTML=\'<div role="alert">草稿保存成功</div><button>存为草稿</button>\'')
        check('正文无效提示和伪按钮',s,'waiting')
        for text in ['本地保存成功','草稿将自动保存','已保存至本地','历史草稿已保存','已提交审核','发布成功','已发布','保存至草稿箱','最近保存时间 11:20:40','上次保存成功']:
            ev('draftState.textContent='+json.dumps(text))
            check(text,s,'waiting',phase='check')
        ev('draftState.textContent="已保存于"+String((new Date().getHours()+6)%24)+":12"')
        check('过期时刻',s,'waiting',phase='check')
        s=init('<div class="word-count-holder"><div>已保存</div></div>','baijiahao')
        check('百家号已存在文案',s,'waiting')
        ev('document.querySelector(".word-count-holder div").innerText="保存中"')
        ev('document.querySelector(".word-count-holder div").innerText="已保存"')
        check('百家号保存状态刷新',s,'saved',phase='check')
        s=init('<div class="footer-draft-save"><span class="footer-tip-save">草稿将自动保存</span></div><span class="draft-tip-span"></span>','toutiao')
        ev('document.querySelector(".draft-tip-span").innerText="草稿已保存"')
        check('头条草稿提示无效',s,'waiting')
        ev('document.querySelector(".footer-tip-save").innerText="已自动保存"')
        check('头条底部自动保存',s,'saved',phase='check')
        s=init('<div class=DraftStatusTip></div>','zhihu')
        ev('document.querySelector(".DraftStatusTip").innerText="草稿已保存至草稿箱"')
        check('知乎草稿状态',s,'saved')
        s=init(status+save)
        ev('history.pushState(null,"",location.href+"&draft_id=41")')
        check('仅新增草稿 ID 不成功',s,'waiting')
        ev('draftState.textContent="草稿保存成功"')
        check('新增草稿 ID 同文档新提示',s,'saved',phase='check')
        ev('history.pushState(null,"",location.href.replace("41","42"))')
        check('换稿阻止操作',s,'manual')
        s=init(status+save)
        ev('history.pushState(null,"","/__demo?platform=toutiao")')
        check('平台切换阻止操作',s,'manual')
        s=init(status+save)
        ev('draftState.innerText="请扫码验证"')
        check('扫码验证不点击',s,'manual')
        s=init(save+status)
        ev('()=>{btnSaveDraft.onclick=()=>draftState.innerText="需要身份验证";}')
        check('保存后需验证',s,'manual',1)
        s=init('<button type="button" id="btnPublish">保存草稿</button>')
        check('排除疑似发布按钮',s,'manual')
        for html, state in [
            ('<button disabled>存为草稿</button>','waiting'),
            ('<button style="display:none">保存草稿</button>','waiting'),
            ('<button>保存并发布</button>','waiting'),
            ('<button>保存</button>','waiting'),
            ('<button>提交</button>','waiting'),
            ('<button>草稿箱</button>','waiting'),
            ('<a href="/publish">存草稿</a>','manual'),
            ('<button aria-label="发布">存为草稿</button>','manual'),
            ('<form><button>存为草稿</button></form>','manual'),
            ('<button class="ant-btn-disabled">存草稿</button>','waiting'),
            ('<button>存草稿<span hidden>并发布</span></button>','manual'),
            (save+save,'manual'),
            (save+'<div role=dialog>请确认</div>','manual'),
        ]:
            check(html,init(html),state)
        s=init('<button>存草稿</button>'+status,'baijiahao')
        check('百家号明确存草稿',s,'waiting',1)
        ev('draftState.textContent="保存草稿成功"')
        ev('draftState.remove()')
        check('捕捉已消失的新提示',s,'saved',1,'check')
        s=init('<a id=js_submit class="weui-desktop-btn" href="javascript:;">保存为草稿</a>')
        check('微信草稿按钮明确文字',s,'waiting',1)
        check('微信重用同编号发布不可点',init('<button id=js_submit>发布</button>'),'waiting')
        check('错误平台拒绝保存',init(save,expected='manual',url='http://127.0.0.1/__demo?platform=unknown'),'manual')
        assert not errors,errors
        print('PASS',len(checks),'offline Chrome draft checks,',len(expr),'preset routes')
        browser.close()
if __name__=='__main__':
    run()
