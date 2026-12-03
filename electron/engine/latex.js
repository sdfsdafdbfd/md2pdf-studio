'use strict'

const { app } = require('electron')
const { execFile, spawn } = require('child_process')
const fs = require('fs')
const fsp = require('fs/promises')
const path = require('path')
const { Readable } = require('stream')
const { PDFDocument } = require('pdf-lib')

const PANDOC_VERSION = '3.14'
const TECTONIC_VERSION = '0.15.0'

const PANDOC_URL = `https://github.com/jgm/pandoc/releases/download/${PANDOC_VERSION}/pandoc-${PANDOC_VERSION}-linux-amd64.tar.gz`
const TECTONIC_URL = `https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%40${TECTONIC_VERSION}/tectonic-${TECTONIC_VERSION}-x86_64-unknown-linux-musl.tar.gz`

const GITHUB_API = 'https://api.github.com/repos'

function binDir () {
  // 纯 Node 下 require('electron') 只是个路径字符串，这里做兜底以免探测脚本崩掉
  if (!app || typeof app.getPath !== 'function') return path.join(process.cwd(), '.tmp', 'bin')
  return path.join(app.getPath('userData'), 'bin')
}

function cacheDir () {
  return path.join(app.getPath('userData'), 'tectonic-cache')
}

/** 随包分发的热缓存（首次编译所需宏包与格式文件），保证离线也能出第一份 PDF。 */
function bundledCacheDir () {
  const base = (app && app.isPackaged) ? process.resourcesPath : path.join(__dirname, '..', '..', 'vendor-bin')
  const dir = path.join(base, 'tectonic-cache')
  try {
    return fs.existsSync(path.join(dir, 'manifests')) ? dir : null
  } catch (_) {
    return null
  }
}

/** 首次使用时把随包热缓存复制到可写的 userData 里（约 23MB，只拷一次）。 */
async function ensureCache () {
  const dest = cacheDir()
  try {
    if (fs.existsSync(path.join(dest, 'manifests'))) return dest
    const src = bundledCacheDir()
    if (!src) return dest
    await fsp.mkdir(dest, { recursive: true })
    await fsp.cp(src, dest, { recursive: true })
  } catch (err) {
    return dest
  }
  return dest
}

function downloadDir () {
  return path.join(app.getPath('userData'), 'downloads')
}

function isExecutable (p) {
  try {
    fs.accessSync(p, fs.constants.X_OK)
    return true
  } catch (_) {
    return false
  }
}

function whichSync (name) {
  const parts = String(process.env.PATH || '').split(path.delimiter).filter(Boolean)
  for (const dir of parts) {
    const candidate = path.join(dir, name)
    if (isExecutable(candidate)) return candidate
  }
  return null
}

/** 打包后的 AppImage 会把两个二进制放进 resources/bin（见 electron-builder extraResources）。 */
function packagedBinDir () {
  if (!app || !app.isPackaged) return null
  return path.join(process.resourcesPath, 'bin')
}

/**
 * 引擎二进制查找顺序：设置里手填的路径 > 打包内置（resources/bin） > userData/bin 便携版 > PATH。
 */
function resolveBinaries (settings = {}) {
  const pkg = packagedBinDir()
  const candidates = []
  if (settings.pandocPath) candidates.push(settings.pandocPath)
  if (pkg) candidates.push(path.join(pkg, 'pandoc'))
  candidates.push(path.join(binDir(), 'pandoc'))
  candidates.push(whichSync('pandoc'))
  const pandoc = candidates.find((p) => p && isExecutable(p)) || null

  const tCandidates = []
  if (settings.tectonicPath) tCandidates.push(settings.tectonicPath)
  if (pkg) tCandidates.push(path.join(pkg, 'tectonic'))
  tCandidates.push(path.join(binDir(), 'tectonic'))
  tCandidates.push(whichSync('tectonic'))
  const tectonic = tCandidates.find((p) => p && isExecutable(p)) || null

  return { pandoc, tectonic }
}

function run (cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(cmd, args, {
      maxBuffer: 8 * 1024 * 1024,
      timeout: opts.timeout || 300000,
      cwd: opts.cwd,
      env: Object.assign({}, process.env, opts.env || {})
    }, (err, stdout, stderr) => {
      if (err) {
        const e = new Error((stderr || err.message || '').trim().slice(-2000) || 'LaTeX 命令失败')
        e.stdout = stdout
        e.stderr = stderr
        e.code = err.code
        reject(e)
      } else {
        resolve({ stdout, stderr })
      }
    })
    if (opts.onSpawn) opts.onSpawn(child)
  })
}

// 只取版本号本身：`pandoc 3.14` -> 3.14，`Tectonic 0.15.0` -> 0.15.0
function extractVersion (text) {
  const m = String(text || '').match(/\d+\.\d+(?:\.\d+)?/)
  return m ? m[0] : ''
}

async function version (bin) {
  try {
    const { stdout } = await run(bin, ['--version'], { timeout: 20000 })
    return extractVersion(String(stdout).split('\n')[0])
  } catch (err) {
    return ''
  }
}

async function probe (settings = {}) {
  const bin = resolveBinaries(settings)
  const result = { ok: false, pandoc: bin.pandoc, tectonic: bin.tectonic, pandocVersion: '', tectonicVersion: '' }
  if (!bin.pandoc) return result
  const pv = await version(bin.pandoc)
  if (!pv) return result
  result.pandocVersion = pv
  if (bin.tectonic) {
    const tv = await version(bin.tectonic)
    result.tectonicVersion = tv
  }
  result.ok = !!(result.pandocVersion && result.tectonicVersion)
  return result
}

async function latestAssetUrl (repo, matcher) {
  try {
    const res = await fetch(`${GITHUB_API}/${repo}/releases/latest`, {
      headers: { 'User-Agent': 'MD2PDF-Studio', Accept: 'application/vnd.github+json' }
    })
    if (!res.ok) return null
    const data = await res.json()
    const asset = (data.assets || []).find((a) => matcher(a.name || ''))
    return asset ? asset.browser_download_url : null
  } catch (_) {
    return null
  }
}

/**
 * 下载并解压：先试钉住的版本，失败再问 GitHub API 要最新资产，
 * 每个地址最多重试 3 次（GitHub release 直链在本机偶发超时）。
 */
async function downloadWithRetry (url, dest, onProgress, label) {
  let lastErr = null
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      if (attempt > 1 && onProgress) onProgress({ received: 0, total: 0, percent: 0 })
      await downloadFile(url, dest, onProgress)
      return
    } catch (err) {
      lastErr = err
      if (attempt < 3) await new Promise((r) => setTimeout(r, 1200 * attempt))
    }
  }
  throw new Error(`${label} 下载失败：${lastErr && lastErr.message}`)
}

/**
 * 下载文件，支持断点续传：目标文件已存在且服务器支持 Range 时从末尾继续。
 * GitHub 资产直链在部分网络下只有十几 KB/s，续传能让大文件跨多次尝试完成。
 */
async function downloadFile (url, dest, onProgress) {
  await fsp.mkdir(path.dirname(dest), { recursive: true })
  let have = 0
  try {
    have = (await fsp.stat(dest)).size
  } catch (_) {
    have = 0
  }
  const headers = { 'User-Agent': 'MD2PDF-Studio' }
  if (have > 0) headers.Range = `bytes=${have}-`
  const res = await fetch(url, { redirect: 'follow', headers })
  if (res.status === 416) return // 已经下完
  if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}：${url}`)

  const partial = have > 0 && res.status === 206
  if (have > 0 && !partial) have = 0 // 服务器不支持续传，从头覆盖
  const total = Number(res.headers.get('content-length')) || 0
  let received = have
  const out = fs.createWriteStream(dest, partial ? { flags: 'a' } : {})
  const body = Readable.fromWeb(res.body)
  const emit = () => {
    if (!onProgress) return
    const grand = total + have
    onProgress({
      received,
      total: grand,
      percent: grand ? Math.round((received / grand) * 100) : null,
      mb: (received / 1048576).toFixed(1)
    })
  }
  body.on('data', (chunk) => {
    received += chunk.length
    emit()
  })
  emit()
  await new Promise((resolve, reject) => {
    body.pipe(out)
    out.on('finish', resolve)
    out.on('error', reject)
    body.on('error', reject)
  })
}

async function extractTarGz (archive, dest, strip) {
  await fsp.mkdir(dest, { recursive: true })
  const args = ['-xzf', archive, '-C', dest]
  if (strip) args.push(`--strip-components=${strip}`)
  await run('tar', args, { timeout: 180000 })
}

/**
 * 下载便携版 pandoc + tectonic 到 userData/bin。
 * onProgress({stage, percent, text})
 */
async function install (onProgress) {
  const report = onProgress || (() => {})
  await fsp.mkdir(binDir(), { recursive: true })
  const dir = downloadDir()
  await fsp.mkdir(dir, { recursive: true })

  const pandocDest = path.join(binDir(), 'pandoc')
  if (!isExecutable(pandocDest)) {
    report({ stage: 'pandoc', percent: 0, text: '下载 pandoc（约 32MB，可断点续传）…' })
    const archive = path.join(dir, 'pandoc.tar.gz')
    try {
      await downloadWithRetry(PANDOC_URL, archive, (p) => report({ stage: 'pandoc', percent: p.percent, text: '下载 pandoc…' }), 'pandoc')
    } catch (err) {
      const alt = await latestAssetUrl('jgm/pandoc', (name) => /^pandoc-[\d.]+-linux-amd64\.tar\.gz$/.test(name))
      if (!alt) throw err
      await downloadWithRetry(alt, archive, (p) => report({ stage: 'pandoc', percent: p.percent, text: '下载 pandoc（最新版）…' }), 'pandoc')
    }
    report({ stage: 'pandoc', percent: 100, text: '解压 pandoc…' })
    await extractTarGz(archive, binDir(), 1)
    await fsp.chmod(pandocDest, 0o755).catch(() => {})
  }

  const tectonicDest = path.join(binDir(), 'tectonic')
  if (!isExecutable(tectonicDest)) {
    report({ stage: 'tectonic', percent: 0, text: '下载 tectonic（约 14MB，可断点续传）…' })
    const archive = path.join(dir, 'tectonic.tar.gz')
    try {
      await downloadWithRetry(TECTONIC_URL, archive, (p) => report({ stage: 'tectonic', percent: p.percent, text: '下载 tectonic…' }), 'tectonic')
    } catch (err) {
      const alt = await latestAssetUrl('tectonic-typesetting/tectonic', (name) => /^tectonic-[\d.]+-x86_64-unknown-linux-musl\.tar\.gz$/.test(name))
      if (!alt) throw err
      await downloadWithRetry(alt, archive, (p) => report({ stage: 'tectonic', percent: p.percent, text: '下载 tectonic（最新版）…' }), 'tectonic')
    }
    report({ stage: 'tectonic', percent: 100, text: '解压 tectonic…' })
    await extractTarGz(archive, binDir(), 0)
    await fsp.chmod(tectonicDest, 0o755).catch(() => {})
  }

  const check = await probe({})
  report({ stage: 'done', percent: 100, text: check.ok ? `就绪：${check.pandocVersion}` : '安装完成但检测未通过' })
  return check
}

function pickLatinFont (settings) {
  const f = String(settings.fontFamily || '')
  if (f.includes('Sans')) return 'Noto Sans'
  return 'Noto Serif'
}

async function convert (filePath, settings, { outPath, onLog, meta }) {
  const log = onLog || (() => {})
  const t0 = Date.now()
  const bin = resolveBinaries(settings)
  if (!bin.pandoc || !bin.tectonic) {
    const err = new Error('LaTeX 引擎未安装（缺少 pandoc / tectonic）')
    err.code = 'LATEX_MISSING'
    throw err
  }

  const absIn = path.resolve(filePath)
  const baseDir = path.dirname(absIn)
  const args = [
    absIn,
    '-o', outPath + '.part.pdf',
    '--pdf-engine=' + bin.tectonic,
    '--resource-path=' + baseDir,
    // 注意：不要传 lang=zh-CN。pandoc 会因此加载 babel-chinese，
    // 触发 tectonic 的 "failed to create linebreak iterator, status=2"。
    '-V', 'CJKmainfont=' + (settings.fontFamily || 'Noto Serif CJK SC'),
    '-V', 'mainfont=' + pickLatinFont(settings),
    '-V', 'geometry:margin=' + (Number(settings.margin) || 20) + 'mm',
    '-V', 'fontsize=' + (Number(settings.fontSize) > 11.5 ? '12pt' : '11pt'),
    '-V', 'linestretch=' + (Number(settings.lineHeight) || 1.8),
    '-V', 'colorlinks=true',
    '--highlight-style=tango'
  ]
  if (settings.toc !== false) args.push('--toc', '--toc-depth=' + (Number(settings.tocDepth) || 3))
  if (settings.numberedHeadings) args.push('--number-sections')
  if (settings.cover !== false && meta && meta.title) {
    args.push('-V', 'classoption=titlepage', '-V', 'title=' + meta.title)
    if (meta.subtitle) args.push('-V', 'subtitle=' + meta.subtitle)
    if (meta.author) args.push('-V', 'author=' + meta.author)
    if (meta.date) args.push('-V', 'date=' + meta.date)
  }
  if (settings.pageSize) {
    const paper = String(settings.pageSize).toLowerCase()
    args.push('-V', 'papersize=' + (paper === 'letter' ? 'letter' : paper))
  }

  log('pandoc → tectonic（首次编译需联网下载宏包，可能较慢）')
  const tmp = outPath + '.part.pdf'  // 与上面 -o 保持一致，成功后改名
  await fsp.mkdir(path.dirname(outPath), { recursive: true })

  try {
    const { stderr } = await run(bin.pandoc, args, {
      timeout: 900000,
      cwd: baseDir,
      env: { TECTONIC_CACHE_DIR: await ensureCache() }
    })
    if (stderr && stderr.trim()) log(stderr.trim().slice(-800))
    if (!fs.existsSync(tmp)) throw new Error('未生成 PDF（pandoc 无输出）')
    const buf = await fsp.readFile(tmp)
    const doc = await PDFDocument.load(buf)
    await fsp.rename(tmp, outPath)
    return { engine: 'latex', pages: doc.getPageCount(), ms: Date.now() - t0, warnings: [] }
  } finally {
    try { if (fs.existsSync(tmp)) await fsp.unlink(tmp) } catch (_) {}
  }
}

module.exports = { probe, install, convert, resolveBinaries, downloadFile, latestAssetUrl, PANDOC_URL, TECTONIC_URL, binDir }
