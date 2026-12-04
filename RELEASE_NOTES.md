# v1.0.1 — 指定导出目录

## 新增

- **导出目录可以自己指定了**：底部状态栏常驻「导出：xxx」，点一下就能换目录；右侧「导出目录」输入框支持直接输入或粘贴路径（`~` 会展开），并记住最近 6 个目录。
- 「打开目录」按钮：转换完直接在文件管理器里打开导出位置。
- 「每次转换前询问目录」开关：勾上后每次点开始都会先弹目录选择框，适合一次一次性整理不同项目。

## 修复

- **打包后目录页码丢失**：AppImage 里子进程脚本在 `resources/scripts`，require 不到 asar 内的 `engine/toc`，导致「目录生成失败」、目录页缺失。主进程现在把 toc 模块绝对路径传给子进程；同时 `toc.js` 在没有 electron 运行时（ELECTRON_RUN_AS_NODE）下也能安全加载。包内实测恢复为 4 页（封面 + 目录真页码 + 正文 2 页）。

## 下载

- `MD2PDF-Studio-1.0.1-x86_64.AppImage`（269MB，内置 pandoc 3.14 + tectonic 0.15.0 + 23MB TeX 热缓存，离线可用）

```bash
chmod +x MD2PDF-Studio-1.0.1-x86_64.AppImage
./MD2PDF-Studio-1.0.1-x86_64.AppImage                          # 有 FUSE2
./MD2PDF-Studio-1.0.1-x86_64.AppImage --appimage-extract-and-run  # 无 FUSE2
```

## 校验

```
sha256  864232728219609b52d26058a689025ae468df1c40aeb459bd678baae69afa49
```
