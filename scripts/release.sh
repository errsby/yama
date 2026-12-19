#!/usr/bin/env bash
# Publish Yama. Two branches: dev (beta) and main (release).
#
#   scripts/release.sh beta   dev        -> staging.ymfm.pw (/home/err/fmsort-staging, detached at dev, :3101)
#   scripts/release.sh live   dev -> main -> ymfm.pw         (/home/err/fmsort, :3001)
#
# Live is a fast-forward of main to dev: it only gets commits that are on dev.
# Each step: update the checkout, test, build into dist.next, back up the old dist, swap it in,
# restart the service only if server code changed, then push the branch to GitHub.
set -euo pipefail

DEV_DIR=/home/err/fmsort-dev
STAGING_DIR=/home/err/fmsort-staging
LIVE_DIR=/home/err/fmsort
BACKUPS=/home/err/fmsort-scratch/backups
mkdir -p "$BACKUPS"

target="${1:-}"
case "$target" in
  beta) dir=$STAGING_DIR; branch='';   service=fmsort-staging.service; merge=(checkout -q --detach dev) ;;
  live) dir=$LIVE_DIR;    branch=main; service=fmsort.service;         merge=(merge --ff-only dev) ;;
  *) echo "usage: $0 beta|live" >&2; exit 2 ;;
esac

say() { printf '\n\033[1m[%s] %s\033[0m\n' "$target" "$*"; }
clean() { [ -z "$(git -C "$1" status --porcelain --untracked-files=normal)" ]; }

if ! clean "$DEV_DIR"; then
  echo "dev checkout ($DEV_DIR) has uncommitted changes: commit them first." >&2; exit 1
fi
clean "$dir" || { echo "$dir has uncommitted changes: refusing to release over them." >&2; exit 1; }
[ "$(git -C "$dir" branch --show-current)" = "$branch" ] || { echo "$dir is not on $branch" >&2; exit 1; }

cd "$dir"
before=$(git rev-parse HEAD)
say "moving ${branch:-the beta checkout} to dev"
git "${merge[@]}"
after=$(git rev-parse HEAD)
if [ "$before" = "$after" ]; then say "nothing new on dev"; exit 0; fi
git --no-pager log --oneline "$before..$after"

say "testing"
if ! bun test; then git reset --hard -q "$before"; echo "tests failed: left at $before" >&2; exit 1; fi

say "building into dist.next"
rm -rf dist.next
if ! npx vite build --outDir dist.next --emptyOutDir >"$BACKUPS/last-$target-build.log" 2>&1; then
  tail -20 "$BACKUPS/last-$target-build.log"; git reset --hard -q "$before"; echo "build failed: left at $before" >&2; exit 1
fi

stamp=$(date -u +%Y%m%d-%H%M%S)
say "swapping dist (old one -> $BACKUPS/dist-$target-$stamp)"
mkdir -p "$BACKUPS"
[ -d dist ] && mv dist "$BACKUPS/dist-$target-$stamp"
mv dist.next dist
# keep the 10 newest release backups per target
ls -1dt "$BACKUPS"/dist-"$target"-* 2>/dev/null | tail -n +11 | xargs -r rm -rf

if git diff --quiet "$before" "$after" -- server package.json bun.lock; then
  say "client-only change: $service not restarted"
else
  say "server code changed: restarting $service"
  systemctl --user restart "$service"
  sleep 3; systemctl --user is-active --quiet "$service" || { echo "$service failed to start" >&2; exit 1; }
fi

if [ "$target" = live ]; then git tag -a "live-$stamp" -m "Live on ymfm.pw $stamp" "$after"; fi

if git remote get-url origin >/dev/null 2>&1; then
  say "pushing to GitHub"
  if [ "$target" = beta ]; then git push origin dev; else git push origin main "live-$stamp"; fi
else
  say "no GitHub remote yet: not pushed"
fi
say "done: $target is at $(git rev-parse --short HEAD)"
