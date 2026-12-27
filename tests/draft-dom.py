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
  for(const phase of ['save','probe','check','dispose']) result[key][phase]=draftExpr(key,phase,{id});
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
        check('百家号本地自动保存不等于入箱',s,'waiting',phase='check')
        s=init('<div class="word-count-holder"><div>保存中</div></div><button>存草稿</button>','baijiahao')
        busy=ev(s['save'])
        assert busy.get('awaitingIdle') and not busy['clicked'] and ev('count')==0
        check('缓存忙时只等待',s,'waiting',phase='check')
        ev('document.querySelector(".word-count-holder div").innerText="已保存"')
        check('缓存空闲后只读检查不得点按钮',s,'waiting',phase='check')
        check('缓存空闲后明确存入草稿箱',s,'waiting',1)
        ev('document.querySelector(".word-count-holder div").innerText="保存中"')
        assert not ev(s['check']).get('awaitingIdle')
        check('点过存草稿不重复触发',s,'waiting',1)
        ev('document.querySelector(".word-count-holder div").innerText="已保存"')
        check('点击后百家号页脚缓存仍不是入箱回执',s,'waiting',1,'check')
        ev('document.querySelector(".word-count-holder div").innerText="草稿保存成功"')
        check('百家号页脚即使与入箱回执同文也不可确认',s,'waiting',1,'check')
        for text in ['已保存','保存成功','已自动保存','草稿已保存','草稿已自动保存','已保存至本地']:
            ev('document.body.insertAdjacentHTML("beforeend","<span role=status>"+'+json.dumps(text)+'+"</span>")')
            check('百家号通用提示不可确认 '+text,s,'waiting',1,'check')
        for text in ['已存入草稿箱','已保存至草稿箱','保存草稿成功','存草稿成功','草稿保存成功']:
            s=init('<button>存草稿</button>'+status,'baijiahao')
            check('百家号须有明确存稿动作',s,'waiting',1)
            ev('draftState.textContent='+json.dumps(text))
            check('百家号明确入箱回执 '+text,s,'saved',1,'check')
        s=init('<div class="foot-main"><span class="status">草稿将自动保存</span></div>','smzdm')
        check('值得买将自动保存不能确认',s,'waiting')
        ev('document.querySelector(".foot-main .status").innerText="草稿已保存"+String.fromCharCode(10)+new Date().toTimeString().slice(0,5)')
        check('值得买底部时刻回执',s,'saved',phase='check')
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
        for key in ['baijiahao','toutiao','yidian','xiaoheihe','wechat']:
            s=init(status,key)
            assert ev(s['save']).get('awaitingControl')
            assert ev(s['probe']).get('awaitingControl')
            if key=='baijiahao':
                ev('draftState.textContent="保存中"')
                assert ev(s['probe']).get('awaitingIdle') and ev('count')==0
                ev('draftState.textContent="已保存"')
            ev("""()=>{
                const el = document.createElement('button');
                el.textContent = '存草稿';
                el.addEventListener('click',()=>window.count++);
                document.body.append(el);
            }""")
            assert ev(s['probe']).get('controlReady') and ev('count')==0
            check('延迟渲染后触发首次保存 '+key,s,'waiting',1)
            check('回执未到不能补点 '+key,s,'waiting',1,'check')
            ev('draftState.innerText="草稿保存成功"')
            check('延迟渲染后确认回执 '+key,s,'saved',1,'check')
        s=init('<a id=js_submit class="weui-desktop-btn" href="javascript:;">保存为草稿</a>')
        check('微信草稿按钮明确文字',s,'waiting',1)
        check('微信重用同编号发布不可点',init('<button id=js_submit>发布</button>'),'waiting')
        # 公众号图文工具栏的 span 和 button 是同一个操作，测试只点击内层一次。
        wx_button='<button type="button">保存为草稿</button>'
        wx_wrap='<div class="tool_bar"><span id="js_submit" class="btn btn_input btn_primary r">'+wx_button+'</span></div>'
        s=init(wx_wrap+status)
        check('公众号工具栏内层保存按钮',s,'waiting',1)
        check('公众号不重复点击',s,'waiting',1,'check')
        ev('draftState.textContent="草稿保存成功"')
        check('公众号等待明确保存回执',s,'saved',1,'check')
        for unsafe in [
            wx_wrap.replace('type="button"','type="submit"'),
            wx_wrap.replace('type="button"','aria-label="发布" type="button"'),
            wx_wrap.replace('type="button"','formaction="/publish" type="button"'),
            wx_wrap.replace('btn_input','btn_input publish'),
            wx_wrap.replace('btn_input','btn_input" data-action="send'),
            wx_wrap.replace('tool_bar','other'),
            wx_wrap.replace(wx_button,wx_button+'<a hidden href="/publish">发表</a>'),
            wx_wrap.replace(wx_button,wx_button+'<button hidden>保存为草稿</button>'),
            wx_wrap.replace('保存为草稿','保存为草稿<span hidden>并发布</span>'),
            '<form>'+wx_wrap+'</form>',wx_wrap+wx_wrap,wx_wrap+save,
        ]:
            check('微信可疑组合控件 '+unsafe,init(unsafe),'manual')
        for disabled in ['disabled','aria-disabled="true"','style="pointer-events:none"']:
            s=init(wx_wrap.replace('<button ','<button '+disabled+' '))
            check('微信内层不可用 '+disabled,s,'waiting')
            ev('document.querySelector("#js_submit button").removeAttribute('+json.dumps(disabled.split('=')[0])+')')
            assert ev(s['probe']).get('controlReady') and ev('count')==0
            check('微信内层可用后只点一次 '+disabled,s,'waiting',1)
        # 路由已由本地模拟 HTML 接管，不向微信发出请求。
        s=init(wx_wrap+status,url='https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit_v2&action=edit&isNew=1')
        check('微信图文新建页允许唯一草稿动作',s,'waiting',1)
        label='<span class="send_wording">保存为草稿</span>'
        actual=wx_wrap.replace('保存为草稿', label)
        check('公众号按钮内的纯展示文字',init(actual,url='https://mp.weixin.qq.com/cgi-bin/appmsg?action=edit'),'waiting',1)
        for unsafe in [
            label.replace('class=', 'onclick="void(0)" class='),
            label.replace('class=', 'role="button" class='),
            label.replace('send_wording','publish'),
            label.replace('send_wording','send_wording publish'),
            label.replace('send_wording','send_button'),
            label.replace('send_wording','weui-desktop-btn'),
            label.replace('class=', 'data-action="send" class='),
            label.replace('保存为草稿','<span>保存为草稿</span>'),
            label+'<i hidden></i>',
            '<a href="/send">保存为草稿</a>'
        ]:
            check('微信按钮不允许多层或可执行子节点',init(actual.replace(label,unsafe),url='https://mp.weixin.qq.com/cgi-bin/appmsg?action=edit'),'manual')
        wx_new='https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit_v2&action=edit&isNew=1&type=77&createType=0&token=123&lang=zh_CN'
        wx_saved='https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit&action=edit&reprint_confirm=1&timestamp=123456&type=77&appmsgid=789&token=123&lang=zh_CN'
        receipt='<div class="page_tips success">已保存</div>'
        def change_url(new_url):
            ev('history.replaceState(null,"",'+json.dumps(new_url)+')')
        def show_receipt():
            ev('document.body.insertAdjacentHTML("beforeend",'+json.dumps(receipt)+')')
        s=init(actual,url=wx_new)
        check('微信真实新建路径',s,'waiting',1)
        change_url(wx_saved)
        check('微信仅分配编号没有回执仍等待',s,'waiting',1,'check')
        assert ev(s['check']).get('wechatCreated') is True
        show_receipt()
        check('微信新编号及回执同时核对',s,'saved',1,'check')
        change_url(wx_saved.replace('789','987'))
        check('微信切到另一篇必须停止',s,'manual',1,'check')
        s=init(actual+receipt,url=wx_new)
        check('微信忽略旧回执',s,'waiting',1)
        change_url(wx_saved)
        check('微信旧回执加新编号仍不能确认',s,'waiting',1,'check')
        s=init(actual,url=wx_new)
        check('微信回执先到',s,'waiting',1)
        show_receipt()
        ev('document.querySelector(".page_tips").remove()')
        change_url(wx_saved)
        check('微信回执先到且已消失',s,'saved',1,'check')
        for target in [wx_saved.replace('token=123','token=222'),wx_saved.replace('789','x'),
                       wx_saved.replace('action=edit','action=publish'),wx_saved+'&token=444',
                       wx_saved+'&fakeid=1',wx_saved.replace('type=77','type=10')]:
            s=init(actual,url=wx_new)
            check('微信保存前置',s,'waiting',1)
            change_url(target)
            show_receipt()
            check('微信不接受异常的地址或会话',s,'manual',1,'check')
        s=init(actual,url=wx_saved)
        check('已有微信稿件保存',s,'waiting',1)
        change_url(wx_saved.replace('789','234'))
        show_receipt()
        check('微信已知稿件不可换编号',s,'manual',1,'check')
        check('微信主页不得匹配同名组合控件',init(wx_wrap,url='https://mp.weixin.qq.com/cgi-bin/home'),'manual')
        xurl='https://creator.xiaoheihe.cn/creator/editor/draft/article/12345?draft_session_id=test'
        xsave='<div class="cpt-editor__publish"><button class="editor-publish__save-draft"><svg viewBox="0 0 15 16"><path fill-rule="evenodd"></path></svg> 保存草稿</button><button class="editor-publish__btn main-btn">发布</button></div>'
        s=init(xsave+status,'xiaoheihe',url=xurl)
        check('小黑盒独立保存按钮',s,'waiting',1)
        check('小黑盒只点一次',s,'waiting',1)
        ev('draftState.innerText="草稿保存成功"')
        check('小黑盒成功回执',s,'saved',1,'check')
        # 从空白文章开始，首次输入后站点才补上会话。新增参数本身不是保存回执。
        bare = 'https://creator.xiaoheihe.cn/creator/editor/draft/article/abc-123_def'
        assigned = bare+'?draft_session_id=8ec71a26-6afe-4e40-922b-4546eeaca071'
        s=init(xsave+status,'xiaoheihe',url=bare)
        change_url(assigned)
        check('同一小黑盒新稿补会话后继续点存草稿',s,'waiting',1)
        check('会话变化本身不意味着已保存',s,'waiting',1,'check')
        check('再次核对不重复存小黑盒草稿',s,'waiting',1)
        change_url(assigned+'x')
        check('保存后不能换会话',s,'manual',1,'check')
        for bad in [assigned.replace('abc-123_def','another'),assigned.replace('/draft/','/edit/'),
                    bare+'?draft_session_id=',bare+'?draft_session_id=a%2Fb',bare+'?id=123',
                    assigned+'&draft_session_id=test',assigned+'&source=other',assigned+'#other']:
            s=init(xsave+status,'xiaoheihe',url=bare)
            change_url(bad)
            check('小黑盒异常跳转不点存稿 '+bad,s,'manual')
        s=init(xsave+status,'xiaoheihe',url=assigned)
        change_url(assigned+'x')
        check('写入前已有的会话不可替换',s,'manual')
        s=init(xsave.replace('save-draft','save-draft publish'),'xiaoheihe',url=bare)
        change_url(assigned)
        check('新增会话不能放宽控件检查',s,'manual')
        def waiting():
            s=init(xsave.replace('<button class=', '<button disabled class=',1)+status,'xiaoheihe',url=bare)
            result=ev(s['save'])
            assert result.get('awaitingControl') and result['clicked'] is False
            check('按钮仍然禁用时只能观察',s,'waiting',phase='probe')
            change_url(assigned)
            ev('document.querySelector(".editor-publish__save-draft").disabled=false')
            return s
        s=waiting()
        assert ev(s['probe']).get('controlReady') and ev('count')==0
        check('小黑盒按钮准备好后只读核对不能点击',s,'waiting',phase='check')
        check('小黑盒按钮恢复后点击一次',s,'waiting',1)
        check('小黑盒等待结束后不得再点',s,'waiting',1)
        for mutate in [
            'history.replaceState(null,"",location.pathname+"?draft_session_id=other")',
            'document.body.insertAdjacentHTML("beforeend","<button>保存草稿</button>")',
            'document.body.insertAdjacentHTML("beforeend","<div role=dialog>确认</div>")',
            'const el=document.querySelector(".editor-publish__save-draft");el.replaceWith(el.cloneNode(true))',
            'editor.innerText="另外一篇"',
            'document.querySelector(".editor-publish__save-draft").classList.add("publish")',
            'window[Symbol.for("gaoliu.draft.feedback")].controlWait.until=Date.now()-1',
        ]:
            s=waiting()
            assert ev(s['probe']).get('controlReady')
            ev('()=>{'+mutate+'}')
            check('复读后状态变化不补点 '+mutate,s,'manual')
        s=waiting()
        ev('document.querySelector(".editor-publish__save-draft").click()')
        check('用户已自行保存不补点',s,'manual',1,'probe')
        s=waiting()
        ev('draftState.innerText="正在保存"')
        ev('draftState.innerText=""')
        assert not ev(s['probe']).get('controlReady')
        check('等待期间已开始自动保存不补点',s,'waiting')
        ev('draftState.innerText="草稿已保存"')
        check('自动存稿回执照常确认',s,'saved',phase='check')
        for key in ['zhihu','smzdm']:
            s=init(status,key,url='http://127.0.0.1/__demo?platform='+key)
            assert not ev(s['save']).get('awaitingControl')
            check('仅自动存稿平台不尝试补点 '+key,s,'waiting',phase='check')
        for i,unsafe in enumerate([xsave.replace('<button class=', '<button data-action="publish" class=',1),
            xsave.replace('<path ','<path onclick="published++" '), '<form>'+xsave+'</form>',
            xsave.replace('cpt-editor__publish','other'), xsave.replace('save-draft','save-draft publish')]):
            check('小黑盒控件变形 '+str(i),init(unsafe,'xiaoheihe',url=xurl),'manual')
        check('小黑盒非文章页',init(xsave,'xiaoheihe',url='https://creator.xiaoheihe.cn/creator'),'manual')
        check('错误平台拒绝保存',init(save,expected='manual',url='http://127.0.0.1/__demo?platform=unknown'),'manual')
        assert not errors,errors
        print('PASS',len(checks),'offline Chrome draft checks,',len(expr),'preset routes')
        browser.close()
if __name__=='__main__':
    run()
