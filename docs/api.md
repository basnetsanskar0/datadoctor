# DataDoctor HTTP API Reference

Base path: `/api/v1` (served under the same origin as the Next.js web app via proxy rewrite).
Machine-readable contracts are generated into [contracts/openapi.json](../contracts/openapi.json), [contracts/policy.schema.json](../contracts/policy.schema.json), and [contracts/recipe.schema.json](../contracts/recipe.schema.json).

## Authentication & Workspace Scope

- Workspace membership is derived exclusively from a signed `dd_session` `HttpOnly` cookie (`SameSite=Lax`), or the single local development workspace when `APP_MODE=local`.
- Client-supplied workspace IDs are never trusted.
- Resources belonging to another workspace return `404` without revealing existence.
- Mutating requests check the `Origin` header against `ALLOWED_ORIGINS` when present.

## Idempotency & Error Codes

- Send `Idempotency-Key` on write requests such as `POST /api/v1/datasets` and `POST /api/v1/previews/{id}/apply`. Reusing a key with a different payload returns `409 IDEMPOTENCY_CONFLICT`.
- Standard errors return `{"code", "message", "request_id", "detail"?}`:
  - `401` — unauthenticated (`hosted` mode without valid session)
  - `403` — forbidden (e.g. arbitrary upload in `demo` mode, `CSRF_ORIGIN_DENIED`)
  - `404` — inaccessible or missing resource
  - `409` — stale state (`STALE_HEAD`, `DIGEST_MISMATCH`, `IDEMPOTENCY_CONFLICT`, `EXPORT_NOT_READY`)
  - `410` — expired preview or export (`PREVIEW_EXPIRED`, `EXPORT_EXPIRED`)
  - `413` — upload exceeds `MAX_UPLOAD_BYTES`
  - `422` — invalid policy, recipe, graph, or missing ignore reason

## Key Endpoints

| Method & Route | Purpose | Success |
| --- | --- | --- |
| `GET /api/v1/health/live` | Liveness probe | `200` |
| `GET /api/v1/health/ready` | Readiness probe (DB check) | `200` |
| `GET /api/v1/session` | Current mode, workspace, limits | `200` |
| `POST /api/v1/sessions/demo` | Provision isolated temporary sample workspace | `201` |
| `GET /api/v1/operations` | Allowlisted transform registry metadata | `200` |
| `GET /api/v1/samples/policy` | Bundled `orders.csv` policy JSON | `200` |
| `GET /api/v1/datasets` | List active datasets | `200` |
| `POST /api/v1/datasets` | Create dataset (`Idempotency-Key` supported) | `201` |
| `GET /api/v1/datasets/{id}` | Dataset detail, versions, policies, pipelines, runs | `200` |
| `DELETE /api/v1/datasets/{id}` | Hide immediately and enqueue artifact cleanup | `202` |
| `POST /api/v1/datasets/{id}/uploads` | Stage CSV or XLSX bytes (optional 1-based `?sheet=2` for Excel) and enqueue `ingest` run (disabled in `demo` mode) | `202` |
| `POST /api/v1/datasets/{id}/samples/{sample_name}` | Stage bundled sample (`orders`, `orders_feb`, `orders_drift`) and enqueue `ingest` run | `202` |
| `GET /api/v1/datasets/{id}/versions` | Cursor-paged version history | `200` |
| `GET /api/v1/datasets/{id}/compare?left=&right=` | Compare two versions by record ordinal (same source) or schema | `200` |
| `POST /api/v1/datasets/{id}/restore` | Create a new head referencing a prior version snapshot | `201` |
| `POST /api/v1/datasets/{id}/policies` | Save confirmed immutable policy revision | `201` |
| `GET /api/v1/versions/{id}` | Version metadata and lineage | `200` |
| `GET /api/v1/versions/{id}/profile` | Column profile statistics | `200` |
| `GET /api/v1/versions/{id}/rows` | Cursor-paged string-preserving rows | `200` |
| `POST /api/v1/versions/{id}/scans` | Enqueue `scan` run for a policy revision | `202` |
| `GET /api/v1/scans/{id}` | Score breakdown, coverage, filterable findings | `200` |
| `GET /api/v1/findings/{id}/records` | Cursor-paged evidence records | `200` |
| `PATCH /api/v1/findings/{id}` | Mark finding `open` or `ignored` (reason required) | `200` |
| `POST /api/v1/datasets/{id}/pipelines` | Create named pipeline | `201` |
| `POST /api/v1/pipelines/compile` | Dry-run compile a DataFlow graph to canonical recipe | `200` |
| `POST /api/v1/pipelines/{id}/revisions` | Save immutable revision from `recipe` or `graph` | `201` |
| `POST /api/v1/versions/{id}/previews` | Enqueue `preview` run (blocks with `SCHEMA_DRIFT` on incompatible input) | `202` |
| `GET /api/v1/previews/{id}` | Before/after summary, paged changes, digest, expiry | `200` |
| `POST /api/v1/previews/{id}/apply` | Approve digest & expected head; enqueue `publish` run | `202` |
| `POST /api/v1/versions/{id}/exports` | Enqueue `export` (`csv`, `xlsx`, `parquet`, `report_json`; `standard` or `spreadsheet_safe`) | `202` |
| `GET /api/v1/exports/{id}/download` | Authorized download stream | `200` |
| `GET /api/v1/runs` | List workspace runs | `200` |
| `GET /api/v1/runs/{id}` | Run state, ordered value-free events, error detail | `200` |
| `POST /api/v1/runs/{id}/retry` | Retry a failed or cancelled run | `202` |
