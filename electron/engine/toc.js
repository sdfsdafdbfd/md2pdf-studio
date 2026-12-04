'use strict'

const fs = require('fs')
// 这个模块也会被 ELECTRON_RUN_AS_NODE 的子进程加载，那里没有 electron 运行时，
// 直接 require('electron') 会抛 MODULE_NOT_FOUND —— 拿不到就当非打包态。
let app = null
try { ({ app } = require('electron')) } catch (_) { app = null }
const path = require('path')
const { pathToFileURL } = require('url')

let pdfjsModule = null

function norm (s) {
  // PDF 里中文字形常被抽成康熙部首/兼容表意字（「一」→ U+2F00「⼀」），
  // NFKC 把这些折叠回常用汉字，否则目录页码定位会整段失配。
  let text = String(s || '')
  try { text = text.normalize('NFKC') } catch (_) {}
  return text.replace(/[\s\u00a0]+/g, '')
}

async function loadPdfjs () {
  if (pdfjsModule) return pdfjsModule
  const mod = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const candidates = []
  const pkgRoot = path.join(__dirname, '..', '..', 'node_modules', 'pdfjs-dist')
  candidates.push(path.join(pkgRoot, 'legacy', 'build', 'pdf.worker.mjs'))
  candidates.push(path.join(pkgRoot, 'build', 'pdf.worker.mjs'))
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      try { mod.GlobalWorkerOptions.workerSrc = pathToFileURL(c).href } catch (_) {}
      break
    }
  }
  pdfjsModule = mod
  return mod
}

async function extractPages (pdfBuffer) {
  const pdfjs = await loadPdfjs()
  const task = pdfjs.getDocument({
    data: new Uint8Array(pdfBuffer),
    isEvalSupported: false,
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0
  })
  const doc = await task.promise
  const pages = []
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p)
      const content = await page.getTextContent()
      const text = content.items.map((it) => it.str || '').join('')
      pages.push(norm(text))
      try { page.cleanup() } catch (_) {}
    }
  } finally {
    try { await task.destroy() } catch (_) {}
  }
  return pages
}

/**
 * 在正文 PDF 中按顺序定位每级标题所在页（1 起）。
 */
async function resolveHeadingPages (pdfBuffer, headings) {
  const pages = await extractPages(pdfBuffer)
  const result = {}
  let cursor = 0

  for (const h of headings) {
    if (!h.id) continue
    const needle = norm(h.plain != null ? h.plain : h.text)
    if (!needle) { result[h.id] = null; continue }

    let found = -1
    for (let p = cursor; p < pages.length; p++) {
      if (pages[p].includes(needle)) { found = p; break }
    }
    if (found < 0) {
      for (let p = 0; p < pages.length; p++) {
        if (pages[p].includes(needle)) { found = p; break }
      }
    }
    if (found < 0) {
      const short = needle.slice(0, 12)
      if (short.length >= 4) {
        for (let p = 0; p < pages.length; p++) {
          if (pages[p].includes(short)) { found = p; break }
        }
      }
    }

    if (found >= 0) {
      result[h.id] = found + 1
      cursor = found
    } else {
      result[h.id] = null
    }
  }
  return result
}

/**
 * 在子进程里定位标题页码。
 *
 * Electron 主进程在 printToPDF 之后再加载 pdfjs 会静默崩溃（进程直接消失、无异常），
 * 所以这一步交给 ELECTRON_RUN_AS_NODE 子进程做，主进程只拿 JSON 结果。
 */
async function resolveHeadingPagesInChild (pdfPath, headings, { tmpDir, timeoutMs = 120000 } = {}) {
  const fsSync = require('fs')
  const os = require('os')
  const { execFile } = require('child_process')

  const dir = tmpDir || fsSync.mkdtempSync(path.join(os.tmpdir(), 'md2pdf-toc-'))
  fsSync.mkdirSync(dir, { recursive: true })
  const stamp = Date.now() + '-' + Math.random().toString(36).slice(2, 7)
  const headingsPath = path.join(dir, 'headings-' + stamp + '.json')
  fsSync.writeFileSync(headingsPath, JSON.stringify(headings.map((h) => ({ id: h.id, text: h.text, plain: h.plain }))), 'utf8')

  // 打包后脚本随 extraResources 落到 resources/scripts（asar 里 ELECTRON_RUN_AS_NODE 读不到）
  const script = app && app.isPackaged
    ? path.join(process.resourcesPath, 'scripts', 'extract-pages.js')
    : path.join(__dirname, '..', '..', 'scripts', 'extract-pages.js')
  // 脚本在 resources/scripts 里 require 不到 asar 内的 engine/toc，显式把绝对路径传过去
  const tocModulePath = path.join(__dirname, 'toc.js')
  const result = await new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [script, pdfPath, headingsPath, tocModulePath],
      {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true
      },
      (err, stdout, stderr) => {
        const text = String(stdout || '').trim()
        if (text) {
          try {
            const parsed = JSON.parse(text)
            if (parsed.ok) return resolve(parsed.pages || {})
            return reject(new Error(parsed.error || 'extract failed'))
          } catch (_) {}
        }
        if (err) return reject(new Error(String(stderr || err.message || err)))
        reject(new Error('extract child produced no output'))
      }
    )
  })
  try { fsSync.unlinkSync(headingsPath) } catch (_) {}
  return result
}

module.exports = { resolveHeadingPages, resolveHeadingPagesInChild, extractPages, norm }
