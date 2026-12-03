'use strict'

const fs = require('fs')
const fsp = require('fs/promises')
const path = require('path')

const engine = require('./engine')

function safeRel (rel) {
  const parts = String(rel || '').split(/[\\/]+/).filter(Boolean)
  const out = []
  for (const p of parts) {
    if (p === '.' ) continue
    if (p === '..') continue
    out.push(p)
  }
  return out.join(path.sep)
}

/** 读取 front matter（标题/作者/日期），没有就退回文件名；LaTeX 引擎直接用这份元数据。 */
function readDocMeta (filePath, fallbackTitle) {
  const meta = { title: fallbackTitle }
  try {
    const matter = require('gray-matter')
    const raw = fs.readFileSync(filePath, 'utf8')
    const data = matter(raw).data || {}
    if (data.title) meta.title = String(data.title)
    if (data.subtitle) meta.subtitle = String(data.subtitle)
    if (data.author) meta.author = String(data.author)
    if (data.date) {
      const d = data.date
      if (d instanceof Date && !isNaN(d)) {
        meta.date = d.toISOString().slice(0, 10)
      } else {
        meta.date = String(d).slice(0, 10)
      }
    }
  } catch (_) {}
  return meta
}

class JobRunner {
  constructor ({ onEvent, tmpDir }) {
    this.onEvent = onEvent || (() => {})
    this.tmpDir = tmpDir
    this.queue = []
    this.cancelled = false
    this.running = 0
    this.active = new Set()
    this.state = null
  }

  emit (payload) {
    try { this.onEvent(payload) } catch (_) {}
  }

  cancel () {
    this.cancelled = true
    this.emit({ type: 'batch-cancelled' })
  }

  reset () {
    this.cancelled = false
  }

  /**
   * @param {{items:Array<{id,path,rel}>, options:object, outDir:string}} payload
   */
  async start (payload) {
    const items = (payload.items || []).filter((i) => i && i.path)
    const options = payload.options || {}
    const outDir = payload.outDir || options.outDir
    this.reset()

    const tasks = items.map((i) => ({
      id: i.id || i.path,
      path: i.path,
      rel: safeRel(i.rel || path.basename(i.path)),
      status: 'pending',
      logs: [],
      pages: null,
      ms: null,
      engine: null,
      error: null,
      warnings: []
    }))

    this.state = { options, outDir, tasks, startedAt: Date.now() }
    this.emit({ type: 'batch-start', total: tasks.length, outDir })

    const concurrency = Math.max(1, Math.min(4, Number(options.concurrency) || 2))
    const queue = tasks.slice()
    let ok = 0
    let failed = 0
    let skipped = 0
    const finished = []

    const worker = async () => {
      for (;;) {
        if (this.cancelled) return
        const task = queue.shift()
        if (!task) return
        const res = await this.runOne(task, options, outDir)
        finished.push(res)
        if (res.status === 'done') ok++
        else if (res.status === 'skipped') skipped++
        else if (res.status === 'error') failed++
        this.emit({
          type: 'progress',
          done: finished.length,
          total: tasks.length,
          ok,
          failed,
          skipped
        })
      }
    }

    const workers = Array.from({ length: Math.min(concurrency, Math.max(tasks.length, 1)) }, worker)
    await Promise.all(workers)

    const summary = {
      type: 'batch-done',
      total: tasks.length,
      ok,
      failed,
      skipped,
      cancelled: this.cancelled,
      ms: Date.now() - this.state.startedAt,
      results: tasks.map((t) => ({
        id: t.id,
        path: t.path,
        status: t.status,
        outPath: t.outPath || null,
        pages: t.pages,
        ms: t.ms,
        engine: t.engine,
        error: t.error,
        warnings: t.warnings
      }))
    }
    this.emit(summary)
    return summary
  }

  async runOne (task, options, outDir) {
    const t0 = Date.now()
    const base = path.basename(task.path).replace(/\.(md|markdown|mdown|mdx)$/i, '')
    const relPdf = path.join(path.dirname(task.rel), base + '.pdf')
    const outPath = path.resolve(outDir, relPdf)
    task.outPath = outPath

    task.status = 'running'
    this.emit({ type: 'file-start', id: task.id, path: task.path, rel: task.rel, outPath })

    const log = (line) => {
      const text = String(line)
      task.logs.push(text)
      if (task.logs.length > 200) task.logs.shift()
      this.emit({ type: 'file-log', id: task.id, line: text })
    }

    try {
      if (options.overwrite === false && fs.existsSync(outPath)) {
        task.status = 'skipped'
        task.ms = Date.now() - t0
        log('已存在，跳过')
        this.emit({ type: 'file-end', id: task.id, status: 'skipped', outPath, ms: task.ms })
        return task
      }

      const result = await engine.convert(task.path, options, {
        tmpDir: this.tmpDir,
        outPath,
        onLog: log,
        meta: readDocMeta(task.path, base)
      })

      task.status = 'done'
      task.pages = result.pages
      task.ms = result.ms || (Date.now() - t0)
      task.engine = result.engine
      task.warnings = result.warnings || []
      for (const w of task.warnings) log('⚠ ' + w)
      log(`完成：${task.pages} 页 · ${(task.ms / 1000).toFixed(1)}s · ${result.engine}`)
      this.emit({
        type: 'file-end',
        id: task.id,
        status: 'done',
        outPath,
        pages: task.pages,
        ms: task.ms,
        engine: task.engine,
        warnings: task.warnings
      })
    } catch (err) {
      task.status = 'error'
      task.ms = Date.now() - t0
      task.error = (err && err.message) ? err.message : String(err)
      log('✗ ' + task.error)
      this.emit({ type: 'file-end', id: task.id, status: 'error', outPath, error: task.error, ms: task.ms })
    }
    return task
  }

  /** 单文件重转 */
  async retry (id) {
    if (!this.state) throw new Error('没有可重试的批次')
    const task = this.state.tasks.find((t) => t.id === id)
    if (!task) throw new Error('找不到任务：' + id)
    task.status = 'pending'
    task.error = null
    task.logs = []
    this.emit({ type: 'file-start', id: task.id, path: task.path, rel: task.rel, outPath: task.outPath })
    // 重转是用户显式要求，强制覆盖已有输出
    const res = await this.runOne(task, Object.assign({}, this.state.options, { overwrite: true }), this.state.outDir)
    return {
      id: res.id,
      status: res.status,
      outPath: res.outPath,
      pages: res.pages,
      ms: res.ms,
      engine: res.engine,
      error: res.error,
      warnings: res.warnings
    }
  }
}

module.exports = { JobRunner, safeRel }
