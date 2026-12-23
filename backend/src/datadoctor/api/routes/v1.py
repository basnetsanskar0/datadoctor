"""DataDoctor HTTP API v1 routes (/api/v1)."""

from __future__ import annotations

import datetime as dt
import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Header, Query, Request, Response, UploadFile
from fastapi.responses import JSONResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from datadoctor import ENGINE_VERSION
from datadoctor.adapters.db import (
    Approval,
    Artifact,
    Dataset,
    DatasetVersion,
    ExportJob,
    FindingRecord,
    Pipeline,
    PipelineRevision,
    PolicyRevision,
    Preview,
    Run,
    RunEvent,
    Scan,
    ensure_utc,
    new_uuid,
    utcnow,
)
from datadoctor.adapters.storage import StorageAdapter, artifact_key
from datadoctor.api.auth import (
    AuthContext,
    create_demo_workspace,
    get_db,
    get_settings,
    issue_session_cookie,
    require_auth,
)
from datadoctor.api.schemas import (
    ApplyPreviewRequest,
    CompileGraphRequest,
    CreateDatasetRequest,
    CreateExportRequest,
    CreatePipelineRequest,
    CreatePipelineRevisionRequest,
    CreatePolicyRequest,
    CreatePreviewRequest,
    CreateScanRequest,
    RestoreVersionRequest,
    UpdateFindingRequest,
)
from datadoctor.config import Settings
from datadoctor.core.canonical import sha256_bytes
from datadoctor.core.drift import compare_schema
from datadoctor.core.excel import XLSX_MIME
from datadoctor.core.ingest import Table
from datadoctor.core.policy import Policy
from datadoctor.core.recipes import (
    GraphCompileError,
    Recipe,
    RecipeValidationError,
    compile_graph,
    validate_recipe,
)
from datadoctor.core.transforms.registry import OPERATION_REGISTRY
from datadoctor.services.errors import ServiceError
from datadoctor.services.idempotency import check_idempotency, save_idempotency
from datadoctor.worker.queue import append_run_event

router = APIRouter(prefix="/api/v1", tags=["v1"])

ALLOWED_SAMPLES = {
    "orders": "orders.csv",
    "orders_feb": "orders_feb.csv",
    "orders_drift": "orders_drift.csv",
}


def get_storage(request: Request) -> StorageAdapter:
    return request.app.state.storage  # type: ignore[no-any-return]


def _iso(val: dt.datetime | None) -> str | None:
    if val is None:
        return None
    u = ensure_utc(val)
    return u.isoformat() if u else None


def _get_dataset(session: Session, workspace_id: str, dataset_id: str) -> Dataset:
    ds = session.scalars(
        select(Dataset).where(
            Dataset.id == dataset_id,
            Dataset.workspace_id == workspace_id,
            Dataset.deletion_state == "active",
        )
    ).first()
    if ds is None:
        raise ServiceError(404, "DATASET_NOT_FOUND", "Dataset not found.")
    return ds


def _get_version(session: Session, workspace_id: str, version_id: str) -> DatasetVersion:
    ver = session.scalars(
        select(DatasetVersion).where(
            DatasetVersion.id == version_id,
            DatasetVersion.workspace_id == workspace_id,
        )
    ).first()
    if ver is None:
        raise ServiceError(404, "VERSION_NOT_FOUND", "Version not found.")
    return ver


def _enqueue_run(
    session: Session,
    *,
    ctx: AuthContext,
    dataset_id: str,
    kind: str,
    settings: Settings,
    input_version_id: str | None = None,
    staged_artifact_id: str | None = None,
    policy_revision_id: str | None = None,
    pipeline_revision_id: str | None = None,
    preview_id: str | None = None,
    export_job_id: str | None = None,
    params_json: dict[str, Any] | None = None,
) -> Run:
    run = Run(
        id=new_uuid(),
        workspace_id=ctx.workspace_id,
        dataset_id=dataset_id,
        kind=kind,
        input_version_id=input_version_id,
        staged_artifact_id=staged_artifact_id,
        policy_revision_id=policy_revision_id,
        pipeline_revision_id=pipeline_revision_id,
        preview_id=preview_id,
        export_job_id=export_job_id,
        params_json=params_json,
        state="queued",
        stage="queued",
        engine_version=ENGINE_VERSION,
        attempt=0,
        max_attempts=settings.max_job_attempts,
        available_at=utcnow(),
        requested_by=ctx.user_id,
    )
    session.add(run)
    session.flush()
    append_run_event(session, run, "queued", "RUN_QUEUED")
    return run


def _serialize_version(v: DatasetVersion, *, current_version_id: str | None = None) -> dict[str, Any]:
    return {
        "id": v.id,
        "dataset_id": v.dataset_id,
        "sequence": v.sequence,
        "parent_version_id": v.parent_version_id,
        "restored_from_version_id": v.restored_from_version_id,
        "kind": v.kind,
        "row_count": v.row_count,
        "schema": v.schema_json,
        "source_filename": v.source_filename,
        "produced_by_run_id": v.produced_by_run_id,
        "is_current": v.id == current_version_id,
        "created_at": _iso(v.created_at),
    }


def _serialize_run(r: Run) -> dict[str, Any]:
    return {
        "id": r.id,
        "dataset_id": r.dataset_id,
        "kind": r.kind,
        "state": r.state,
        "stage": r.stage,
        "attempt": r.attempt,
        "max_attempts": r.max_attempts,
        "engine_version": r.engine_version,
        "input_version_id": r.input_version_id,
        "policy_revision_id": r.policy_revision_id,
        "pipeline_revision_id": r.pipeline_revision_id,
        "preview_id": r.preview_id,
        "export_job_id": r.export_job_id,
        "result_version_id": r.result_version_id,
        "result_scan_id": r.result_scan_id,
        "result_preview_id": r.result_preview_id,
        "error_code": r.error_code,
        "error_message": r.error_message,
        "error_detail": r.error_detail_json,
        "started_at": _iso(r.started_at),
        "finished_at": _iso(r.finished_at),
        "created_at": _iso(r.created_at),
    }


def _serialize_finding(f: FindingRecord) -> dict[str, Any]:
    return {
        "id": f.id,
        "scan_id": f.scan_id,
        "rule_id": f.rule_id,
        "code": f.code,
        "severity": f.severity,
        "column": f.column_name,
        "affected_count": f.affected_count,
        "eligible_count": f.eligible_count,
        "message": f.message,
        "risk": f.risk,
        "suggested_steps": f.suggested_steps_json,
        "review_status": f.review_status,
        "review_reason": f.review_reason,
        "created_at": _iso(f.created_at),
    }


def _serialize_policy(p: PolicyRevision) -> dict[str, Any]:
    return {
        "id": p.id,
        "dataset_id": p.dataset_id,
        "revision": p.revision,
        "rules": p.rules_json,
        "digest": p.digest,
        "created_at": _iso(p.created_at),
    }


def _serialize_pipeline_rev(pr: PipelineRevision) -> dict[str, Any]:
    return {
        "id": pr.id,
        "pipeline_id": pr.pipeline_id,
        "revision": pr.revision,
        "policy_revision_id": pr.policy_revision_id,
        "recipe": pr.steps_json,
        "layout": pr.layout_json,
        "input_contract": pr.input_contract_json,
        "engine_version": pr.engine_version,
        "digest": pr.digest,
        "created_at": _iso(pr.created_at),
    }


# --- Health & Session ---


@router.get("/health/live")
def health_live() -> dict[str, str]:
    return {"status": "ok", "engine_version": ENGINE_VERSION}


@router.get("/health/ready")
def health_ready(session: Session = Depends(get_db)) -> dict[str, str]:
    session.execute(select(1))
    return {"status": "ready", "engine_version": ENGINE_VERSION}


@router.get("/session")
def get_session_info(
    ctx: AuthContext = Depends(require_auth),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    return {
        "mode": settings.app_mode,
        "workspace_id": ctx.workspace_id,
        "workspace_name": ctx.workspace_name,
        "user_id": ctx.user_id,
        "role": ctx.role,
        "is_demo": ctx.is_demo,
        "expires_at": _iso(ctx.expires_at),
        "uploads_enabled": settings.app_mode != "demo",
        "limits": {
            "max_upload_bytes": settings.max_upload_bytes,
            "max_rows": settings.max_rows,
            "max_columns": settings.max_columns,
            "preview_ttl_seconds": settings.preview_ttl_seconds,
            "export_ttl_seconds": settings.export_ttl_seconds,
        },
        "engine_version": ENGINE_VERSION,
    }


@router.post("/sessions/demo", status_code=201)
def start_demo_session(
    response: Response,
    session: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Create a fresh isolated sample workspace and issue a signed session cookie."""
    ctx = create_demo_workspace(session, settings)
    issue_session_cookie(response, settings, ctx)
    return {
        "workspace_id": ctx.workspace_id,
        "workspace_name": ctx.workspace_name,
        "is_demo": True,
        "expires_at": _iso(ctx.expires_at),
    }


@router.get("/operations")
def list_operations() -> dict[str, Any]:
    """Return the allowlisted transform registry metadata."""
    return {
        "operations": [
            {
                "op": spec.op,
                "label": spec.label,
                "description": spec.description,
                "schema": spec.schema_model.model_json_schema(),
            }
            for spec in OPERATION_REGISTRY.values()
        ]
    }


@router.get("/samples/policy")
def get_sample_policy(settings: Settings = Depends(get_settings)) -> dict[str, Any]:
    """Return the bundled starter policy JSON for the synthetic orders sample."""
    p = settings.resolved_examples_dir() / "policy.json"
    if not p.is_file():
        raise ServiceError(404, "SAMPLE_NOT_FOUND", "Bundled sample policy not found.")
    return json.loads(p.read_text(encoding="utf-8"))  # type: ignore[no-any-return]


# --- Datasets ---


@router.get("/datasets")
def list_datasets(
    settings: Settings = Depends(get_settings),
    session: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    datasets = session.scalars(
        select(Dataset)
        .where(Dataset.workspace_id == ctx.workspace_id, Dataset.deletion_state == "active")
        .order_by(Dataset.updated_at.desc())
    ).all()
    # Recognize legacy sample launches even after publishing a cleaned version.
    sample_path = settings.resolved_examples_dir() / "orders.csv"
    fixture = sample_path.read_bytes().replace(b"\r\n", b"\n") if sample_path.is_file() else b""
    hashes = [sha256_bytes(fixture), sha256_bytes(fixture.replace(b"\n", b"\r\n"))]
    sample_ids = set(session.scalars(
        select(DatasetVersion.dataset_id).join(Dataset, Dataset.id == DatasetVersion.dataset_id)
        .join(Artifact, Artifact.id == DatasetVersion.original_artifact_id).where(
            Artifact.sha256.in_(hashes),
            Dataset.workspace_id == ctx.workspace_id, Dataset.deletion_state == "active",
            Dataset.name == "Monthly orders (sample)", DatasetVersion.sequence == 1,
            DatasetVersion.source_filename == "orders.csv",
        )
    ))
    items: list[dict[str, Any]] = []
    for ds in datasets:
        cur_ver = None
        latest_scan = None
        if ds.current_version_id:
            cur_ver = session.get(DatasetVersion, ds.current_version_id)
            if cur_ver:
                latest_scan = session.scalars(
                    select(Scan)
                    .where(Scan.version_id == cur_ver.id)
                    .order_by(Scan.created_at.desc())
                    .limit(1)
                ).first()
        ver_count = session.scalar(
            select(func.count(DatasetVersion.id)).where(DatasetVersion.dataset_id == ds.id)
        )
        items.append(
            {
                "id": ds.id,
                "name": ds.name,
                "current_version_id": ds.current_version_id,
                "version_count": int(ver_count or 0),
                "is_sample": ds.id in sample_ids,
                "current_version": _serialize_version(cur_ver, current_version_id=ds.current_version_id)
                if cur_ver
                else None,
                "latest_scan": {
                    "id": latest_scan.id,
                    "score": latest_scan.score,
                    "issue_count": latest_scan.issue_count,
                    "needs_review": latest_scan.needs_review,
                }
                if latest_scan
                else None,
                "created_at": _iso(ds.created_at),
                "updated_at": _iso(ds.updated_at),
            }
        )
    return {"datasets": items}


@router.post("/datasets", status_code=201)
def create_dataset(
    body: CreateDatasetRequest,
    session: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
    ctx: AuthContext = Depends(require_auth),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> Response:
    if settings.app_mode in ("public", "demo"):
        active_count = session.scalar(
            select(func.count(Dataset.id)).where(
                Dataset.workspace_id == ctx.workspace_id,
                Dataset.deletion_state == "active",
            )
        )
        if int(active_count or 0) >= 20:
            raise ServiceError(
                429,
                "WORKSPACE_QUOTA_EXCEEDED",
                "This temporary session workspace is limited to 20 active datasets. Delete an older dataset to continue.",
            )
    req_hash, cached = check_idempotency(
        session,
        workspace_id=ctx.workspace_id,
        actor_id=ctx.user_id,
        operation="create_dataset",
        key=idempotency_key,
        payload=body.model_dump(),
    )
    if cached:
        return JSONResponse(status_code=cached[0], content=cached[1])

    ds = Dataset(
        id=new_uuid(),
        workspace_id=ctx.workspace_id,
        name=body.name.strip(),
        created_by=ctx.user_id,
        deletion_state="active",
    )
    session.add(ds)
    session.flush()
    payload = {
        "id": ds.id,
        "name": ds.name,
        "current_version_id": ds.current_version_id,
        "created_at": _iso(ds.created_at),
    }
    save_idempotency(
        session,
        workspace_id=ctx.workspace_id,
        actor_id=ctx.user_id,
        operation="create_dataset",
        key=idempotency_key,
        request_hash=req_hash,
        status_code=201,
        response_body=payload,
    )
    return JSONResponse(status_code=201, content=payload)


@router.get("/datasets/{dataset_id}")
def get_dataset(
    dataset_id: str,
    session: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    ds = _get_dataset(session, ctx.workspace_id, dataset_id)
    versions = session.scalars(
        select(DatasetVersion)
        .where(DatasetVersion.dataset_id == ds.id)
        .order_by(DatasetVersion.sequence.desc())
    ).all()
    policies = session.scalars(
        select(PolicyRevision)
        .where(PolicyRevision.dataset_id == ds.id)
        .order_by(PolicyRevision.revision.desc())
    ).all()
    pipelines = session.scalars(
        select(Pipeline)
        .where(Pipeline.dataset_id == ds.id)
        .order_by(Pipeline.created_at.desc())
    ).all()
    pipe_items = []
    for pl in pipelines:
        revs = session.scalars(
            select(PipelineRevision)
            .where(PipelineRevision.pipeline_id == pl.id)
            .order_by(PipelineRevision.revision.desc())
        ).all()
        pipe_items.append(
            {
                "id": pl.id,
                "name": pl.name,
                "created_at": _iso(pl.created_at),
                "revisions": [_serialize_pipeline_rev(r) for r in revs],
            }
        )
    runs = session.scalars(
        select(Run)
        .where(Run.dataset_id == ds.id)
        .order_by(Run.created_at.desc())
        .limit(25)
    ).all()
    return {
        "id": ds.id,
        "name": ds.name,
        "current_version_id": ds.current_version_id,
        "created_at": _iso(ds.created_at),
        "updated_at": _iso(ds.updated_at),
        "versions": [_serialize_version(v, current_version_id=ds.current_version_id) for v in versions],
        "policies": [_serialize_policy(p) for p in policies],
        "pipelines": pipe_items,
        "recent_runs": [_serialize_run(r) for r in runs],
    }


@router.delete("/datasets/{dataset_id}", status_code=202)
def delete_dataset(
    dataset_id: str,
    session: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_auth),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    ds = _get_dataset(session, ctx.workspace_id, dataset_id)
    ds.deletion_state = "deleting"
    ds.updated_at = utcnow()
    run = _enqueue_run(session, ctx=ctx, dataset_id=ds.id, kind="delete_dataset", settings=settings)
    return {"run_id": run.id, "state": run.state}


# --- Uploads & Samples ---


def _stage_and_enqueue_ingest(
    session: Session,
    storage: StorageAdapter,
    settings: Settings,
    ctx: AuthContext,
    ds: Dataset,
    raw: bytes,
    filename: str | None,
    sheet: int = 1,
) -> Run:
    if len(raw) > settings.max_upload_bytes:
        raise ServiceError(
            413,
            "UPLOAD_TOO_LARGE",
            f"Upload size {len(raw)} bytes exceeds limit of {settings.max_upload_bytes} bytes.",
        )
    art_id = new_uuid()
    excel = bool(filename and filename.lower().endswith(".xlsx"))
    key = artifact_key(ctx.workspace_id, ds.id, art_id, f"original-{sheet}.xlsx" if excel else "original.csv")
    stored = storage.put(key, raw)
    art = Artifact(
        id=art_id,
        workspace_id=ctx.workspace_id,
        dataset_id=ds.id,
        kind="original_xlsx" if excel else "original_csv",
        object_key=stored.key,
        sha256=stored.sha256,
        size_bytes=stored.size_bytes,
        content_type=XLSX_MIME if excel else "text/csv; charset=utf-8",
        original_filename=Path(filename).name[:255] if filename else None,
        format_version=1,
        expires_at=utcnow() + dt.timedelta(hours=24),
        state="staged",
    )
    session.add(art)
    session.flush()
    return _enqueue_run(
        session,
        ctx=ctx,
        dataset_id=ds.id,
        kind="ingest",
        settings=settings,
        staged_artifact_id=art.id,
    )


@router.post("/datasets/{dataset_id}/uploads", status_code=202)
async def upload_csv(
    dataset_id: str,
    file: UploadFile = File(...),
    sheet: int = Query(1, ge=1, le=2000),
    session: Session = Depends(get_db),
    storage: StorageAdapter = Depends(get_storage),
    settings: Settings = Depends(get_settings),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    if settings.app_mode == "demo":
        raise ServiceError(
            403,
            "DEMO_UPLOADS_DISABLED",
            "Arbitrary uploads are disabled in demo mode. Use the bundled sample fixtures.",
        )
    ds = _get_dataset(session, ctx.workspace_id, dataset_id)
    raw = await file.read(settings.max_upload_bytes + 1)
    if len(raw) > settings.max_upload_bytes:
        raise ServiceError(
            413,
            "UPLOAD_TOO_LARGE",
            f"Upload exceeds limit of {settings.max_upload_bytes} bytes.",
        )
    run = _stage_and_enqueue_ingest(session, storage, settings, ctx, ds, raw, file.filename, sheet)
    return {"run_id": run.id, "state": run.state}


@router.post("/datasets/{dataset_id}/samples/{sample_name}", status_code=202)
def ingest_sample(
    dataset_id: str,
    sample_name: str,
    session: Session = Depends(get_db),
    storage: StorageAdapter = Depends(get_storage),
    settings: Settings = Depends(get_settings),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    """Ingest a bundled synthetic sample CSV through the normal staging and worker path."""
    if sample_name not in ALLOWED_SAMPLES:
        raise ServiceError(
            404,
            "SAMPLE_NOT_FOUND",
            f"Unknown sample '{sample_name}'. Allowed: {sorted(ALLOWED_SAMPLES.keys())}",
        )
    ds = _get_dataset(session, ctx.workspace_id, dataset_id)
    sample_path = settings.resolved_examples_dir() / ALLOWED_SAMPLES[sample_name]
    if not sample_path.is_file():
        raise ServiceError(500, "SAMPLE_FILE_MISSING", "Bundled sample file is missing on server.")
    raw = sample_path.read_bytes()
    run = _stage_and_enqueue_ingest(session, storage, settings, ctx, ds, raw, ALLOWED_SAMPLES[sample_name])
    return {"run_id": run.id, "state": run.state}


# --- Versions & Rows & Profile & Compare & Restore ---


@router.get("/datasets/{dataset_id}/versions")
def list_versions(
    dataset_id: str,
    cursor: int = Query(default=0, ge=0),
    limit: int = Query(default=25, ge=1, le=100),
    session: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    ds = _get_dataset(session, ctx.workspace_id, dataset_id)
    total = session.scalar(
        select(func.count(DatasetVersion.id)).where(DatasetVersion.dataset_id == ds.id)
    )
    versions = session.scalars(
        select(DatasetVersion)
        .where(DatasetVersion.dataset_id == ds.id)
        .order_by(DatasetVersion.sequence.desc())
        .offset(cursor)
        .limit(limit)
    ).all()
    next_cursor = cursor + limit if cursor + limit < int(total or 0) else None
    return {
        "versions": [_serialize_version(v, current_version_id=ds.current_version_id) for v in versions],
        "total": int(total or 0),
        "next_cursor": next_cursor,
    }


@router.get("/versions/{version_id}")
def get_version(
    version_id: str,
    session: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    ver = _get_version(session, ctx.workspace_id, version_id)
    ds = session.get(Dataset, ver.dataset_id)
    scans = session.scalars(
        select(Scan).where(Scan.version_id == ver.id).order_by(Scan.created_at.desc())
    ).all()
    lineage: dict[str, Any] = {
        "produced_by_run_id": ver.produced_by_run_id,
        "parent_version_id": ver.parent_version_id,
        "restored_from_version_id": ver.restored_from_version_id,
        "original_sha256": ver.schema_json.get("sha256"),
    }
    if ver.original_artifact_id:
        orig = session.get(Artifact, ver.original_artifact_id)
        if orig:
            lineage["original_sha256"] = orig.sha256
    approval = session.scalars(
        select(Approval).where(Approval.output_version_id == ver.id).limit(1)
    ).first()
    if approval:
        lineage["preview_id"] = approval.preview_id
        lineage["approved_by"] = approval.actor_id
        lineage["approved_at"] = _iso(approval.approved_at)
        prev = session.get(Preview, approval.preview_id)
        if prev:
            lineage["pipeline_revision_id"] = prev.pipeline_revision_id
            lineage["policy_revision_id"] = prev.policy_revision_id
    return {
        "version": _serialize_version(ver, current_version_id=ds.current_version_id if ds else None),
        "lineage": lineage,
        "scans": [
            {
                "id": s.id,
                "policy_revision_id": s.policy_revision_id,
                "score": s.score,
                "issue_count": s.issue_count,
                "needs_review": s.needs_review,
                "created_at": _iso(s.created_at),
            }
            for s in scans
        ],
    }


@router.get("/versions/{version_id}/profile")
def get_version_profile(
    version_id: str,
    session: Session = Depends(get_db),
    storage: StorageAdapter = Depends(get_storage),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    ver = _get_version(session, ctx.workspace_id, version_id)
    if not ver.profile_artifact_id:
        raise ServiceError(404, "PROFILE_NOT_FOUND", "Profile artifact not available.")
    art = session.get(Artifact, ver.profile_artifact_id)
    if art is None:
        raise ServiceError(404, "PROFILE_NOT_FOUND", "Profile artifact not found.")
    return json.loads(storage.get(art.object_key).decode("utf-8"))  # type: ignore[no-any-return]


@router.get("/versions/{version_id}/rows")
def get_version_rows(
    version_id: str,
    cursor: int = Query(default=0, ge=0),
    limit: int = Query(default=20, ge=1, le=200),
    session: Session = Depends(get_db),
    storage: StorageAdapter = Depends(get_storage),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    ver = _get_version(session, ctx.workspace_id, version_id)
    snap = session.get(Artifact, ver.snapshot_id)
    if snap is None:
        raise ServiceError(404, "SNAPSHOT_NOT_FOUND", "Snapshot artifact not found.")
    table = Table.from_parquet_bytes(storage.get(snap.object_key))
    rows = table.slice_rows(cursor, limit)
    next_cursor = cursor + limit if cursor + limit < table.row_count else None
    return {
        "columns": table.columns,
        "rows": rows,
        "total": table.row_count,
        "cursor": cursor,
        "limit": limit,
        "next_cursor": next_cursor,
    }


@router.get("/datasets/{dataset_id}/compare")
def compare_versions(
    dataset_id: str,
    left: str = Query(...),
    right: str = Query(...),
    session: Session = Depends(get_db),
    storage: StorageAdapter = Depends(get_storage),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    _get_dataset(session, ctx.workspace_id, dataset_id)
    vl = _get_version(session, ctx.workspace_id, left)
    vr = _get_version(session, ctx.workspace_id, right)
    if vl.dataset_id != dataset_id or vr.dataset_id != dataset_id:
        raise ServiceError(404, "VERSION_NOT_FOUND", "Version does not belong to dataset.")
    sl = session.get(Artifact, vl.snapshot_id)
    sr = session.get(Artifact, vr.snapshot_id)
    if sl is None or sr is None:
        raise ServiceError(404, "SNAPSHOT_NOT_FOUND", "Snapshot missing.")
    tl = Table.from_parquet_bytes(storage.get(sl.object_key))
    tr = Table.from_parquet_bytes(storage.get(sr.object_key))
    schema_diff = compare_schema(tl.columns, tr.columns)

    same_source = vl.original_artifact_id is not None and vl.original_artifact_id == vr.original_artifact_id
    changed_cells: list[dict[str, Any]] = []
    removed_records: list[int] = []
    added_records: list[int] = []

    if same_source and schema_diff.compatible:
        left_map = dict(tl.iter_records())
        right_map = dict(tr.iter_records())
        for rec_id, lrow in left_map.items():
            if rec_id not in right_map:
                removed_records.append(rec_id)
            else:
                rrow = right_map[rec_id]
                for col in tl.columns:
                    if lrow[col] != rrow[col]:
                        changed_cells.append(
                            {"record": rec_id, "field": col, "before": lrow[col], "after": rrow[col]}
                        )
        for rec_id in right_map:
            if rec_id not in left_map:
                added_records.append(rec_id)

    return {
        "left_version_id": vl.id,
        "right_version_id": vr.id,
        "left_rows": tl.row_count,
        "right_rows": tr.row_count,
        "same_source_lineage": same_source,
        "schema_diff": schema_diff.model_dump(mode="json"),
        "changed_cells": changed_cells[:500],
        "changed_cells_total": len(changed_cells),
        "removed_records": removed_records[:500],
        "removed_records_total": len(removed_records),
        "added_records": added_records[:500],
        "added_records_total": len(added_records),
    }


@router.post("/datasets/{dataset_id}/restore", status_code=201)
def restore_version(
    dataset_id: str,
    body: RestoreVersionRequest,
    session: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    ds = _get_dataset(session, ctx.workspace_id, dataset_id)
    if ds.current_version_id != body.expected_head_id:
        raise ServiceError(409, "STALE_HEAD", "Dataset head changed; refresh and retry restore.")
    src = _get_version(session, ctx.workspace_id, body.source_version_id)
    if src.dataset_id != ds.id:
        raise ServiceError(404, "VERSION_NOT_FOUND", "Source version not found in dataset.")

    max_seq = session.scalar(
        select(func.coalesce(func.max(DatasetVersion.sequence), 0)).where(
            DatasetVersion.dataset_id == ds.id
        )
    )
    new_ver = DatasetVersion(
        id=new_uuid(),
        workspace_id=ctx.workspace_id,
        dataset_id=ds.id,
        sequence=int(max_seq or 0) + 1,
        parent_version_id=ds.current_version_id,
        restored_from_version_id=src.id,
        kind="restored",
        original_artifact_id=src.original_artifact_id,
        snapshot_id=src.snapshot_id,
        profile_artifact_id=src.profile_artifact_id,
        schema_json=src.schema_json,
        row_count=src.row_count,
        source_filename=src.source_filename,
        produced_by_run_id=None,
    )
    session.add(new_ver)
    session.flush()
    ds.current_version_id = new_ver.id
    ds.updated_at = utcnow()
    return _serialize_version(new_ver, current_version_id=ds.current_version_id)


# --- Policies ---


@router.get("/datasets/{dataset_id}/policies")
def list_policies(
    dataset_id: str,
    session: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    ds = _get_dataset(session, ctx.workspace_id, dataset_id)
    policies = session.scalars(
        select(PolicyRevision)
        .where(PolicyRevision.dataset_id == ds.id)
        .order_by(PolicyRevision.revision.desc())
    ).all()
    return {"policies": [_serialize_policy(p) for p in policies]}


@router.post("/datasets/{dataset_id}/policies", status_code=201)
def create_policy(
    dataset_id: str,
    body: CreatePolicyRequest,
    session: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    ds = _get_dataset(session, ctx.workspace_id, dataset_id)
    try:
        policy = Policy.model_validate({"version": 1, **body.model_dump()})
    except Exception as exc:
        raise ServiceError(422, "INVALID_POLICY", str(exc)) from exc

    max_rev = session.scalar(
        select(func.coalesce(func.max(PolicyRevision.revision), 0)).where(
            PolicyRevision.dataset_id == ds.id
        )
    )
    rev_num = int(max_rev or 0) + 1
    pr = PolicyRevision(
        id=new_uuid(),
        workspace_id=ctx.workspace_id,
        dataset_id=ds.id,
        revision=rev_num,
        rules_json=policy.model_dump(mode="json", exclude_none=True),
        digest=policy.digest(),
    )
    session.add(pr)
    session.flush()
    return _serialize_policy(pr)


# --- Scans & Findings ---


@router.post("/versions/{version_id}/scans", status_code=202)
def create_scan(
    version_id: str,
    body: CreateScanRequest,
    session: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    ver = _get_version(session, ctx.workspace_id, version_id)
    pol = session.scalars(
        select(PolicyRevision).where(
            PolicyRevision.id == body.policy_revision_id,
            PolicyRevision.workspace_id == ctx.workspace_id,
            PolicyRevision.dataset_id == ver.dataset_id,
        )
    ).first()
    if pol is None:
        raise ServiceError(404, "POLICY_NOT_FOUND", "Policy revision not found.")
    run = _enqueue_run(
        session,
        ctx=ctx,
        dataset_id=ver.dataset_id,
        kind="scan",
        settings=settings,
        input_version_id=ver.id,
        policy_revision_id=pol.id,
    )
    return {"run_id": run.id, "state": run.state}


@router.get("/versions/{version_id}/scans")
def list_version_scans(
    version_id: str,
    session: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    ver = _get_version(session, ctx.workspace_id, version_id)
    scans = session.scalars(
        select(Scan).where(Scan.version_id == ver.id).order_by(Scan.created_at.desc())
    ).all()
    return {
        "scans": [
            {
                "id": s.id,
                "policy_revision_id": s.policy_revision_id,
                "score": s.score,
                "issue_count": s.issue_count,
                "needs_review": s.needs_review,
                "rows_count": s.rows_count,
                "created_at": _iso(s.created_at),
            }
            for s in scans
        ]
    }


@router.get("/scans/{scan_id}")
def get_scan(
    scan_id: str,
    severity: str | None = Query(default=None),
    column: str | None = Query(default=None),
    code: str | None = Query(default=None),
    session: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    scan = session.scalars(
        select(Scan).where(Scan.id == scan_id, Scan.workspace_id == ctx.workspace_id)
    ).first()
    if scan is None:
        raise ServiceError(404, "SCAN_NOT_FOUND", "Scan not found.")
    stmt = select(FindingRecord).where(FindingRecord.scan_id == scan.id)
    if severity:
        stmt = stmt.where(FindingRecord.severity == severity)
    if column:
        stmt = stmt.where(FindingRecord.column_name == column)
    if code:
        stmt = stmt.where(FindingRecord.code == code)
    findings = session.scalars(stmt.order_by(FindingRecord.affected_count.desc())).all()
    return {
        "id": scan.id,
        "dataset_id": scan.dataset_id,
        "version_id": scan.version_id,
        "policy_revision_id": scan.policy_revision_id,
        "engine_version": scan.engine_version,
        "rows_count": scan.rows_count,
        "score": scan.score,
        "score_summary": scan.score_summary_json,
        "issue_count": scan.issue_count,
        "needs_review": scan.needs_review,
        "created_at": _iso(scan.created_at),
        "findings": [_serialize_finding(f) for f in findings],
    }


@router.get("/findings/{finding_id}/records")
def get_finding_records(
    finding_id: str,
    cursor: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
    session: Session = Depends(get_db),
    storage: StorageAdapter = Depends(get_storage),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    fr = session.scalars(
        select(FindingRecord).where(
            FindingRecord.id == finding_id,
            FindingRecord.workspace_id == ctx.workspace_id,
        )
    ).first()
    if fr is None:
        raise ServiceError(404, "FINDING_NOT_FOUND", "Finding not found.")
    art = session.get(Artifact, fr.evidence_artifact_id)
    if art is None:
        raise ServiceError(404, "EVIDENCE_NOT_FOUND", "Evidence artifact not found.")
    records: list[dict[str, Any]] = json.loads(storage.get(art.object_key).decode("utf-8"))
    page = records[cursor : cursor + limit]
    next_cursor = cursor + limit if cursor + limit < len(records) else None
    return {
        "finding_id": fr.id,
        "records": page,
        "total": len(records),
        "next_cursor": next_cursor,
    }


@router.patch("/findings/{finding_id}")
def update_finding(
    finding_id: str,
    body: UpdateFindingRequest,
    session: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    fr = session.scalars(
        select(FindingRecord).where(
            FindingRecord.id == finding_id,
            FindingRecord.workspace_id == ctx.workspace_id,
        )
    ).first()
    if fr is None:
        raise ServiceError(404, "FINDING_NOT_FOUND", "Finding not found.")
    if body.review_status == "ignored" and not (body.review_reason and body.review_reason.strip()):
        raise ServiceError(422, "REASON_REQUIRED", "Provide a short reason when ignoring a finding.")
    fr.review_status = body.review_status
    fr.review_reason = body.review_reason.strip() if body.review_reason else None
    session.flush()
    return _serialize_finding(fr)


# --- Pipelines & DataFlow ---


@router.post("/pipelines/compile")
def compile_pipeline_graph(body: CompileGraphRequest) -> dict[str, Any]:
    """Validate and compile a DataFlow graph into a canonical recipe without saving."""
    try:
        recipe, layout = compile_graph(
            body.graph,
            policy_version=body.policy_version,
            input_columns=body.input_columns,
        )
    except GraphCompileError as exc:
        raise ServiceError(422, exc.code, exc.message) from exc
    return {
        "recipe": recipe.model_dump(mode="json"),
        "layout": layout,
        "digest": recipe.digest(),
    }


@router.get("/datasets/{dataset_id}/pipelines")
def list_pipelines(
    dataset_id: str,
    session: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    ds = _get_dataset(session, ctx.workspace_id, dataset_id)
    pipelines = session.scalars(
        select(Pipeline).where(Pipeline.dataset_id == ds.id).order_by(Pipeline.created_at.desc())
    ).all()
    out = []
    for pl in pipelines:
        revs = session.scalars(
            select(PipelineRevision)
            .where(PipelineRevision.pipeline_id == pl.id)
            .order_by(PipelineRevision.revision.desc())
        ).all()
        out.append(
            {
                "id": pl.id,
                "dataset_id": pl.dataset_id,
                "name": pl.name,
                "created_at": _iso(pl.created_at),
                "revisions": [_serialize_pipeline_rev(r) for r in revs],
            }
        )
    return {"pipelines": out}


@router.post("/datasets/{dataset_id}/pipelines", status_code=201)
def create_pipeline(
    dataset_id: str,
    body: CreatePipelineRequest,
    session: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    ds = _get_dataset(session, ctx.workspace_id, dataset_id)
    pl = Pipeline(
        id=new_uuid(),
        workspace_id=ctx.workspace_id,
        dataset_id=ds.id,
        name=body.name.strip(),
    )
    session.add(pl)
    session.flush()
    return {
        "id": pl.id,
        "dataset_id": pl.dataset_id,
        "name": pl.name,
        "created_at": _iso(pl.created_at),
        "revisions": [],
    }


@router.post("/pipelines/{pipeline_id}/revisions", status_code=201)
def create_pipeline_revision(
    pipeline_id: str,
    body: CreatePipelineRevisionRequest,
    session: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    pl = session.scalars(
        select(Pipeline).where(Pipeline.id == pipeline_id, Pipeline.workspace_id == ctx.workspace_id)
    ).first()
    if pl is None:
        raise ServiceError(404, "PIPELINE_NOT_FOUND", "Pipeline not found.")
    pol = session.scalars(
        select(PolicyRevision).where(
            PolicyRevision.id == body.policy_revision_id,
            PolicyRevision.workspace_id == ctx.workspace_id,
            PolicyRevision.dataset_id == pl.dataset_id,
        )
    ).first()
    if pol is None:
        raise ServiceError(404, "POLICY_NOT_FOUND", "Policy revision not found.")

    policy_obj = Policy.model_validate(pol.rules_json)
    contract_cols = (
        list(body.input_contract.get("columns", policy_obj.columns))
        if body.input_contract
        else list(policy_obj.columns)
    )
    layout: dict[str, Any] | None = body.layout

    if body.graph is not None and body.recipe is not None:
        raise ServiceError(422, "AMBIGUOUS_INPUT", "Provide either 'recipe' or 'graph', not both.")
    if body.graph is not None:
        try:
            recipe, compiled_layout = compile_graph(
                body.graph,
                policy_version=policy_obj.version,
                input_columns=contract_cols,
            )
            layout = compiled_layout
        except (GraphCompileError, RecipeValidationError) as exc:
            raise ServiceError(422, exc.code, exc.message) from exc
    elif body.recipe is not None:
        try:
            recipe = Recipe.model_validate(body.recipe)
            validate_recipe(recipe, contract_cols)
        except RecipeValidationError as exc:
            raise ServiceError(422, exc.code, exc.message) from exc
        except Exception as exc:
            raise ServiceError(422, "INVALID_RECIPE", str(exc)) from exc
    else:
        raise ServiceError(422, "MISSING_RECIPE", "Provide either 'recipe' or 'graph'.")

    max_rev = session.scalar(
        select(func.coalesce(func.max(PipelineRevision.revision), 0)).where(
            PipelineRevision.pipeline_id == pl.id
        )
    )
    input_contract = {"columns": contract_cols}
    pr = PipelineRevision(
        id=new_uuid(),
        workspace_id=ctx.workspace_id,
        pipeline_id=pl.id,
        revision=int(max_rev or 0) + 1,
        policy_revision_id=pol.id,
        steps_json=recipe.model_dump(mode="json"),
        layout_json=layout,
        input_contract_json=input_contract,
        engine_version=ENGINE_VERSION,
        digest=recipe.digest(),
    )
    session.add(pr)
    session.flush()
    return _serialize_pipeline_rev(pr)


# --- Previews & Approvals ---


@router.post("/versions/{version_id}/previews", status_code=202)
def create_preview(
    version_id: str,
    body: CreatePreviewRequest,
    session: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    ver = _get_version(session, ctx.workspace_id, version_id)
    pr = session.scalars(
        select(PipelineRevision).where(
            PipelineRevision.id == body.pipeline_revision_id,
            PipelineRevision.workspace_id == ctx.workspace_id,
        )
    ).first()
    if pr is None:
        raise ServiceError(404, "PIPELINE_REVISION_NOT_FOUND", "Pipeline revision not found.")
    run = _enqueue_run(
        session,
        ctx=ctx,
        dataset_id=ver.dataset_id,
        kind="preview",
        settings=settings,
        input_version_id=ver.id,
        pipeline_revision_id=pr.id,
    )
    return {"run_id": run.id, "state": run.state}


@router.get("/previews/{preview_id}")
def get_preview(
    preview_id: str,
    cursor: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
    session: Session = Depends(get_db),
    storage: StorageAdapter = Depends(get_storage),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    prev = session.scalars(
        select(Preview).where(Preview.id == preview_id, Preview.workspace_id == ctx.workspace_id)
    ).first()
    if prev is None:
        raise ServiceError(404, "PREVIEW_NOT_FOUND", "Preview not found.")

    state = prev.approval_state
    exp = ensure_utc(prev.expires_at)
    if state == "ready" and exp is not None and exp <= utcnow():
        state = "expired"

    diff_art = session.get(Artifact, prev.diff_artifact_id)
    diff_data: dict[str, Any] = (
        json.loads(storage.get(diff_art.object_key).decode("utf-8"))
        if diff_art and storage.exists(diff_art.object_key)
        else {"changes": [], "before_issues": [], "after_issues": [], "after_findings": []}
    )
    changes = diff_data.get("changes", [])
    page = changes[cursor : cursor + limit]
    next_cursor = cursor + limit if cursor + limit < len(changes) else None

    approval = session.scalars(
        select(Approval).where(Approval.preview_id == prev.id).limit(1)
    ).first()

    return {
        "id": prev.id,
        "dataset_id": prev.dataset_id,
        "base_version_id": prev.base_version_id,
        "policy_revision_id": prev.policy_revision_id,
        "pipeline_revision_id": prev.pipeline_revision_id,
        "state": state,
        "before": prev.before_summary_json,
        "after": prev.after_summary_json,
        "step_summaries": prev.step_summaries_json,
        "changes": page,
        "changes_total": len(changes),
        "next_cursor": next_cursor,
        "after_findings": diff_data.get("after_findings", []),
        "after_issues": diff_data.get("after_issues", []),
        "digest": prev.digest,
        "expires_at": _iso(prev.expires_at),
        "output_version_id": approval.output_version_id if approval else None,
        "created_at": _iso(prev.created_at),
    }


@router.post("/previews/{preview_id}/apply", status_code=202)
def apply_preview(
    preview_id: str,
    body: ApplyPreviewRequest,
    session: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
    ctx: AuthContext = Depends(require_auth),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> Response:
    req_hash, cached = check_idempotency(
        session,
        workspace_id=ctx.workspace_id,
        actor_id=ctx.user_id,
        operation=f"apply_preview:{preview_id}",
        key=idempotency_key,
        payload=body.model_dump(),
    )
    if cached:
        return JSONResponse(status_code=cached[0], content=cached[1])

    prev = session.scalars(
        select(Preview).where(Preview.id == preview_id, Preview.workspace_id == ctx.workspace_id)
    ).first()
    if prev is None:
        raise ServiceError(404, "PREVIEW_NOT_FOUND", "Preview not found.")

    if body.expected_digest != prev.digest:
        raise ServiceError(
            409,
            "DIGEST_MISMATCH",
            "Preview digest does not match. Refresh and inspect the preview before applying.",
        )

    existing_approval = session.scalars(
        select(Approval).where(Approval.preview_id == prev.id).limit(1)
    ).first()
    if existing_approval is not None:
        if existing_approval.digest != body.expected_digest:
            raise ServiceError(409, "DIGEST_MISMATCH", "Preview was approved with a different digest.")
        existing_run = session.scalars(
            select(Run)
            .where(Run.preview_id == prev.id, Run.kind == "publish")
            .order_by(Run.created_at.desc())
            .limit(1)
        ).first()
        payload = {
            "run_id": existing_run.id if existing_run else None,
            "state": existing_run.state if existing_run else "succeeded",
            "output_version_id": existing_approval.output_version_id,
            "already_approved": True,
        }
        save_idempotency(
            session,
            workspace_id=ctx.workspace_id,
            actor_id=ctx.user_id,
            operation=f"apply_preview:{preview_id}",
            key=idempotency_key,
            request_hash=req_hash,
            status_code=202,
            response_body=payload,
        )
        return JSONResponse(status_code=202, content=payload)

    exp = ensure_utc(prev.expires_at)
    if exp is not None and exp <= utcnow():
        prev.approval_state = "expired"
        raise ServiceError(
            410,
            "PREVIEW_EXPIRED",
            "This preview has expired. Create a fresh preview before approving.",
        )

    ds = _get_dataset(session, ctx.workspace_id, prev.dataset_id)
    if ds.current_version_id != body.expected_head_id or ds.current_version_id != prev.base_version_id:
        prev.approval_state = "stale"
        raise ServiceError(
            409,
            "STALE_HEAD",
            "Dataset head has changed since this preview was built. Generate a fresh preview.",
        )

    approval = Approval(
        id=new_uuid(),
        workspace_id=ctx.workspace_id,
        preview_id=prev.id,
        actor_id=ctx.user_id,
        digest=body.expected_digest,
    )
    session.add(approval)
    prev.approval_state = "approved"
    session.flush()

    run = _enqueue_run(
        session,
        ctx=ctx,
        dataset_id=ds.id,
        kind="publish",
        settings=settings,
        input_version_id=prev.base_version_id,
        preview_id=prev.id,
    )
    payload = {
        "run_id": run.id,
        "state": run.state,
        "output_version_id": None,
        "already_approved": False,
    }
    save_idempotency(
        session,
        workspace_id=ctx.workspace_id,
        actor_id=ctx.user_id,
        operation=f"apply_preview:{preview_id}",
        key=idempotency_key,
        request_hash=req_hash,
        status_code=202,
        response_body=payload,
    )
    return JSONResponse(status_code=202, content=payload)


# --- Exports ---


@router.post("/versions/{version_id}/exports", status_code=202)
def create_export(
    version_id: str,
    body: CreateExportRequest,
    session: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    ver = _get_version(session, ctx.workspace_id, version_id)
    job = ExportJob(
        id=new_uuid(),
        workspace_id=ctx.workspace_id,
        dataset_id=ver.dataset_id,
        version_id=ver.id,
        format=body.format,
        mode=body.mode,
        expires_at=utcnow() + dt.timedelta(seconds=settings.export_ttl_seconds),
    )
    session.add(job)
    session.flush()
    run = _enqueue_run(
        session,
        ctx=ctx,
        dataset_id=ver.dataset_id,
        kind="export",
        settings=settings,
        input_version_id=ver.id,
        export_job_id=job.id,
    )
    job.run_id = run.id
    return {"export_id": job.id, "run_id": run.id, "state": run.state}


@router.get("/exports/{export_id}/download")
def download_export(
    export_id: str,
    session: Session = Depends(get_db),
    storage: StorageAdapter = Depends(get_storage),
    ctx: AuthContext = Depends(require_auth),
) -> Response:
    job = session.scalars(
        select(ExportJob).where(ExportJob.id == export_id, ExportJob.workspace_id == ctx.workspace_id)
    ).first()
    if job is None:
        raise ServiceError(404, "EXPORT_NOT_FOUND", "Export not found.")
    exp = ensure_utc(job.expires_at)
    if exp is not None and exp <= utcnow():
        raise ServiceError(410, "EXPORT_EXPIRED", "Export has expired. Request a new export.")
    if not job.artifact_id:
        raise ServiceError(409, "EXPORT_NOT_READY", "Export is not ready yet.")
    art = session.get(Artifact, job.artifact_id)
    if art is None or not storage.exists(art.object_key):
        raise ServiceError(404, "EXPORT_ARTIFACT_MISSING", "Export file is no longer available.")
    data = storage.get(art.object_key)
    filename = Path(art.object_key).name
    return Response(
        content=data,
        media_type=art.content_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# --- Runs ---


@router.get("/runs")
def list_runs(
    dataset_id: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    session: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    stmt = select(Run).where(Run.workspace_id == ctx.workspace_id)
    if dataset_id:
        stmt = stmt.where(Run.dataset_id == dataset_id)
    runs = session.scalars(stmt.order_by(Run.created_at.desc()).limit(limit)).all()
    return {"runs": [_serialize_run(r) for r in runs]}


@router.get("/runs/{run_id}")
def get_run(
    run_id: str,
    after_event: int = Query(default=0, ge=0),
    session: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    run = session.scalars(
        select(Run).where(Run.id == run_id, Run.workspace_id == ctx.workspace_id)
    ).first()
    if run is None:
        raise ServiceError(404, "RUN_NOT_FOUND", "Run not found.")
    events = session.scalars(
        select(RunEvent)
        .where(RunEvent.run_id == run.id, RunEvent.event_no > after_event)
        .order_by(RunEvent.event_no.asc())
    ).all()
    return {
        "run": _serialize_run(run),
        "events": [
            {
                "event_no": e.event_no,
                "stage": e.stage,
                "message_code": e.message_code,
                "counts": e.counts_json,
                "created_at": _iso(e.created_at),
            }
            for e in events
        ],
    }


@router.post("/runs/{run_id}/retry", status_code=202)
def retry_run(
    run_id: str,
    session: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
    ctx: AuthContext = Depends(require_auth),
) -> dict[str, Any]:
    run = session.scalars(
        select(Run).where(Run.id == run_id, Run.workspace_id == ctx.workspace_id)
    ).first()
    if run is None:
        raise ServiceError(404, "RUN_NOT_FOUND", "Run not found.")
    if run.state not in ("failed", "cancelled"):
        raise ServiceError(409, "RUN_NOT_RETRYABLE", f"Cannot retry a run in state '{run.state}'.")
    new_run = _enqueue_run(
        session,
        ctx=ctx,
        dataset_id=run.dataset_id,
        kind=run.kind,
        settings=settings,
        input_version_id=run.input_version_id,
        staged_artifact_id=run.staged_artifact_id,
        policy_revision_id=run.policy_revision_id,
        pipeline_revision_id=run.pipeline_revision_id,
        preview_id=run.preview_id,
        export_job_id=run.export_job_id,
    )
    return {"run_id": new_run.id, "state": new_run.state}
