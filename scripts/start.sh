#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/.."
.venv/bin/python -m alembic upgrade head
.venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 &
server_pid=$!
trap 'kill "$server_pid"' EXIT INT TERM
sleep 2
.venv/bin/python desktop/main.py
