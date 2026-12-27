"""DOCX fixtures parsed by readDocx in offline Chrome. Requires python-docx, Playwright and Chrome."""
from base64 import b64decode
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from docx import Document
from docx.enum.style import WD_STYLE_TYPE
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt
from playwright.sync_api import sync_playwright


def run(page, tmp):
    samples = []

    def check(doc, title, *ordered, name='导入样本', source='', images=0, failed=0, omit_media=False):
        file = Path(tmp) / (name + '.docx')
        doc.save(file)
        if omit_media:
            with ZipFile(BytesIO(file.read_bytes())) as original, ZipFile(file, 'w') as damaged:
                for entry in original.infolist():
                    if not entry.filename.startswith('word/media/'):
                        damaged.writestr(entry, original.read(entry))
        page.locator('input[type=file]').set_input_files(file)
        result = page.evaluate("readDocx(document.querySelector('input').files[0])")
        body = result['markdown']
        assert result['title'] == title, (result, title)
        assert result['titleSource'] == source, result
        if title:
            assert title not in body, result
        assert result['totalImages'] == images and result['failedImages'] == failed, result
        pos = 0
        for piece in ordered:
            found = body.find(piece, pos)
            assert found >= 0, (result, piece)
            pos = found + len(piece)
        samples.append(result)
        return body

    d = Document()
    d.add_heading('NAS 资料整理指南', level=0)
    d.add_paragraph('实操手记', style='Subtitle')
    d.add_heading('准备工具', level=1)
    d.add_paragraph('先检查磁盘。')
    d.add_heading('容量要求', level=2)
    d.add_heading('备份资料', level=1)
    check(d, 'NAS 资料整理指南', '实操手记','## 准备工具', '先检查磁盘。', '### 容量要求',
          '## 备份资料', source='style')

    d = Document()
    d.add_paragraph('')
    d.add_heading('Docker Compose 家庭工作台', level=1)
    d.add_heading('安装环境', level=2)
    d.add_paragraph('检查工具。')
    d.add_heading('命令示例', level=3)
    d.add_paragraph('docker compose up -d')
    body = check(d, 'Docker Compose 家庭工作台', '## 安装环境', '检查工具。', '### 命令示例',
                 '```bash\ndocker compose up -d\n```', source='heading')
    assert body.startswith('## 安装环境')

    # Word 的代码样式段落保留 Tab、段首缩进、软换行和代码内部空段。
    d = Document()
    d.add_heading('节拍示例', level=0)
    style = d.styles.add_style('源代码', WD_STYLE_TYPE.PARAGRAPH)
    code = ['# 这里是注释', 'def play():', '\tif True:\n\t\tprint("第一拍")  ', '', '', '    return 1']
    for line in code:
        d.add_paragraph(line,style=style)
    d.add_paragraph('')
    d.add_heading('结束',level=1)
    d.add_paragraph('    这是普通正文。')
    body = check(d,'节拍示例','```\n'+'\n'.join(code)+'\n```\n\n## 结束\n\n这是普通正文。',source='style')
    assert page.evaluate('raw=>FMT.parseMarkdown(raw)[0].text',body)=='\n'.join(code)

    d = Document()
    d.core_properties.title = '# 这段注释不能被当成标题'
    d.add_paragraph('    # 这段注释不能被当成标题')
    d.add_paragraph('\tvalue = "ok"')
    d.add_paragraph('    print(value)')
    d.add_paragraph('    中文首段保持正文。')
    body = check(d,'','```\n    # 这段注释不能被当成标题\n\tvalue = "ok"\n    print(value)\n```','中文首段保持正文。')
    assert page.evaluate('raw=>FMT.splitArticleTitle(raw).title',body)==''

    d = Document()
    d.add_heading('围栏示例', level=0)
    d.add_paragraph('```\n# 字面标题\n```',style=d.styles.add_style('Code', WD_STYLE_TYPE.PARAGRAPH))
    body = check(d,'围栏示例','````\n```\n# 字面标题\n```\n````',source='style')
    assert page.evaluate('raw=>FMT.parseMarkdown(raw)[0].text',body)=='```\n# 字面标题\n```'

    d = Document()
    d.add_heading('素材整理', level=1)
    d.add_heading('按月份', level=2)
    d.add_heading('素材导出', level=1)
    assert check(d, '', '## 素材整理', '### 按月份', '## 素材导出').startswith('## 素材整理')

    for label in ['一、选设备', '第一章 准备工具', '01 第一步', '前言', '1. 准备环境', '1.2 配置参数', '简介', '准备工作']:
        d = Document()
        d.add_heading(label, level=1)
        d.add_paragraph('正文。')
        check(d, '', '## ' + label, '正文。')

    d = Document()
    special = d.styles.add_style('文章标题', WD_STYLE_TYPE.PARAGRAPH)
    special.element.set(qn('w:styleId'), '87')
    sec = d.styles.add_style('标题 1', WD_STYLE_TYPE.PARAGRAPH)
    sec.element.set(qn('w:styleId'), '27')
    body = d.styles.add_style('普通正文', WD_STYLE_TYPE.PARAGRAPH)
    body.element.set(qn('w:styleId'), '2')
    d.add_paragraph('我的实测报告', style=special)
    d.add_paragraph('测试方法', style=sec)
    d.add_paragraph('正文段落。',style=body)
    text=check(d, '我的实测报告','## 测试方法', '正文段落。', source='style')
    assert '# 正文段落。' not in text

    d = Document()
    inherited = d.styles.add_style('模板 A', WD_STYLE_TYPE.PARAGRAPH)
    inherited.base_style = d.styles['Title']
    d.add_paragraph('继承文章大标题',style=inherited)
    d.add_paragraph('开头内容。')
    check(d, '继承文章大标题', '开头内容。', source='style')

    d = Document()
    d.add_paragraph('这是开头，不是标题。')
    d.add_heading('文章的第一节', level=1)
    d.add_paragraph('结尾。')
    check(d, '', '这是开头，不是标题。', '## 文章的第一节', '结尾。')

    d = Document()
    d.add_heading('文章第二级标题',level=2)
    d.add_paragraph('文章的内容。')
    check(d, '', '## 文章第二级标题', '文章的内容。')

    d = Document()
    p = d.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.add_run('萌猫').font.size=Pt(22)
    p.add_run('饮水实测').font.size=Pt(22)
    d.add_heading('记录方法',level=1)
    d.add_paragraph('正文段落。')
    check(d,'萌猫饮水实测','## 记录方法','正文段落。',source='visual')

    d = Document()
    for label in ('硬件准备', '安装过程'):
        p = d.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.add_run(label).font.size=Pt(20)
        d.add_paragraph('正文段落。')
    check(d,'','## 硬件准备','正文段落。','## 安装过程','正文段落。')

    d = Document()
    d.add_paragraph('普通文字样式的标题')
    d.add_paragraph('第一段。')
    check(d,'普通文字样式的标题','第一段。',name='普通文字样式的标题',source='match')
    d.core_properties.title='普通文字样式的标题'
    check(d,'普通文字样式的标题','第一段。',source='match')

    d = Document()
    d.core_properties.title='未更新的旧模板标题'
    d.add_paragraph('并非旧标题的另一个段落。')
    check(d,'','并非旧标题的另一个段落。')

    d = Document()
    t=d.add_table(rows=1,cols=2)
    t.cell(0,0).paragraphs[0].style='Title'
    t.cell(0,0).paragraphs[0].add_run('表头 A')
    t.cell(0,1).text='表头 B'
    d.add_heading('数据解读',level=1)
    check(d,'','| 表头 A | 表头 B |', '## 数据解读')

    d = Document()
    picture=b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
    d.add_picture(BytesIO(picture))
    p=d.add_heading('保留标题行里的图片',level=0)
    p.add_run().add_picture(BytesIO(picture))
    d.add_paragraph('图文顺序。')
    check(d,'保留标题行里的图片','![图片1](/api/media/mock.png)','![图片2](/api/media/mock.png)','图文顺序。',source='style',images=2)

    # Word 可在同段或同一单元格内多次引用同一 rId。只上传一次，按实际出现次数排版。
    d = Document()
    p = d.add_paragraph('段落配图。')
    cell = d.add_table(rows=1, cols=1).cell(0, 0).paragraphs[0]
    cell.add_run('表格配图。')
    for para in (p, cell):
        for _ in range(2):
            para.add_run().add_picture(BytesIO(picture))
    refs = d.element.xpath('.//a:blip')
    assert len({el.get(qn('r:embed')) for el in refs}) == 1
    refs[0].set(qn('r:link'), refs[0].get(qn('r:embed')))
    slots = [f'![图片{i}](/api/media/mock.png)' for i in range(1, 5)]
    check(d, '', '段落配图。', *slots[:2], '表格配图。', *slots[2:], images=4)
    assert len(samples[-1]['images']) == 1

    d = Document()
    p = d.add_paragraph('保留正文。')
    for _ in range(2):
        p.add_run().add_picture(BytesIO(picture))
    d.element.xpath('.//a:blip')[0].set(qn('r:embed'), 'rIdMissing')
    check(d, '', '保留正文。', slots[0], images=1, failed=1)
    check(d, '', '保留正文。', failed=2, omit_media=True)

    # 普通段落即使以工具名开头也不应被并入粘贴的终端命令。
    d = Document()
    d.add_heading('家庭服务器指南',level=0)
    prose = ['Docker 是一种容器技术，适合在 NAS 上运行。', 'Python 是我最常用的工具。',
             'docker 是一个工具', 'Python 3.12 支持这些功能。']
    for line in prose:
        d.add_paragraph(line)
    commands = ['docker compose up -d','git status','python3 脚本.py','echo 你好']
    for command in commands:
        d.add_paragraph(command)
    d.add_paragraph('Git 管理这个项目的代码。')
    body = check(d,'家庭服务器指南',*prose,'```bash\n'+'\n'.join(commands)+'\n```','Git 管理这个项目的代码。',source='style')
    assert body.startswith(prose[0]) and body.count('```')==2, body
    assert page.evaluate('raw=>FMT.parseMarkdown(raw).map(b=>b.type)',body)==['p']*len(prose)+['code','p']

    # Word 内置列表和继承样式共用同一编号。段落显式 numId=0 关闭继承。
    d=Document()
    custom=d.styles.add_style('安装流程', WD_STYLE_TYPE.PARAGRAPH)
    custom.base_style=d.styles['List Number']
    d.add_paragraph('安装应用',style='List Number')
    d.add_paragraph('上传文件',style=custom).runs[0].bold=True
    d.add_picture(BytesIO(picture))
    d.add_paragraph('检查任务',style='List Number')
    pp=d.add_paragraph('这是说明。',style=custom)._p.get_or_add_pPr()
    pp.get_or_add_numPr().get_or_add_numId().val=0
    d.add_paragraph('其他选项',style='List Bullet')
    body=check(d,'','1. 安装应用','2. **上传文件**',slots[0],'3. 检查任务','\n\n这是说明。','- 其他选项',images=1)
    assert '<ol start="3"' in page.evaluate('raw=>FMT.renderHtml(FMT.parseMarkdown(raw))',body)

    d=Document()
    numbering=d.part.numbering_part.element
    def_id=d.styles['List Number'].element.pPr.numPr.numId.val
    abstract=numbering.num_having_numId(def_id).abstractNumId.val
    custom_num=numbering.add_num(abstract)
    custom_num.add_lvlOverride(ilvl=0).add_startOverride(4)
    for label in ['第四步','第五步']:
        pp=d.add_paragraph(label,style='List Number')._p.get_or_add_pPr()
        pp.get_or_add_numPr().get_or_add_numId().val=custom_num.numId
    check(d,'','4. 第四步','5. 第五步')

    # 同一个 run、不同 run 和多列表格单元格中的图片位置不变。重复图片仅上传一次。
    d=Document()
    p=d.add_paragraph()
    r=p.add_run('先点')
    r.add_picture(BytesIO(picture))
    r.add_text('，再点')
    p.add_run().add_picture(BytesIO(picture))
    p.add_run('确认导入').bold=True
    p.add_run('。')
    t=d.add_table(rows=2,cols=2)
    t.cell(0,0).text='操作'
    t.cell(0,1).text='说明'
    cell=t.cell(1,0).paragraphs[0]
    cell.add_run('点击')
    cell.add_run().add_picture(BytesIO(picture))
    cell.add_run('完成')
    t.cell(1,1).text='成功'
    body=check(d,'','先点'+slots[0]+'，再点'+slots[1]+'**确认导入**。',
               '| 点击'+slots[2]+'完成 | 成功 |',images=3)
    assert len(samples[-1]['images'])==1
    output=page.evaluate('raw=>FMT.renderHtml(FMT.parseMarkdown(raw))',body)
    assert output.count('<img ')==3 and '先点<img ' in output and '>，再点<img ' in output and '>点击<img ' in output
    assert '\x00' not in body
    check(d,'','先点，再点**确认导入**。','| 点击完成 | 成功 |',failed=3,omit_media=True)

    d = Document()
    for text in ('分区方案', '测试结果'):
        pp=d.add_paragraph(text)._p.get_or_add_pPr()
        outline=OxmlElement('w:outlineLvl')
        outline.set(qn('w:val'),'0')
        pp.append(outline)
        d.add_paragraph('说明。')
    check(d,'','## 分区方案','说明。','## 测试结果','说明。')

    d=Document()
    d.add_heading('只有标题的稿件',level=0)
    assert check(d,'只有标题的稿件',source='style')==''

    d = Document()
    d.add_heading('2.5万元如何搭建家庭实验室？', level=1)
    d.add_paragraph('我的配置。')
    check(d, '2.5万元如何搭建家庭实验室？', '我的配置。', source='heading')

    d = Document()
    d.add_heading('分两行的标题\n保留上下两行', level=0)
    d.add_paragraph('正文内容。')
    check(d, '分两行的标题 保留上下两行', '正文内容。', source='style')

    d = Document()
    d.add_heading('误用标题的全文\n正文第一行。\n正文第二行。', level=0)
    check(d, '', '误用标题的全文', '正文第一行。', '正文第二行。')

    d = Document()
    pp = d.add_heading('自动编号章节', level=1)._p.get_or_add_pPr()
    num = OxmlElement('w:numPr')
    value = OxmlElement('w:numId')
    value.set(qn('w:val'), '1')
    num.append(value)
    pp.append(num)
    d.add_paragraph('正文内容。')
    check(d, '', '## 自动编号章节', '正文内容。')

    d = Document()
    d.add_heading('这是稿件主标题', level=1)
    d.add_heading('正文小节', level=1)
    d.add_paragraph('段落内容。')
    check(d, '这是稿件主标题', '## 正文小节', '段落内容。', name='这是稿件主标题', source='match')
    print('DOCX title tests passed:',len(samples))


if __name__=='__main__':
    src=Path(__file__).resolve().parents[1]
    html=(src/'index.html').read_text()
    parser=html[html.index('function bytesToDataUrl('):html.index('var mediaDataUrlCache=')]
    with sync_playwright() as pw, TemporaryDirectory() as tmp:
        browser=pw.chromium.launch(channel='chrome',headless=True)
        page=browser.new_page()
        def offline(route):
            if route.request.url=='http://localhost/':
                return route.fulfill(content_type='text/html',body='<input type="file">')
            if route.request.url=='http://localhost/api/media/upload-raw':
                assert route.request.post_data_buffer.startswith(b'\x89PNG')
                return route.fulfill(json={'ok':True,'media':{'url':'/api/media/mock.png','name':'mock.png'}})
            return route.abort()
        page.route('**/*',offline)
        page.goto('http://localhost/')
        page.add_script_tag(path=str(src/'formatter.js'))
        page.evaluate('window.FMT = window.GLFormatter')
        page.add_script_tag(content=parser)
        run(page,tmp)
        browser.close()
