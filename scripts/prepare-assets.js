'use strict'

/**
 * 把渲染所需的第三方前端资源复制到 assets/vendor。
 * 这些文件由 HTML 页面通过 <script src> / <link rel=stylesheet> 直接加载，
 * 不参与打包，也不从 node_modules 现场读取（避免 asar 打包后路径变化）。
 *
 * 既可以当命令跑（npm run prepare-assets），也可以被主进程在启动时调用。
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const NM = path.join(ROOT, 'node_modules')
const OUT = path.join(ROOT, 'assets', 'vendor')

const first = (...candidates) => candidates.map((c) => path.join(NM, c)).find((p) => fs.existsSync(p)) || null

const ASSETS = [
  {
    name: 'mermaid.min.js',
    required: true,
    src: first('mermaid/dist/mermaid.min.js')
  },
  {
    name: 'tex-svg.js',
    required: true,
    src: first('mathjax/tex-svg.js', 'mathjax/es5/tex-svg.js', 'mathjax/dist/tex-svg.js')
  },
  {
    name: 'hljs-github.css',
    required: true,
    src: first('highlight.js/styles/github.min.css')
  },
  {
    name: 'hljs-github-dark.css',
    required: false,
    src: first('highlight.js/styles/github-dark.min.css')
  }
]

/** 缺什么补什么；已存在且非空则跳过。返回 { ok, failed, report } */
function ensureAssets ({ force = false } = {}) {
  fs.mkdirSync(OUT, { recursive: true })
  let failed = 0
  const report = []

  for (const asset of ASSETS) {
    const dest = path.join(OUT, asset.name)
    const exists = fs.existsSync(dest) && fs.statSync(dest).size > 0
    if (exists && !force) {
      report.push(`· ${asset.name} 已存在`)
      continue
    }
    if (!asset.src) {
      report.push(`${asset.required ? '✗' : '–'} ${asset.name} 源文件缺失`)
      if (asset.required) failed += 1
      continue
    }
    try {
      fs.copyFileSync(asset.src, dest)
      const size = fs.statSync(dest).size
      report.push(`✓ ${asset.name}  ${(size / 1024).toFixed(0)} KB  ← ${path.relative(ROOT, asset.src)}`)
    } catch (err) {
      report.push(`✗ ${asset.name} 复制失败：${err.message}`)
      failed += 1
    }
  }

  return { ok: failed === 0, failed, report }
}

if (require.main === module) {
  const { ok, report } = ensureAssets({ force: process.argv.includes('--force') })
  console.log('资源准备：')
  for (const line of report) console.log('  ' + line)
  if (!ok) {
    console.error('\n有必需资源缺失，页面中的公式或图表将无法渲染。请先执行 npm install。')
    process.exit(1)
  }
  console.log('\n完成 → ' + path.relative(ROOT, OUT))
}

module.exports = { ensureAssets, ASSETS, OUT }
