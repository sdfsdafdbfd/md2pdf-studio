'use strict'

const { contextBridge, ipcRenderer, webUtils } = require('electron')

function subscribe (channel, cb) {
  const handler = (_event, data) => cb(data)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api = {
  addFiles: () => ipcRenderer.invoke('dialog:add-files'),
  addFolder: () => ipcRenderer.invoke('dialog:add-folder'),
  scanPaths: (paths) => ipcRenderer.invoke('scan:paths', paths),
  chooseOutDir: (defaultPath) => ipcRenderer.invoke('dialog:out-dir', defaultPath || ''),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  startJobs: (payload) => ipcRenderer.invoke('jobs:start', payload),
  cancelJobs: () => ipcRenderer.invoke('jobs:cancel'),
  retryJob: (id) => ipcRenderer.invoke('jobs:retry', id),
  preview: (payload) => ipcRenderer.invoke('preview:build', payload),
  openPath: (p) => ipcRenderer.invoke('shell:open', p),
  showInFolder: (p) => ipcRenderer.invoke('shell:show-item', p),
  saveLog: (text) => ipcRenderer.invoke('log:save', text),
  envCheck: () => ipcRenderer.invoke('env:check'),
  latexInstall: () => ipcRenderer.invoke('latex:install'),
  appInfo: () => ipcRenderer.invoke('app:info'),
  onJobEvent: (cb) => subscribe('job:event', cb),
  onLatexProgress: (cb) => subscribe('latex:progress', cb),
  pathForFile: (file) => {
    try { return webUtils.getPathForFile(file) } catch (_) { return (file && file.path) || '' }
  }
}

contextBridge.exposeInMainWorld('md2pdf', api)
