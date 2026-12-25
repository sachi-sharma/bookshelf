#!/usr/bin/env bash
# Set up (first run) and start Smart Bookshelf at http://localhost:8000
set -euo pipefail
cd "$(dirname "$0")"

PYTHON="${PYTHON:-python3}"
"$PYTHON" -c 'import sys; sys.exit(sys.version_info < (3, 10))' || { echo "Python 3.10 or newer is needed." >&2; exit 1; }
command -v npm >/dev/null || { echo "Node.js 18 or newer is needed: https://nodejs.org" >&2; exit 1; }

if [ ! -f backend/.env ]; then
  cp backend/env.example backend/.env
fi

[ -d backend/.venv ] || "$PYTHON" -m venv backend/.venv
backend/.venv/bin/python -m pip install -q --disable-pip-version-check -r backend/requirements.txt

(cd frontend && npm ci --no-audit --no-fund --loglevel=error && npm run build)

if ! command -v claude >/dev/null && [ -z "${ANTHROPIC_API_KEY:-}" ] && ! grep -q '^ANTHROPIC_API_KEY=.' backend/.env; then
  echo "Note: no Claude Code or API key found, so the app can't answer yet. See README.md."
fi
echo "Open http://localhost:${PORT:-8000}"
cd backend
exec .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port "${PORT:-8000}"
