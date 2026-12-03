# v1.0.0 — 首个版本

批量把 Markdown 转成排版好的 PDF 的桌面工具（Electron），中文排版优先。

## 功能

- 拖拽 / 文件夹递归批量，保留目录结构，输出 `pdf/` 目录
- 4 套排版模板：正文（衬线 · 首行缩进）、报告（无衬线 · 紧凑）、论文（两端对齐 · 章起新页）、公众号（宽松 · 强调色）
- 封面、自动目录（**真实页码**）、页脚页码、章节编号
- 代码高亮、表格、图片、任务列表、脚注、GFM、MathJax 公式、Mermaid 图
- 实时预览 + 单文件重转；并发 1–4、进度、失败重试、日志导出
- 两种引擎：Chromium（模板 CSS 完整生效）/ LaTeX（pandoc + tectonic，学术排版），失败自动回退

## 下载

- `MD2PDF-Studio-1.0.0-x86_64.AppImage`（269MB，内置 pandoc 3.14 + tectonic 0.15.0 + 23MB TeX 热缓存，离线可用）

```bash
chmod +x MD2PDF-Studio-1.0.0-x86_64.AppImage
./MD2PDF-Studio-1.0.0-x86_64.AppImage
# 没有 FUSE2 时
./MD2PDF-Studio-1.0.0-x86_64.AppImage --appimage-extract-and-run
```

从源码运行：

```bash
npm install
npm run prepare-assets
npm start          # 或 ./bin/md2pdf-studio.sh
npm run selfcheck  # 23/23 通过
```

## 验证情况

- 自检 23/23：资源、标题抽取、封面/目录/正文拼装、表格/代码/公式/Mermaid/图片、目录页码回填、完整转换、模板、引擎回退
- 四套模板出图验收；界面端到端（导入 → 预览 → 批量转换 → 2 个 PDF）
- LaTeX 引擎实测：包内出 3 页，中文标题/目录真页码/表格/公式/脚注正常
- 打包产物冒烟：`Chromium + LaTeX 就绪` → 转换成功

## 已知限制

- LaTeX 引擎不套用 Chromium 模板 CSS：Mermaid 只会当代码块渲染、任务列表显示为 ☐/🗹、代码高亮用 pandoc 的 tango 主题
- 目录页码靠文字匹配，标题里含公式或被拆成图时可能定位不到
- 首次 LaTeX 转换会把 23MB 热缓存复制到 `~/.config/MD2PDF Studio/tectonic-cache`；文档用到缓存里没有的宏包仍需联网（失败自动回退 Chromium）
- 目前只提供 Linux x86_64 包；Windows/macOS 需另配 target 与对应 pandoc/tectonic 二进制
