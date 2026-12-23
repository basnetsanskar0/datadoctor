# DataDoctor

**Find problems, review the proposed corrections, approve immutable versions, and replay a trusted recipe on the next file.**

**Download the desktop app (Windows / macOS / Linux):** [GitHub Releases](https://github.com/basnetsanskar0/datadoctor/releases/latest) — standalone native executable, no Python, Node.js, or Docker required. All data stays private on your machine (`%LOCALAPPDATA%\DataDoctor` on Windows, `~/Library/Application Support/DataDoctor` on macOS, `~/.local/share/datadoctor` on Linux).

*(First-time Windows note: because the `.exe` is unsigned, Windows SmartScreen may show **More info → Run anyway**.)*

DataDoctor is a full-stack tabular data quality web application with an integrated **DataFlow** visual pipeline editor. One application, one rule engine, and one execution history.

## What's new in 0.3.0

- **Overview** separates your files from sample orders. Search by dataset or filename, filter by scan status and open the next suggested review.
- **Sample orders** resumes your most recently updated sample. Sample history keeps older copies accessible with dates and short IDs. Existing versions are never merged or deleted automatically. The legacy sample match uses the original name, first filename and bundled file hash.
- **Excel** works for first imports, subsequent versions, CLI checks and exports. Download a workbook from Versions & export or the published preview.

### Check an Excel workbook

1. Choose **Import dataset**, select a macro-free, unencrypted `.xlsx`, then select the worksheet by number. Counting starts at 1 and includes hidden worksheets. Each import reads one worksheet. Use a single header row at the top with distinct, nonempty column names.
2. Paste formula results as values and resolve Excel errors before importing. The reader rejects formula and error cells. It preserves text IDs and simple integer zero masks, handles dates as ISO text and pads missing trailing cells. Arbitrary display formats, charts and workbook layout do not transfer.
3. Open **Data & rules**, choose required fields, keys and value checks, then run a scan. Review the evidence and preview changes before approving a new version.
4. Export **Excel** for a filtered, frozen-header workbook. Cells are literal text, including formula-like values. Use CSV if a cell exceeds Excel's 32,767-character limit.

The normal upload, row, column and field limits apply. XLSX also limits expanded workbook contents and sheet text to 64 MiB each and the archive to 2,000 entries. Legacy `.xls` and `.xlsm` files are unsupported. Save a values-only copy as `.xlsx` or CSV.

For the CLI, use `datadoctor profile orders.xlsx --sheet 2`. The same option works for `scan` and `preview`.

### Desktop builds

Pull requests build Windows, macOS and Linux packages in GitHub Actions. Open the **Build & Publish Desktop Release** run and download the matching artifact. The smoke test starts the packaged server and checks a CSV to XLSX round trip. PR builds do not replace published downloads. Release tags remain separate.

## Implementation

- **Core Python engine & CLI (`backend/src/datadoctor/core`, `cli.py`)**: Pure domain library (no FastAPI/SQLAlchemy imports) backed by Polars and Parquet snapshots. String-preserving UTF-8 CSV ingestion (preserves leading zeros, whitespace, Unicode, quoted commas, and embedded newlines; rejects malformed rows, duplicate/empty headers, and limit violations), 1-based immutable source ordinals, conservative column profiling, exact Decimal `ROUND_HALF_UP` scoring (`Completeness`, `Validity`, `Uniqueness`, coverage, `Not assessed`), allowlisted operation registry (`trim`, `map_exact`, `dedupe_exact`), strict schema drift detection (`SCHEMA_DRIFT`), DataFlow linear graph compiler, and spreadsheet-safe CSV, Excel and Parquet export.
- **FastAPI backend & durable worker (`api/`, `worker/`, `adapters/`)**: PostgreSQL-first SQLAlchemy 2.0 schema with Alembic migrations (`0001_initial`), private local filesystem storage adapter with SHA-256 verification and path-traversal guards, durable job queue with `SKIP LOCKED` (PostgreSQL) / atomic conditional claim (SQLite fallback), lease expiry reclamation, `Idempotency-Key` support, preview expiry & digest verification, stale-head protection, and signed-cookie workspace isolation (`local`, `demo`, `hosted` runtime modes).
- **Contracts (`contracts/`)**: Generated `openapi.json`, `policy.schema.json`, and `recipe.schema.json`.
- **Next.js TypeScript web app (`apps/web`)**: Home screen with "Try sample orders" (runs through the real upload & worker path) and CSV/XLSX upload, plus a 7-tab Dataset Workspace (**Diagnostics** with ECharts breakdown, **Data & rules** with server-side paged rows, **Issues** with lazy paged evidence & ignore-with-reason, **Review** with before/after diff table & digest-bound approval, **DataFlow** visual editor powered by React Flow synchronized with an accessible list editor & replay controls, **Versions** with lineage/compare/restore/exports, and **Runs** with event timeline & retry).
- **Packaging & CI (`infra/compose.yaml`, Dockerfiles, `.github/workflows/ci.yml`)**: Docker Compose targeting PostgreSQL 16, API, worker, and Next.js web (bound to loopback `127.0.0.1:3000`), pinned lockfiles (`backend/requirements.lock`, `apps/web/package-lock.json`), `.env.example`, and GitHub Actions CI.

## Planned (Milestone 6 — intentionally deferred)

- S3-compatible object storage adapter (`STORAGE_BACKEND=s3` currently fails closed at boot)
- Authenticated external API connectors, scheduled recurring runs, and alert outbox notifications
- Outlier/anomaly detection (IQR / Isolation Forest), ML readiness checks, imputation, and opt-in LLM explanations
- Identity provider login screen for `APP_MODE=hosted`

## Quickstart

### 0. One-click deploy (Render)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/basnetsanskar0/datadoctor)

Uses [render.yaml](render.yaml) and [infra/Dockerfile.render](infra/Dockerfile.render) on Render's free tier (`$0/mo`, HTTPS included, auto-deploys from `main`, spins down after 15 minutes of inactivity). Runs in `APP_MODE=public` (isolated temporary private workspace per browser session with CSV uploads enabled, 20-dataset workspace quota, 24h expiry, auto-generated `SESSION_SECRET`).

### 1. Run with Docker Compose (recommended, PostgreSQL 16)

```bash
cp .env.example .env
# Edit .env and set POSTGRES_PASSWORD and SESSION_SECRET
docker compose --env-file .env -f infra/compose.yaml up -d db
docker compose --env-file .env -f infra/compose.yaml run --rm api alembic upgrade head
docker compose --env-file .env -f infra/compose.yaml up --build
```

Open `http://127.0.0.1:3000`.

### 2. Run locally without Docker (Windows / macOS / Linux)

See [docs/deployment.md](docs/deployment.md#local-non-docker-development) for the 3-terminal setup using the backend venv (SQLite fallback for `APP_MODE=local`), standalone worker, and Next.js dev server.

### 3. Run the CLI or starter reference script

```bash
# Refactored to call datadoctor.core directly:
.\backend\.venv\Scripts\python.exe demo.py
.\backend\.venv\Scripts\python.exe demo.py orders --apply
.\backend\.venv\Scripts\python.exe demo.py orders_feb
.\backend\.venv\Scripts\python.exe demo.py orders_drift

# Direct CLI on arbitrary CSVs:
.\backend\.venv\Scripts\datadoctor.exe scan examples/orders.csv --policy examples/policy.json
.\backend\.venv\Scripts\datadoctor.exe preview examples/orders.csv --policy examples/policy.json --recipe examples/recipe.json
```

## Acceptance fixtures

| File | Expected outcome |
| --- | --- |
| `examples/orders.csv` (Jan) | 8 rows, 5 findings, `31/32` completeness, `20/23` validity, `7/8` uniqueness, score `90.4`. After preview & approval: 7 rows, 3 changes (2 edits, 1 removal), score `97.1`, 2 remaining issues (blank amount & invalid date `2025-02-30`). |
| `examples/orders_feb.csv` (Feb) | 6 rows become 5 (`85.2` → `93.3`). One exact duplicate removed; both conflicting `0011` records are retained with `key_conflict`. |
| `examples/orders_drift.csv` (Mar) | Blocked with `SCHEMA_DRIFT` (`missing: amount`, `unexpected: total`). Nothing is published. |

## Tradeoffs & verification notes

- **Why conflicting keys stay**: `dedupe_exact` compares every business column (excluding internal ordinals) and keeps the lowest ordinal. Two rows with the same `order_id` and different amounts/dates are flagged as `key_conflict` and preserved for human judgment.
- **How stale approvals are prevented**: Every preview computes a canonical SHA-256 digest over `(base_version_id, policy_revision_id, pipeline_revision_id, engine_version, candidate_sha256)`. `POST /previews/{id}/apply` requires `expected_digest` and `expected_head_id`, enforces expiry (`410`), and rejects head changes (`409`). Repeated approvals return the original publish run/version without duplicating child versions.
- **Local environment note**: Because Docker and PostgreSQL were not installed on the build machine, local integration tests and live verification ran against the SQLite fallback while keeping Alembic migrations, SQLAlchemy types, and `infra/compose.yaml` PostgreSQL 16-compatible (`SKIP LOCKED` activates automatically on PostgreSQL).
- **Documentation**: [Architecture guide](docs/ARCHITECTURE.md) · [API reference](docs/api.md) · [Deployment runbook](docs/deployment.md)
