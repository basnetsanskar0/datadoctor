# Deployment & Operations Runbook

## Runtime Modes

| Mode | Purpose | Auth & Uploads | Startup Guards |
| --- | --- | --- | --- |
| `local` | Single-user local development | Auto-provisions one local workspace. Uploads enabled. | Bind to loopback (`127.0.0.1`). |
| `demo` | Public synthetic portfolio demo | Isolated time-limited workspace per visitor via signed cookie. Arbitrary uploads return `403`. | Requires `SESSION_SECRET` ≥ 16 chars. |
| `hosted` | Multi-tenant private deployment | Requires valid signed session (`401` otherwise). Add your IdP login route before exposing. | Refuses SQLite (requires PostgreSQL) and requires `SESSION_SECRET` ≥ 24 chars. |

## Docker Compose (PostgreSQL + API + Worker + Web)

1. Copy `.env.example` to `.env` and set strong values for `POSTGRES_PASSWORD` and `SESSION_SECRET`.
2. Start PostgreSQL and wait for it to pass its health check:
   ```bash
   docker compose --env-file .env -f infra/compose.yaml up -d db
   ```
3. Run database migrations once:
   ```bash
   docker compose --env-file .env -f infra/compose.yaml run --rm api alembic upgrade head
   ```
4. Build and start all services:
   ```bash
   docker compose --env-file .env -f infra/compose.yaml up --build
   ```
5. Open `http://127.0.0.1:3000`. PostgreSQL, API (`8000`), and the worker stay on the internal Docker bridge network; only the Next.js web container binds to loopback port `3000`.

## Local Non-Docker Development

Useful when Docker is not installed (e.g. local workstation evaluation using the built-in SQLite fallback):

1. Backend venv:
   ```bash
   cd backend
   py -3 -m venv .venv
   .\.venv\Scripts\pip.exe install -r requirements.lock
   .\.venv\Scripts\pip.exe install --no-deps -e .
   ```
2. Terminal 1 — API (from repo root):
   ```bash
   .\backend\.venv\Scripts\uvicorn.exe datadoctor.api.main:get_app --factory --host 127.0.0.1 --port 8000
   ```
3. Terminal 2 — Worker (from repo root):
   ```bash
   .\backend\.venv\Scripts\datadoctor-worker.exe
   ```
4. Terminal 3 — Web UI:
   ```bash
   cd apps/web
   npm ci
   npm run dev
   ```

## Release & Monitoring Checklist

- Build immutable container images from a verified commit.
- Back up PostgreSQL metadata before running backward-compatible `alembic upgrade head`.
- Monitor `/api/v1/health/live`, `/api/v1/health/ready`, queued run age, failed/blocked run counts, and artifact volume growth.
- Never place raw cell values in application logs or alerts; `run_events` stores only message codes and counts.
