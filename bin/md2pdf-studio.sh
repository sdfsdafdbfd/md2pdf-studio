#!/usr/bin/env bash
# MD2PDF Studio 启动器
#
# 用途：绕开两个常见环境问题
#   1. chrome-sandbox 没有 setuid root（Electron 会直接 SIGTRAP），补 --no-sandbox；
#   2. Wayland 会话下 Electron 的 dmabuf 初始化失败（窗口起不来），走 XWayland。
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ELECTRON="$DIR/node_modules/electron/dist/electron"

if [ ! -x "$ELECTRON" ]; then
  echo "找不到 Electron 可执行文件：$ELECTRON" >&2
  echo "先在项目目录执行：npm install" >&2
  exit 1
fi

ARGS=()
SANDBOX="$DIR/node_modules/electron/dist/chrome-sandbox"
if [ ! -u "$SANDBOX" ]; then
  ARGS+=(--no-sandbox)
fi
if [ "${XDG_SESSION_TYPE:-}" = "wayland" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; then
  ARGS+=(--ozone-platform=x11)
fi

exec "$ELECTRON" "${ARGS[@]}" "$DIR"
