'use strict'

const fs = require('fs')
const path = require('path')
const { pathToFileURL } = require('url')

const MarkdownIt = require('markdown-it')
const anchor = require('markdown-it-anchor')
const footnote = require('markdown-it-footnote')
const taskLists = require('markdown-it-task-lists')
const sub = require('markdown-it-sub')
const sup = require('markdown-it-sup')
const mark = require('markdown-it-mark')
const deflist = require('markdown-it-deflist')
const hljs = require('highlight.js')
const matter = require('gray-matter')

const { getTheme, buildCss } = require('./themes')

const ROOT = path.join(__dirname, '..', '..')
const VENDOR = path.join(ROOT, 'assets', 'vendor')

const HTML_ESCAPE = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
function esc (s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => HTML_ESCAPE[c])
}

function fileUrl (p) {
  try { return pathToFileURL(p).href } catch (_) { return '' }
}

function vendorUrl (name) {
  const p = path.join(VENDOR, name)
  return fs.existsSync(p) ? fileUrl(p) : ''
}

function slugify (text) {
  return String(text)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}\-_]/gu, '')
    .slice(0, 60) || 'section'
}

function resolveAsset (src, baseDir) {
  if (!src) return src
  const s = String(src).trim()
  if (/^(https?:|data:|file:|mailto:|#)/i.test(s)) return s
  try {
    const clean = decodeURIComponent(s.replace(/^\.\//, ''))
    const abs = path.isAbsolute(clean) ? clean : path.resolve(baseDir, clean)
    return fileUrl(abs)
  } catch (_) {
    return s
  }
}

/* ---------------- 数学公式规则 ---------------- */

function mathInline (state, silent) {
  const start = state.pos
  if (state.src.charCodeAt(start) !== 0x24 /* $ */) return false
  const next = state.src.charAt(start + 1)
  if (!next || next === '$' || /\s/.test(next)) return false

  let pos = start + 1
  const max = state.posMax
  while (pos < max) {
    const ch = state.src.charAt(pos)
    if (ch === '\\') { pos += 2; continue }
    if (ch === '\n') return false
    if (ch === '$') {
      const prev = state.src.charAt(pos - 1)
      const after = state.src.charAt(pos + 1)
      if (prev !== ' ' && after !== '$' && pos > start + 1) {
        if (!silent) {
          const token = state.push('math_inline', 'span', 0)
          token.content = state.src.slice(start + 1, pos)
          token.markup = '$'
        }
        state.pos = pos + 1
        return true
      }
    }
    pos++
  }
  return false
}

function mathBlock (state, startLine, endLine, silent) {
  const pos = state.bMarks[startLine] + state.tShift[startLine]
  const max = state.eMarks[startLine]
  if (pos + 1 >= max) return false
  if (state.src.slice(pos, pos + 2) !== '$$') return false

  const raw = state.src
  let i = pos + 2
  let found = -1
  while (i < raw.length) {
    const at = raw.indexOf('$$', i)
    if (at === -1) break
    if (raw.charAt(at - 1) === '\\') { i = at + 2; continue }
    found = at
    break
  }
  if (found === -1) return false

  // 不允许跨过 endLine 太多（避免吞掉全文）
  const after = raw.slice(0, found).split('\n').length - 1
  if (after > endLine) return false

  if (silent) return true

  const token = state.push('math_block', 'div', 0)
  token.block = true
  token.content = raw.slice(pos + 2, found).replace(/^\n+|\n+$/g, '')
  token.markup = '$$'
  token.map = [startLine, after + 1]

  state.line = after + 1
  return true
}

/* ---------------- Markdown 实例 ---------------- */

function createMarkdown (env) {
  const md = new MarkdownIt({
    html: true,
    linkify: true,
    breaks: false,
    typographer: false,
    highlight (str, lang) {
      if (lang === 'mermaid') return '' // 交给 fence 规则
      if (lang && hljs.getLanguage(lang)) {
        try {
          return `<pre class="hljs"><code>${hljs.highlight(str, { language: lang, ignoreIllegals: true }).value}</code></pre>`
        } catch (_) {}
      }
      return `<pre class="hljs"><code>${esc(str)}</code></pre>`
    }
  })

  md.use(anchor, {
    slugify,
    level: [1, 2, 3, 4, 5, 6],
    permalink: false,
    tabIndex: false
  })
  md.use(footnote)
  md.use(taskLists, { enabled: true, label: true })
  md.use(sub).use(sup).use(mark).use(deflist)

  md.inline.ruler.before('escape', 'math_inline', mathInline)
  md.block.ruler.before('fence', 'math_block', mathBlock, {
    alt: ['paragraph', 'reference', 'blockquote', 'list']
  })

  md.renderer.rules.math_inline = (tokens, idx) => {
    return `<span class="math-tex" data-display="0">${esc(tokens[idx].content)}</span>`
  }
  md.renderer.rules.math_block = (tokens, idx) => {
    return `<div class="math-tex math-block" data-display="1">${esc(tokens[idx].content)}</div>`
  }

  // mermaid / math 围栏
  const defaultFence = md.renderer.rules.fence
  md.renderer.rules.fence = (tokens, idx, options, env2, self) => {
    const token = tokens[idx]
    const info = (token.info || '').trim().split(/\s+/)[0].toLowerCase()
    if (info === 'mermaid') {
      const raw = String(token.content || '')
      return `<pre class="mermaid" data-src="${esc(raw)}">${esc(raw)}</pre>`
    }
    if (info === 'math' || info === 'latex') {
      return `<div class="math-tex math-block" data-display="1">${esc(token.content)}</div>`
    }
    return defaultFence(tokens, idx, options, env2, self)
  }

  // 图片相对路径 -> 绝对 file://
  md.renderer.rules.image = (tokens, idx, options, env2, self) => {
    const token = tokens[idx]
    const src = token.attrGet('src')
    token.attrSet('src', resolveAsset(src, env2.baseDir))
    token.attrSet('loading', 'eager')
    return self.renderToken(tokens, idx, options)
  }

  md.core.ruler.push('md2pdf_check_open', (state) => { state.env.baseDir = env.baseDir })
  return md
}

/* ---------------- 文档构建 ---------------- */

function normalizeDate (d) {
  if (!d) return ''
  if (d instanceof Date) {
    const p = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  }
  return String(d)
}

function collectHeadings (tokens) {
  const out = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.type !== 'heading_open') continue
    const inline = tokens[i + 1]
    if (!inline || inline.type !== 'inline') continue
    const text = inline.children
      .filter((c) => c.type === 'text' || c.type === 'code_inline' || c.type === 'math_inline')
      .map((c) => c.content)
      .join('')
      .trim()
    out.push({ level: Number(t.tag.slice(1)), text, plain: text, id: t.attrGet('id') || '' })
  }
  return out
}

function buildTocTree (headings, depth) {
  const list = headings.filter((h) => h.level >= 1 && h.level <= depth)
  if (!list.length) return null
  const min = Math.min(...list.map((h) => h.level))
  const root = { children: [], level: min - 1 }
  const stack = [root]
  for (const h of list) {
    const node = { text: h.text, id: h.id, level: h.level, page: null, children: [] }
    while (stack.length > 1 && stack[stack.length - 1].level >= h.level) stack.pop()
    stack[stack.length - 1].children.push(node)
    stack.push(node)
  }
  return root.children
}

function tocHtml (tree, pages) {
  if (!tree) return ''
  const render = (nodes, level) => {
    const items = nodes.map((n) => {
      const page = pages ? (pages[n.id] != null ? String(pages[n.id]) : '') : ''
      const title = esc(n.text)
      const inner = `<div class="toc-row"><a class="txt" href="#${esc(n.id)}">${title}</a><span class="fill"></span><span class="pg">${page}</span></div>`
      return `<li class="lv${level}">${inner}${n.children.length ? render(n.children, level + 1) : ''}</li>`
    })
    return `<ol>${items.join('')}</ol>`
  }
  return `<nav class="toc"><h1 class="toc-title">目 录</h1>${render(tree, 1)}</nav>`
}

function coverHtml (meta) {
  const title = esc(meta.title || '未命名文档')
  const sub = meta.subtitle ? `<div class="cover-sub">${esc(meta.subtitle)}</div>` : ''
  const metaRows = []
  if (meta.author) metaRows.push(`<div><b>作者</b>　${esc(meta.author)}</div>`)
  if (meta.date) metaRows.push(`<div><b>日期</b>　${esc(meta.date)}</div>`)
  const kicker = esc(meta.kicker || 'DOCUMENT')
  return `<section class="cover"><div class="cover-inner">
  <div class="kicker">${kicker}</div>
  <h1 class="cover-title">${title}</h1>
  ${sub}
  <div class="cover-rule"></div>
  <div class="cover-meta">${metaRows.join('')}</div>
</div></section>`
}

function docShell ({ title, css, bodyClass, body, extraHead = '', scripts = '' }) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${extraHead}
<style>${css}</style>
</head>
<body class="${bodyClass}">
${body}
${scripts}
</body>
</html>`
}

function prepareScript () {
  return `
<script>
(function () {
  window.__md2pdfState = { done: false, errors: [] };
  var errors = [];
  var finished = false;
  function finish() {
    if (finished) return;
    finished = true;
    window.__md2pdfState = { done: true, errors: errors };
  }
  // 兜底：任何一步卡住（隐藏窗口 / 字体 / 第三方库的 rAF）都不会让转换永久挂起
  setTimeout(function () { errors.push('渲染超时，已跳过未完成的元素'); finish(); }, 20000);
  function withTimeout(promise, ms, label) {
    return Promise.race([
      Promise.resolve(promise),
      new Promise(function (res) { setTimeout(function () { res({ __timeout: label }); }, ms); })
    ]);
  }
  (async function () {
    try {
      if (window.mermaid && document.querySelector('pre.mermaid')) {
        window.mermaid.initialize({
          startOnLoad: false,
          theme: 'neutral',
          securityLevel: 'loose',
          fontFamily: '"Noto Sans CJK SC","PingFang SC",sans-serif',
          flowchart: { htmlLabels: true, useMaxWidth: true }
        });
        var mmNodes = Array.prototype.slice.call(document.querySelectorAll('pre.mermaid'));
        for (var mi = 0; mi < mmNodes.length; mi++) {
          var node = mmNodes[mi];
          var src = node.getAttribute('data-src') || node.textContent || '';
          try {
            var res = await withTimeout(window.mermaid.render('mmd-' + mi + '-' + Date.now(), src), 8000, 'mermaid');
            if (res && res.__timeout) { errors.push('mermaid 渲染超时'); continue; }
            var box = document.createElement('div');
            box.className = 'mermaid-box';
            box.innerHTML = res.svg;
            if (res.bindFunctions) { try { res.bindFunctions(box) } catch (e0) {} }
            node.parentNode.replaceChild(box, node);
          } catch (e1) {
            errors.push('mermaid: ' + (e1 && e1.message ? e1.message : e1));
          }
        }
      }
    } catch (e) { errors.push('mermaid: ' + (e && e.message ? e.message : e)); }

    try {
      if (window.MathJax && document.querySelector('.math-tex')) {
        // MathJax 4 的 tex2svgPromise 在本环境会永久 pending（实测 6s 仍未 resolve），
        // 同步版 tex2svg 只要 startup 完成就能用（实测 16ms）。
        var waited = 0;
        while (typeof window.MathJax.tex2svg !== 'function' &&
               typeof window.MathJax.typesetPromise !== 'function' &&
               waited < 8000) {
          await new Promise(function (res) { setTimeout(res, 50); });
          waited += 50;
        }
        var M = window.MathJax;
        var nodes = Array.prototype.slice.call(document.querySelectorAll('.math-tex'));
        if (typeof M.tex2svg === 'function') {
          for (var i = 0; i < nodes.length; i++) {
            var n = nodes[i];
            var display = n.getAttribute('data-display') === '1';
            try {
              var out = M.tex2svg(n.textContent, { display: display });
              if (display && out && out.style) { out.style.display = 'block'; out.style.textAlign = 'center'; out.style.margin = '0.6em 0'; }
              n.parentNode.replaceChild(out, n);
            } catch (e2) { errors.push('math: ' + (e2 && e2.message ? e2.message : e2)); }
          }
        } else if (typeof M.typesetPromise === 'function') {
          var bs = String.fromCharCode(92);
          for (var j = 0; j < nodes.length; j++) {
            var k = nodes[j];
            var d = k.getAttribute('data-display') === '1';
            k.textContent = d ? bs + '[' + k.textContent + bs + ']' : bs + '(' + k.textContent + bs + ')';
          }
          await withTimeout(M.typesetPromise(nodes), 10000, 'mathjax-typeset');
        }
      }
    } catch (e) { errors.push('mathjax: ' + (e && e.message ? e.message : e)); }

    try {
      // mermaid 渲染后在 body 里留下 tooltip 容器（内含一个「.」），会印到纸上
      var junk = Array.prototype.slice.call(document.querySelectorAll('.mermaidTooltip, [id^="dmmd-"], #dmmd-diagram'));
      for (var q = 0; q < junk.length; q++) {
        if (junk[q] && junk[q].parentNode) junk[q].parentNode.removeChild(junk[q]);
      }
    } catch (e) {}

    try {
      if (document.fonts && document.fonts.ready) {
        await withTimeout(document.fonts.ready, 5000, 'fonts');
      }
    } catch (e) {}

    try {
      var imgs = Array.prototype.slice.call(document.images);
      await withTimeout(Promise.all(imgs.map(function (img) {
        if (img.complete) return null;
        return new Promise(function (res) { img.onload = res; img.onerror = res; setTimeout(res, 8000); });
      })), 10000, 'images');
    } catch (e) {}

    finish();
  })();
})();
</script>`
}

function vendorScripts () {
  const mermaid = vendorUrl('mermaid.min.js')
  const mathjax = vendorUrl('tex-svg.js')
  const parts = []
  if (mermaid) parts.push(`<script src="${mermaid}"></script>`)
  if (mathjax) {
    parts.push(`<script>window.MathJax = { tex: { inlineMath: [['$','$']], displayMath: [['$$','$$']] }, svg: { fontCache: 'local' }, startup: { typeset: false } };</script>`)
    parts.push(`<script src="${mathjax}" async></script>`)
  }
  return parts.join('\n')
}

/**
 * 读取 Markdown 并构建三份文档（封面 / 目录 / 正文）+ 合并预览。
 * @returns {{meta, headings, tocTree, cover, toc, body, preview, warnings}}
 */
function buildDocuments (filePath, settings) {
  const raw = fs.readFileSync(filePath, 'utf8')
  const parsed = matter(raw)
  const fm = parsed.data || {}
  const baseDir = path.dirname(path.resolve(filePath))

  const env = { baseDir }
  const md = createMarkdown(env)
  let tokens = md.parse(parsed.content, env)

  // 标题：front matter > 第一个 h1 > 文件名
  let firstH1 = ''
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type === 'heading_open' && tokens[i].tag === 'h1') {
      const inline = tokens[i + 1]
      if (inline && inline.type === 'inline') firstH1 = inline.content.trim()
      break
    }
  }
  const title = String(fm.title || firstH1 || path.basename(filePath, path.extname(filePath)))
  const date = normalizeDate(fm.date)

  const opts = Object.assign({}, settings)
  if (fm.theme && require('./themes').THEMES[fm.theme]) opts.theme = fm.theme
  if (fm.pageSize) opts.pageSize = fm.pageSize
  if (fm.fontSize) opts.fontSize = fm.fontSize
  if (fm.lineHeight) opts.lineHeight = fm.lineHeight
  if (fm.margin != null) opts.margin = fm.margin
  if (fm.toc === false) opts.toc = false
  if (fm.cover === false) opts.cover = false
  if (fm.numberedHeadings != null) opts.numberedHeadings = !!fm.numberedHeadings

  const showCover = opts.cover !== false
  // 封面已含标题时，去掉正文开头重复的一级标题
  if (showCover) {
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type === 'heading_open' && tokens[i].tag === 'h1') {
        const inline = tokens[i + 1]
        const text = inline && inline.type === 'inline' ? inline.content.trim() : ''
        if (text && text === firstH1 && (text === title || text.replace(/\s/g, '') === String(title).replace(/\s/g, ''))) {
          tokens = tokens.slice(0, i).concat(tokens.slice(i + 3))
        }
        break
      }
    }
  }

  const headings = collectHeadings(tokens)
  const tocTree = buildTocTree(headings, Number(opts.tocDepth) || 3)
  const bodyHtml = md.renderer.render(tokens, md.options, env)

  const theme = getTheme(opts.theme)
  const css = buildCss(opts, theme)
  const hljsCss = vendorUrl(opts.codeTheme === 'github-dark' ? 'hljs-github-dark.css' : 'hljs-github.css')
  const extraHead = [
    hljsCss ? `<link rel="stylesheet" href="${hljsCss}">` : '',
    '<style>.hljs{background:transparent!important;padding:0!important;overflow:visible!important}</style>'
  ].filter(Boolean).join('\n')

  const meta = {
    title,
    subtitle: fm.subtitle || '',
    author: fm.author || '',
    date,
    kicker: fm.kicker || (opts.theme === 'lunwen' ? 'ACADEMIC PAPER' : 'DOCUMENT'),
    source: filePath
  }

  const scripts = vendorScripts() + prepareScript()

  const cover = showCover
    ? docShell({
      title,
      css,
      bodyClass: 'print cover-doc',
      body: coverHtml(meta),
      extraHead,
      scripts: prepareScript()
    })
    : ''

  const toc = opts.toc !== false && tocTree
    ? docShell({
      title: title + ' - 目录',
      css,
      bodyClass: 'print',
      body: tocHtml(tocTree, null),
      extraHead,
      scripts: prepareScript()
    })
    : ''

  const body = docShell({
    title,
    css,
    bodyClass: 'print',
    body: `<article class="md-body">${bodyHtml}</article>`,
    extraHead,
    scripts
  })

  // 预览：封面 + 目录 + 正文合成一页滚动
  const previewParts = []
  if (showCover) previewParts.push(`<div class="page cover-page">${coverHtml(meta)}</div>`)
  if (opts.toc !== false && tocTree) previewParts.push(`<div class="page">${tocHtml(tocTree, null)}</div>`)
  previewParts.push(`<div class="page"><article class="md-body">${bodyHtml}</article></div>`)

  const preview = docShell({
    title,
    css,
    bodyClass: 'preview',
    body: previewParts.join('\n'),
    extraHead,
    scripts
  })

  return { meta, headings, tocTree, cover, toc, body, preview, css, extraHead, options: opts }
}

/** 把页码回填进目录 HTML */
function buildTocWithPages (built, pages) {
  if (!built.tocTree) return built.toc ? buildTocShell(built, pages) : ''
  return buildTocShell(built, pages)
}

function buildTocShell (built, pages) {
  const theme = getTheme(built.options.theme)
  const css = built.css
  return docShell({
    title: built.meta.title + ' - 目录',
    css,
    bodyClass: 'print',
    body: tocHtml(built.tocTree, pages),
    extraHead: built.extraHead || '',
    scripts: prepareScript()
  })
}

module.exports = {
  buildDocuments,
  buildTocShell,
  tocHtml,
  coverHtml,
  esc,
  slugify,
  vendorUrl,
  VENDOR
}
