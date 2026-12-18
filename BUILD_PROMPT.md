# Implementation brief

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
