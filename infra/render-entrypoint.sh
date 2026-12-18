#!/bin/sh
set -eu

export DATA_ROOT="${DATA_ROOT:-/data}"
export DATABASE_URL="${DATABASE_URL:-sqlite:////data/datadoctor.db}"
export EXAMPLES_DIR="${EXAMPLES_DIR:-/app/examples}"
export APP_MODE="${APP_MODE:-public}"
export INLINE_WORKER="${INLINE_WORKER:-true}"
export POLARS_MAX_THREADS="${POLARS_MAX_THREADS:-1}"
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=256}"
export PORT="${PORT:-10000}"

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

# Run Alembic migrations explicitly for PostgreSQL; SQLite initializes tables directly in create_app().
case "${DATABASE_URL}" in
  postgresql*)
    echo "[datadoctor] Running Alembic migrations..."
    (cd /app/backend && alembic upgrade head)
    ;;
esac

echo "[datadoctor] Starting FastAPI + inline worker on 127.0.0.1:8000 (mode=${APP_MODE})..."
(cd /app/backend && exec uvicorn datadoctor.api.main:get_app --factory --host 127.0.0.1 --port 8000 --workers 1) &

echo "[datadoctor] Starting Next.js web server on 0.0.0.0:${PORT}..."
cd /app/web
export HOSTNAME="0.0.0.0"
export NODE_ENV="production"
exec node server.js
