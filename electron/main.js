'use strict'

const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron')
const path = require('path')
const os = require('os')
const fs = require('fs')
const fsp = require('fs/promises')

app.setName('MD2PDF Studio')
if (process.env.MD2PDF_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.MD2PDF_DATA_DIR))
}

const Settings = require('./settings')
const { JobRunner } = require('./jobs')
const engine = require('./engine')
const chromium = require('./engine/chromium')
const latex = require('./engine/latex')

const MD_RE = /\.(md|markdown|mdown|mdx)$/i
const HIDDEN = !!process.env.MD2PDF_HIDDEN

let mainWindow = null
let settings = null
let runner = null

function tmpDir () {
  return path.join(app.getPath('userData'), 'tmp')
}

function send (channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload)
}

/* ---------------- 文件扫描 ---------------- */

async function walkDir (dir, base, out) {
  let entries = []
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true })
  } catch (_) {
    return
  }
  entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      await walkDir(full, base, out)
    } else if (entry.isFile() && MD_RE.test(entry.name)) {
      const rel = path.relative(base, full)
      out.push({ path: full, rel })
    }
  }
}

function commonAncestor (paths) {
  const dirs = paths.map((p) => path.resolve(p))
  if (!dirs.length) return ''
  let common = dirs[0].split(path.sep)
  for (const d of dirs.slice(1)) {
    const parts = d.split(path.sep)
    const next = []
    for (let i = 0; i < Math.min(common.length, parts.length); i++) {
      if (common[i] === parts[i]) next.push(common[i])
      else break
    }
    common = next
  }
  return common.join(path.sep) || path.sep
}

async function scanPaths (inputs) {
  const found = []
  const roots = []
  for (const input of inputs || []) {
    if (!input) continue
    const p = path.resolve(input)
    let st
    try { st = await fsp.stat(p) } catch (_) { continue }
    if (st.isDirectory()) {
      roots.push(p)
      const prefix = path.basename(p)
      const out = []
      await walkDir(p, p, out)
      for (const f of out) found.push({ path: f.path, rel: f.rel })
    } else if (st.isFile() && MD_RE.test(p)) {
      roots.push(path.dirname(p))
      found.push({ path: p, rel: path.basename(p) })
    }
  }

  const seen = new Set()
  const items = []
  for (const f of found) {
    const key = path.resolve(f.path)
    if (seen.has(key)) continue
    seen.add(key)
    let stat = null
    try { stat = await fsp.stat(key) } catch (_) {}
    items.push({
      id: key,
      path: key,
      rel: f.rel,
      name: path.basename(key),
      size: stat ? stat.size : 0,
      mtime: stat ? stat.mtimeMs : 0
    })
  }
  items.sort((a, b) => a.rel.localeCompare(b.rel, 'zh-CN'))

  const root = roots.length ? commonAncestor(roots) : ''
  return { items, root, suggestedOutDir: root ? path.join(root, 'pdf') : '' }
}

/* ---------------- 窗口 ---------------- */

function buildMenu () {
  const template = [
    {
      label: '文件',
      submenu: [
        { label: '添加文件…', accelerator: 'CmdOrCtrl+O', click: () => send('menu:add-files') },
        { label: '添加文件夹…', accelerator: 'CmdOrCtrl+Shift+O', click: () => send('menu:add-folder') },
        { type: 'separator' },
        { label: '退出', role: 'quit' }
      ]
    },
    {
      label: '编辑',
      submenu: [
        { label: '撤销', role: 'undo' },
        { label: '重做', role: 'redo' },
        { type: 'separator' },
        { label: '剪切', role: 'cut' },
        { label: '复制', role: 'copy' },
        { label: '粘贴', role: 'paste' },
        { label: '全选', role: 'selectAll' }
      ]
    },
    {
      label: '视图',
      submenu: [
        { label: '重新加载', role: 'reload' },
        { label: '开发者工具', role: 'toggleDevTools' },
        { type: 'separator' },
        { label: '实际大小', role: 'resetZoom' },
        { label: '放大', role: 'zoomIn' },
        { label: '缩小', role: 'zoomOut' },
        { type: 'separator' },
        { label: '全屏', role: 'togglefullscreen' }
      ]
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '关于 MD2PDF Studio',
          click: () => {
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: '关于',
              message: 'MD2PDF Studio 1.0.0',
              detail: 'Markdown 批量转 PDF\nChromium 模板引擎 + 便携 LaTeX 引擎\n\nElectron ' + process.versions.electron + ' · Chromium ' + process.versions.chrome
            })
          }
        }
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// 把用户手填的 ~ / 相对路径展开成绝对路径（手填导出目录、编辑器打开文件都走这里）
function expandUser (p) {
  const v = String(p || '').trim()
  if (!v) return ''
  if (v === '~') return os.homedir()
  if (v.startsWith('~/')) return path.join(os.homedir(), v.slice(2))
  return path.resolve(v)
}

function createWindow () {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 920,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    title: 'MD2PDF Studio',
    backgroundColor: '#f4f3ee',
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  })

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'))

  mainWindow.once('ready-to-show', () => {
    if (!HIDDEN) mainWindow.show()
    if (process.env.MD2PDF_SHOT) {
      // 无头验收钩子：等界面稳定后截一张图，写完就退出
      setTimeout(async () => {
        try {
          if (process.env.MD2PDF_UI_DEMO) {
            const dir = JSON.stringify(process.env.MD2PDF_UI_DEMO)
            const autoStart = !!process.env.MD2PDF_UI_DEMO_START
            const demoWait = Number(process.env.MD2PDF_UI_DEMO_WAIT || 5200)
            if (process.env.MD2PDF_UI_DEMO_SCRIPT) {
              const extra = await fsp.readFile(process.env.MD2PDF_UI_DEMO_SCRIPT, 'utf8')
              await mainWindow.webContents.executeJavaScript(extra)
            }
            await mainWindow.webContents.executeJavaScript(`(async () => {
              await addPaths([${dir}]);
              const first = state.items.find((i) => i.selected) || state.items[0];
              if (first) select(first.id);
              await new Promise((r) => setTimeout(r, ${demoWait}));
              ${autoStart ? `await start(); await new Promise((r) => setTimeout(r, 7000));` : ''}
            })()`)
          }
          // 隐藏窗口的合成帧可能是旧的，先让 webContents 重绘再截
          mainWindow.webContents.invalidate()
          await new Promise((r) => setTimeout(r, 700))
          const img = await mainWindow.capturePage()
          const fs = require('fs')
          fs.mkdirSync(path.dirname(process.env.MD2PDF_SHOT), { recursive: true })
          fs.writeFileSync(process.env.MD2PDF_SHOT, img.toPNG())
          console.log('SHOT saved', process.env.MD2PDF_SHOT)
        } catch (err) {
          console.log('SHOT failed', err.message)
        }
        app.exit(0)
      }, Number(process.env.MD2PDF_SHOT_DELAY || 1800))
    }
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) {
      event.preventDefault()
      if (/^https?:/i.test(url)) shell.openExternal(url)
    }
  })

  mainWindow.on('closed', () => { mainWindow = null })
}

/* ---------------- IPC ---------------- */

function registerIpc () {
  ipcMain.handle('dialog:add-files', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择 Markdown 文件',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mdx'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    })
    if (res.canceled) return { items: [] }
    return scanPaths(res.filePaths)
  })

  ipcMain.handle('dialog:add-folder', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择包含 Markdown 的文件夹',
      properties: ['openDirectory', 'multiSelections']
    })
    if (res.canceled) return { items: [] }
    return scanPaths(res.filePaths)
  })

  ipcMain.handle('scan:paths', async (_e, paths) => scanPaths(paths))

  ipcMain.handle('dialog:out-dir', async (_e, defaultPath) => {
    // 自动化测试用：跳过真实对话框，直接返回指定目录
    if (process.env.MD2PDF_ASK_TEST_DIR) return process.env.MD2PDF_ASK_TEST_DIR
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择 PDF 导出目录',
      defaultPath: defaultPath || app.getPath('documents'),
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || !res.filePaths.length) return null
    return res.filePaths[0]
  })

  ipcMain.handle('settings:get', async () => settings.get())
  ipcMain.handle('settings:set', async (_e, patch) => {
    const next = settings.set(patch || {})
    return next
  })

  ipcMain.handle('preview:build', async (_e, payload) => {
    const file = payload && payload.path
    if (!file) return { error: '没有选中文件' }
    try {
      return await chromium.preview(file, Object.assign({}, settings.get(), payload.options || {}), { tmpDir: tmpDir() })
    } catch (err) {
      return { error: (err && err.message) || String(err) }
    }
  })

  ipcMain.handle('jobs:start', async (_e, payload) => {
    if (runner.state && runner.state.tasks.some((t) => t.status === 'running')) {
      return { started: false, error: '已有任务在转换中' }
    }
    const options = Object.assign({}, settings.get(), payload.options || {})
    const outDir = expandUser(payload.outDir || options.outDir)
    if (!outDir) return { started: false, error: '请先选择输出目录' }
    fsp.mkdir(outDir, { recursive: true }).catch(() => {})
    runner.start({ items: payload.items || [], options, outDir }).catch((err) => {
      send('job:event', { type: 'batch-error', error: (err && err.message) || String(err) })
    })
    return { started: true, outDir }
  })

  ipcMain.handle('jobs:cancel', async () => {
    runner.cancel()
    return true
  })

  ipcMain.handle('jobs:retry', async (_e, id) => {
    try {
      const res = await runner.retry(id)
      return res
    } catch (err) {
      return { error: (err && err.message) || String(err) }
    }
  })

  ipcMain.handle('shell:open', async (_e, p) => {
    if (!p) return ''
    return shell.openPath(p)
  })

  ipcMain.handle('shell:show-item', async (_e, p) => {
    if (p) shell.showItemInFolder(p)
    return true
  })

  ipcMain.handle('log:save', async (_e, text) => {
    const res = await dialog.showSaveDialog(mainWindow, {
      title: '导出转换日志',
      defaultPath: path.join(app.getPath('documents'), 'md2pdf-log.txt'),
      filters: [{ name: '文本', extensions: ['txt', 'log'] }]
    })
    if (res.canceled || !res.filePath) return null
    await fsp.writeFile(res.filePath, String(text || ''), 'utf8')
    return res.filePath
  })

  ipcMain.handle('env:check', async () => {
    const p = await latex.probe(settings.get())
    return { latex: p, chromium: true, electron: process.versions.electron, chrome: process.versions.chrome }
  })

  ipcMain.handle('latex:install', async () => {
    try {
      const res = await latex.install((p) => send('latex:progress', p))
      return { ok: true, probe: res }
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) }
    }
  })

  ipcMain.handle('app:info', async () => ({
    version: app.getVersion(),
    userData: app.getPath('userData'),
    electron: process.versions.electron,
    chrome: process.versions.chrome
  }))
}

/* ---------------- 生命周期 ---------------- */

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(() => {
    // 开发态：首次启动 / 依赖更新后自动补齐 assets/vendor（缺了公式与图表就渲染不出来）。
    // 打包态资源已在 asar 内只读，跳过写入。
    if (!app.isPackaged) {
      try {
        const { ensureAssets } = require('../scripts/prepare-assets')
        const r = ensureAssets()
        if (!r.ok) console.error('vendor 资源缺失：\n  ' + r.report.join('\n  '))
      } catch (err) {
        console.error('vendor 资源准备失败：', err.message)
      }
    }

    settings = new Settings()
    runner = new JobRunner({
      tmpDir: tmpDir(),
      onEvent: (payload) => send('job:event', payload)
    })
    registerIpc()
    buildMenu()
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
