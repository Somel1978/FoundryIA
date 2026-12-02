#!/usr/bin/env bash
# Pull the latest code, rebuild and restart under PM2.
# Usage: pnpm update-server        (from the project folder)
set -euo pipefail
cd "$(dirname "$0")/.."

echo "→ Backing up data/ to data-backups/"
if [ -d data ]; then
  mkdir -p data-backups
  tar -czf "data-backups/data-$(date +%Y%m%d-%H%M%S).tar.gz" data
  # keep the 10 most recent backups
  ls -1t data-backups/data-*.tar.gz | tail -n +11 | xargs -r rm --
fi

echo "→ Pulling latest code"
git fetch --quiet
if ! git diff --quiet HEAD -- 2>/dev/null; then
  echo "✗ This copy has uncommitted changes to project files:" >&2
  git status --short --untracked-files=no >&2
  echo "  Keep them:    git stash   (then run this again, and 'git stash pop' afterwards)" >&2
  echo "  Discard them: git checkout -- .   (data/, .env and logs are not affected)" >&2
  exit 1
fi
UPSTREAM="$(git rev-parse --abbrev-ref --symbolic-full-name '@{u}')"
LOCAL_ONLY="$(git rev-list --count "$UPSTREAM"..HEAD)"
if [ "$LOCAL_ONLY" -gt 0 ]; then
  echo "✗ This copy has $LOCAL_ONLY commit(s) that are not on GitHub ($UPSTREAM):" >&2
  git log --oneline "$UPSTREAM"..HEAD >&2
  echo "  Keep them:    git pull --rebase   (then run this again)" >&2
  echo "  Discard them: git reset --hard $UPSTREAM   (data/, .env and logs are not affected)" >&2
  exit 1
fi
git merge --ff-only --quiet "$UPSTREAM"

echo "→ Installing dependencies"
pnpm install --frozen-lockfile

echo "→ Building"
pnpm build

# PM2's background daemon keeps the version of whichever pm2 started it (often an older global
# install). Move it to this project's pm2 so it stops warning "In-memory PM2 is out-of-date".
PM2_LOCAL="$(pnpm exec pm2 --version 2>/dev/null | tail -n 1)"
PM2_DAEMON="$(node scripts/pm2-daemon-version.cjs 2>/dev/null || true)"
if [ -n "$PM2_DAEMON" ] && [ "$PM2_DAEMON" != "$PM2_LOCAL" ]; then
  echo "→ Updating the PM2 daemon from $PM2_DAEMON to $PM2_LOCAL (running apps are restored)"
  pnpm exec pm2 update
fi

echo "→ Restarting"
# The PM2 process was renamed from "foundryvttai"; drop the old one so it frees the port.
if pnpm exec pm2 describe foundryvttai >/dev/null 2>&1; then
  pnpm exec pm2 delete foundryvttai
fi
if pnpm exec pm2 describe vtt-modules >/dev/null 2>&1; then
  pnpm exec pm2 reload ecosystem.config.cjs --update-env
else
  pnpm exec pm2 start ecosystem.config.cjs
fi
pnpm exec pm2 save

PORT="${PORT:-3000}"
for i in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
    echo "✓ Modules for Virtual Tabletops is up on port ${PORT}"
    exit 0
  fi
  sleep 1
done
echo "✗ Server did not become healthy — check: pnpm pm2:logs" >&2
exit 1
