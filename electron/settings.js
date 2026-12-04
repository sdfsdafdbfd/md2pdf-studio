'use strict'

const { app } = require('electron')
const fs = require('fs')
const path = require('path')

const DEFAULTS = {
  engine: 'auto',            // auto | chromium | latex
  theme: 'zhengwen',         // zhengwen | baogao | lunwen | gzh
  pageSize: 'A4',            // A4 | A5 | A3 | B5 | Letter
  margin: 20,                // mm
  fontSize: 11,              // pt
  lineHeight: 1.8,
  fontFamily: 'Noto Serif CJK SC',
  headingFont: 'Noto Sans CJK SC',
  cover: true,
  toc: true,
  tocDepth: 3,
  pageNumbers: true,
  codeTheme: 'github',
  concurrency: 2,
  outDir: '',
  overwrite: true,
  askOutDir: false,
  recentOutDirs: [],
  numberedHeadings: false,
  pandocPath: '',
  tectonicPath: '',
  latexAutoInstall: false
}

class Settings {
  constructor () {
    this.file = path.join(app.getPath('userData'), 'settings.json')
    this.data = this.load()
  }

  load () {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      return Object.assign({}, DEFAULTS, raw)
    } catch (_) {
      return Object.assign({}, DEFAULTS)
    }
  }

  get () {
    return this.data
  }

  set (patch) {
    this.data = Object.assign({}, this.data, patch || {})
    this.save()
    return this.data
  }

  save () {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8')
    } catch (err) {
      console.error('[settings] save failed:', err.message)
    }
  }
}

Settings.DEFAULTS = DEFAULTS

module.exports = Settings
