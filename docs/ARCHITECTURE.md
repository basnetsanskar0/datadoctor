# DataDoctor
## Repository architecture and implementation guide

**Product** | A web app for diagnosing tabular data, reviewing fixes and reusing approved cleaning steps. **DataFlow** is the pipeline editor inside DataDoctor. One application, one rule engine, one execution history.

**Status** | This is a build specification. The companion starter includes an executable Python reference for three synthetic datasets. The screens, services, hosted app and production controls described below are work to implement. All numerical limits are proposed defaults, not performance measurements.

### How to use this document

- If you have the ZIP, unpack it, open the `datadoctor` directory and follow the README. The same document lives at `docs/ARCHITECTURE.md`. The root `BUILD_PROMPT.md` is the implementation brief.
- If you have only this file, save it under `docs/ARCHITECTURE.md` in a new repository. Section 2 gives you the first dataset and its expected results. Section 15 is a standalone coding assistant prompt.
- If building manually, start with the first milestone in section 12. Finish one complete upload, review and download before adding scheduling, ML or a visual builder.

## 1. Product promise

A monthly order report arrives with a typo in a status field, a repeated transaction, an impossible calendar date and a missing amount. A spreadsheet can show the rows. DataDoctor should answer four specific questions.

1. Which records are affected, and which rule did each fail?
2. What would change if I accepted a suggested fix?
3. What still needs a human decision after cleaning?
4. Can I replay my decisions on next month's file, and will it stop if the input changes?

The user keeps control of their data. Uploads are immutable. A scan never changes a file. A preview never publishes a version. Applying an approved preview creates a child version with a report and a record of the recipe. Later runs can repeat the transformations against a different compatible input.

**Who it helps.** An analyst checks incoming reports before building a dashboard. A data engineer turns a recurring cleanup into a pipeline. An ML practitioner checks missing targets and duplicate keys before training. A recruiter can run the synthetic example without signing in.

**First release.** A private local workspace, one UTF-8 CSV per upload, a reviewable rule policy, profiling, issue evidence, three operations, before/after comparison, immutable versions, cleaned CSV, JSON report and reusable recipes. Ship the public demo with synthetic data only until user isolation and retention controls exist.

**Later releases.** Visual pipelines, an authenticated API connector, schema comparisons, scheduled checks, alerts, optional anomaly detection and text explanations. Keep a usable core without paid services or model credentials.

## 2. A worked example you can check by hand

Save the following as `examples/orders.csv`. The first data record is 1. The header is excluded. Quotes are CSV syntax. The spaces inside the quotes in record 6 are intentional.

```csv
order_id,ordered_on,amount,status
0001,2025-01-01,25.00,paid
0002,2025-01-02,,pending
0003,2025-02-30,18.50,paid
0001,2025-01-01,25.00,paid
0004,2025-01-04,9.00,pendng
0005,2025-01-05,100.00," paid "
0006,2025-01-06,23.50,refunded
0007,2025-01-07,25000.00,paid
```

### What the user does

1. Click **Try sample orders**. Create a real isolated dataset from the bundled file. Use the normal upload and scan code.
2. Confirm the included policy. All four columns are required. `order_id` is a text key. `ordered_on` must be a real date in YYYY-MM-DD. `amount` must be a nonnegative decimal with at most two fractional digits. `status` must exactly match paid, pending or refunded.
3. Open the report. Five findings should point to specific source records. A large order by itself is not proof of an error.
4. Select three fixes. Review the before/after table, the affected record IDs and which record will be retained. Apply to create version 2.
5. Download seven rows, including the two records that still need attention. Save the ordered recipe as “Monthly orders”. Replay on the February and March examples.

| Record | Evidence | Decision | Reason |
| --- | --- | --- | --- |
| 2 | Blank amount | Leave unresolved | A missing amount is different from a zero value. |
| 3 | 2025-02-30 | Leave unresolved | The original date cannot be inferred. |
| 4 | Every field matches record 1 | Remove record 4 after approval | Count the transaction once, retain record 1. |
| 5 | pendng | Map to pending after approval | A person confirms what the typo means. |
| 6 | `" paid "` | Trim status after approval | Whitespace breaks exact category matching. |

After applying, show **7 records · 3 changes · 2 issues remaining**. The report must say that the data still needs review. A successful computation and a clean bill of health are different states.

### Transparent scoring

Only measure rules the user has accepted. Report dimensions separately, their passed and eligible counts, the policy revision and the overall score. The following is a product design choice.

| Dimension | Definition | Original | Cleaned |
| --- | --- | --- | --- |
| Completeness | Nonblank required cells / all required cells | 31/32 | 27/28 |
| Validity | Passed value checks / applicable nonblank value checks | 20/23 | 19/20 |
| Uniqueness | Distinct complete key tuples / records with complete keys | 7/8 | 7/7 |

There are 8 date, 7 amount and 8 status checks at first. One date and two status values fail. A blank amount counts once under completeness. A repeated key beyond its first occurrence counts once under uniqueness. Conflicting records with the same ID count as repeated keys too, but exact deduplication cannot remove them.

Compute `100 × mean(available ratios)`. Round only the final display to one decimal using half-up rounding. The example moves from **90.4 to 97.1**. Always show coverage (for example, 3 of 3 dimensions). If a denominator is zero, display “Not assessed” and exclude that dimension. If all are unavailable, show no overall number. Never infer factual accuracy from a high score. Compare scores only under the same policy and eligible dimensions. Expose deletions next to any improvement.

### Run the included reference

From the extracted project root, use Python 3.10 or newer. On Windows, `py -3` can replace `python`. No dependency installation, server or secrets are needed for these examples.

```sh
python demo.py
python demo.py orders --apply
python demo.py orders_feb
python demo.py orders_drift
```

The default action prints a proposed result with counts, findings, edits and hashes. Only `--apply` writes `runs/<dataset>/<UTC timestamp>/cleaned.csv` and `report.json`. February starts with six rows. The recipe removes one identical row and retains both conflicting records for 0011. March deliberately exits with `SCHEMA_DRIFT` because amount became total. Nothing is published. The example script accepts only the supplied fixture names and assumes trusted policies. It demonstrates semantics, not the hosted approval, storage or security model.

## 3. Architecture

Start with one frontend and a single Python codebase deployed in two roles. The API deals with users and permissions. The worker deals with files. Both import the same rule and recipe definitions. PostgreSQL owns metadata, run state and the first job queue. An object store holds the large files.

```mermaid
flowchart TD
  U["Browser"] --> W["Next.js UI"]
  W --> A["FastAPI"]
  A --> D[("PostgreSQL")]
  A --> S[("Private file storage")]
  J["Python worker"] -->|"Claim jobs, record results"| D
  J -->|"Read sources, write versions"| S
  J --> E["Rules and recipe engine"]
  E --> P["Polars"]
  E --> Q["DuckDB when needed"]
  T["Optional scheduler"] -->|"Enqueue a pinned revision"| A
```

| Choice | Job | Why it belongs |
| --- | --- | --- |
| Next.js, TypeScript, Tailwind CSS | Upload, review, versions and runs | One interface for analysts and engineers. |
| TanStack Query and ECharts | Fetch run status and display distributions | Keep large tables server-side. Send small aggregates to charts. |
| React Flow | Edit a saved recipe visually | It draws nodes and edges. It never executes uploaded instructions. |
| Python, FastAPI, Pydantic | HTTP contracts and request validation | The OpenAPI document can produce typed frontend clients. |
| SQLAlchemy and Alembic | Transactions, persistence and migrations | IDs, ownership and version relationships need constraints. |
| Polars | Read, profile and transform column data | Implement each operation once. Persist outputs as Parquet. |
| DuckDB, when needed | SQL aggregations or comparisons across Parquet snapshots | Use controlled queries inside a job. Add only when it earns its place. |
| PostgreSQL | Metadata, queue, audit events | One durable source of truth for versions and job ownership. |
| Filesystem locally, S3-compatible storage when hosted | Original bytes, snapshots, reports, exports | A storage interface lets local development work without cloud credentials. MinIO is one possible local integration target. |
| Docker Compose | Local web, API, worker, database | Reproduce the full app after the services have been implemented. |

**Optional tools and their boundaries.** Add Airflow for recurring imports and multi-step scheduling only when multiple scheduled pipelines exist. Have it call the same run API and watch the returned run. Add dbt if building a separate analytics warehouse for run trends. Use it for aggregate reporting, never as a second implementation of the interactive cleaning rules. If the PostgreSQL queue becomes a measurable bottleneck, consider Celery with Redis and a transactional outbox. Run one job dispatch system at a time.

## 4. Repository structure

The ZIP contains the architecture, build prompt, reference script and examples. This is the target layout as implementation progresses. Create directories when there is real functionality to put in them.

```text
datadoctor/
  README.md
  BUILD_PROMPT.md
  demo.py
  examples/
    orders.csv
    orders_feb.csv
    orders_drift.csv
    policy.json
    recipe.json
  docs/
    ARCHITECTURE.md
    api.md
    deployment.md
    decisions/
  apps/
    web/
      app/
        page.tsx
        datasets/[id]/page.tsx
        datasets/[id]/versions/[versionId]/page.tsx
        pipelines/[id]/page.tsx
        runs/[id]/page.tsx
      components/
        upload/
        quality/
        review/
        pipeline/
        history/
      lib/
        api/
        formatting/
      package.json
      Dockerfile
  backend/
    pyproject.toml
    src/datadoctor/
      api/
        main.py
        auth.py
        routes/
      core/
        policy.py
        ingest.py
        profile.py
        rules/
        scoring.py
        transforms/
        recipes.py
        drift.py
        reporting.py
      services/
        datasets.py
        previews.py
        runs.py
        versions.py
      adapters/
        db/
        storage/
        connectors/
        notifications/
      worker/
        main.py
        queue.py
        execute.py
    migrations/
    tests/
    Dockerfile
  contracts/
    openapi.json
    policy.schema.json
    recipe.schema.json
  infra/
    compose.yaml
    proxy/
  e2e/
  .github/workflows/ci.yml
  .env.example
  .gitignore
```

**Dependency rule.** The core accepts tables, policies and ordered steps. It returns typed findings, summaries and changes. It does not import the HTTP server, React, SQLAlchemy or object storage. Services coordinate transactions and decide what can be published. Adapters translate storage, database and connector operations. Keep an engine version with every report. Generate JSON schemas and the API client from the source models. Migrate the reference logic into the package and make `demo.py` call the package once the engine exists.

## 5. What each screen should do

| Screen | Main question | Controls and results |
| --- | --- | --- |
| Home | How can I start? | Try sample orders, upload CSV, recent datasets and a short explanation of retention. |
| Import | Did the file parse correctly? | First 20 records, header preview, delimiter, encoding, row count, proposed types and key. Confirm required columns and value rules before scoring. |
| Overview | Can I use this dataset? | Health score with counts, rule coverage, row count, critical failures, open issues and distributions. Every number links to evidence or an explanation. |
| Issues | Which records need attention? | Filter by field, rule or severity. Show the exact original value, why it failed, risk, and possible action. Let users ignore with a reason or add a step. |
| Review | What will the recipe do? | Compare aligned cells by source ID. Display before and after, removed records, remaining failures, step order and the policy revision. Invalidate approval after editing any step. |
| Versions | What changed and can I undo it? | Parent links, version comparison, report download, restore as a new version and lineage. |
| DataFlow | Can I repeat these steps? | Drag a step into a chain, configure it, preview against a selected version, save a revision, replay and see the status of each node. |
| Runs | Why did a run fail? | Stage, duration, row counts, safe errors, skipped steps, retries, output link and a retry button. |

Make the review table the main design feature. Use a calm neutral background, one accent for primary actions, tabular numerals, and status icons plus text. Support keyboard actions, descriptive labels and a list editor equivalent to drag and drop. Show upload, queued, empty, failed, blocked and expired states. Large tables need cursor pagination and server-side filtering. Never ship an entire private file to the browser for a chart.

**Example issue copy**

> Record 3 contains February 30, 2025. That day does not exist. Check the original order before correcting the date. This record will stay in the output unless you choose another action.

## 6. Engine design

### Ingest safely and preserve meaning

1. Authorize the workspace. Stream bytes into a private staging object while counting bytes and calculating SHA-256. Treat the user filename as display text. Generate the storage path internally.
2. Initially allow UTF-8 CSV with optional BOM, one header row, comma delimiter and standard quoting. Suggested local bounds are 10 MiB, 100,000 records, 100 columns, 64 KiB per field and a worker time budget. Enforce dimensions during parsing, including quoted multiline fields. Reject malformed rows and duplicate or empty headers with a readable message. Handle an empty dataset explicitly.
3. Retain the raw bytes. Read business fields as strings for the first snapshot. Preserve leading zeros, whitespace, literal NA values and original date spellings. Treat absent, empty or whitespace-only values as missing. Other null markers require configuration.
4. Add internal record IDs based on input version and data record ordinal, separate from user columns. Keep the ordinal even after sorting or dropping rows. One data record can span multiple physical lines. An independent monthly upload is a new source with new record IDs.
5. Generate a Parquet snapshot and an inferred profile. Record confidence and examples for suggested types. Ask before enforcing them. Use decimal arithmetic for currency and strict date parsing. Keep ambiguous dates as text until a convention is selected.
6. Store metadata and publish the input version only after artifacts are complete. Clean abandoned staging files on a schedule. A rejected upload must not produce a usable version.

### Profile and find issues

Profile each column with present, missing and distinct counts, candidate type, top categories and relevant numerical statistics. Include minimum, maximum, median and quartiles for valid numbers. Distinguish parse failures from missing values. Mask sensitive examples. For high cardinality, cap frequency lists. Label estimates or sampled charts, and use all rows for the stated quality counts.

| Rule | Trigger | Suggested response |
| --- | --- | --- |
| Required | Empty or whitespace-only required value | Request the source value. Never default unknown money to zero. |
| Type or range | Strict date, decimal, enum or configured range fails | Show expected value and exact failing data. |
| Key | A complete configured key repeats | Separate identical records from conflicting payloads. Keep conflicts for review. |
| Category | Values differ by case, spacing or a likely spelling error | Show suggested mapping and frequency. Require approval. |
| Outlier | Later, values beyond configured IQR bounds | Report as a warning. Suppress on tiny samples or zero spread. Do not auto-delete. |
| Drift | Missing column, new column or incompatible type | Show a schema diff before a pipeline runs. Stop on breaking changes. |

An issue has `rule_id`, `code`, `severity`, `column` if applicable, `affected_count`, `eligible_count`, `message`, `suggested_steps` and an evidence reference. Persist compact affected-record indexes separately for large runs. The UI can fetch a page of values through the authorized dataset route. Do not log raw values. Ignoring an issue changes the review status, not the underlying measurements.

### Operations and how to add one

The first three operations are `trim`, `map_exact` and `dedupe_exact`. Trimming operates only on selected columns. Mapping compares literal values, with no regex or fuzzy replacement. Deduplication compares every business column after prior steps. Keep the lowest original ordinal. Internal metadata must be excluded from the comparison.

For any new operation implement four things in one registry entry.

1. **Parameters** with a typed schema and bounds. Reject unknown fields and references.
2. **Preconditions** for column types, schema and business constraints.
3. **Execution** returning a new table and a change set keyed by source record and step ID.
4. **Explanation** with an action label, affected count, potential loss and a specific example.

Preview and apply must use the same engine. A preview computes a candidate snapshot and a full diff, not just the first 20 visible records. Keep this candidate private and temporary. On approval, publish the exact candidate after checking its digest. If the input, recipe, policy, engine or candidate changed, require another preview. Only explicit steps may remove rows. Future manual edits must target a specific version and record. Exclude those from reusable templates.

### Internal contract

```python
# Interfaces to implement. Types are domain models, not a Python package dependency.
def profile(table, sampling_policy) -> Profile: ...
def evaluate(table, policy) -> ScanReport: ...
def compare_schema(expected, incoming) -> SchemaDiff: ...
def validate_recipe(recipe, input_schema) -> ExecutionPlan: ...
def execute(table, plan) -> tuple[Table, ChangeSet]: ...
def preview(version_id, policy_id, recipe_revision_id) -> Preview: ...
def publish(preview_id, expected_digest, actor_id) -> DatasetVersion: ...
```

## 7. How DataFlow works

DataFlow is a visual editor for an ordered execution plan. Build the list editor first. A linear pipeline is enough for transforms on one table. Independent branches that mutate the same input require merge semantics, which the first version does not support.

```mermaid
flowchart TD
  A["Select an input version"] --> B{"Schema compatible?"}
  B -->|No| X["Block and show schema diff"]
  B -->|Yes| C["Profile and check rules"]
  C --> D["Trim status"]
  D --> E["Map pendng to pending"]
  E --> F["Drop exact repeats"]
  F --> G["Validate and preview changes"]
  G --> H{"Approved?"}
  H -->|Yes| I["Publish child version"]
  H -->|Edit| D
```

The edit arrow represents UI interaction. A saved execution graph cannot contain a loop. Source, initial scan, final validation and review are mandatory boundaries. The saved recipe contains just the ordered transformations between them.

```json
{
  "schema_version": 1,
  "policy_version": 1,
  "steps": [
    {"id": "s1", "op": "trim", "column": "status"},
    {"id": "s2", "op": "map_exact", "column": "status", "mapping": {"pendng": "pending"}},
    {"id": "s3", "op": "dedupe_exact", "keep": "first"}
  ]
}
```

**Compile the canvas.** Validate IDs, allowed operations, parameter types and field references on the server. Require one source and one terminal, one path, all nodes reachable, no cycles, no branch or merge and a configurable step limit. Traverse edges from source to terminal. Store the resulting ordered steps as the canonical recipe. Store screen coordinates separately. Moving a node visually must not change semantics. Reject raw Python, SQL, shell expressions and arbitrary filesystem paths.

**Save revisions.** Drafts may change. A saved revision is immutable. Store the input contract, exact policy reference, engine version, canonical recipe digest and optional layout. Hash canonical JSON bytes with object keys sorted, stable encoding and list order preserved. A run always pins a revision. Do not silently edit older revisions on replay.

**Handle drift.** Match columns by exact name. Column reorder is compatible. The first revision uses a strict set of columns. A new, missing or renamed field blocks execution. A later policy can allow additive fields if deduplication semantics are reviewed. If amount changes to total, show both fields, request an explicit mapping, and create a new revision. Never infer that equal-looking columns use the same currency. Compare logical types with the confirmed contract. Row-level malformed values should produce findings. A structurally incompatible input should block the run.

**Automate carefully.** Default to preview on every new file. Later allow explicit unattended policies with limits for removed rows, score reductions, missing required keys and newly failed rules. Stop for review if a limit is exceeded. A schedule must never bypass a blocking schema change.

## 8. Data model and storage

Use UUID primary keys, UTC timestamps and workspace scope throughout. Keep large row sets out of the metadata database. Validate that related records belong to the same workspace with composite foreign keys or equivalent database constraints.

| Table | Main fields beyond ID and scope | Purpose |
| --- | --- | --- |
| workspaces, memberships | user_id, role | Owners manage access, editors change data, viewers read authorized reports. |
| datasets | name, current_version_id, created_by, deletion_state | A logical collection such as Monthly orders. |
| versions | dataset_id, sequence, parent_version_id, kind, original_artifact_id, snapshot_id, schema_json, row_count, produced_by_run_id | Immutable upload, cleaned or restored snapshot. |
| artifacts | kind, object_key, sha256, size_bytes, expires_at, state | Private storage inventory and retention. |
| policy_revisions | dataset_id, revision, rules_json, digest | Exactly what counted as a failure. |
| pipelines, pipeline_revisions | pipeline_id, revision, policy_revision_id, steps_json, layout_json, input_contract, digest | Named recipes and immutable executions. |
| runs | kind, input_version_id, policy_revision_id, pipeline_revision_id, state, stage, engine_version, attempt, lease_token, lease_until, requested_by, error_code | Queue item and execution identity. Ingest jobs reference a staged artifact before a version exists. |
| run_events | run_id, event_no, stage, message_code, counts_json, created_at | Ordered progress history without raw cell values. |
| scans, findings | scan_id, version_id or preview_id, rule_id, counts_json, evidence_artifact_id | Store profiles, score components and grouped findings. |
| previews | run_id, base_version_id, candidate_artifact_id, diff_artifact_id, digest, expires_at, approval_state | Binds a specific review to its exact output. |
| approvals | preview_id, actor_id, digest, approved_at, output_version_id | Auditable publishing decision. |
| export_jobs | version_id, format, artifact_id, run_id, expires_at | Regenerable downloads. |
| idempotency_keys | actor_id, operation, key, request_hash, result_ref | Retried requests return the original result. |
| notification_outbox | run_id, type, destination_id, delivery_state | Later optional alerts sent after commit. |

Use unique constraints for dataset plus sequence, pipeline plus revision, run plus event number, approval per preview, output version per publishing run and actor plus operation plus idempotency key within a workspace. Index runs by state and availability, versions by dataset and sequence, findings by scan and severity. Add `available_at`, start/end timestamps and last heartbeat to the run model.

**Storage paths** are generated internally. Use keys such as `workspaces/{workspace_id}/datasets/{dataset_id}/artifacts/{artifact_id}/snapshot.parquet`. Store the original CSV or XLSX, Parquet snapshot, profile JSON, candidate snapshot, change set and exports separately. Include file hashes and format versions. No public bucket reads. Local storage implements the same put, open, verify and delete methods as the hosted adapter.

**Lineage.** From any output, navigate to the publishing run, approved preview, source version, policy, recipe revision and source file hash. When restoring a previous version, create a new head with a reference to the restored source and previous head. Do not overwrite history. Retain referenced artifacts until every reference is removed. Dataset deletion schedules removal of the full artifact graph, including previews and exports.

## 9. API contract and execution

Use `/api/v1` under the same origin as the web app. Derive workspace membership from the session. Do not trust a workspace ID supplied by a client. All identifiers below are illustrative. Use resource IDs in real requests.

| Method and route | Input | Success |
| --- | --- | --- |
| POST `/datasets` | JSON name | 201 dataset ID |
| POST `/datasets/{id}/uploads` | Multipart file | 202 ingest run ID |
| GET `/runs/{id}` | Optional event cursor | 200 state, stage, events and result references |
| GET `/datasets/{id}/versions` | Cursor | 200 version history |
| GET `/versions/{id}/profile` | — | 200 schema hints, column statistics |
| GET `/versions/{id}/rows` | Cursor and bounded limit | 200 authorized, paged rows |
| POST `/datasets/{id}/policies` | Confirmed contract and rules | 201 policy revision ID |
| POST `/versions/{id}/scans` | policy_revision_id | 202 scan run ID |
| GET `/scans/{id}` | — | 200 quality dimensions, coverage, grouped findings |
| GET `/findings/{id}/records` | Cursor | 200 evidence and source IDs |
| POST `/datasets/{id}/pipelines` | Name | 201 pipeline ID |
| POST `/pipelines/{id}/revisions` | Policy ID, input contract, ordered recipe, optional layout | 201 revision ID |
| POST `/versions/{id}/previews` | pipeline_revision_id | 202 preview run ID |
| GET `/previews/{id}` | Cursor | 200 before/after, changes, expiry and digest |
| POST `/previews/{id}/apply` | Expected digest and expected head ID | 202 publish run ID |
| POST `/versions/{id}/exports` | csv, parquet or report_json | 202 export run ID |
| GET `/exports/{id}/download` | Authorized request | 200 stream or short-lived private download redirect |
| POST `/datasets/{id}/restore` | Source version and expected head ID | 201 new version |
| DELETE `/datasets/{id}` | Confirmed action | 202 deletion job |

Use `Idempotency-Key` on write requests. Reject reuse with different input. Validate payloads and return a stable error code, a plain explanation and a request identifier. Use 401 for missing credentials, 403 for insufficient privileges, 404 for inaccessible resources where existence is private, 409 for stale state, 410 for expired previews, 413 for upload limits and 422 for invalid input. Failures detected after enqueue appear on the run resource.

Example preview response, abridged for the eight-row sample.

```json
{
  "id": "preview_123",
  "base_version_id": "version_1",
  "state": "ready",
  "before": {"rows": 8, "score": 90.4, "issues": 5},
  "after": {"rows": 7, "score": 97.1, "issues": 2},
  "changes": [
    {"step": "s1", "record": 6, "field": "status", "before": " paid ", "after": "paid"},
    {"step": "s2", "record": 5, "field": "status", "before": "pendng", "after": "pending"},
    {"step": "s3", "record": 4, "removed": true, "retained": 1}
  ],
  "digest": "<server-computed digest>",
  "expires_at": "<UTC timestamp>"
}
```

### The sequence from upload to export

```mermaid
sequenceDiagram
  participant U as Browser
  participant A as API
  participant D as PostgreSQL
  participant W as Worker
  participant S as Storage
  U->>A: Upload CSV
  A->>S: Stage original
  A->>D: Register artifact and enqueue
  A-->>U: Return run ID
  W->>D: Claim ingest job
  W->>S: Read file and write snapshot
  W->>D: Commit input version and profile
  U->>A: Confirm rules and request scan
  A->>D: Enqueue scan
  W->>D: Claim scan and save findings after evaluation
  U->>A: Submit approved step selection for preview
  A->>D: Enqueue preview
  W->>S: Build candidate and changes
  W->>D: Record preview and digest
  U->>A: Approve digest and expected head
  A->>D: Reserve approval and enqueue publish
  W->>D: Verify and commit child version
  U->>A: Request export for child version
```

The browser polls the returned run ID until terminal, with bounded backoff. The worker claims all jobs from the same queue. The diagram abbreviates repeated claims, snapshot reads, progress polling and the final export job.

### Queue, retries and failure handling

- Run states are queued, running, succeeded, failed, blocked and cancelled. A blocked run needs new input or a new revision. A successful preview can still have outstanding findings. Approval is a separate resource state.
- In a short transaction, select the oldest eligible job using row locking with `SKIP LOCKED`, mark running, increment attempt, assign a fresh lease token and commit. Do the expensive work outside the transaction.
- Heartbeat during execution. Reclaim expired leases with a new token. Write outputs under attempt-specific keys. Before committing anything check the active token, cancellation state and workspace deletion state. Discard stale results.
- Retry transient storage or network failures up to three total attempts with backoff. Do not retry malformed input, expired approvals or schema mismatches automatically. The UI should identify the failed step and how to recover.
- At publish time, verify the candidate hash and expiry. Lock the preview and dataset. Check ownership, approval digest, that the expected head equals the preview base and the current head, and that this preview has not already been published. Atomically insert the child, record the approver, promote the artifact retention, update the head and finish the run. If already published, return the original child. If stale, require another preview.
- File storage and PostgreSQL do not share a transaction. Write immutable blobs first, verify checksums, then commit their references. A cleanup task deletes unreferenced staging objects after a grace period. Never expose partial output.
- Capture safe event codes, counts, durations, error categories and request IDs. Later send deduplicated failure notifications through an outbox. Never attach customer records to alerts.

## 10. Privacy and deployment boundaries

**Private local development.** Bind to loopback. A clearly marked local mode may create a single development workspace. Refuse to start a public instance in local mode. Keep the database and worker private. Ignore `.env`, `data/` and `runs/` in Git.

**Public portfolio demo.** Offer an isolated, time-limited sample workspace per session. Disable arbitrary uploads, API connectors and external AI calls in demo mode. Use synthetic fixtures. Expire example workspaces automatically and limit concurrent runs. The demo must compute real reports through the same engine.

**Hosted uploads.** Require authentication and workspace authorization on every dataset, artifact, run, preview and download. Use a supported identity provider, secure cookies, CSRF protection for writes, TLS, private storage, encryption at rest and per-workspace quotas. Restrict cross-origin access. Allow explicit deletion and explain backup retention. Proposed retention defaults are one hour for previews and exports and 24 hours for temporary sample workspaces. Display the actual configured lifetime for real uploads.

**Files.** Do not evaluate formulas, macros or user code. Parse untrusted files in a worker with CPU, memory, disk and execution limits. Render values as text. Provide a spreadsheet-safe CSV mode for formula-like text and explain any escaping. Validate numeric values separately so legitimate negatives remain numeric. Offer typed Parquet for a faithful export. A CSV can keep 0001 in the file even when a spreadsheet guesses it is a number.

**API ingestion, later.** Start with one named read-only connector and fixed provider hosts. Store credentials through a secret store. Handle pagination, timeouts, size bounds, rate limits and checkpoints. Avoid arbitrary URL fetches. Validate each redirect or disable redirects. Stage every import as a new immutable source. Checkpoint only after a successful commit and deduplicate retry requests.

## 11. Advanced features with clear boundaries

| Feature | Implementation and completion criterion |
| --- | --- |
| Version comparison | Align descendants by record identity. Across independent uploads require a stable unique join key, otherwise compare schema and aggregate distributions only. Identify inserts, deletions and changed cells. |
| Schema drift | Compare confirmed names, logical types and nullable constraints against incoming data. Give an actionable diff, request explicit mappings and retain history. |
| Anomaly detection | Start with a transparent IQR rule. Later compare Isolation Forest on suitable numeric columns after excluding identifiers. Record the feature list, seed, model revision and flagged fraction. Evaluate on labeled examples or reviewed samples before claiming any precision. |
| Imputation | Offer explicit per-column strategies with an affected count, preview and missingness indicator. Never fill identifiers, labels or financial values by default. In ML workflows fit imputers on the training split only. |
| ML readiness | Ask for the target, task type and split strategy. Report missing targets, class imbalance, key overlap and potential leakage. Explain why each check matters. Treat suspicious correlation as evidence for review. |
| AI explanations | Begin with deterministic templates. An optional provider receives redacted counts and rule metadata only with opt-in. Validate structured outputs. The model cannot execute fixes, query files or make publishing decisions. |
| Data dictionary | Export inferred and confirmed types, units supplied by the user, null rates, accepted ranges, definitions and policy revision. Mark generated descriptions as suggestions. |
| Reproducible code export | Emit a recipe JSON plus a small runner using the same pinned engine, input digest and dependency lock. Never generate executable code from an untrusted cell. |
| Alerts and scheduling | Let users choose a schedule, time zone, active revision and verified destination. Alert on failures, blocked drift and threshold breaches. Include a private run link and no raw values. |
| Excel | Version 0.3 reads one numbered XLSX worksheet in the worker. It checks archive limits and rejects formulas and error cells. Exports use literal text cells. |

## 12. How to implement it, in order

### Milestone 0 · Start the repository

Unzip the starter and open the folder that contains README.md. Use the Python commands in section 2. For a new local Git repository, run the following from that folder. If a repository already exists, use its current branch and skip initialization.

```sh
git init -b main
git add README.md BUILD_PROMPT.md docs examples demo.py .gitignore
git commit -m "Define DataDoctor architecture and reference workflow"
```

If publishing is desired, create an empty GitHub repository with the intended visibility, replace YOUR_USERNAME below and connect it. These commands are instructions for the owner. No remote is created by this document.

```sh
git remote add origin https://github.com/YOUR_USERNAME/datadoctor.git
git push -u origin main
```

### Milestone 1 · Extract a real engine

Create the backend package, policy and recipe models. Implement string-preserving CSV parsing, exact rules, scores and the three transforms. Build one operation registry. Return typed results and persist a Parquet snapshot. Compare the implementation with the example's expected records and counts. Refactor the example to reuse this code.

**Finish when** the engine can scan an arbitrary permitted CSV under a user-defined policy, compute a full preview and retain stable row identities without a web server.

### Milestone 2 · Persist the workflow

Build the database migrations, filesystem adapter and queue worker. Add the API routes in section 9. Begin with local-only mode. Implement ingest, profile, scan, preview, approve, export and deletion. Keep all file parsing out of request handlers. Generate the OpenAPI contract and typed client.

**Finish when** a local API client can upload the sample, recover run state after restart, apply the same approval twice without duplicate children, download the result and delete the dataset.

### Milestone 3 · Ship the local web app

Build the core screens from section 5. Start with a list of selected fixes and reorder buttons. Add real progress from run events, a paged evidence table, before/after counts and downloads. Connect “Try sample orders” to the real ingestion endpoint using an internal sample identifier. Document the corresponding route, for example `POST /datasets/{id}/samples/orders` returning an ingest run.

**Finish when** a new user can complete the entire January workflow in a browser and explain the two unresolved records.

### Milestone 4 · Add DataFlow and replay

Implement the graph editor and canonical recipe compiler. Save immutable revisions, compare schema and show per-step logs and lineage. Support replay on a new version in the same dataset. Support restore and comparison.

**Finish when** February retains both conflicting 0011 orders, March blocks before transformation, and a recipe edited on the canvas produces the same preview as the ordered list.

### Milestone 5 · Make a public demo

Add Docker images and Compose services, isolated sample sessions, rate limits, monitoring, safe error handling, CI and a deployment runbook. Deploy the sample mode only after verifying these controls. Enable real hosted uploads only after authorization and deletion safeguards are in place.

**Finish when** two visitors cannot see each other's data, and a reviewer can reproduce the workflow from a clean checkout using documented commands.

### Milestone 6 · Expand selectively

Add the fixed API connector, drift reports and notifications first for a data engineering portfolio. Then introduce anomaly detection and measure it against the simpler baseline. Add scheduling, warehouse reporting or model explanations only when each has a real use case and a way to measure its results.


## 13. Local environment, CI and hosting

The reference script works by itself. The following is the **target** development contract once the application services exist. Include `infra/compose.yaml`, backend migrations and `.env.example` before advertising these commands as working.

```sh
docker compose --env-file .env -f infra/compose.yaml up -d db
docker compose --env-file .env -f infra/compose.yaml run --rm api alembic upgrade head
docker compose --env-file .env -f infra/compose.yaml up --build
```

Create `.env` from the example and set local values first. Do not commit credentials. Add database readiness checks before migrations. Use named persistent volumes for PostgreSQL and shared private files. In local mode, bind the web service to loopback port 3000 and proxy `/api/v1` to the internal API on port 8000. Containers should resolve the database by service name. Avoid exposing the database on a public interface.

| Configuration | Purpose |
| --- | --- |
| `APP_MODE` | local, demo or hosted. Refuse unsafe combinations at boot. |
| `DATABASE_URL` | Private PostgreSQL connection supplied at runtime. |
| `STORAGE_BACKEND`, `DATA_ROOT` | Local filesystem mode, shared by worker and API. |
| `OBJECT_BUCKET`, `OBJECT_ENDPOINT` | Optional private object store. Supply credentials outside Git. |
| `MAX_UPLOAD_BYTES`, `MAX_ROWS`, `MAX_COLUMNS` | Enforce bounds in the proxy, API and parser as appropriate. |
| `PREVIEW_TTL_SECONDS`, `EXPORT_TTL_SECONDS` | Cleanup and expiry controls. |
| `SESSION_SECRET`, `ALLOWED_ORIGINS` | Server-only session configuration and explicit access policy. |
| `WORKER_CONCURRENCY`, `JOB_TIMEOUT_SECONDS` | Resource isolation and per-job limits. |

**CI.** On a pull request, install locked dependencies, run Python linting and type checks, core checks, database integration checks, frontend type checks and production builds, then run the sample workflow against disposable services. Generate contracts and fail on unexpected differences. Only build release images from an accepted commit. Keep credentials out of untrusted jobs.

**Hosting.** Use an HTTPS reverse proxy, a web runtime, a persistent API process, a background worker, private PostgreSQL and durable file storage. A small container host with persistent volumes can support a limited demo. Move to managed database and private object storage for hosted uploads. Static hosting alone cannot run this backend. A static project page can point to the deployed application.

**Release procedure.** Build immutable images, back up metadata, run backward-compatible migrations once, start API and worker, then publish the web build. Monitor queue age, failure rate, worker memory and artifact growth. Use separate liveness and readiness routes. Roll back to a compatible image when necessary. Document data restoration and rehearse it with synthetic data.

## 14. Definition of done

These are acceptance criteria to implement. They are not claims of passing checks.

| Scenario | Expected behavior |
| --- | --- |
| January scan | 8 records, 5 findings, completeness 31/32, validity 20/23, uniqueness 7/8, score 90.4. |
| January preview | 2 field edits and 1 proposed removal. Current head and original byte hash unchanged. |
| January approval | 7 records, score 97.1, missing amount and impossible date remain. A repeated approval returns the same output. |
| February replay | 6 input records, 5 output records, both 0011 orders retained, one unresolved key conflict. |
| March replay | Missing amount and additional total visible. No output is published. |
| CSV edge cases | Preserve leading zeros, whitespace, Unicode, quoted commas and embedded newlines. Reject malformed rows and duplicate headers. |
| No eligible checks | Missing dimensions say Not assessed. No divide-by-zero or invented perfect score. |
| Preview changed or expired | Reject stale approval and offer a fresh preview. |
| Worker crashes after writing a candidate | Retry cannot create two visible versions. Orphaned objects are reclaimed. |
| Two different workspaces | Direct IDs cannot reveal another workspace's data, events, samples or downloads. |
| Graph tampering | Reject cycles, missing fields, unknown operations and disconnected nodes before execution. |
| Export and deletion | Export matches selected version and chosen safety mode. Deleting the workspace removes access immediately and queues artifact cleanup. |

**What to show on GitHub.** Put a short product description, a demo link when live, a short screen recording, the architecture diagram, local startup instructions, synthetic data and known limitations near the top of the README. Show measured results only. For a benchmark, record hardware, fixture generation, row count, runtime, peak memory and whether scans were full or sampled. Explain why a conflict was preserved and how a stale approval is prevented.

**A 60-second demo.** Open the sample. Click the repeated order and show the original. Pick the three operations. Point out the missing amount and date that still require investigation. Apply and download. Replay on February. End with March's blocked schema change and the exact field that needs a decision.

## 15. Copyable implementation prompt

Paste this into a coding agent working in the repository. The companion ZIP also includes it as `BUILD_PROMPT.md`.

```text
Build DataDoctor, a data quality web application with an integrated visual pipeline editor called DataFlow. Read docs/ARCHITECTURE.md, the existing README and examples before making changes. Treat the architecture as the target and the example files as a specification of observable behavior. Inspect the repository first and preserve existing work. If the detailed guide is unavailable, use the following requirements and document your assumptions.

Goal
Let someone upload a CSV, understand why particular records fail their chosen rules, preview suggested corrections, approve a new version, export the result and repeat the approved steps on the next file. Keep the original bytes and the unresolved issues. Do not silently guess missing amounts, invent dates, remove conflicting orders or report an inferred quality score as factual accuracy.

Implementation order
1. Implement the Python engine and a CLI. Use Polars, strict policy and recipe models, typed findings, source ordinals and immutable Parquet snapshots. Preserve text IDs and whitespace on ingestion. Support trim, exact mapping and full-row deduplication keeping the earliest record. Apply operations in order.
2. Implement FastAPI and a separate Python worker sharing that engine. Use PostgreSQL for metadata, immutable revisions and a durable job queue, with migrations and a private local storage adapter. Implement workspace-scoped datasets, uploads, scans, previews, approvals, exports, runs and deletion. Use idempotency keys, job leases, explicit errors, preview expiry and digest checks. Reject stale approvals.
3. Build a Next.js TypeScript interface with Tailwind, accessible tables and useful charts. Include an actual working sample, import review, score breakdown, filterable issues, side-by-side changes, version history, run progress and downloads. Keep large datasets server-side. Support loading, empty, blocked and error states. Use the API for all numbers.
4. Add DataFlow using React Flow. The canvas and an accessible list editor must edit the same ordered recipe. Support one linear path, strict allowlisted operations, server-side validation, immutable saved revisions, per-step logs and replay against a new file. Block incompatible schema changes with an actionable diff.
5. Package the web, API, worker and PostgreSQL services with Docker Compose. Add a sample configuration without secrets, migrations, pinned dependency lockfiles, CI, setup instructions, a deployment guide and automated checks. Keep private local mode separate from isolated public synthetic demo sessions. No hosted private uploads without authentication, authorization, quotas, expiry and deletion controls.

Acceptance example
Use examples/orders.csv if present. Otherwise create this synthetic input.
order_id,ordered_on,amount,status
0001,2025-01-01,25.00,paid
0002,2025-01-02,,pending
0003,2025-02-30,18.50,paid
0001,2025-01-01,25.00,paid
0004,2025-01-04,9.00,pendng
0005,2025-01-05,100.00," paid "
0006,2025-01-06,23.50,refunded
0007,2025-01-07,25000.00,paid

All four fields are required. Use order_id as a text key, strict ISO calendar dates, nonnegative decimal amounts with up to two fractional digits, and exact statuses paid, pending or refunded. Compute 100 times the unweighted mean of present required cells / required cells, passing checks / eligible nonblank checks, and distinct complete keys / complete keys. Skip zero denominators, show coverage and round only the final score to one decimal. The key participates in uniqueness and completeness only.

The initial report must show eight rows, five findings and 90.4. Preview trimming status, mapping pendng to pending, and dropping the later identical record. Publish only on approval. The result must have seven rows, 97.1 and two remaining issues. Preserve the blank amount and invalid date. A later file with two different orders sharing a key must retain both. Renaming amount to total must block replay until the mapping is explicitly reviewed.

Delivery
Work through the milestones in order with a runnable result at each stage. Use real transformations and persisted output. Add checks for score arithmetic, unchanged input, malformed CSV, conflicting keys, retries, drift, expired previews and isolation. Provide one browser workflow from sample to export. Avoid placeholder dashboards, fake results, paid API dependencies or a second implementation of the rule engine. Defer Airflow, dbt, ML and LLM features until the core workflow works. Keep the README accurate about implemented and planned functionality. Document exact startup commands, permissions, tradeoffs and checks performed. Do not publish to a remote service or create paid resources without authorization.
```
