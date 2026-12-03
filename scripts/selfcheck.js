'use strict'

/**
 * 无窗口自检：用真实引擎把样例 Markdown 跑成 PDF，并核对关键结构。
 * 运行：npm run selfcheck   （或 electron scripts/selfcheck.js）
 */
const path = require('path')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
process.env.MD2PDF_HIDDEN = '1'
process.env.MD2PDF_DATA_DIR = process.env.MD2PDF_DATA_DIR || path.join(ROOT, '.tmp', 'data')
if (process.env.MD2PDF_NO_SANDBOX === '1') {
  // 某些无 setuid sandbox 的 Linux 环境需要
  require('electron').app.commandLine.appendSwitch('no-sandbox')
}

const { app } = require('electron')
const TMP = path.join(ROOT, '.tmp', 'selfcheck')

const results = []
function check (name, ok, extra = '') {
  results.push({ name, ok: !!ok, extra })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`)
}

const SAMPLE = `---
title: 批量转换测试文档
subtitle: MD2PDF Studio 自检样例
author: 自检脚本
date: 2026-12-02
---

# 第一章 介绍

这是一段中文正文，包含 **加粗**、*斜体*、行内代码 \`print("hi")\`、链接 [OpenAI](https://openai.com) 与脚注[^1]。

[^1]: 脚注内容，用于验证 footnote 插件。

## 1.1 列表与任务

- 第一项
- 第二项
  - 嵌套项

- [x] 已完成任务
- [ ] 未完成任务

> 引用块：验证左侧竖线样式。

## 1.2 表格

| 名称 | 数量 | 说明 |
| --- | ---: | --- |
| 苹果 | 3 | 红色 |
| 香蕉 | 5 | 黄色 |

## 1.3 代码

\`\`\`js
function add (a, b) {
  return a + b
}
console.log(add(1, 2))
\`\`\`

# 第二章 数学与图表

行内公式 $E = mc^2$，以及分式 $\\frac{a+b}{c}$。

$$
\\int_0^1 x^2 \\, dx = \\frac{1}{3}
$$

\`\`\`mermaid
flowchart LR
  A[Markdown] --> B[渲染]
  B --> C[PDF]
\`\`\`

![测试图片](test.png)

## 2.1 结尾

最后一段正文。
`

const SECOND = `# 子目录文档

用于验证文件夹递归与目录结构保留。

- 条目一
- 条目二
`

// 1x1 红色 PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

function ensureVendor () {
  const need = ['mermaid.min.js', 'tex-svg.js', 'hljs-github.css']
  const missing = need.filter((n) => !fs.existsSync(path.join(ROOT, 'assets', 'vendor', n)))
  if (!missing.length) return true
  try {
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'prepare-assets.js')], {
      cwd: ROOT,
      stdio: 'inherit',
      env: process.env
    })
  } catch (_) { /* 由下面的检查报告 */ }
  return need.every((n) => fs.existsSync(path.join(ROOT, 'assets', 'vendor', n)))
}

function buildFixtures () {
  fs.rmSync(TMP, { recursive: true, force: true })
  fs.mkdirSync(path.join(TMP, 'sub'), { recursive: true })
  fs.writeFileSync(path.join(TMP, 'sample.md'), SAMPLE, 'utf8')
  fs.writeFileSync(path.join(TMP, 'sub', 'second.md'), SECOND, 'utf8')
  fs.writeFileSync(path.join(TMP, 'test.png'), PNG)
}

async function run () {
  buildFixtures()
  const mdEngine = require('../electron/engine/markdown')
  const chromium = require('../electron/engine/chromium')
  const toc = require('../electron/engine/toc')
  const latex = require('../electron/engine/latex')
  const { PDFDocument } = require('pdf-lib')

  const sample = path.join(TMP, 'sample.md')
  const outDir = path.join(TMP, 'out')
  fs.mkdirSync(outDir, { recursive: true })
  const work = path.join(TMP, 'work')

  const settings = {
    theme: 'zhengwen',
    pageSize: 'A4',
    margin: 20,
    fontSize: 11,
    lineHeight: 1.8,
    cover: true,
    toc: true,
    tocDepth: 3,
    pageNumbers: true,
    numberedHeadings: true,
    codeTheme: 'github',
    engine: 'chromium'
  }

  /* --- 1. 资源 --- */
  check('fixtures 写入', fs.existsSync(path.join(TMP, 'sample.md')) && fs.existsSync(path.join(TMP, 'test.png')))
  check('vendor 资源齐全', ensureVendor())

  /* --- 2. 解析 --- */
  const built = mdEngine.buildDocuments(sample, settings)
  check('标题抽取', built.headings.length >= 5, `${built.headings.length} 条`)
  check('标题包含 plain/id', built.headings.every((h) => h.id && h.plain))
  check('目录树生成', !!built.tocTree)
  check('封面 HTML', /class="cover/.test(built.cover))
  check('表格渲染', /<table>/.test(built.body))
  check('代码高亮类名', /class="hljs/.test(built.body))
  check('行内公式占位', /class="math-tex"/.test(built.body))
  check('Mermaid 占位', /class="mermaid"/.test(built.body))
  check('图片转 file://', /src="file:\/\//.test(built.body))
  check('预览含三部分', /class="page cover-page"/.test(built.preview) && /class="page"/.test(built.preview))

  /* --- 3. 正文渲染 + 目录页码 --- */
  const bodyPdf = await chromium.htmlToPdf(built.body, {
    tmpDir: work,
    pageSize: settings.pageSize,
    marginMm: settings.margin,
    footer: true,
    tag: 'body'
  })
  check('正文 PDF 生成', bodyPdf.buffer.length > 5000, `${(bodyPdf.buffer.length / 1024).toFixed(0)} KB`)
  check('无渲染错误', bodyPdf.errors.length === 0, bodyPdf.errors.join(' | '))

  const bodyPdfPath = path.join(TMP, 'body.pdf')
  fs.writeFileSync(bodyPdfPath, bodyPdf.buffer)
  const pages = await toc.resolveHeadingPagesInChild(bodyPdfPath, built.headings, { tmpDir: TMP })
  const resolved = built.headings.filter((h) => h.id && pages[h.id]).length
  check('目录页码定位', resolved >= Math.min(4, built.headings.length), `${resolved}/${built.headings.length}`)
  const tocHtml = mdEngine.buildTocShell(built, pages)
  check('目录页码回填', /class="pg">\s*\d+\s*</.test(tocHtml))

  /* --- 4. 完整转换（封面 + 目录 + 正文合并） --- */
  const outPath = path.join(outDir, 'sample.pdf')
  const t0 = Date.now()
  const res = await chromium.convert(sample, settings, {
    tmpDir: work,
    outPath,
    onLog: (line) => console.log('   · ' + line)
  })
  check('完整转换输出', fs.existsSync(outPath), `${(fs.statSync(outPath).size / 1024).toFixed(0)} KB`)
  const doc = await PDFDocument.load(fs.readFileSync(outPath))
  check('合并后页数', doc.getPageCount() >= 3, `${doc.getPageCount()} 页`)
  check('转换耗时 < 90s', Date.now() - t0 < 90000, `${((Date.now() - t0) / 1000).toFixed(1)}s`)
  check('无警告', (res.warnings || []).length === 0, (res.warnings || []).join(' | '))

  /* --- 5. 子目录 + 另一模板（无封面无目录） --- */
  const secondPath = path.join(TMP, 'sub', 'second.md')
  const engine = require('../electron/engine')
  const res2 = await engine.convert(secondPath, Object.assign({}, settings, {
    theme: 'baogao',
    cover: false,
    toc: false
  }), {
    tmpDir: work,
    outPath: path.join(outDir, 'sub-second.pdf')
  })
  check('第二模板转换', fs.existsSync(path.join(outDir, 'sub-second.pdf')), `${res2.pages} 页 · ${res2.engine}`)

  /* --- 6. LaTeX 环境与引擎回退 --- */
  try {
    const p = await latex.probe({})
    console.log(`INFO  LaTeX: pandoc=${p.pandocVersion || '未安装'} tectonic=${p.tectonicVersion || '未安装'}`)
    const latexSettings = Object.assign({}, settings, { engine: 'latex' })
    if (p.ok) {
      const pick = await engine.pickEngine(latexSettings, () => {})
      check('LaTeX 可用时选 LaTeX 引擎', pick.engine === 'latex', pick.reason)
    } else {
      const pick = await engine.pickEngine(latexSettings, () => {})
      check('LaTeX 缺失时回退 Chromium', pick.engine === 'chromium' && pick.reason === 'LaTeX 未安装', pick.reason)
      const resFallback = await engine.convert(secondPath, latexSettings, {
        tmpDir: work,
        outPath: path.join(outDir, 'fallback.pdf')
      })
      check('回退后仍产出 PDF', fs.existsSync(path.join(outDir, 'fallback.pdf')) && resFallback.engine === 'chromium', `${resFallback.pages} 页 · ${resFallback.engine}`)
    }
  } catch (err) {
    console.log('INFO  LaTeX 探测失败：' + err.message)
    check('LaTeX 探测不抛异常', false, err.message)
  }

  const failed = results.filter((r) => !r.ok)
  console.log('\n结果：' + (results.length - failed.length) + ' / ' + results.length + ' 通过')
  if (failed.length) {
    console.log('失败项：')
    for (const f of failed) console.log('  ✗ ' + f.name + (f.extra ? ' — ' + f.extra : ''))
  }
  return failed.length === 0
}

app.whenReady().then(async () => {
  let ok = false
  try {
    ok = await run()
  } catch (err) {
    console.error('自检异常：', err)
  }
  app.exit(ok ? 0 : 1)
})
