#!/bin/sh
# Start the service on this machine's Tailscale address, so voice audio never crosses the LAN unencrypted.
cd "$(dirname "$0")"
GG_ASR_HOST=$(tailscale ip -4) || exit 1
LD_LIBRARY_PATH=$(echo "$PWD"/.venv/lib/python3.12/site-packages/nvidia/*/lib | tr ' ' :)
export GG_ASR_HOST LD_LIBRARY_PATH
exec .venv/bin/python -I server.py
