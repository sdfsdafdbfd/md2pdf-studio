'use strict'

/**
 * 子进程入口：在独立进程里用 pdfjs 抽取正文 PDF 每页文字，
 * 再按标题顺序定位页码，结果以 JSON 打到 stdout。
 *
 * 主进程里 printToPDF 之后再调用 pdfjs 会让进程静默崩溃，
 * 因此这一步必须隔离在子进程（ELECTRON_RUN_AS_NODE=1）里跑。
 *
 * 用法：node scripts/extract-pages.js <pdf 路径> <标题 JSON 路径> [toc 模块路径]
 */

const fs = require('fs')
// 开发态直接按相对路径找；打包态脚本在 resources/scripts，而 toc 在 asar 里，
// 主进程会把绝对路径作为第 4 个参数传进来。
const toc = require(process.argv[4] || '../electron/engine/toc')

async function main () {
  const pdfPath = process.argv[2]
  const headingsPath = process.argv[3]
  if (!pdfPath || !headingsPath) throw new Error('usage: extract-pages.js <pdf> <headings.json>')

  const buffer = fs.readFileSync(pdfPath)
  const headings = JSON.parse(fs.readFileSync(headingsPath, 'utf8'))
  const pages = await toc.resolveHeadingPages(buffer, headings)
  process.stdout.write(JSON.stringify({ ok: true, pages }))
}

main().then(
  () => process.exit(0),
  (err) => {
    process.stdout.write(JSON.stringify({ ok: false, error: String((err && err.message) || err) }))
    process.exit(1)
  }
)
