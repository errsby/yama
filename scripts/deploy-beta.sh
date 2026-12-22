#!/usr/bin/env bash
# What CI runs on the server after a green push to dev (the deploy key is pinned to this script in
# ~/.ssh/authorized_keys, so it can do nothing else): bring the dev checkout up to origin/dev, then
# release it to staging with scripts/release.sh beta.
set -euo pipefail
# A non-interactive SSH login has no profile: put bun (and the usual tool dirs) on the PATH
export PATH="$HOME/.bun/bin:$HOME/.local/bin:/usr/local/bin:$PATH"
DEV_DIR=/home/err/fmsort-dev
cd "$DEV_DIR"
git fetch -q origin dev
git checkout -q dev
git merge -q --ff-only origin/dev
exec "$DEV_DIR/scripts/release.sh" beta
