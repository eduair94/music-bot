#!/bin/sh
# Installs the newest yt-dlp nightly over the one in place; the exit status is
# pip's. The one place that names the build: the image runs it when it is
# built, docker-entrypoint.sh at each start, and the bot on a timer
# (services/ytdlpUpdater.ts). A running song keeps the yt-dlp it started with.
# curl-cffi: Bandcamp (and other sites behind TLS fingerprinting) refuse
# plain requests (checked 2026-12-17).
# No pip cache: a container that updates daily for months would fill its disk.
exec pip install --break-system-packages --no-cache-dir -q -U \
  "yt-dlp[default,curl-cffi] @ https://github.com/yt-dlp/yt-dlp-nightly-builds/releases/latest/download/yt-dlp.tar.gz"
