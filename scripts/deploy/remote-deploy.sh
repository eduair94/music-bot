#!/usr/bin/env bash
#
# Production deploy of music-bot on box83, run by CI (.github/workflows/deploy.yml).
#
# CI connects with a dedicated key whose forced command is the wrapper
# scripts/deploy/music-bot-deploy (installed as /usr/local/sbin/music-bot-deploy).
# The wrapper fetches origin/music and runs a COPY of this file taken from that
# commit, so the logic is versioned and a running deploy never reads a script
# that `git merge` is rewriting under it.
#
# Usage (by the wrapper): remote-deploy.sh [<sha>] [all]
#   <sha>  the commit CI tested; must be origin/music or an ancestor of it.
#   all    rebuild every service, not only the ones whose inputs changed.
#   stdin  first line: the Claude subscription key; second: the Gemini key.
#          Empty = keep the current one.
#
# What it does:
#   1. fast-forwards /root/music-bot to origin/music (refuses on local edits)
#      and writes those keys in the env files when CI sent a new one;
#   2. picks the services whose image inputs (or key) changed since the last good deploy;
#   3. builds them first (a failed build leaves the running containers alone),
#      then recreates them;
#   4. checks they are healthy, records the deployed commit, prunes images.

set -euo pipefail

REPO=/root/music-bot
STATE_DIR=/var/lib/music-bot-deploy
LAST_OK="$STATE_DIR/last-ok"
# Present while a new key in the env files has not reached every container yet.
ENV_PENDING="$STATE_DIR/env-pending"
BOTS=(bot bot-2 bot-3 bot-4)

WANT="${1:-}"
MODE="${2:-}"

log() { printf '[deploy] %s\n' "$*"; }
fail() { printf '[deploy] ERROR: %s\n' "$*" >&2; exit 1; }

[[ -z "$WANT" || "$WANT" =~ ^[0-9a-f]{40}$ ]] || fail "expected a 40-char commit sha, got '$WANT'"
[[ -z "$MODE" || "$MODE" == all ]] || fail "unknown mode '$MODE'"

CLAUDE_CLI_KEY=""
GEMINI_KEY=""
if [[ ! -t 0 ]]; then
  IFS= read -r -t 10 CLAUDE_CLI_KEY || true
  IFS= read -r -t 10 GEMINI_KEY || true
fi
for key in "$CLAUDE_CLI_KEY" "$GEMINI_KEY"; do
  [[ -z "$key" || "$key" =~ ^[A-Za-z0-9._-]{20,200}$ ]] || fail "an AI key CI sent does not look like a key"
done

# One deploy at a time; a second push waits for the first instead of racing it.
mkdir -p "$STATE_DIR"
exec 9>/var/lock/music-bot-deploy.lock
flock -w 1200 9 || fail "another deploy held the lock for 20 minutes"

cd "$REPO"
[[ "$(git rev-parse --abbrev-ref HEAD)" == music ]] || fail "$REPO is not on branch music"
if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
  git status --short --untracked-files=no >&2
  fail "tracked files are modified on the host; commit them to music instead of editing production"
fi

git fetch -q origin music
TARGET="$(git rev-parse origin/music)"
if [[ -n "$WANT" && "$WANT" != "$TARGET" ]]; then
  git merge-base --is-ancestor "$WANT" "$TARGET" || fail "$WANT is not on origin/music"
  log "music moved on to $TARGET since CI started; deploying that (its own run will find nothing left to do)"
fi

BEFORE="$(git rev-parse HEAD)"
git merge -q --ff-only "$TARGET" || fail "cannot fast-forward $BEFORE to $TARGET"
NOW="$(git rev-parse HEAD)"

write_key() { # <name> <value>
  local file outcome
  for file in .env dashboard/.env; do
    outcome="$(printf '%s\n' "$2" | bash scripts/deploy/set-env-line.sh "$1" "$file")" || fail "could not update $file"
    log "$1 in $file: $outcome"
    if [[ "$outcome" == changed ]]; then touch "$ENV_PENDING"; fi
  done
}
write_key CLAUDE_CLI_API_KEY "$CLAUDE_CLI_KEY"
# Not GEMINI_API_KEY: that name turns on /say (services/tts.ts), which has no spending cap.
write_key GEMINI_FALLBACK_API_KEY "$GEMINI_KEY"

# Compare against the last commit that deployed cleanly, so a deploy that failed
# half-way is retried in full by the next run.
BASE="$BEFORE"
if [[ -s "$LAST_OK" ]] && git cat-file -e "$(cat "$LAST_OK")^{commit}" 2>/dev/null; then
  BASE="$(cat "$LAST_OK")"
fi
log "running $BASE, deploying $NOW"

CHANGED="$(git diff --name-only "$BASE" "$NOW" || true)"

# Image inputs, from Dockerfile and Dockerfile.dashboard (plus compose, which both use).
BOT_INPUTS='^(package(-lock)?\.json|tsconfig\.json|index\.ts|Dockerfile|docker-compose\.yml|docker-entrypoint\.sh|update-ytdlp\.sh|assets/profile/|(commands|contextMenus|interfaces|locales|models|modules|services|shared|structs|utils)/)'
DASH_INPUTS='^(dashboard/|shared/|Dockerfile\.dashboard|docker-compose\.yml)'

# Containers read their env file only when they are created.
if [[ -e "$ENV_PENDING" ]]; then MODE=all; fi

SERVICES=()
if [[ "$MODE" == all ]] || grep -qE "$BOT_INPUTS" <<<"$CHANGED"; then SERVICES+=("${BOTS[@]}"); fi
if [[ "$MODE" == all ]] || grep -qE "$DASH_INPUTS" <<<"$CHANGED"; then SERVICES+=(dashboard); fi

if [[ ${#SERVICES[@]} -eq 0 ]]; then
  log "no image inputs changed; nothing to rebuild"
  echo "$NOW" >"$LAST_OK"
  exit 0
fi
log "services: ${SERVICES[*]}"

df -h / | tail -1 | awk '{ print "[deploy] disk / " $5 " used, " $4 " free" }'

# Build first: if it fails, the old containers keep serving.
export COMPOSE_BAKE=false
# One service at a time: the box has 10 GB of RAM and no swap, and on 2026-12-24
# it stopped answering while the bot and dashboard images were built together
# (`tsc` and `next build` at once). The four bots share their layers, so after the
# first one the others come from the cache.
MIN_BUILD_MB="${MIN_BUILD_MB:-3000}"
for service in "${SERVICES[@]}"; do
  available="$(awk '/^MemAvailable:/ { print int($2 / 1024) }' /proc/meminfo)"
  [[ "$available" -ge "$MIN_BUILD_MB" ]] || fail "only ${available} MB of memory available, $MIN_BUILD_MB needed to build $service; nothing was recreated"
  log "building $service (${available} MB of memory available)"
  docker compose --profile fleet build "$service"
done

# Recreating a bot cuts the music it is playing. The session comes back, but on
# 2026-12-15 an 83-member server lost its voice channel 10 s after the resume
# and removed the bot minutes later. So wait, at most QUIET_WAIT_MIN minutes
# (under the 20-minute lock a second deploy waits on), for a moment when no
# person has used the bot (a command, or a song they asked for) in the last
# QUIET_MIN minutes; then go ahead regardless. Autoplay alone does not hold it:
# those sessions resume fine. The check gives up after 30 s (= go ahead).
QUIET_MIN="${QUIET_MIN:-10}"
QUIET_WAIT_MIN="${QUIET_WAIT_MIN:-15}"
if [[ " ${SERVICES[*]} " == *" bot "* ]]; then
  for i in $(seq 0 "$QUIET_WAIT_MIN"); do
    playing="$(timeout 30 docker exec -i -e QUIET_MIN="$QUIET_MIN" -w /app music-bot node - <scripts/deploy/playing-guilds.js 2>/dev/null | tail -1 || true)"
    if [[ "$playing" == 0 || ! "$playing" =~ ^[0-9]+$ ]]; then
      log "no one used the bot in the last ${QUIET_MIN} min (${playing:-no answer}); recreating the bots"
      break
    fi
    if [[ $i == "$QUIET_WAIT_MIN" ]]; then
      log "$playing server(s) still playing after ${QUIET_WAIT_MIN} min; recreating the bots anyway (sessions resume)"
      break
    fi
    log "$playing server(s) had someone listening in the last ${QUIET_MIN} min; waiting a minute before recreating the bots"
    sleep 60
  done
fi

docker compose --profile fleet up -d --no-build "${SERVICES[@]}"

healthy=1
if [[ " ${SERVICES[*]} " == *" dashboard "* ]]; then
  ok=0
  for _ in $(seq 1 45); do
    code="$(curl -s -o /dev/null -m 5 -w '%{http_code}' http://127.0.0.1:4123/ || true)"
    if [[ "$code" == 200 ]]; then ok=1; break; fi
    sleep 2
  done
  if [[ $ok == 1 ]]; then log "dashboard answers 200"; else
    healthy=0
    log "dashboard did not answer 200 (last: ${code:-none})"
    docker logs --tail 40 music-bot-dashboard 2>&1 || true
  fi
fi

if [[ " ${SERVICES[*]} " == *" bot "* ]]; then
  sleep 25
  for c in music-bot music-bot-2 music-bot-3 music-bot-4; do
    state="$(docker inspect -f '{{.State.Running}} {{.RestartCount}}' "$c" 2>/dev/null || echo 'missing 0')"
    if [[ "$state" != "true 0" ]] || docker logs --since 2m "$c" 2>&1 | grep -q "Cannot find module"; then
      healthy=0
      log "$c unhealthy (running restarts: $state)"
      docker logs --tail 30 "$c" 2>&1 || true
    else
      log "$c running"
    fi
  done
fi

[[ $healthy == 1 ]] || fail "deployed $NOW but a service is unhealthy; see the logs above"

echo "$NOW" >"$LAST_OK"
rm -f "$ENV_PENDING"
# Repeated builds filled the disk once (2026-11-28): keep only what runs.
docker image prune -f >/dev/null
docker builder prune -f --filter until=72h >/dev/null || true
df -h / | tail -1 | awk '{ print "[deploy] disk / " $5 " used after prune" }'
log "deployed $NOW"
