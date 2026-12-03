'use strict'

const fs = require('fs/promises')
const path = require('path')
const { BrowserWindow } = require('electron')
const { PDFDocument } = require('pdf-lib')

const { pageDimensions } = require('./themes')
const mdEngine = require('./markdown')
const { resolveHeadingPagesInChild } = require('./toc')
const { mergePdfs } = require('./pdf')

const MM_PER_INCH = 25.4

function footerTemplate () {
  return `<div style="width:100%;font-size:9px;line-height:1.2;color:#6b7280;text-align:center;font-family:'Noto Sans CJK SC','PingFang SC',sans-serif;padding:0 16mm;">
  第 <span class="pageNumber"></span> 页 / 共 <span class="totalPages"></span> 页
</div>`
}

async function waitForRender (win, timeoutMs = 60000) {
  const start = Date.now()
  let last = null
  while (Date.now() - start < timeoutMs) {
    try {
      last = await win.webContents.executeJavaScript('window.__md2pdfState || {done:false}', true)
    } catch (err) {
      if (String(err.message || '').includes('destroyed')) break
      last = null
    }
    if (last && last.done) return last
    await new Promise((r) => setTimeout(r, 120))
  }
  return last || { done: true, errors: ['render timeout'] }
}

/**
 * 打印窗口池。
 *
 * 关键坑：本环境里 printToPDF 之后调用 win.destroy()/win.close() 会让整个主进程
 * 静默退出（无异常、rc=0，后续代码根本不执行）；延迟销毁同样必死。
 * 所以窗口一律不销毁，只在池里复用；退出时由进程自然回收。
 */
const MAX_WINDOWS = 6
const idleWindows = []
const allWindows = []
let liveWindows = 0

function makePrintWindow () {
  const win = new BrowserWindow({
    show: false,
    skipTaskbar: true,
    x: -4000,
    y: -4000,
    width: 1240,
    height: 1754,
    backgroundColor: '#ffffff',
    webPreferences: {
      javascript: true,
      images: true,
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      webSecurity: true
    }
  })
  // 隐藏窗口不产生合成帧，mermaid 等依赖 requestAnimationFrame 的库会永久挂起，
  // 所以用一个完全不透明但 0 透明度、位于屏幕外的窗口来渲染：看不见、不抢焦点，
  // 但页面正常绘制。setOpacity 在个别合成器上无效，坐标兜底。
  try { win.setOpacity(0) } catch (_) {}
  try { win.setSkipTaskbar(true) } catch (_) {}
  win.on('closed', () => {
    liveWindows = Math.max(0, liveWindows - 1)
    const i = allWindows.indexOf(win)
    if (i >= 0) allWindows.splice(i, 1)
  })
  allWindows.push(win)
  liveWindows += 1
  return win
}

async function acquireWindow () {
  const pooled = idleWindows.pop()
  if (pooled && !pooled.isDestroyed()) return { win: pooled, reused: true }
  while (liveWindows >= MAX_WINDOWS) {
    const wait = idleWindows.pop()
    if (wait && !wait.isDestroyed()) return { win: wait, reused: true }
    await new Promise((resolve) => setTimeout(resolve, 60))
  }
  return { win: makePrintWindow(), reused: false }
}

function releaseWindow (win) {
  if (!win || win.isDestroyed()) return
  try { win.webContents.stop() } catch (_) {}
  idleWindows.push(win)
}

/**
 * 应用退出前调用：把池子清空（此时不再打印，销毁也无所谓）。
 */
function disposeWindows () {
  while (idleWindows.length) {
    const win = idleWindows.pop()
    try { if (!win.isDestroyed()) win.destroy() } catch (_) {}
  }
}

async function htmlToPdf (html, { tmpDir, pageSize, marginMm, footer, tag }) {
  const file = path.join(tmpDir, `page-${tag || 'doc'}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.html`)
  await fs.mkdir(tmpDir, { recursive: true })
  await fs.writeFile(file, html, 'utf8')

  const { win } = await acquireWindow()

  try {
    if (!win.isVisible()) {
      win.showInactive()
      await new Promise((resolve) => setTimeout(resolve, 120))
    }
    await win.loadFile(file)
    const state = await waitForRender(win)
    const dim = pageDimensions(pageSize)
    const marginIn = (Number(marginMm) || 20) / MM_PER_INCH
    const buffer = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: { width: dim.widthMm / MM_PER_INCH, height: dim.heightMm / MM_PER_INCH },
      margins: { top: marginIn, bottom: marginIn, left: marginIn, right: marginIn },
      displayHeaderFooter: !!footer,
      headerTemplate: '<div></div>',
      footerTemplate: footer ? footerTemplate() : '<div></div>',
      preferCSSPageSize: false
    })
    const doc = await PDFDocument.load(buffer)
    try { win.hide() } catch (_) {}
    releaseWindow(win)
    return { buffer, pageCount: doc.getPageCount(), errors: (state && state.errors) || [] }
  } catch (err) {
    try { win.hide() } catch (_) {}
    releaseWindow(win)
    throw err
  }
}

async function preview (filePath, settings, { tmpDir }) {
  const built = mdEngine.buildDocuments(filePath, settings)
  const file = path.join(tmpDir, `preview-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.html`)
  await fs.mkdir(tmpDir, { recursive: true })
  await fs.writeFile(file, built.preview, 'utf8')
  return {
    file,
    url: require('url').pathToFileURL(file).href,
    meta: built.meta,
    headingCount: built.headings.length,
    hasToc: !!built.tocTree
  }
}

/**
 * 完整转换：正文 -> 目录（回填真实页码）-> 封面 -> 合并
 */
async function convert (filePath, settings, { tmpDir, outPath, onLog }) {
  const log = onLog || (() => {})
  const t0 = Date.now()
  const built = mdEngine.buildDocuments(filePath, settings)
  const opts = built.options
  const errors = []

  log(`模板 ${opts.theme} · 页面 ${opts.pageSize} · 边距 ${opts.margin}mm · 字号 ${opts.fontSize}pt`)

  const body = await htmlToPdf(built.body, {
    tmpDir,
    pageSize: opts.pageSize,
    marginMm: opts.margin,
    footer: opts.pageNumbers !== false,
    tag: 'body'
  })
  if (body.errors.length) errors.push(...body.errors.map((e) => '正文渲染：' + e))
  log(`正文 ${body.pageCount} 页`)

  let tocPdf = null
  if (built.tocTree) {
    try {
      const bodyPdfPath = path.join(tmpDir, `body-${Date.now()}.pdf`)
      await fs.writeFile(bodyPdfPath, body.buffer)
      const pages = await resolveHeadingPagesInChild(bodyPdfPath, built.headings, { tmpDir })
      const resolved = built.headings.filter((h) => pages[h.id]).length
      log(`目录 ${built.headings.length} 条标题，定位到页码 ${resolved} 条`)
      const tocHtml = mdEngine.buildTocShell(built, pages)
      tocPdf = await htmlToPdf(tocHtml, {
        tmpDir,
        pageSize: opts.pageSize,
        marginMm: opts.margin,
        footer: false,
        tag: 'toc'
      })
      if (tocPdf.errors.length) errors.push(...tocPdf.errors.map((e) => '目录渲染：' + e))
      log(`目录 ${tocPdf.pageCount} 页`)
    } catch (err) {
      errors.push('目录生成失败：' + err.message)
      log('目录生成失败，跳过：' + err.message)
    }
  }

  let coverPdf = null
  if (built.cover) {
    coverPdf = await htmlToPdf(built.cover, {
      tmpDir,
      pageSize: opts.pageSize,
      marginMm: opts.margin,
      footer: false,
      tag: 'cover'
    })
    if (coverPdf.errors.length) errors.push(...coverPdf.errors.map((e) => '封面渲染：' + e))
    log(`封面 ${coverPdf.pageCount} 页`)
  }

  const parts = [coverPdf, tocPdf, body].filter(Boolean).map((p) => p.buffer)
  const merged = await mergePdfs(parts, { title: built.meta.title, author: built.meta.author })
  await fs.mkdir(path.dirname(outPath), { recursive: true })
  const tmpOut = outPath + '.part'
  await fs.writeFile(tmpOut, merged)
  await fs.rename(tmpOut, outPath)

  const doc = await PDFDocument.load(merged)
  return {
    engine: 'chromium',
    pages: doc.getPageCount(),
    ms: Date.now() - t0,
    warnings: errors
  }
}

module.exports = {
  disposeWindows, convert, preview, htmlToPdf, waitForRender }
