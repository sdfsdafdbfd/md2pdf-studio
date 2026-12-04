# MD2PDF Studio

批量把 Markdown 转成排版好的 PDF 的桌面工具（Electron）。左侧选文件、右侧调排版，中间实时预览，一键批量导出。

![界面](docs/screenshot.png)

## 下载

不想自己构建的话，直接下打包好的 AppImage（Linux x86_64，内置 Electron、pandoc 3.14、tectonic 0.15.0 与 TeX 热缓存，开箱即用）：

**[MD2PDF-Studio-1.0.0-x86_64.AppImage](https://github.com/sdfsdafdbfd/md2pdf-studio/releases/latest)** · 269MB · [全部版本](https://github.com/sdfsdafdbfd/md2pdf-studio/releases)

```bash
chmod +x MD2PDF-Studio-1.0.0-x86_64.AppImage
./MD2PDF-Studio-1.0.0-x86_64.AppImage                              # 有 FUSE2
./MD2PDF-Studio-1.0.0-x86_64.AppImage --appimage-extract-and-run    # 无 FUSE2
```

## 功能

- **拖拽 / 文件夹递归批量**：整个目录拖进来，按目录结构输出；同名自动去重
- **4 套排版模板**：正文（衬线、首行缩进、两端对齐）、报告（无衬线、紧凑）、论文（章起新页）、公众号（宽松、强调字色）
- **封面 + 自动目录 + 页脚页码**：目录页码是**真实页码**（渲染后抽取正文每页文字定位标题），不是估计值
- **代码高亮 / 表格 / 图片 / 任务列表 / 脚注 / GFM**：markdown-it + highlight.js，相对路径图片自动转 `file://`
- **数学公式 + Mermaid 图**：MathJax 4（行内 `$…$`、块级 `$$…$$` 或 ```math 围栏）+ mermaid 12
- **实时预览 + 单文件重转**：选中即可在中间看到封面/目录/正文合一的效果
- **指定导出目录**：底部常驻「导出：xxx」可直接改、手填或粘贴路径（支持 `~`），记住最近 6 个目录；可开启「每次转换前询问目录」，转换前弹窗确认
- **并行转换 / 进度 / 失败重试 / 日志**：并发 1–4 可调，失败条目可单独重转，日志可导出

## 快速开始

```bash
cd md2pdf-studio
npm install            # 装依赖（Electron 走 npmmirror 时见下方环境坑）
npm run prepare-assets # 可选：启动时也会自动补齐（把 mermaid / MathJax / highlight.js 复制到 assets/vendor）
npm start              # 或 ./bin/md2pdf-studio.sh（会自动判断是否需要 --no-sandbox）
```

`bin/md2pdf-studio.sh` 是推荐入口：它会检测 `chrome-sandbox` 是否有 setuid，没有就补 `--no-sandbox`；在 Wayland 会话下补 `--ozone-platform=x11`。

## 直接运行打包好的 AppImage

```bash
chmod +x dist/MD2PDF-Studio-1.0.0-x86_64.AppImage
./dist/MD2PDF-Studio-1.0.0-x86_64.AppImage          # 系统有 FUSE2
./dist/MD2PDF-Studio-1.0.0-x86_64.AppImage --appimage-extract-and-run   # 没有 FUSE2 时
```

AppImage（约 269MB）已经把 **pandoc 3.14 + tectonic 0.15.0 + 一份 23MB 的 TeX 热缓存** 打进 `resources/`：首次用 LaTeX 引擎时把缓存复制到 `userData/tectonic-cache`，因此**离线也能出第一份 PDF**；之后只有新宏包才会联网。

装成桌面图标：

```bash
mkdir -p ~/.local/share/applications
sed "s#%h#$HOME#" md2pdf-studio.desktop > ~/.local/share/applications/md2pdf-studio.desktop
```

## 使用

0. 首次启动会自动把 mermaid / MathJax / highlight.js 复制到 `assets/vendor`（依赖更新后也会补），所以 `npm install && npm start` 就够

1. 拖入 `.md / .markdown / .mdown / .mdx`，或点「+ 文件」「+ 文件夹」
2. 勾选要转的条目，右侧选模板与各项开关
3. 中间「预览」确认效果，「日志」看明细
4. 输出目录默认是所选根目录下的 `pdf/`，可改；点「开始转换」

## Front matter

支持 YAML 头，逐条覆盖界面设置：

```yaml
---
title: 文档标题
subtitle: 副标题
author: 作者
date: 2026-12-02
theme: zhengwen        # zhengwen | baogao | lunwen | gzh
pageSize: A4           # A4 | A5 | A3 | B5 | Letter
fontSize: 11
lineHeight: 1.8
margin: 20
toc: true
tocDepth: 3
cover: true
numberedHeadings: false
---
```

## 两种引擎

| 引擎 | 说明 |
| --- | --- |
| Chromium（默认） | 界面里调的模板/CSS 全部生效，速度最快，支持 Mermaid 与 MathJax |
| LaTeX（pandoc + tectonic） | 打包版内置 pandoc 3.14 / tectonic 0.15.0 与热缓存；排版更"学术"，不认模板 CSS，Mermaid 只当代码块；失败会自动回退 Chromium 并在日志里给出原因 |

LaTeX 二进制查找顺序：**设置里手填的路径 > `userData/bin` 便携版 > 系统 `PATH`**。右侧「引擎 → 自定义引擎路径」可以直接填 `pandoc` / `tectonic` 的绝对路径，把网络问题绕开。
「安装 LaTeX 引擎」走 GitHub releases，**支持断点续传**（每 3 次尝试、失败后自动改用最新 release 资产）。GitHub 资产直链在部分网络只有十几 KB/s，这种情况建议手动下载后填路径。

引擎选「自动」时：LaTeX 可用则优先 LaTeX 的语义（仍以 Chromium 模板为准），不可用直接用 Chromium；显式选 LaTeX 而它失败时会自动回退并记 warning。

LaTeX 路径实测（打包版）：样例文档 3 页、`Producer: xdvipdfmx`、`Creator: LaTeX via pandoc`；热缓存命中约 2s，冷缓存首次编译约 20s。中文用 `CJKmainfont=Noto Serif CJK SC`，封面/标题/作者/日期取自 front matter，目录页码由 LaTeX 自己生成（不经过文字匹配）。

## 目录结构

```
electron/
  main.js            主进程：窗口、菜单、扫描文件、IPC、任务调度
  preload.js         contextBridge 暴露 window.md2pdf
  settings.js        设置读写（userData/settings.json）
  jobs.js            批量队列：并发、进度、重试、取消
  engine/
    index.js         引擎选择（auto / chromium / latex）
    chromium.js      隐藏窗口渲染 + printToPDF + 合并
    markdown.js      markdown-it 渲染、封面/目录/正文拼装、渲染完成脚本
    themes.js        4 套模板 CSS、纸张尺寸
    toc.js           标题抽取定位（子进程跑 pdfjs）与目录回填
    pdf.js           pdf-lib 合并、页数、元数据
    latex.js         便携 pandoc/tectonic 安装与调用
renderer/            界面（纯 HTML/CSS/JS，无打包器）
scripts/
  prepare-assets.js  复制 vendor 资源
  selfcheck.js       无窗口端到端自检
  extract-pages.js   pdfjs 子进程入口
assets/vendor/       mermaid.min.js / tex-svg.js / hljs-*.css
vendor-bin/          随 AppImage 分发的 pandoc / tectonic / tectonic-cache（不进 git）
build/icon.png       打包图标
electron-builder.yml 打包配置（AppImage，extraResources 带二进制与缓存）
dist/                构建产物（MD2PDF-Studio-<version>-x86_64.AppImage）
```

## 已验证的行为（本机实测）

- 自检 23/23；一次完整转换（封面 + 目录 + 2 页正文）约 1.6s
- 4 套模板都出图验收：正文（衬线/首行缩进/绿色分隔线）、报告（无衬线/左侧竖线）、论文（标题居中/章起新页）、公众号（红色编号块/强调色）
- 界面端到端：拖入目录 → 列表带勾选 → 预览封面+目录 → 转换 2 个文件 2.0s → 输出 `pdf/sample.pdf` 与 `pdf/sub/second.pdf`
- 队列语义：批量转换、单文件重转（强制覆盖）、`覆盖已有 PDF` 关闭时跳过、中途取消（`cancelled:true`）
- 下载器：本地 HTTP Range 服务上验证全量下载、从 2MB 处续传、重复下载幂等
- 设置持久化：`userData/settings.json` 20 个键，重启后回填
- LaTeX 引擎：`latex.convert` 直调出 2 页（20.5s，`Producer: xdvipdfmx`）；打包后 AppImage 内用 LaTeX 转出 3 页（63KB），中文、目录真页码、表格、行内/块级公式、脚注都正常
- AppImage 冒烟：`--appimage-extract-and-run` 启动 → 右上角显示「Chromium + LaTeX 就绪」→ 导入目录 → 转换成功 → 输出 PDF

## 打包

```bash
# 1) 准备随包分发的二进制（只需一次）
#    pandoc-3.14/bin/pandoc、tectonic、tectonic-cache/ 放进 vendor-bin/
# 2) 构建
APPIMAGE_TOOLS_PATH=$PWD/.tmp/appimage-tools \
ELECTRON_BUILDER_CACHE=$PWD/.tmp/eb-cache \
ELECTRON_CACHE=$PWD/.electron-cache \
npx --no-install electron-builder --linux AppImage --publish never
```

构建期的三个坑（都写进了 `electron-builder.yml` / 上面的环境变量）：

- electron-builder 默认把 Electron 与 appimage 工具下载到 `~/.cache`，沙箱里只读会报 `EROFS`；用 `ELECTRON_CACHE` / `ELECTRON_BUILDER_CACHE` 指到项目内，并用 `electronDist: node_modules/electron/dist` 直接复用本地 Electron
- appimage 工具集（`appimage-12.0.1.7z`）预下载解压后设 `APPIMAGE_TOOLS_PATH`，避免每次联网
- 二进制与缓存走 `extraResources`：`resources/bin/{pandoc,tectonic}`、`resources/tectonic-cache`、`resources/scripts/extract-pages.js`

## 自检

```bash
npm run selfcheck:linux   # 或 npm run selfcheck
```

覆盖：资源齐备、标题抽取、封面/目录/正文拼装、表格/代码/公式/Mermaid/图片、正文 PDF、目录页码定位与回填、完整转换合并、第二模板、LaTeX 探测与引擎回退。正常输出 `结果：23 / 23 通过`。

## 本机环境坑（都已在代码里绕开）

- **printToPDF 的 `pageSize` 单位是英寸**。Electron 45 的 `Size` 是 `{width,height}`（英寸），传微米会得到 `CompositePages: Page reading failed` + `Printing failed`。
- **打印完不能销毁窗口**。本环境里 `printToPDF` 之后 `win.destroy()`/`close()` 会让主进程静默退出（无异常、退出码 0）。所以打印窗口进池复用，`chromium.disposeWindows()` 只在退出前调用。
- **隐藏窗口不产生合成帧**。`show:false` 的窗口里 `requestAnimationFrame` 只触发一次，mermaid 会永久挂起。打印窗口改成 `setOpacity(0)` + 屏幕外坐标 + `showInactive()`：看不见、不抢焦点，但页面正常绘制。
- **MathJax 4 的 `tex2svgPromise` 会永久 pending**，改用同步 `tex2svg()`（实测 16ms）。
- **pdfjs 抽取的汉字可能是康熙部首**（「一」→ U+2F00），`norm()` 先做 NFKC 归一化，否则目录页码会整段失配。
- **pdfjs 在打印过的主进程里会崩**，抽取改到 `ELECTRON_RUN_AS_NODE` 子进程（`scripts/extract-pages.js`）。
- **pandoc 传 `lang=zh-CN` 会失败**：会加载 babel-chinese，触发 tectonic `failed to create linebreak iterator, status=2`。中文靠 `CJKmainfont`，不要传 `lang`。
- **tectonic 需要可写的缓存目录**：沙箱里 home 只读会报 `Read-only file system (os error 30)`，代码统一设 `TECTONIC_CACHE_DIR=userData/tectonic-cache`；命令行调试时记得同时改 `XDG_CACHE_HOME` / `XDG_CONFIG_HOME`。

## 开发钩子

- `MD2PDF_DATA_DIR`：覆盖 `userData` 目录（沙箱里跑测试用）
- `MD2PDF_HIDDEN=1`：不显示窗口
- `MD2PDF_SHOT=<png>`：渲染完成后截图并退出（+ `MD2PDF_SHOT_DELAY` 毫秒）
- `MD2PDF_UI_DEMO=<dir>`：自动导入该目录 + 选中首个文件
- `MD2PDF_UI_DEMO_START=1`：导入后自动点一次「开始转换」
- `MD2PDF_UI_DEMO_WAIT=<ms>`：导入后等待多久再截图（默认 5200）
- `MD2PDF_UI_DEMO_SCRIPT=<js>`：截图前在渲染进程里执行一段脚本（滚动面板、展开折叠区等）
- `MD2PDF_ASK_TEST_DIR=<dir>`：跳过导出目录对话框，直接返回该目录（自动化验收「每次转换前询问」用）

## 已知限制

- 目录页码靠文字匹配，标题文字在 PDF 里被拆散/替换成图（例如标题里放公式）时可能定位不到，会留空
- LaTeX 引擎不套用 Chromium 模板 CSS：Mermaid 会当普通代码块、任务列表显示为 ☐/🗹、代码高亮用 pandoc 的 tango 主题；要完全一致的观感请用 Chromium 引擎
- AppImage 安装后首次 LaTeX 转换会把 23MB 热缓存复制到 `~/.config/MD2PDF Studio/tectonic-cache`；文档若用到缓存里没有的宏包仍需联网，失败会自动回退 Chromium
- LaTeX 引擎不套用界面模板，只应用字号/行距/边距/标题层级；含 Mermaid 的文档建议用 Chromium
- 首次装 LaTeX 需要联网下载 pandoc/tectonic（约 32MB + 14MB，可断点续传），tectonic 首次编译还会拉取 TeX 宏包（较慢）
- 未对 LaTeX 引擎做本机实跑验证：本机到 GitHub release 资产只有 ~12KB/s、tectonic 资产直接 0 字节，无法在合理时间内下载。LaTeX 缺失时的回退路径（`LaTeX 未安装 → Chromium`、转换仍产出 PDF）已纳入自检
- 打包（AppImage / deb）没有内置 electron-builder 配置，需要时另行添加
