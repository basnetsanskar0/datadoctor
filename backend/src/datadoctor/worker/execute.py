"""Worker job execution for ingest, scan, preview, publish, export, and delete_dataset."""

from __future__ import annotations

import datetime as dt
import json
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from datadoctor import ENGINE_VERSION
from datadoctor.adapters.db import (
    Approval,
    Artifact,
    Dataset,
    DatasetVersion,
    ExportJob,
    FindingRecord,
    PipelineRevision,
    PolicyRevision,
    Preview,
    Run,
    Scan,
    ensure_utc,
    new_uuid,
    session_scope,
    utcnow,
)
from datadoctor.adapters.storage import StorageAdapter, artifact_key
from datadoctor.config import Settings
from datadoctor.core.canonical import sha256_canonical
from datadoctor.core.drift import compare_schema
from datadoctor.core.excel import XLSX_MIME, export_xlsx_bytes, ingest_xlsx_bytes
from datadoctor.core.ingest import IngestError, IngestLimits, Table, ingest_csv_bytes
from datadoctor.core.policy import Policy
from datadoctor.core.profile import profile_table
from datadoctor.core.recipes import Recipe, RecipeValidationError, validate_recipe
from datadoctor.core.reporting import export_csv_bytes, export_parquet_bytes
from datadoctor.core.rules.evaluate import ScanReport, evaluate
from datadoctor.core.transforms.execute import execute
from datadoctor.worker.queue import append_run_event, claim_next_run, is_lease_active


class TerminalJobError(Exception):
    """Non-retryable job failure (malformed input, expired preview, stale head, etc.)."""

    def __init__(
        self,
        code: str,
        message: str,
        *,
        state: str = "failed",
        detail: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.state = state
        self.detail = detail


def _store_artifact(
    session: Session,
    storage: StorageAdapter,
    *,
    workspace_id: str,
    dataset_id: str,
    kind: str,
    filename: str,
    data: bytes,
    content_type: str,
    state: str = "active",
    expires_at: dt.datetime | None = None,
    original_filename: str | None = None,
) -> Artifact:
    art_id = new_uuid()
    key = artifact_key(workspace_id, dataset_id, art_id, filename)
    stored = storage.put(key, data)
    art = Artifact(
        id=art_id,
        workspace_id=workspace_id,
        dataset_id=dataset_id,
        kind=kind,
        object_key=stored.key,
        sha256=stored.sha256,
        size_bytes=stored.size_bytes,
        content_type=content_type,
        original_filename=original_filename,
        format_version=1,
        expires_at=expires_at,
        state=state,
    )
    session.add(art)
    session.flush()
    return art


def _persist_scan(
    session: Session,
    storage: StorageAdapter,
    *,
    workspace_id: str,
    dataset_id: str,
    version_id: str | None,
    preview_id: str | None,
    policy_rev: PolicyRevision,
    report: ScanReport,
) -> Scan:
    scan = Scan(
        id=new_uuid(),
        workspace_id=workspace_id,
        dataset_id=dataset_id,
        version_id=version_id,
        preview_id=preview_id,
        policy_revision_id=policy_rev.id,
        engine_version=ENGINE_VERSION,
        score=report.score,
        score_summary_json=report.score_summary.model_dump(mode="json"),
        rows_count=report.rows,
        issue_count=report.issue_count,
        needs_review=report.needs_review,
    )
    session.add(scan)
    session.flush()

    for finding in report.findings:
        ev_bytes = json.dumps(
            [e.model_dump(mode="json") for e in finding.evidence],
            ensure_ascii=False,
        ).encode("utf-8")
        ev_art = _store_artifact(
            session,
            storage,
            workspace_id=workspace_id,
            dataset_id=dataset_id,
            kind="evidence_json",
            filename="evidence.json",
            data=ev_bytes,
            content_type="application/json",
        )
        fr = FindingRecord(
            id=new_uuid(),
            workspace_id=workspace_id,
            scan_id=scan.id,
            rule_id=finding.rule_id,
            code=finding.code,
            severity=finding.severity,
            column_name=finding.column,
            affected_count=finding.affected_count,
            eligible_count=finding.eligible_count,
            message=finding.message,
            risk=finding.risk,
            suggested_steps_json=[s.model_dump(mode="json") for s in finding.suggested_steps],
            evidence_artifact_id=ev_art.id,
            review_status="open",
        )
        session.add(fr)
    return scan


def _next_version_sequence(session: Session, dataset_id: str) -> int:
    current = session.scalar(
        select(func.coalesce(func.max(DatasetVersion.sequence), 0)).where(
            DatasetVersion.dataset_id == dataset_id
        )
    )
    return int(current or 0) + 1


def _handle_ingest(
    session: Session, run: Run, storage: StorageAdapter, settings: Settings
) -> None:
    if not run.staged_artifact_id:
        raise TerminalJobError("MISSING_ARTIFACT", "Ingest run has no staged artifact.")
    staged = session.get(Artifact, run.staged_artifact_id)
    if staged is None:
        raise TerminalJobError("MISSING_ARTIFACT", "Staged artifact record not found.")

    raw = storage.get(staged.object_key)
    limits = IngestLimits(
        max_upload_bytes=settings.max_upload_bytes,
        max_rows=settings.max_rows,
        max_columns=settings.max_columns,
        max_field_bytes=settings.max_field_bytes,
    )
    try:
        if staged.kind == "original_xlsx":
            sheet = int(staged.object_key.rsplit("-", 1)[1].split(".")[0])
            ingested = ingest_xlsx_bytes(raw, limits, sheet)
        else:
            ingested = ingest_csv_bytes(raw, limits=limits)
    except IngestError as exc:
        raise TerminalJobError(exc.code, exc.message) from exc

    prof = profile_table(ingested.table)
    snapshot_bytes = ingested.table.to_parquet_bytes()
    profile_bytes = json.dumps(prof.model_dump(mode="json"), ensure_ascii=False).encode("utf-8")

    snap_art = _store_artifact(
        session,
        storage,
        workspace_id=run.workspace_id,
        dataset_id=run.dataset_id,
        kind="snapshot_parquet",
        filename=f"snapshot-a{run.attempt}.parquet",
        data=snapshot_bytes,
        content_type="application/octet-stream",
    )
    prof_art = _store_artifact(
        session,
        storage,
        workspace_id=run.workspace_id,
        dataset_id=run.dataset_id,
        kind="profile_json",
        filename=f"profile-a{run.attempt}.json",
        data=profile_bytes,
        content_type="application/json",
    )
    staged.state = "active"
    staged.expires_at = None

    dataset = session.get(Dataset, run.dataset_id)
    if dataset is None or dataset.deletion_state != "active":
        raise TerminalJobError("DATASET_DELETED", "Dataset is no longer active.")

    seq = _next_version_sequence(session, dataset.id)
    ver = DatasetVersion(
        id=new_uuid(),
        workspace_id=run.workspace_id,
        dataset_id=dataset.id,
        sequence=seq,
        parent_version_id=None,
        kind="upload",
        original_artifact_id=staged.id,
        snapshot_id=snap_art.id,
        profile_artifact_id=prof_art.id,
        schema_json={
            "columns": ingested.table.columns,
            "encoding": ingested.encoding,
            **({"worksheet": sheet} if staged.kind == "original_xlsx" else {}),
            "delimiter": ingested.delimiter,
            "sha256": ingested.sha256,
        },
        row_count=ingested.table.row_count,
        source_filename=staged.original_filename,
        produced_by_run_id=run.id,
    )
    session.add(ver)
    session.flush()
    dataset.current_version_id = ver.id
    dataset.updated_at = utcnow()
    run.result_version_id = ver.id
    append_run_event(
        session,
        run,
        "committed",
        "INGEST_COMMITTED",
        {"rows": ver.row_count, "columns": len(ingested.table.columns), "sequence": seq},
    )


def _load_version_table(session: Session, storage: StorageAdapter, version: DatasetVersion) -> Table:
    snap = session.get(Artifact, version.snapshot_id)
    if snap is None:
        raise TerminalJobError("MISSING_SNAPSHOT", "Version snapshot artifact not found.")
    return Table.from_parquet_bytes(storage.get(snap.object_key))


def _handle_scan(session: Session, run: Run, storage: StorageAdapter) -> None:
    version = session.get(DatasetVersion, run.input_version_id) if run.input_version_id else None
    policy_rev = session.get(PolicyRevision, run.policy_revision_id) if run.policy_revision_id else None
    if version is None or policy_rev is None:
        raise TerminalJobError("MISSING_REFERENCE", "Version or policy revision not found.")

    table = _load_version_table(session, storage, version)
    policy = Policy.model_validate(policy_rev.rules_json)
    diff = compare_schema(policy.columns, table.columns)
    if not diff.compatible:
        raise TerminalJobError(
            "SCHEMA_DRIFT",
            diff.message,
            state="blocked",
            detail=diff.model_dump(mode="json"),
        )

    report = evaluate(table, policy)
    scan = _persist_scan(
        session,
        storage,
        workspace_id=run.workspace_id,
        dataset_id=run.dataset_id,
        version_id=version.id,
        preview_id=None,
        policy_rev=policy_rev,
        report=report,
    )
    run.result_scan_id = scan.id
    append_run_event(
        session,
        run,
        "evaluated",
        "SCAN_COMPLETED",
        {"rows": report.rows, "issues": report.issue_count, "score": report.score},
    )


def _handle_preview(
    session: Session, run: Run, storage: StorageAdapter, settings: Settings
) -> None:
    version = session.get(DatasetVersion, run.input_version_id) if run.input_version_id else None
    pipe_rev = (
        session.get(PipelineRevision, run.pipeline_revision_id)
        if run.pipeline_revision_id
        else None
    )
    if version is None or pipe_rev is None:
        raise TerminalJobError("MISSING_REFERENCE", "Base version or pipeline revision not found.")
    policy_rev = session.get(PolicyRevision, pipe_rev.policy_revision_id)
    if policy_rev is None:
        raise TerminalJobError("MISSING_REFERENCE", "Referenced policy revision not found.")

    table = _load_version_table(session, storage, version)
    expected_cols = list(pipe_rev.input_contract_json.get("columns", []))
    diff = compare_schema(expected_cols, table.columns)
    if not diff.compatible:
        append_run_event(
            session,
            run,
            "schema_check",
            "SCHEMA_DRIFT",
            {"missing": len(diff.missing_columns), "added": len(diff.added_columns)},
        )
        raise TerminalJobError(
            "SCHEMA_DRIFT",
            diff.message,
            state="blocked",
            detail=diff.model_dump(mode="json"),
        )

    policy = Policy.model_validate(policy_rev.rules_json)
    recipe = Recipe.model_validate(pipe_rev.steps_json)
    try:
        plan = validate_recipe(recipe, table.columns)
    except RecipeValidationError as exc:
        raise TerminalJobError(exc.code, exc.message) from exc

    before_report = evaluate(table, policy)
    after_table, changeset = execute(table, plan)
    after_report = evaluate(after_table, policy)

    candidate_bytes = after_table.to_parquet_bytes()
    diff_bytes = json.dumps(
        {
            "changes": changeset.compact_changes(),
            "before_issues": [i.model_dump(exclude_none=True) for i in before_report.issues],
            "after_issues": [i.model_dump(exclude_none=True) for i in after_report.issues],
            "after_findings": [
                f.model_dump(mode="json", exclude={"evidence"}) for f in after_report.findings
            ],
        },
        ensure_ascii=False,
    ).encode("utf-8")

    expires_at = utcnow() + dt.timedelta(seconds=settings.preview_ttl_seconds)
    cand_art = _store_artifact(
        session,
        storage,
        workspace_id=run.workspace_id,
        dataset_id=run.dataset_id,
        kind="candidate_parquet",
        filename=f"candidate-a{run.attempt}.parquet",
        data=candidate_bytes,
        content_type="application/octet-stream",
        state="staged",
        expires_at=expires_at,
    )
    diff_art = _store_artifact(
        session,
        storage,
        workspace_id=run.workspace_id,
        dataset_id=run.dataset_id,
        kind="diff_json",
        filename=f"diff-a{run.attempt}.json",
        data=diff_bytes,
        content_type="application/json",
        state="staged",
        expires_at=expires_at,
    )

    preview_digest = sha256_canonical(
        {
            "base_version_id": version.id,
            "policy_revision_id": policy_rev.id,
            "pipeline_revision_id": pipe_rev.id,
            "engine_version": ENGINE_VERSION,
            "candidate_sha256": cand_art.sha256,
        }
    )

    preview = Preview(
        id=new_uuid(),
        workspace_id=run.workspace_id,
        dataset_id=run.dataset_id,
        run_id=run.id,
        base_version_id=version.id,
        policy_revision_id=policy_rev.id,
        pipeline_revision_id=pipe_rev.id,
        candidate_artifact_id=cand_art.id,
        candidate_sha256=cand_art.sha256,
        diff_artifact_id=diff_art.id,
        before_summary_json={
            "rows": before_report.rows,
            "score": before_report.score,
            "issues": before_report.issue_count,
            "score_summary": before_report.score_summary.model_dump(mode="json"),
        },
        after_summary_json={
            "rows": after_report.rows,
            "score": after_report.score,
            "issues": after_report.issue_count,
            "needs_review": after_report.needs_review,
            "score_summary": after_report.score_summary.model_dump(mode="json"),
        },
        step_summaries_json=[s.model_dump(mode="json") for s in changeset.step_summaries],
        digest=preview_digest,
        expires_at=expires_at,
        approval_state="ready",
    )
    session.add(preview)
    session.flush()
    run.result_preview_id = preview.id
    append_run_event(
        session,
        run,
        "preview_ready",
        "PREVIEW_COMPLETED",
        {
            "rows_before": before_report.rows,
            "rows_after": after_report.rows,
            "changes": len(changeset.changes),
            "remaining_issues": after_report.issue_count,
        },
    )


def _handle_publish(session: Session, run: Run, storage: StorageAdapter) -> None:
    preview = session.get(Preview, run.preview_id) if run.preview_id else None
    if preview is None:
        raise TerminalJobError("MISSING_PREVIEW", "Preview not found.")

    approval = session.scalars(
        select(Approval).where(Approval.preview_id == preview.id)
    ).first()
    if approval is None:
        raise TerminalJobError("MISSING_APPROVAL", "Preview has not been approved.")

    # Idempotent retry: already published
    if approval.output_version_id is not None:
        run.result_version_id = approval.output_version_id
        preview.approval_state = "published"
        return

    now = utcnow()
    exp = ensure_utc(preview.expires_at)
    if exp is not None and exp <= now:
        preview.approval_state = "expired"
        raise TerminalJobError("PREVIEW_EXPIRED", "Preview expired before publishing. Create a fresh preview.")

    if approval.digest != preview.digest:
        raise TerminalJobError("DIGEST_MISMATCH", "Approval digest does not match preview digest.")

    dataset = session.get(Dataset, preview.dataset_id)
    if dataset is None or dataset.deletion_state != "active":
        raise TerminalJobError("DATASET_DELETED", "Dataset is no longer active.")

    if dataset.current_version_id != preview.base_version_id:
        preview.approval_state = "stale"
        raise TerminalJobError(
            "STALE_HEAD",
            "Dataset head changed since preview was created. Generate a new preview before publishing.",
        )

    cand_art = session.get(Artifact, preview.candidate_artifact_id)
    if cand_art is None or not storage.verify(cand_art.object_key, preview.candidate_sha256):
        raise TerminalJobError("CANDIDATE_CORRUPT", "Candidate snapshot missing or checksum mismatch.")

    base_ver = session.get(DatasetVersion, preview.base_version_id)
    after_table = Table.from_parquet_bytes(storage.get(cand_art.object_key))
    prof = profile_table(after_table)
    prof_art = _store_artifact(
        session,
        storage,
        workspace_id=run.workspace_id,
        dataset_id=dataset.id,
        kind="profile_json",
        filename=f"profile-pub-a{run.attempt}.json",
        data=json.dumps(prof.model_dump(mode="json"), ensure_ascii=False).encode("utf-8"),
        content_type="application/json",
    )

    cand_art.kind = "snapshot_parquet"
    cand_art.state = "active"
    cand_art.expires_at = None

    seq = _next_version_sequence(session, dataset.id)
    child = DatasetVersion(
        id=new_uuid(),
        workspace_id=run.workspace_id,
        dataset_id=dataset.id,
        sequence=seq,
        parent_version_id=preview.base_version_id,
        kind="cleaned",
        original_artifact_id=base_ver.original_artifact_id if base_ver else None,
        snapshot_id=cand_art.id,
        profile_artifact_id=prof_art.id,
        schema_json={
            "columns": after_table.columns,
            "sha256": cand_art.sha256,
        },
        row_count=after_table.row_count,
        source_filename=base_ver.source_filename if base_ver else None,
        produced_by_run_id=run.id,
    )
    session.add(child)
    session.flush()

    policy_rev = session.get(PolicyRevision, preview.policy_revision_id)
    if policy_rev is not None:
        policy = Policy.model_validate(policy_rev.rules_json)
        after_report = evaluate(after_table, policy)
        _persist_scan(
            session,
            storage,
            workspace_id=run.workspace_id,
            dataset_id=dataset.id,
            version_id=child.id,
            preview_id=preview.id,
            policy_rev=policy_rev,
            report=after_report,
        )

    dataset.current_version_id = child.id
    dataset.updated_at = now
    approval.output_version_id = child.id
    preview.approval_state = "published"
    run.result_version_id = child.id
    append_run_event(
        session,
        run,
        "published",
        "VERSION_PUBLISHED",
        {"sequence": seq, "rows": child.row_count},
    )


def _handle_export(
    session: Session, run: Run, storage: StorageAdapter, settings: Settings
) -> None:
    job = session.get(ExportJob, run.export_job_id) if run.export_job_id else None
    if job is None:
        raise TerminalJobError("MISSING_EXPORT", "Export job not found.")
    version = session.get(DatasetVersion, job.version_id)
    if version is None:
        raise TerminalJobError("MISSING_VERSION", "Target version not found.")

    table = _load_version_table(session, storage, version)
    expires_at = utcnow() + dt.timedelta(seconds=settings.export_ttl_seconds)

    if job.format == "csv":
        mode = "spreadsheet_safe" if job.mode == "spreadsheet_safe" else "standard"
        data = export_csv_bytes(table, mode=mode)
        filename = f"version-v{version.sequence}-{mode}.csv"
        content_type = "text/csv; charset=utf-8"
    elif job.format == "xlsx":
        try:
            data = export_xlsx_bytes(table)
        except IngestError as exc:
            raise TerminalJobError(exc.code, exc.message) from exc
        filename = f"version-v{version.sequence}.xlsx"
        content_type = XLSX_MIME
    elif job.format == "parquet":
        data = export_parquet_bytes(table)
        filename = f"version-v{version.sequence}.parquet"
        content_type = "application/octet-stream"
    elif job.format == "report_json":
        latest_scan = session.scalars(
            select(Scan)
            .where(Scan.version_id == version.id)
            .order_by(Scan.created_at.desc())
            .limit(1)
        ).first()
        findings_out: list[dict[str, Any]] = []
        if latest_scan is not None:
            frs = session.scalars(
                select(FindingRecord).where(FindingRecord.scan_id == latest_scan.id)
            ).all()
            for fr in frs:
                findings_out.append(
                    {
                        "id": fr.id,
                        "rule_id": fr.rule_id,
                        "code": fr.code,
                        "severity": fr.severity,
                        "column": fr.column_name,
                        "affected_count": fr.affected_count,
                        "eligible_count": fr.eligible_count,
                        "message": fr.message,
                        "review_status": fr.review_status,
                        "review_reason": fr.review_reason,
                    }
                )
        payload = {
            "engine_version": ENGINE_VERSION,
            "dataset_id": version.dataset_id,
            "version_id": version.id,
            "sequence": version.sequence,
            "kind": version.kind,
            "parent_version_id": version.parent_version_id,
            "row_count": version.row_count,
            "schema": version.schema_json,
            "created_at": version.created_at.isoformat(),
            "scan": {
                "id": latest_scan.id,
                "score": latest_scan.score,
                "score_summary": latest_scan.score_summary_json,
                "issue_count": latest_scan.issue_count,
                "needs_review": latest_scan.needs_review,
                "findings": findings_out,
            }
            if latest_scan
            else None,
        }
        data = json.dumps(payload, indent=2).encode("utf-8")
        filename = f"report-v{version.sequence}.json"
        content_type = "application/json"
    else:
        raise TerminalJobError("INVALID_EXPORT_FORMAT", f"Unsupported export format '{job.format}'.")

    art = _store_artifact(
        session,
        storage,
        workspace_id=run.workspace_id,
        dataset_id=version.dataset_id,
        kind="export",
        filename=filename,
        data=data,
        content_type=content_type,
        state="active",
        expires_at=expires_at,
    )
    job.artifact_id = art.id
    job.expires_at = expires_at
    append_run_event(
        session,
        run,
        "exported",
        "EXPORT_COMPLETED",
        {"format": job.format, "size_bytes": len(data)},
    )


def _handle_delete_dataset(session: Session, run: Run, storage: StorageAdapter) -> None:
    dataset = session.get(Dataset, run.dataset_id)
    if dataset is None:
        return
    artifacts = session.scalars(
        select(Artifact).where(Artifact.dataset_id == dataset.id)
    ).all()
    deleted_count = 0
    for art in artifacts:
        if art.state != "deleted":
            storage.delete(art.object_key)
            art.state = "deleted"
            deleted_count += 1
    dataset.deletion_state = "deleted"
    dataset.updated_at = utcnow()
    append_run_event(
        session,
        run,
        "deleted",
        "DATASET_DELETED",
        {"artifacts_removed": deleted_count},
    )


def execute_run(
    factory: sessionmaker[Session],
    storage: StorageAdapter,
    settings: Settings,
    run_id: str,
    lease_token: str,
) -> str:
    """Execute a single claimed run. Returns final state of this attempt."""
    try:
        with session_scope(factory) as session:
            run = session.get(Run, run_id)
            if run is None or not is_lease_active(session, run, lease_token):
                return "stale"

            if run.kind != "delete_dataset":
                ds = session.get(Dataset, run.dataset_id)
                if ds is None or ds.deletion_state != "active":
                    run.state = "cancelled"
                    run.finished_at = utcnow()
                    append_run_event(session, run, "cancelled", "DATASET_NOT_ACTIVE")
                    return "cancelled"

            if run.kind == "ingest":
                _handle_ingest(session, run, storage, settings)
            elif run.kind == "scan":
                _handle_scan(session, run, storage)
            elif run.kind == "preview":
                _handle_preview(session, run, storage, settings)
            elif run.kind == "publish":
                _handle_publish(session, run, storage)
            elif run.kind == "export":
                _handle_export(session, run, storage, settings)
            elif run.kind == "delete_dataset":
                _handle_delete_dataset(session, run, storage)
            else:
                raise TerminalJobError("UNKNOWN_RUN_KIND", f"Unsupported run kind '{run.kind}'.")

            run.state = "succeeded"
            run.stage = "succeeded"
            run.finished_at = utcnow()
            run.lease_token = None
            run.lease_until = None
            return "succeeded"
    except TerminalJobError as exc:
        with session_scope(factory) as session:
            run = session.get(Run, run_id)
            if run is None or run.lease_token != lease_token:
                return "stale"
            run.state = exc.state
            run.stage = exc.state
            run.error_code = exc.code
            run.error_message = exc.message
            run.error_detail_json = exc.detail
            run.finished_at = utcnow()
            run.lease_token = None
            run.lease_until = None
            append_run_event(session, run, exc.state, exc.code)
            return exc.state
    except Exception as exc:
        with session_scope(factory) as session:
            run = session.get(Run, run_id)
            if run is None or run.lease_token != lease_token:
                return "stale"
            if run.attempt < run.max_attempts:
                backoff = min(30, 2 ** run.attempt)
                run.state = "queued"
                run.stage = "retrying"
                run.available_at = utcnow() + dt.timedelta(seconds=backoff)
                run.error_code = "TRANSIENT_ERROR"
                run.error_message = str(exc)[:500]
                run.lease_token = None
                run.lease_until = None
                append_run_event(
                    session,
                    run,
                    "retrying",
                    "RUN_RETRY_SCHEDULED",
                    {"attempt": run.attempt, "backoff_seconds": backoff},
                )
                return "retrying"
            run.state = "failed"
            run.stage = "failed"
            run.error_code = "INTERNAL_ERROR"
            run.error_message = str(exc)[:500]
            run.finished_at = utcnow()
            run.lease_token = None
            run.lease_until = None
            append_run_event(session, run, "failed", "RUN_FAILED")
            return "failed"


def run_once(
    factory: sessionmaker[Session],
    storage: StorageAdapter,
    settings: Settings,
) -> bool:
    """Claim and process one eligible job. Returns True if a job was processed."""
    claimed = claim_next_run(
        factory,
        lease_seconds=settings.lease_seconds,
        is_sqlite=settings.is_sqlite(),
    )
    if claimed is None:
        return False
    run_id, token = claimed
    execute_run(factory, storage, settings, run_id, token)
    return True


def drain_queue(
    factory: sessionmaker[Session],
    storage: StorageAdapter,
    settings: Settings,
    *,
    max_jobs: int = 100,
) -> int:
    """Process eligible jobs until empty (useful in tests and single-shot runs)."""
    count = 0
    while count < max_jobs and run_once(factory, storage, settings):
        count += 1
    return count
