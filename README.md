# 稿流工作台

一个自托管的中文写作与多平台分发工具。写好一份原稿，按平台检查版式，推送到各自的编辑页，再由你核对、扫码和发布。适合个人在 NAS 上管理多个内容平台账号。

![稿流工作台的发布页，左侧选择分发站点，中间编辑原稿，右侧预览排版](docs/workbench.png)

*截图使用示例稿件和模拟账号。*

## 从源码首次安装

准备好 Docker 和 Docker Compose v2。在可信内网的服务器上执行以下命令，首次构建需要联网获取基础镜像、Chromium 和中文字体。

```sh
git clone https://github.com/hongjiahao371-pixel/gaoliu-workbench.git
cd gaoliu-workbench
docker compose up -d --build
docker compose exec -T gaoliu node auth-cli.js init
```

最后一条命令会在终端显示**一次性初始化码**。打开 `http://<NAS-IP>:8790`，填入该码，创建管理员账号并设置 12 至 128 个字符的独立密码。初始化码有效期为 7 天，创建成功后失效。尚未设置管理员时，再次执行 `init` 会替换旧码。升级已有实例时请跳过这一步。

工作台使用单管理员模式。你可以在「账号与设置」管理登录设备、修改密码和查看操作记录。各内容平台仍需在工作台的远程浏览器里分别登录。默认只映射 8790，远程桌面通过已登录的工作台访问。默认地址使用 HTTP，请限制在可信内网使用。远程访问请使用 VPN 或配好 HTTPS 和 WebSocket 转发的反向代理。

## 使用 GHCR 私有镜像

本仓库的 [发布工作流](.github/workflows/ghcr.yml) 在推送到 `main` 或手动运行时构建 `linux/amd64` 镜像。它先在隔离容器运行 Node 回归、首次登录、远程桌面和模拟存稿测试，再用 GitHub Actions 自带的令牌发布。工作流不会登录 NAS，也不会重启运行中的服务。

镜像地址为 `ghcr.io/hongjiahao371-pixel/gaoliu-workbench`。每次发布写入 `sha-<提交号前12位>`、应用版本号和 `latest` 三个标签。同一应用版本再次发布会更新版本标签。回退时可指定上一次成功构建的提交标签，精确的镜像摘要见各次工作流的运行摘要。

已安装 Docker Compose v2.29.7 或更新版本的 NAS 可以按以下步骤使用仓库内的两个 Compose 文件。请在项目目录操作，确保 Docker 使用的系统账号有此私有包的读取权限。首次登录可使用具有 `read:packages` 权限的令牌，在命令提示时输入，详见 [GitHub 容器仓库文档](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)。已登录的设备可跳过第一行。

```sh
docker login ghcr.io -u 你的GitHub用户名
docker compose -f docker-compose.yml -f compose.ghcr.yaml pull gaoliu
```

拉取只下载镜像。已有实例请先保存远程标签页里的修改，按下文备份数据，再切换运行版本。两个配置文件应放在原来的项目目录中，沿用原端口和 `./data`。以后执行更新也要带上两个 `-f` 参数，单独使用 `docker-compose.yml` 会走本地构建配置。

```sh
docker compose -f docker-compose.yml -f compose.ghcr.yaml up -d --no-build --pull never gaoliu
```

指定版本时，在拉取和启动前执行例如 `export GAOLIU_TAG=2.5.1`，恢复跟随最新版本时执行 `unset GAOLIU_TAG`。只有全新数据目录才需要执行上面的管理员初始化步骤。

### NAS 下载中断时离线导入

如果 NAS 直连 GHCR 多次出现 `unexpected EOF`，可在 `main` 最新一次发布成功后，从 [手动导出 NAS 离线镜像](https://github.com/hongjiahao371-pixel/gaoliu-workbench/actions/workflows/offline-image.yml) 页面选择 Run workflow。导出任务会核对已发布镜像的来源和提交，不重新构建。私有仓库中的 `gaoliu-linux-amd64` 下载包保留一天。下载并解压到 NAS 的独立目录，在该目录运行以下命令。

```sh
sha256sum -c SHA256SUMS &&
docker load -i gaoliu.tar.gz &&
test "$(docker image inspect ghcr.io/hongjiahao371-pixel/gaoliu-workbench:latest --format '{{.Id}}')" = "$(cut -d ' ' -f 1 image-id.txt)"
```

校验通过后，回到原项目目录。如需切换版本，请先保存和备份，再使用上面的两个 Compose 文件执行带 `--no-build --pull never` 的启动命令。导入只更新本机镜像，运行中的容器保持原样。镜像含有私有代码，传输完成后请妥善保管或删除离线包。

## 从原稿到平台草稿

1. 在「发布工作台」上传 DOCX、Markdown 或 TXT，也可以粘贴图文。核对标题和章节层级。首行识别不准时，可点击「首行作标题」。导入出现缺图提示时，先补齐配图。
2. 选用内置主题，或从粘贴内容中提取样式。先点「保存到稿件库」，再选目标站点进入「逐平台微调」。逐站改动只用于本次推送，修改原稿、切换主题或刷新会重置微调结果。
3. 选择「存草稿」或「仅填入」。推送前先保存各平台编辑页里的手动修改，避免被覆盖。涉及扫码、验证和发布确认的步骤在平台内完成。
4. 打开「分发台账」核对任务。实际发布后可手动标记已发。

| 台账状态 | 下一步 |
| --- | --- |
| 已存草稿 · 待我发布 | 工作台核对了编辑内容并观察到本次保存反馈。打开平台草稿，检查图片、标题、正文和封面，再手动发布。 |
| 草稿待核对 | 保存结果不确定。先看原编辑页和平台草稿箱，确认后再考虑重推，以免重复。 |
| 已填入 | 内容已填到编辑页，仍需在平台内确认保存或发布。 |

预设覆盖 17 个文章入口和 4 个动态入口，其中 13 个使用富文本、3 个使用 Markdown、5 个使用纯文本。微信公众号、知乎专栏、今日头条、百家号、什么值得买、小黑盒和一点号默认选择「存草稿」。自动发布默认关闭。

平台编辑器可能过滤颜色、间距、外链或图片。纯文本会丢失字形和配色，Markdown 也只能保留平台支持的结构。工作台的逐站预览和内容核对有助于发现差异，最终版式以平台保存后重新打开的稿件为准。

在稿流的 Docker 远程浏览器里打开小黑盒文章草稿时，如果平台已成功返回该文章、正文没有工具卡片且随后查询的卡片编号为空，浏览器会在本地使用空列表，避免空查询失败导致编辑器显示零字。此处理仅在容器自带的 Chromium 生效。正常卡片、登录、存稿和发布请求均由小黑盒处理。

今日头条、百家号和小黑盒在「存草稿」模式下会把代码块转成带行号的高清图片，保留空行和缩进。长行折行后用 ↳ 标记，长代码会分图。图片中的代码无法直接复制，工作台原稿仍保留文本。其他平台和「仅填入」模式不受影响。

今日头条只在本次空白草稿里替换平台自动选取的封面。百家号会等编辑缓存空闲后点击一次「存草稿」。小黑盒默认把指定封面放到正文首图，草稿卡片可同时展示其他配图，未设置独立封面。

小黑盒新建文章首次填写时，平台可能给同一篇文章的地址追加会话参数。稿流会继续核对存稿按钮，文章编号或已有会话发生变化时则停止操作。保存后跳回草稿箱时，稿流会在独立标签页重新打开本次文章，检查标题、正文和配图。遇到重名、页面空白或图片加载不全，请在远程浏览器的草稿箱复核，避免保存空白内容或重复推送。

## 数据、升级与恢复

- `./data/` 挂载到容器的 `/app/data`，包含稿件、素材、管理员资料、平台登录状态和可选的模型密钥。请限制访问权限，备份也要妥善保管。JSON 导出只适合迁移业务数据，无法恢复完整浏览器和管理员状态。
- 编辑时的临时副本保存在当前浏览器中。关闭标签、切换设备、清理浏览器数据或退出前，请把重要改动保存到稿件库。
- AI 排版为可选功能。使用时，相关内容会发送到你配置的模型服务。
- 升级前先保存远程浏览器里的手动改动。执行 `docker compose stop`，将整个 `data/` 目录备份到仓库外，并记录当前提交。使用源码构建的实例可执行 `git pull --ff-only` 和 `docker compose up -d --build`。重建容器会关闭远程浏览器标签页。
- 忘记管理员密码时，持有服务器终端权限的人可执行 `docker compose exec -T gaoliu node auth-cli.js reset --confirm`。**这会重置管理员并撤销所有工作台设备的登录**，同时输出新的初始化码。稿件、素材和平台浏览器配置保留。日常升级无需重置。

## 本地开发与测试

应用使用 Node.js 内置模块。建议使用 Node.js 22.14 或更高的 22.x 版本。直接运行时需安装 Chrome 或 Chromium，必要时用 `CHROME_PATH` 指定可执行文件。首次本地安装运行 `node auth-cli.js init`，然后运行 `node app.js`，访问 `http://127.0.0.1:8787`。本机模式使用本机浏览器窗口。请在独立目录里开发，避免与生产容器同时读写同一个数据目录。

仅运行语法检查和 Node 测试可执行 `./tests/run.sh --node-only`。完整回归还需 Python 3、venv 和 **Google Chrome**。

```sh
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install -r tests/requirements.txt
./tests/run.sh
```

测试使用临时数据和模拟页面，覆盖管理员登录、设备撤销、跨标签页草稿、文档标题、图文排版、复制和平台保存反馈。离线测试无法验证第三方平台当前页面的全部行为，也不会向真实账号发布文章。

如果本机已经构建了镜像，可运行 `./tests/docker-smoke.sh` 或 `./tests/docker-smoke.sh 镜像名:标签`。脚本会另起一个无网络、无宿主目录挂载的临时容器，检查首次初始化、工作台登录、远程桌面连接与撤销、模拟存稿和操作日志。退出时删除该临时容器。
