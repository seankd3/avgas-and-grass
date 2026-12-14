#!/usr/bin/env bash
# Install or update the live speech-to-text service on the desktop and (re)start it.
# Run from the repo: live/asr/deploy.sh [ssh host]. Stop it with:
#   ssh sean-desktop systemctl --user stop gg-asr            (until the next deploy or boot)
#   ssh sean-desktop systemctl --user disable --now gg-asr   (for good)
set -euo pipefail
host=${1:-sean-desktop}
dir=.local/share/gg-asr
cd "$(dirname "$0")"
ssh "$host" mkdir -p "$dir" .config/systemd/user
scp -q server.py run.sh "$host:$dir/"
scp -q gg-asr.service "$host:.config/systemd/user/gg-asr.service"
ssh "$host" bash -s <<REMOTE
set -euo pipefail
cd ~/$dir
[ -x .venv/bin/python ] || uv venv -q -p 3.12 .venv
uv pip install -q -p .venv/bin/python faster-whisper==1.2.1 nvidia-cublas-cu12 'nvidia-cudnn-cu12==9.*'
# Download the model now, so the service can start offline.
.venv/bin/python -I -c 'from faster_whisper.utils import download_model; download_model("large-v3-turbo")' >/dev/null
systemctl --user daemon-reload
systemctl --user enable gg-asr >/dev/null 2>&1
systemctl --user restart gg-asr
for i in \$(seq 60); do curl -sf "http://\$(tailscale ip -4):8790/health" && echo && exit 0; sleep 2; done
echo "gg-asr did not become ready; see: journalctl --user -u gg-asr" >&2
exit 1
REMOTE
