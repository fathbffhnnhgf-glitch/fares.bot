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
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node
ENV DATA_DIR=/app/data LOG_LEVEL=silent NODE_OPTIONS=--max-old-space-size=128
CMD ["npm", "start"]
