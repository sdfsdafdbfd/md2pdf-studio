'use strict'

/**
 * MD2PDF Studio · 渲染进程
 * 纯 DOM，无框架。
 */
const api = window.md2pdf

const $ = (sel, root = document) => root.querySelector(sel)
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel))

const state = {
  settings: null,
  items: [],
  selectedId: null,
  root: '',
  running: false,
  latexReady: false,
  env: null,
  batch: { total: 0, done: 0, ok: 0, failed: 0 },
  previewSeq: 0,
  seq: 0
}

const STATUS_TEXT = {
  pending: '待转换',
  running: '转换中',
  done: '完成',
  error: '失败',
  skipped: '已跳过'
}

/* ---------------- 小工具 ---------------- */
function now () {
  return new Date().toTimeString().slice(0, 8)
}

let toastTimer = null
function toast (msg, isErr = false) {
  const el = $('#toast')
  el.textContent = msg
  el.classList.toggle('err', !!isErr)
  el.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800)
}

function basename (p) {
  return String(p || '').split(/[\\/]/).pop()
}

function findItem (id) {
  return state.items.find((it) => it.id === id)
}

function getSelected () {
  return findItem(state.selectedId) || null
}

/* ---------------- 日志 ---------------- */
function logLine (text, cls = '') {
  const pre = $('#log-text')
  const el = document.createElement('div')
  el.className = 'ln' + (cls ? ' ln-' + cls : '')
  el.textContent = `[${now()}] ${text}`
  const nearBottom = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 60
  pre.appendChild(el)
  while (pre.childElementCount > 1500) pre.removeChild(pre.firstChild)
  if (nearBottom) pre.scrollTop = pre.scrollHeight
}

/* ---------------- 文件列表 ---------------- */
function renderFiles () {
  const list = $('#file-list')
  const frag = document.createDocumentFragment()

  for (const item of state.items) {
    const li = document.createElement('li')
    li.className = 'file-item' + (item.id === state.selectedId ? ' selected' : '')
    li.dataset.id = item.id

    const cb = document.createElement('input')
    cb.type = 'checkbox'
    cb.checked = !!item.checked
    cb.setAttribute('aria-label', '选择 ' + item.name)
    cb.addEventListener('change', () => {
      item.checked = cb.checked
      updateSelectionUi()
    })

    const main = document.createElement('div')
    main.className = 'file-main'
    const nameEl = document.createElement('span')
    nameEl.className = 'file-name'
    nameEl.textContent = item.name
    const relEl = document.createElement('span')
    relEl.className = 'file-rel'
    relEl.textContent = item.rel
    relEl.title = item.rel
    main.append(nameEl, relEl)

    const st = document.createElement('div')
    st.className = 'file-state'

    const retry = document.createElement('button')
    retry.className = 'file-action retry'
    retry.textContent = '↻'
    retry.title = '重新转换'
    retry.hidden = !(item.status === 'error' || item.status === 'skipped')
    retry.addEventListener('click', (e) => {
      e.stopPropagation()
      retryItem(item)
    })

    const dot = document.createElement('span')
    dot.className = 'dot ' + (item.status === 'pending' ? '' : item.status)

    const rm = document.createElement('button')
    rm.className = 'file-action remove'
    rm.textContent = '×'
    rm.title = '从列表移除'
    rm.addEventListener('click', (e) => {
      e.stopPropagation()
      removeItem(item.id)
    })

    st.append(retry, dot, rm)
    li.append(cb, main, st)
    li.addEventListener('click', (e) => {
      if (e.target.closest('button') || e.target.tagName === 'INPUT') return
      select(item.id)
    })
    frag.appendChild(li)
  }

  list.replaceChildren(frag)
  $('#file-empty').hidden = state.items.length > 0
  updateSelectionUi()
}

function updateRow (item) {
  const li = $('.file-item[data-id="' + item.id + '"]')
  if (!li) return
  const dot = $('.dot', li)
  dot.className = 'dot ' + (item.status === 'pending' ? '' : item.status)
  const retry = $('.retry', li)
  retry.hidden = !(item.status === 'error' || item.status === 'skipped')
  li.title = item.error || ''
  if (item.status === 'error' && item.error) li.dataset.error = item.error
}

function updateSelectionUi () {
  const checked = state.items.filter((it) => it.checked)
  $('#count-chip').textContent = `${state.items.length} 个文件`
  $('#selection-count').textContent = `已选 ${checked.length}`
  const all = $('#check-all')
  all.checked = state.items.length > 0 && checked.length === state.items.length
  all.indeterminate = checked.length > 0 && checked.length < state.items.length
  $('#btn-start').disabled = state.running || checked.length === 0
  $('#btn-start').textContent = state.running ? '转换中…' : `开始转换${checked.length ? ` (${checked.length})` : ''}`
  $('#btn-cancel').disabled = !state.running
  updateOpenPdfButton()
}

function updateOpenPdfButton () {
  const item = getSelected()
  $('#btn-open-pdf').disabled = !(item && item.status === 'done' && item.outPath)
}

function select (id) {
  state.selectedId = id
  $$('.file-item').forEach((li) => li.classList.toggle('selected', li.dataset.id === id))
  updateOpenPdfButton()
  schedulePreview(120)
}

function removeItem (id) {
  const item = findItem(id)
  if (!item) return
  if (item.status === 'running') {
    toast('正在转换的文件不能移除')
    return
  }
  state.items = state.items.filter((it) => it.id !== id)
  if (state.selectedId === id) {
    state.selectedId = state.items.length ? state.items[0].id : null
  }
  renderFiles()
  if (!state.selectedId) showPlaceholder('选中左侧文件即可预览', '预览使用与导出完全相同的排版样式；封面、目录与正文一起显示。')
  else schedulePreview(80)
}

async function retryItem (item) {
  if (state.running) {
    toast('请等当前批次结束')
    return
  }
  item.status = 'running'
  item.error = ''
  updateRow(item)
  try {
    const res = await api.retryJob(item.id)
    item.status = res.status
    item.outPath = res.outPath || ''
    item.pages = res.pages || 0
    item.error = res.error || ''
    updateRow(item)
    updateOpenPdfButton()
    if (res.status === 'done') logLine(`重转完成：${item.rel} · ${item.pages} 页`, 'ok')
    else logLine(`重转失败：${item.rel} · ${item.error}`, 'err')
  } catch (err) {
    item.status = 'error'
    item.error = (err && err.message) || String(err)
    updateRow(item)
    toast('重转失败：' + item.error, true)
  }
}

/* ---------------- 预览 ---------------- */
function showPlaceholder (title, desc) {
  const ph = $('#preview-placeholder')
  ph.hidden = false
  ph.querySelector('h3').textContent = title
  ph.querySelector('p').textContent = desc
  const frame = $('#preview-frame')
  frame.hidden = true
  frame.removeAttribute('src')
  $('#preview-loading').hidden = true
}

let previewTimer = null
function schedulePreview (delay = 400) {
  clearTimeout(previewTimer)
  previewTimer = setTimeout(() => refreshPreview(), delay)
}

async function refreshPreview () {
  const item = getSelected()
  const seq = ++state.previewSeq
  const loading = $('#preview-loading')

  if (!item) {
    showPlaceholder('选中左侧文件即可预览', '预览使用与导出完全相同的排版样式；封面、目录与正文一起显示。')
    return
  }
  loading.hidden = false
  try {
    const res = await api.preview({ path: item.path, options: state.settings })
    if (seq !== state.previewSeq) return
    if (!res || res.error) {
      showPlaceholder('预览失败', (res && res.error) || '未知错误')
      return
    }
    const frame = $('#preview-frame')
    $('#preview-placeholder').hidden = true
    frame.hidden = false
    frame.onload = () => {
      if (seq === state.previewSeq) loading.hidden = true
    }
    frame.src = res.url
    // 兜底：某些环境下 load 事件不触发
    setTimeout(() => {
      if (seq === state.previewSeq) loading.hidden = true
    }, 4000)
  } catch (err) {
    if (seq !== state.previewSeq) return
    showPlaceholder('预览失败', (err && err.message) || String(err))
  }
}

/* ---------------- 设置面板 ---------------- */
let saveTimer = null
function persist () {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(async () => {
    try {
      const next = await api.setSettings(state.settings)
      if (next) state.settings = next
    } catch (_) { /* 忽略持久化失败 */ }
  }, 250)
}

function changed (refresh = true) {
  persist()
  if (refresh) schedulePreview(500)
}

function setMargin (value) {
  const v = Number(value)
  state.settings.margin = v
  $('#margin-val').textContent = v + ' mm'
  const range = $('#opt-margin')
  range.value = String(v)
  const pct = ((v - 8) / (40 - 8)) * 100
  range.style.setProperty('--p', pct + '%')
}

function initControls () {
  const s = state.settings

  $$('.theme-card').forEach((card) => {
    card.classList.toggle('active', card.dataset.theme === s.theme)
  })
  $('#opt-pageSize').value = s.pageSize
  setMargin(s.margin)
  $('#opt-fontSize').value = s.fontSize
  $('#opt-lineHeight').value = s.lineHeight
  $('#opt-cover').checked = !!s.cover
  $('#opt-toc').checked = !!s.toc
  $('#opt-pageNumbers').checked = !!s.pageNumbers
  $('#opt-numberedHeadings').checked = !!s.numberedHeadings
  $('#opt-engine').value = s.engine
  $('#opt-pandocPath').value = s.pandocPath || ''
  $('#opt-tectonicPath').value = s.tectonicPath || ''
  $('#opt-outDir').value = s.outDir || ''
  $('#opt-askOutDir').checked = !!s.askOutDir
  renderRecentDirs()
  updateOutChip()
  $('#opt-overwrite').checked = !!s.overwrite
  $('#opt-concurrency').value = String(s.concurrency)
}

function bindControls () {
  $$('.theme-card').forEach((card) => {
    card.addEventListener('click', () => {
      state.settings.theme = card.dataset.theme
      $$('.theme-card').forEach((c) => c.classList.toggle('active', c === card))
      changed()
    })
  })

  $('#opt-pageSize').addEventListener('change', (e) => {
    state.settings.pageSize = e.target.value
    changed()
  })
  $('#opt-margin').addEventListener('input', (e) => {
    setMargin(e.target.value)
    changed()
  })
  $('#opt-fontSize').addEventListener('change', (e) => {
    state.settings.fontSize = Math.min(20, Math.max(8, Number(e.target.value) || 11))
    e.target.value = state.settings.fontSize
    changed()
  })
  $('#opt-lineHeight').addEventListener('change', (e) => {
    state.settings.lineHeight = Math.min(2.6, Math.max(1.2, Number(e.target.value) || 1.8))
    e.target.value = state.settings.lineHeight
    changed()
  })

  const toggles = [
    ['#opt-cover', 'cover'],
    ['#opt-toc', 'toc'],
    ['#opt-pageNumbers', 'pageNumbers'],
    ['#opt-numberedHeadings', 'numberedHeadings']
  ]
  for (const [sel, key] of toggles) {
    $(sel).addEventListener('change', (e) => {
      state.settings[key] = e.target.checked
      changed()
    })
  }

  for (const key of ['pandocPath', 'tectonicPath']) {
    const el = $(key === 'pandocPath' ? '#opt-pandocPath' : '#opt-tectonicPath')
    el.addEventListener('change', () => {
      state.settings[key] = el.value.trim()
      changed(false)
      checkEnv()
    })
  }

  $('#opt-engine').addEventListener('change', (e) => {
    state.settings.engine = e.target.value
    if (e.target.value === 'latex' && !state.latexReady) {
      toast('LaTeX 未安装，转换时将自动回退到 Chromium')
    }
    changed(false)
  })

  $('#opt-overwrite').addEventListener('change', (e) => {
    state.settings.overwrite = e.target.checked
    changed(false)
  })
  $('#opt-concurrency').addEventListener('change', (e) => {
    state.settings.concurrency = Number(e.target.value)
    changed(false)
  })

  $('#btn-outdir').addEventListener('click', pickOutDir)
  $('#out-chip-btn').addEventListener('click', pickOutDir)
  $('#btn-open-out').addEventListener('click', () => {
    if (state.settings.outDir) api.openPath(state.settings.outDir)
  })
  $('#opt-outDir').addEventListener('change', (e) => {
    setOutDir(e.target.value, false)
  })
  $('#opt-askOutDir').addEventListener('change', (e) => {
    state.settings.askOutDir = e.target.checked
    changed(false)
  })

  $('#btn-latex-install').addEventListener('click', installLatex)
}

/* ---------------- 环境 / LaTeX ---------------- */
async function checkEnv () {
  const chip = $('#engine-chip')
  try {
    const env = await api.envCheck()
    state.env = env
    const L = (env && env.latex) || {}
    state.latexReady = !!(L.ok && L.pandocVersion)
    chip.classList.remove('warn')
    if (state.latexReady) {
      chip.textContent = `Chromium + LaTeX 就绪`
      $('#latex-hint').textContent = `LaTeX 可用：pandoc ${L.pandocVersion}${L.tectonicVersion ? ' · tectonic ' + L.tectonicVersion : ''}`
    } else {
      chip.textContent = 'Chromium 引擎就绪'
      $('#latex-hint').textContent = 'LaTeX 未安装：点下方按钮自动下载 pandoc + tectonic。未安装时自动使用 Chromium 模板排版。'
    }
  } catch (err) {
    chip.classList.add('warn')
    chip.textContent = '引擎检测失败'
    $('#latex-hint').textContent = '无法检测 LaTeX 环境：' + ((err && err.message) || String(err))
  }
}

async function installLatex () {
  const btn = $('#btn-latex-install')
  const prog = $('#latex-progress')
  const fill = $('#latex-progress-fill')
  btn.disabled = true
  btn.textContent = '下载中…'
  prog.hidden = false
  fill.style.width = '0%'
  logLine('开始安装便携版 LaTeX 引擎（pandoc + tectonic）…', 'dim')
  try {
    const res = await api.latexInstall()
    if (res && res.ok) {
      toast('LaTeX 引擎安装完成')
      logLine('LaTeX 引擎安装完成', 'ok')
      fill.style.width = '100%'
    } else {
      toast('安装失败：' + ((res && res.error) || '未知错误'), true)
      logLine('安装失败：' + ((res && res.error) || '未知错误'), 'err')
    }
  } catch (err) {
    toast('安装失败：' + ((err && err.message) || String(err)), true)
  } finally {
    btn.disabled = false
    btn.textContent = '安装 LaTeX 引擎'
    setTimeout(() => { prog.hidden = true }, 1200)
    checkEnv()
  }
}

/* ---------------- 进度 / 状态 ---------------- */
function setProgress (done, total) {
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0
  $('#progress-fill').style.width = pct + '%'
  $('#progress-text').textContent = `${done} / ${total}`
}

function setStatus (text, kind = '') {
  $('#status-text').textContent = text
  $('#status-dot').className = 'status-dot' + (kind ? ' ' + kind : '')
}

/* ---------------- 添加文件 / 启动 ---------------- */
async function addPaths (paths) {
  if (!paths || !paths.length) return
  let res = null
  try {
    res = await api.scanPaths(paths)
  } catch (err) {
    toast('读取失败：' + ((err && err.message) || String(err)), true)
    return
  }
  if (!res || !res.items || !res.items.length) {
    toast('没有找到 Markdown 文件', true)
    return
  }
  const known = new Set(state.items.map((it) => it.path))
  let added = 0
  for (const it of res.items) {
    if (!it || !it.path || known.has(it.path)) continue
    known.add(it.path)
    state.items.push({
      id: 'f' + (++state.seq),
      path: it.path,
      rel: it.rel || basename(it.path),
      name: it.name || basename(it.path),
      size: it.size || 0,
      checked: true,
      status: 'pending',
      outPath: '',
      pages: 0,
      error: ''
    })
    added += 1
  }
  if (!state.root) state.root = res.root || ''
  if (!state.settings.outDir && res.suggestedOutDir) {
    setOutDir(res.suggestedOutDir, true)
    persist()
  }
  renderFiles()
  if (added) {
    toast(`已添加 ${added} 个 Markdown 文件`)
    if (!state.selectedId) select(state.items[0].id)
    else updateOpenPdfButton()
  } else {
    toast('这些文件已经在列表里了')
  }
}

/* ---------------- 导出目录 ---------------- */
function shortDir (p) {
  if (!p) return '导出：未设置'
  const clean = p.replace(/[\\/]+$/, '')
  const base = clean.split(/[\\/]/).pop() || clean
  return `导出：${base}`
}

function updateOutChip () {
  const chip = $('#out-chip')
  const btn = $('#out-chip-btn')
  if (!chip || !btn) return
  chip.textContent = shortDir(state.settings.outDir)
  btn.title = state.settings.outDir || '点击选择导出目录'
  btn.classList.toggle('unset', !state.settings.outDir)
  const open = $('#btn-open-out')
  if (open) open.disabled = !state.settings.outDir
}

function renderRecentDirs () {
  const list = $('#recent-outdirs')
  if (!list) return
  list.innerHTML = ''
  ;(state.settings.recentOutDirs || []).forEach((dir) => {
    const opt = document.createElement('option')
    opt.value = dir
    list.appendChild(opt)
  })
}

function setOutDir (raw, quiet) {
  const dir = String(raw || '').trim().replace(/[\\/]+$/, '') || ''
  state.settings.outDir = dir
  const input = $('#opt-outDir')
  if (input && input.value !== dir) input.value = dir
  if (dir) {
    const recent = [dir].concat((state.settings.recentOutDirs || []).filter((d) => d !== dir)).slice(0, 6)
    state.settings.recentOutDirs = recent
    renderRecentDirs()
  }
  updateOutChip()
  if (!quiet) changed(false)
}

async function pickOutDir () {
  const dir = await api.chooseOutDir(state.settings.outDir || '')
  if (dir) setOutDir(dir)
}

async function start () {
  if (state.running) return
  const items = state.items.filter((it) => it.checked)
  if (!items.length) {
    toast('请先勾选要转换的文件')
    return
  }
  if (!state.settings.outDir || state.settings.askOutDir) {
    const dir = await api.chooseOutDir(state.settings.outDir || '')
    if (!dir) {
      toast(state.settings.outDir ? '已取消转换' : '需要先选择导出目录')
      return
    }
    setOutDir(dir)
  }

  items.forEach((it) => {
    it.status = 'pending'
    it.error = ''
    it.outPath = ''
    it.pages = 0
    updateRow(it)
  })

  state.running = true
  state.batch = { total: items.length, done: 0, ok: 0, failed: 0 }
  setProgress(0, items.length)
  setStatus(`正在准备 ${items.length} 个文件…`, 'running')
  updateSelectionUi()
  switchTab('log')
  logLine(`输出目录：${state.settings.outDir}`, 'dim')

  let res = null
  try {
    res = await api.startJobs({
      items: items.map((it) => ({ id: it.id, path: it.path, rel: it.rel, name: it.name })),
      options: state.settings,
      outDir: state.settings.outDir
    })
  } catch (err) {
    res = { started: false, error: (err && err.message) || String(err) }
  }
  if (!res || !res.started) {
    state.running = false
    setStatus('准备就绪')
    updateSelectionUi()
    toast((res && res.error) || '启动失败', true)
  }
}

/* ---------------- 任务事件 ---------------- */
function relOf (id) {
  const it = findItem(id)
  return it ? it.rel : id
}

function bindJobEvents () {
  api.onJobEvent((ev) => {
    if (!ev || !ev.type) return
    switch (ev.type) {
      case 'batch-start':
        state.batch = { total: ev.total, done: 0, ok: 0, failed: 0 }
        setProgress(0, ev.total)
        setStatus(`转换中 0/${ev.total}`, 'running')
        logLine(`开始转换：${ev.total} 个文件`, 'dim')
        break

      case 'file-start': {
        const it = findItem(ev.id)
        if (it) {
          it.status = 'running'
          updateRow(it)
        }
        setStatus(`转换中：${relOf(ev.id)}`, 'running')
        break
      }

      case 'file-log':
        logLine(`${relOf(ev.id)} · ${ev.line}`, ev.line.startsWith('✗') ? 'err' : (ev.line.startsWith('⚠') ? 'dim' : ''))
        break

      case 'progress':
        state.batch = { total: ev.total, done: ev.done, ok: ev.ok, failed: ev.failed }
        setProgress(ev.done, ev.total)
        setStatus(`转换中 ${ev.done}/${ev.total} · 成功 ${ev.ok} · 失败 ${ev.failed}`, 'running')
        break

      case 'file-end': {
        const it = findItem(ev.id)
        if (it) {
          it.status = ev.status
          it.outPath = ev.outPath || ''
          it.pages = ev.pages || 0
          it.error = ev.error || ''
          updateRow(it)
          if (ev.status === 'done') logLine(`完成：${it.rel} · ${it.pages} 页`, 'ok')
          else if (ev.status === 'error') logLine(`失败：${it.rel} · ${it.error}`, 'err')
          else if (ev.status === 'skipped') logLine(`跳过：${it.rel}（已存在）`, 'dim')
        }
        updateOpenPdfButton()
        break
      }

      case 'batch-done': {
        state.running = false
        setProgress(ev.total, ev.total)
        const secs = ev.ms ? (ev.ms / 1000).toFixed(1) : '0'
        if (ev.cancelled) {
          setStatus(`已停止：完成 ${ev.ok} · 失败 ${ev.failed} · 跳过 ${ev.skipped}`)
          logLine(`批次已停止 · ${secs}s`, 'dim')
        } else if (ev.failed > 0) {
          setStatus(`结束：成功 ${ev.ok} · 失败 ${ev.failed} · 跳过 ${ev.skipped} · ${secs}s`, 'error')
          logLine(`批次结束：${ev.ok} 成功 / ${ev.failed} 失败 / ${ev.skipped} 跳过 · ${secs}s`, 'dim')
          toast(`转换完成，${ev.failed} 个失败`)
        } else {
          setStatus(`完成：${ev.ok} 个 PDF · ${secs}s`, 'done')
          logLine(`批次结束：全部成功 · ${secs}s`, 'ok')
          toast(`全部完成，共 ${ev.ok} 个 PDF`)
        }
        updateSelectionUi()
        break
      }

      case 'batch-cancelled':
        logLine('收到停止请求，正在结束进行中的文件…', 'dim')
        break

      case 'batch-error':
        state.running = false
        setStatus('批次异常')
        updateSelectionUi()
        toast('批次异常：' + (ev.error || '未知错误'), true)
        logLine('批次异常：' + (ev.error || '未知错误'), 'err')
        break

      default:
        break
    }
  })

  api.onLatexProgress((p) => {
    if (!p) return
    if (typeof p.percent === 'number') {
      $('#latex-progress').hidden = false
      $('#latex-progress-fill').style.width = p.percent + '%'
    }
    if (p.text) {
      const label = { downloading: '下载', extracting: '解压', done: '完成' }[p.stage] || p.stage || ''
      logLine(`LaTeX ${label}：${p.text}`, 'dim')
    }
  })
}

/* ---------------- 标签页 ---------------- */
function switchTab (name) {
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name))
  $('#preview-wrap').hidden = name !== 'preview'
  $('#log-wrap').hidden = name !== 'log'
}

/* ---------------- 事件绑定 ---------------- */
function bindUi () {
  $('#btn-add-files').addEventListener('click', async () => {
    const res = await api.addFiles()
    if (res) addPaths(res)
  })
  $('#btn-add-folder').addEventListener('click', async () => {
    const res = await api.addFolder()
    if (res) addPaths(res)
  })

  $('#check-all').addEventListener('change', (e) => {
    const on = e.target.checked
    state.items.forEach((it) => { it.checked = on })
    renderFiles()
  })

  $('#btn-clear').addEventListener('click', () => {
    if (state.running) {
      toast('转换进行中，不能清空')
      return
    }
    state.items = []
    state.selectedId = null
    renderFiles()
    showPlaceholder('选中左侧文件即可预览', '预览使用与导出完全相同的排版样式；封面、目录与正文一起显示。')
    setStatus('准备就绪')
    setProgress(0, 0)
  })

  $('#btn-start').addEventListener('click', start)
  $('#btn-cancel').addEventListener('click', async () => {
    await api.cancelJobs()
    toast('正在停止…')
  })

  $('#btn-refresh').addEventListener('click', () => refreshPreview())

  $('#btn-open-pdf').addEventListener('click', () => {
    const item = getSelected()
    if (item && item.outPath) api.openPath(item.outPath)
    else toast('该文件还没有生成 PDF')
  })

  $$('.tab').forEach((tab) => {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab))
  })

  $('#btn-save-log').addEventListener('click', async () => {
    const text = $('#log-text').innerText
    const p = await api.saveLog(text)
    if (p) toast('日志已保存')
  })
  $('#btn-clear-log').addEventListener('click', () => {
    $('#log-text').replaceChildren()
  })

  /* 拖拽 */
  const dz = $('#dropzone')
  let dragDepth = 0
  window.addEventListener('dragenter', (e) => {
    e.preventDefault()
    dragDepth += 1
    dz.classList.add('hot')
  })
  window.addEventListener('dragover', (e) => e.preventDefault())
  window.addEventListener('dragleave', (e) => {
    e.preventDefault()
    dragDepth = Math.max(0, dragDepth - 1)
    if (dragDepth === 0) dz.classList.remove('hot')
  })
  window.addEventListener('drop', async (e) => {
    e.preventDefault()
    dragDepth = 0
    dz.classList.remove('hot')
    const files = Array.from((e.dataTransfer && e.dataTransfer.files) || [])
    const paths = files.map((f) => api.pathForFile(f)).filter(Boolean)
    if (paths.length) addPaths(paths)
  })

  /* 快捷键 */
  window.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.key.toLowerCase() === 'o' && !e.shiftKey) {
      e.preventDefault()
      $('#btn-add-files').click()
    } else if (mod && e.shiftKey && e.key.toLowerCase() === 'o') {
      e.preventDefault()
      $('#btn-add-folder').click()
    } else if (mod && e.key === 'Enter') {
      e.preventDefault()
      if (!state.running) start()
    }
  })
}

/* ---------------- 启动 ---------------- */
async function boot () {
  if (!api) {
    document.body.innerHTML = '<div style="padding:48px;font:14px/1.8 sans-serif;color:#444">请通过 Electron 启动本应用：<code>npm start</code></div>'
    return
  }
  try {
    const s = await api.getSettings()
    state.settings = s || {}
  } catch (err) {
    state.settings = {}
    toast('读取设置失败：' + ((err && err.message) || String(err)), true)
  }
  initControls()
  bindControls()
  bindJobEvents()
  bindUi()
  renderFiles()
  checkEnv()
  setStatus('准备就绪')
  setProgress(0, 0)
  logLine('MD2PDF Studio 已就绪', 'dim')
}

boot()
