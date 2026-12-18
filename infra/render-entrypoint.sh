#!/bin/sh
set -eu

export DATA_ROOT="${DATA_ROOT:-/data}"
export DATABASE_URL="${DATABASE_URL:-sqlite:////data/datadoctor.db}"
export EXAMPLES_DIR="${EXAMPLES_DIR:-/app/examples}"
export APP_MODE="${APP_MODE:-public}"
export POLARS_MAX_THREADS="${POLARS_MAX_THREADS:-1}"
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=256}"
export PORT="${PORT:-3000}"

# Automatically allow the Render external HTTPS origin (or local loopback) for CSRF checks.
if [ -n "${RENDER_EXTERNAL_URL:-}" ]; then
  if [ -n "${ALLOWED_ORIGINS:-}" ]; then
    export ALLOWED_ORIGINS="${ALLOWED_ORIGINS},${RENDER_EXTERNAL_URL}"
  else
    export ALLOWED_ORIGINS="${RENDER_EXTERNAL_URL}"
  fi
else
  export ALLOWED_ORIGINS="${ALLOWED_ORIGINS:-http://127.0.0.1:${PORT},http://localhost:${PORT}}"
fi

mkdir -p "${DATA_ROOT}/objects"

echo "[datadoctor] Running Alembic migrations..."
cd /app/backend
alembic upgrade head

echo "[datadoctor] Starting background worker..."
datadoctor-worker &

echo "[datadoctor] Starting FastAPI backend on 127.0.0.1:8000..."
uvicorn datadoctor.api.main:get_app --factory --host 127.0.0.1 --port 8000 --workers 1 &

# Wait briefly for API readiness before serving web traffic
i=0
while [ "$i" -lt 30 ]; do
  if python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health/live')" 2>/dev/null; then
    break
  fi
  i=$((i + 1))
  sleep 0.5
done

echo "[datadoctor] Starting Next.js web server on 0.0.0.0:${PORT}..."
cd /app/web
export HOSTNAME="0.0.0.0"
export NODE_ENV="production"
exec node server.js
