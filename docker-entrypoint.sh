#!/bin/sh
set -e

# 清理上次异常退出可能残留的 Chromium 锁文件，防止重启后打不开
rm -f /app/data/browser-profile/SingletonLock \
      /app/data/browser-profile/SingletonSocket \
      /app/data/browser-profile/SingletonCookie \
      /tmp/.X99-lock

# 1. 启动虚拟桌面 Xvfb
Xvfb :99 -screen 0 1366x860x24 -ac +extension GLX +render -noreset >/tmp/xvfb.log 2>&1 &
sleep 1

# 2. 启动轻量窗口管理器，确保浏览器与弹窗自适应铺满
DISPLAY=:99 fluxbox >/tmp/fluxbox.log 2>&1 &

# 3. 启动仅容器内部监听的 x11vnc
VNC_ARGS="-display :99 -rfbport 5900 -forever -shared -localhost -noxdamage"
if [ -n "${VNC_PASSWORD:-}" ]; then
  mkdir -p /root/.vnc
  x11vnc -storepasswd "${VNC_PASSWORD}" /root/.vnc/passwd >/dev/null 2>&1
  VNC_ARGS="${VNC_ARGS} -rfbauth /root/.vnc/passwd"
else
  VNC_ARGS="${VNC_ARGS} -nopw"
fi
x11vnc ${VNC_ARGS} >/tmp/x11vnc.log 2>&1 &

# 4. 启动 noVNC WebSocket 代理（供浏览器扫码/核对使用）
websockify --web=/usr/share/novnc "127.0.0.1:${VNC_PORT:-6080}" 127.0.0.1:5900 >/tmp/novnc.log 2>&1 &

# 冷启动时先等远程桌面网页就绪，避免登录后第一次打开只有空白页。
attempt=0
until curl -fsS --max-time 2 "http://127.0.0.1:${VNC_PORT:-6080}/vnc.html" >/dev/null 2>&1; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 30 ]; then
    echo "远程浏览器启动超时，工作台继续提供稿件访问" >&2
    break
  fi
  sleep 1
done

# 5. 前台运行稿流主服务
exec node /app/app.js
