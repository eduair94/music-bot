# ── Stage 1: Install ALL dependencies (cached unless package*.json changes) ──
FROM node:22-slim AS deps

WORKDIR /app

RUN apt-get update && \
    apt-get install -y --no-install-recommends python3 build-essential && \
    rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm ci

# ── Stage 2: Build TypeScript (re-runs only when source changes) ─────────────
FROM deps AS build

COPY tsconfig.json ./
COPY index.ts ./
COPY commands ./commands
COPY contextMenus ./contextMenus
COPY interfaces ./interfaces
COPY locales ./locales
COPY models ./models
COPY modules ./modules
COPY services ./services
COPY shared ./shared
COPY structs ./structs
COPY utils ./utils

RUN npm run build

# ── Stage 3: Production dependencies only (cached with stage 1) ──────────────
FROM deps AS prod-deps
RUN npm prune --omit=dev

# ── Stage 4: Final slim image ────────────────────────────────────────────────
FROM node:22-slim

WORKDIR /app

COPY update-ytdlp.sh /usr/local/bin/update-ytdlp

RUN chmod +x /usr/local/bin/update-ytdlp && \
    apt-get update && \
    # Noto fonts: the listening card (services/levels/card.ts) prints names in any script.
    apt-get install -y --no-install-recommends ffmpeg python3 python3-pip curl ca-certificates \
      fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji && \
    # yt-dlp nightly, for the latest YouTube fixes
    update-ytdlp && \
    apt-get purge -y curl && apt-get autoremove -y && \
    rm -rf /var/lib/apt/lists/* /root/.cache/pip

# The bot runs update-ytdlp again soon after it starts and then every this many
# hours (services/ytdlpUpdater.ts). 0 = never.
ENV YTDLP_UPDATE_HOURS=24

# glibc keeps freed memory in up to 8 arenas per core, and audio buffers come
# and go on many threads: two arenas give it back. The hourly [Memory] log line
# (services/telemetry.ts) shows what the process holds.
ENV MALLOC_ARENA_MAX=2

COPY --from=build /app/dist ./dist
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/package*.json ./
COPY --from=build /app/locales ./locales
# Listening-card art, stamps and fonts (services/levels/card.ts).
COPY assets/profile ./assets/profile

COPY docker-entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

# The yt-dlp above comes from Docker's layer cache and can be weeks old. This is
# the last layer, so any change to the bot runs it again: the image starts with
# the newest build and no restart waits for a download. Without network the
# older one stays and the bot updates it later.
RUN update-ytdlp || echo "yt-dlp not refreshed, keeping $(yt-dlp --version)"

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "dist/index.js"]