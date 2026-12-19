#!/usr/bin/env bash
# Release Yama in two separate steps.
#
#   scripts/release.sh staging   dev     -> staging  (staging.ymfm.pw, /home/err/fmsort-staging, :3101)
#   scripts/release.sh live      staging -> main     (ymfm.pw,         /home/err/fmsort,         :3001)
#
# Live only ever receives commits that are already on staging (fast-forward only).
# Each step: merge, test, build into dist.next, back up the old dist, swap it in,
# restart the service only if server code changed, then push the branch to GitHub.
set -euo pipefail

DEV_DIR=/home/err/fmsort-dev
STAGING_DIR=/home/err/fmsort-staging
LIVE_DIR=/home/err/fmsort
BACKUPS=/home/err/fmsort-scratch/backups

target="${1:-}"
case "$target" in
  staging) dir=$STAGING_DIR; branch=staging; from=dev;     service=fmsort-staging.service; merge=(merge --no-edit dev) ;;
  live)    dir=$LIVE_DIR;    branch=main;    from=staging; service=fmsort.service;         merge=(merge --ff-only staging) ;;
  *) echo "usage: $0 staging|live" >&2; exit 2 ;;
esac

say() { printf '\n\033[1m[%s] %s\033[0m\n' "$target" "$*"; }
clean() { [ -z "$(git -C "$1" status --porcelain --untracked-files=normal)" ]; }

if [ "$target" = staging ] && ! clean "$DEV_DIR"; then
  echo "dev checkout ($DEV_DIR) has uncommitted changes: commit them first." >&2; exit 1
fi
clean "$dir" || { echo "$dir has uncommitted changes: refusing to release over them." >&2; exit 1; }
[ "$(git -C "$dir" branch --show-current)" = "$branch" ] || { echo "$dir is not on $branch" >&2; exit 1; }

cd "$dir"
before=$(git rev-parse HEAD)
say "merging $from into $branch"
git "${merge[@]}"
after=$(git rev-parse HEAD)
if [ "$before" = "$after" ]; then say "nothing new on $from"; exit 0; fi
git --no-pager log --oneline "$before..$after"

say "testing"
if ! bun test; then git reset --hard -q "$before"; echo "tests failed: $branch left at $before" >&2; exit 1; fi

say "building into dist.next"
rm -rf dist.next
if ! npx vite build --outDir dist.next --emptyOutDir >/tmp/yama-release-build.log 2>&1; then
  tail -20 /tmp/yama-release-build.log; git reset --hard -q "$before"; echo "build failed: $branch left at $before" >&2; exit 1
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
  if [ "$target" = staging ]; then git push origin dev staging; else git push origin main "live-$stamp"; fi
else
  say "no GitHub remote yet: not pushed"
fi
say "done: $branch is at $(git rev-parse --short HEAD)"
