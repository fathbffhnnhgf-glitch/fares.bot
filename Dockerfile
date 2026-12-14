FROM node:22-bookworm-slim
WORKDIR /app

# أدوات التحميل الحديثة على كل المنصات: yt-dlp + ffmpeg + python3
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 python3-pip ffmpeg ca-certificates \
    && pip3 install --no-cache-dir --break-system-packages "yt-dlp[default]==2026.10.26" \
    && apt-get clean && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --chown=node:node *.js *.mjs *.cjs *.json *.md *.txt *.html ./
COPY --chown=node:node start.sh ecosystem.config.cjs ./
RUN mkdir -p /var/data && chown -R node:node /var/data && chmod +x /app/start.sh
USER node
ENV DATA_DIR=/var/data LOG_LEVEL=silent NODE_OPTIONS=--max-old-space-size=128

# Render يعيد تشغيل الحاوية عند فشل العملية؛ start.sh يعيد تشغيل البوت
# داخلياً أيضاً عند الانهيار أو توقف نبض الحياة.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||process.env.WEB_PORT||3000)+'/dashboard/api/healthcheck').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["bash", "start.sh"]
