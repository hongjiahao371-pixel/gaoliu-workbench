FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    TZ=Asia/Shanghai \
    LANG=zh_CN.UTF-8 \
    LC_ALL=zh_CN.UTF-8 \
    DISPLAY=:99 \
    HOST=0.0.0.0 \
    PORT=8787 \
    DOCKER_MODE=1 \
    VNC_PORT=6080 \
    CHROME_PATH=/usr/bin/chromium

# 默认使用基础镜像的 Debian 仓库，必要时可指定镜像站主机名。
ARG DEBIAN_MIRROR
RUN if [ -n "$DEBIAN_MIRROR" ]; then \
      sed -i "s|deb.debian.org|$DEBIAN_MIRROR|g" /etc/apt/sources.list.d/debian.sources; \
    fi && \
    apt-get update && \
    apt-get install -y --no-install-recommends \
      curl \
      chromium \
      xvfb \
      fluxbox \
      x11vnc \
      novnc \
      websockify \
      fonts-wqy-zenhei \
      fonts-noto-color-emoji \
      locales \
      tzdata \
      dumb-init \
      ca-certificates && \
    node -v && \
    echo "zh_CN.UTF-8 UTF-8" >> /etc/locale.gen && \
    locale-gen && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY app.js auth.js auth-cli.js remote.js account.js login.html drafts.js draft_guard.js storage.js ai.js style_cloner.js cdp.js wechat_images.js platform.js formatter.js importer.js index.html docker-entrypoint.sh ./
COPY heybox/ ./heybox/

RUN sed -i 's/\r$//' /app/docker-entrypoint.sh && \
    chmod +x /app/docker-entrypoint.sh && \
    mkdir -p /app/data

EXPOSE 8787

ENTRYPOINT ["/usr/bin/dumb-init", "--"]
CMD ["/app/docker-entrypoint.sh"]
