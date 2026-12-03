'use strict'

/**
 * 排版主题。每个主题只描述「气质」，具体字号/行距/页边距由用户设置覆盖。
 * 所有样式都走 CSS，Chromium 打印与预览共用同一份。
 */

const THEMES = {
  zhengwen: {
    id: 'zhengwen',
    name: '正文',
    desc: '衬线正文 · 首行缩进 · 墨绿点缀',
    bodyFont: '"Noto Serif CJK SC","Source Han Serif SC","Songti SC","SimSun",serif',
    headFont: '"Noto Sans CJK SC","Source Han Sans SC","PingFang SC",sans-serif',
    accent: '#2f5d50',
    accentSoft: '#eef4f1',
    text: '#1f2328',
    muted: '#5b636b',
    rule: '#dfe3e0',
    indent: true,
    justify: false,
    h1Style: 'rule',
    quoteStyle: 'tint'
  },
  baogao: {
    id: 'baogao',
    name: '报告',
    desc: '无衬线 · 紧凑 · 藏蓝标题',
    bodyFont: '"Noto Sans CJK SC","Source Han Sans SC","PingFang SC","Microsoft YaHei",sans-serif',
    headFont: '"Noto Sans CJK SC","Source Han Sans SC","PingFang SC",sans-serif',
    accent: '#1f4e79',
    accentSoft: '#eef3f9',
    text: '#1f2328',
    muted: '#5b636b',
    rule: '#dde3ea',
    indent: false,
    justify: false,
    h1Style: 'bar',
    quoteStyle: 'bar'
  },
  lunwen: {
    id: 'lunwen',
    name: '论文',
    desc: '宋体 · 两端对齐 · 章起新页',
    bodyFont: '"Noto Serif CJK SC","Source Han Serif SC","Songti SC","SimSun",serif',
    headFont: '"Noto Sans CJK SC","Source Han Sans SC","PingFang SC",sans-serif',
    accent: '#333333',
    accentSoft: '#f4f4f2',
    text: '#1a1a1a',
    muted: '#555555',
    rule: '#cfcfcf',
    indent: true,
    justify: true,
    h1Style: 'center',
    quoteStyle: 'plain',
    chapterBreak: true
  },
  gzh: {
    id: 'gzh',
    name: '公众号',
    desc: '无衬线 · 宽松 · 朱红强调',
    bodyFont: '"Noto Sans CJK SC","Source Han Sans SC","PingFang SC","Microsoft YaHei",sans-serif',
    headFont: '"Noto Sans CJK SC","Source Han Sans SC","PingFang SC",sans-serif',
    accent: '#c0392b',
    accentSoft: '#fdf3f1',
    text: '#232323',
    muted: '#666666',
    rule: '#ece4e2',
    indent: false,
    justify: false,
    h1Style: 'pill',
    quoteStyle: 'bar'
  }
}

function getTheme (id) {
  return THEMES[id] || THEMES.zhengwen
}

function pageDimensions (size) {
  const map = {
    A3: [297, 420],
    A4: [210, 297],
    A5: [148, 210],
    B5: [176, 250],
    Letter: [215.9, 279.4]
  }
  const d = map[size] || map.A4
  return { widthMm: d[0], heightMm: d[1] }
}

/**
 * 生成整套打印 CSS。margin 由 printToPDF 传入（英寸），
 * 这里的 @page 主要用于预览和兜底。
 */
function buildCss (settings, theme) {
  const t = theme || getTheme(settings.theme)
  const fs = Number(settings.fontSize) || 11
  const lh = Number(settings.lineHeight) || 1.8
  const m = Number(settings.margin) || 20
  const dim = pageDimensions(settings.pageSize)
  const numbered = !!settings.numberedHeadings

  return `
:root{
  --accent:${t.accent};
  --accent-soft:${t.accentSoft};
  --text:${t.text};
  --muted:${t.muted};
  --rule:${t.rule};
  --body-font:${t.bodyFont};
  --head-font:${t.headFont};
}
@page{ size:${dim.widthMm}mm ${dim.heightMm}mm; margin:${m}mm; }
*{ box-sizing:border-box; }
html,body{ margin:0; padding:0; background:#fff; }
body{
  font-family:var(--body-font);
  font-size:${fs}pt;
  line-height:${lh};
  color:var(--text);
  ${t.justify ? 'text-align:justify;' : ''}
  -webkit-print-color-adjust:exact;
  print-color-adjust:exact;
}
a{ color:var(--accent); text-decoration:none; }
p{ margin:0 0 .55em; ${t.indent ? 'text-indent:2em;' : ''} orphans:3; widows:3; }
h1,h2,h3,h4,h5,h6{ font-family:var(--head-font); line-height:1.35; color:var(--text); break-after:avoid; page-break-after:avoid; }
h1{ font-size:${(fs * 1.85).toFixed(2)}pt; margin:0 0 .9em; letter-spacing:.01em; }
h2{ font-size:${(fs * 1.42).toFixed(2)}pt; margin:1.9em 0 .7em; }
h3{ font-size:${(fs * 1.18).toFixed(2)}pt; margin:1.6em 0 .55em; }
h4{ font-size:${fs}pt; margin:1.3em 0 .45em; }
h5,h6{ font-size:${(fs * .95).toFixed(2)}pt; color:var(--muted); margin:1.1em 0 .35em; }

/* 标题装饰 */
${t.h1Style === 'rule' ? 'h1{ padding-bottom:.35em; border-bottom:1.5px solid var(--rule); }' : ''}
${t.h1Style === 'bar' ? 'h1{ padding-left:.55em; border-left:5px solid var(--accent); }' : ''}
${t.h1Style === 'center' ? 'h1{ text-align:center; margin:0 0 1.2em; }' : ''}
${t.h1Style === 'pill' ? 'h1{ display:inline-block; padding:.12em .6em; background:var(--accent); color:#fff; border-radius:.25em; }' : ''}
h2{ ${t.h1Style === 'center' ? 'text-align:center;' : ''} }

ul,ol{ margin:.2em 0 .9em; padding-left:1.7em; }
li{ margin:.18em 0; }
li > p{ text-indent:0; }
li > ul,li > ol{ margin:.15em 0; }

blockquote{
  margin:1em 0; padding:.6em .95em; color:var(--muted);
  ${t.quoteStyle === 'tint' ? 'background:var(--accent-soft); border-left:3px solid var(--accent);' : ''}
  ${t.quoteStyle === 'bar' ? 'border-left:3px solid var(--rule);' : ''}
  ${t.quoteStyle === 'plain' ? 'border-left:none; padding-left:0;' : ''}
}
blockquote p{ text-indent:0; margin:.2em 0; }

hr{ border:none; border-top:1px solid var(--rule); margin:1.6em 0; }

code{
  font-family:"JetBrains Mono","Noto Sans Mono CJK SC","Cascadia Code",Consolas,monospace;
  font-size:.9em; background:#f3f4f2; padding:.12em .32em; border-radius:3px;
  ${t.id === 'gzh' ? 'color:#b3372a; background:#faf1ef;' : ''}
}
pre{
  margin:.9em 0; padding:.8em .95em; background:#f7f8f6; border:1px solid var(--rule);
  border-radius:6px; overflow:hidden; white-space:pre-wrap; word-break:break-word;
  font-size:${(fs * .86).toFixed(2)}pt; line-height:1.55; break-inside:avoid;
}
pre code{ background:none; padding:0; font-size:1em; color:inherit; }

table{
  width:100%; border-collapse:collapse; margin:1em 0;
  font-size:${(fs * .9).toFixed(2)}pt; break-inside:auto;
}
thead{ display:table-header-group; }
tr{ break-inside:avoid; }
th,td{ border:1px solid var(--rule); padding:.42em .6em; text-align:left; vertical-align:top; }
th{ background:var(--accent-soft); font-family:var(--head-font); font-weight:600; }

img{ max-width:100%; height:auto; display:block; margin:1em auto; break-inside:avoid; }
figure{ margin:1em 0; }
figcaption{ text-align:center; font-size:.86em; color:var(--muted); }

.math-tex svg{ max-width:100%; height:auto; vertical-align:middle; }
.math-block{ display:block; text-align:center; margin:1em 0; break-inside:avoid; }
pre.mermaid{ background:transparent; border:none; text-align:center; }
pre.mermaid svg{ max-width:100%; height:auto; }

.footnotes{ margin-top:2.4em; padding-top:.7em; border-top:1px solid var(--rule); font-size:.88em; color:var(--muted); }
.footnotes p{ text-indent:0; }
.footnote-ref a{ padding:0 .15em; }

/* 可选章节编号 */
${numbered ? `
.md-body{ counter-reset:h1; }
.md-body h1{ counter-reset:h2; }
.md-body h1::before{ counter-increment:h1; content:counter(h1) "　"; }
.md-body h2{ counter-reset:h3; }
.md-body h2::before{ counter-increment:h2; content:counter(h1) "." counter(h2) "　"; }
.md-body h3::before{ counter-increment:h3; content:counter(h1) "." counter(h2) "." counter(h3) "　"; }
` : ''}

${t.chapterBreak ? '.md-body h1{ break-before:page; } .md-body h1:first-of-type{ break-before:auto; }' : ''}

/* ---------- 封面 ---------- */
.cover{ page-break-after:always; break-after:page; height:100%; display:flex; flex-direction:column; justify-content:center; }
.cover-inner{ padding:0 4mm; }
.cover .kicker{ font-family:var(--head-font); font-size:${(fs * .82).toFixed(2)}pt; letter-spacing:.28em; color:var(--accent); text-transform:uppercase; margin-bottom:1.6em; }
.cover h1.cover-title{ font-size:${(fs * 2.6).toFixed(2)}pt; line-height:1.35; font-weight:700; margin:0 0 .55em; letter-spacing:.01em; break-before:auto; border:none; padding:0; }
.cover .cover-sub{ font-size:${(fs * 1.12).toFixed(2)}pt; color:var(--muted); margin:0 0 2.2em; }
.cover .cover-rule{ width:64mm; height:3px; background:var(--accent); margin:0 0 2.2em; }
.cover .cover-meta{ font-family:var(--head-font); font-size:${(fs * .95).toFixed(2)}pt; color:var(--muted); line-height:2; }
.cover .cover-meta b{ color:var(--text); font-weight:600; }
.cover .cover-foot{ position:absolute; bottom:18mm; left:0; right:0; text-align:center; font-size:${(fs * .78).toFixed(2)}pt; color:#9aa0a6; letter-spacing:.1em; }

/* ---------- 目录 ---------- */
.toc{ page-break-after:always; break-after:page; }
.toc h1.toc-title{ font-size:${(fs * 1.5).toFixed(2)}pt; text-align:center; margin:0 0 1.6em; letter-spacing:.2em; border:none; padding:0; }
.toc ol{ list-style:none; margin:0; padding:0; }
.toc li{ margin:0; padding:0; }
.toc-row{ display:flex; align-items:baseline; gap:.35em; padding:.22em 0; }
.toc-row .fill{ flex:1 1 auto; border-bottom:1px dotted #c8c8c8; transform:translateY(-3px); min-width:1.2em; }
.toc-row .pg{ font-variant-numeric:tabular-nums; color:var(--muted); font-size:.9em; min-width:1.6em; text-align:right; }
.toc .lv1 > .toc-row{ font-family:var(--head-font); font-weight:600; margin-top:.55em; }
.toc .lv2 > .toc-row{ padding-left:1.4em; }
.toc .lv3 > .toc-row{ padding-left:2.8em; font-size:.94em; color:var(--muted); }
.toc .lv3 > .toc-row .pg{ color:var(--muted); }

/* ---------- 预览专用 ---------- */
body.preview{ background:#e9e9e4; padding:20px 18px; }
body.preview .page{
  width:min(100%, ${dim.widthMm}mm); min-height:auto; background:#fff; margin:0 auto 20px;
  padding:${m}mm; box-shadow:0 2px 18px rgba(0,0,0,.12); position:relative;
}
body.preview .page.cover-page{ display:flex; flex-direction:column; justify-content:center; }
body.preview .toc{ page-break-after:auto; }
body.preview .cover{ page-break-after:auto; }
@media print{
  body.preview{ background:#fff; padding:0; }
  body.preview .page{ box-shadow:none; margin:0; padding:0; width:auto; min-height:0; }
}
`
}

module.exports = { THEMES, getTheme, buildCss, pageDimensions }
