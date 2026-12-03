'use strict'

const latex = require('./latex')
const chromium = require('./chromium')

/**
 * auto:   默认 Chromium（排版模板完整生效），LaTeX 失败不影响
 * latex:  显式使用 LaTeX；不可用或失败时自动回退 Chromium
 * chromium: 强制 Chromium
 */
async function pickEngine (settings, log) {
  if (settings.engine === 'chromium') return { engine: 'chromium', reason: '手动选择 Chromium' }

  const p = await latex.probe(settings)
  if (settings.engine === 'latex') {
    if (p.ok) return { engine: 'latex', reason: p.pandocVersion || 'LaTeX 就绪' }
    log('LaTeX 引擎不可用，回退 Chromium')
    return { engine: 'chromium', reason: 'LaTeX 未安装' }
  }
  return { engine: 'chromium', reason: '默认模板引擎' }
}

async function convert (filePath, settings, ctx) {
  const log = ctx.onLog || (() => {})
  const choice = await pickEngine(settings, log)
  log(`引擎：${choice.engine}（${choice.reason}）`)

  if (choice.engine === 'latex') {
    try {
      const r = await latex.convert(filePath, settings, ctx)
      return Object.assign(r, { engine: 'latex', engineNote: choice.reason })
    } catch (err) {
      log('LaTeX 转换失败，回退 Chromium：' + (err.message || err))
      const r = await chromium.convert(filePath, settings, ctx)
      return Object.assign(r, { engine: 'chromium', engineNote: 'LaTeX 失败后回退', warnings: [].concat(r.warnings || [], ['LaTeX 失败：' + (err.message || err)]) })
    }
  }

  const r = await chromium.convert(filePath, settings, ctx)
  return Object.assign(r, { engine: 'chromium', engineNote: choice.reason })
}

module.exports = { convert, pickEngine, latex, chromium }
