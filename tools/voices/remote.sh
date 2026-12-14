#!/usr/bin/env bash
# Renders the voices on the home desktop from a laptop checkout: syncs the source there, runs
# tools/voices/build.mjs, and brings public/voices back. Args pass through (`render` to render).
set -euo pipefail
host=${GG_TTS_HOST:-sean-desktop}
here=$(cd "$(dirname "$0")/../.." && pwd)
rsync -a --delete --exclude node_modules --exclude .git --exclude public/voices --exclude .live "$here/" "$host:gg/voices/src/"
ssh "$host" "cd gg/voices/src && ln -sfn ~/gg/base/node_modules node_modules && node tools/voices/build.mjs $*"
if [ "${1:-}" = render ]; then
  mkdir -p "$here/public/voices"
  rsync -a --delete "$host:gg/voices/src/public/voices/" "$here/public/voices/"
fi
