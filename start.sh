#!/usr/bin/env bash
# Set up (first run) and start Smart Bookshelf at http://localhost:8000
set -euo pipefail
cd "$(dirname "$0")"

# Macs often have an old python3 alongside a newer python3.x, so look for one that works
new_enough() { "$1" -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null; }
if [ ! -x backend/.venv/bin/python ]; then
  for candidate in ${PYTHON:-python3 python3.14 python3.13 python3.12 python3.11 python3.10}; do
    if new_enough "$candidate"; then found="$candidate"; break; fi
  done
  [ -n "${found:-}" ] || { echo "Python 3.10 or newer is needed: https://www.python.org/downloads/" >&2; exit 1; }
  "$found" -m venv backend/.venv
fi
command -v npm >/dev/null || { echo "Node.js 18 or newer is needed: https://nodejs.org" >&2; exit 1; }

if [ ! -f backend/.env ]; then
  cp backend/env.example backend/.env
fi

backend/.venv/bin/python -m pip install -q --disable-pip-version-check -r backend/requirements.txt

(cd frontend && npm ci --no-audit --no-fund --loglevel=error && npm run build)

if ! command -v claude >/dev/null && [ -z "${ANTHROPIC_API_KEY:-}" ] && ! grep -q '^ANTHROPIC_API_KEY=.' backend/.env; then
  echo "Note: no Claude Code or API key found, so the app can't answer yet. See README.md."
fi
echo "Open http://localhost:${PORT:-8000}"
cd backend
exec .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port "${PORT:-8000}"
