"""End-to-end API, worker queue, isolation, and safety integration tests."""

from __future__ import annotations

import datetime as dt
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from datadoctor.adapters.db import Preview, Run, session_scope, utcnow
from datadoctor.api.main import create_app
from datadoctor.config import Settings
from datadoctor.worker.execute import claim_next_run, drain_queue, execute_run

REPO_ROOT = Path(__file__).resolve().parents[2]
EXAMPLES = REPO_ROOT / "examples"


def _make_app(tmp_path: Path, mode: str = "local", secret: str = "test-secret-0123456789abcdef"):
    settings = Settings(
        APP_MODE=mode,
        DATABASE_URL=f"sqlite:///{tmp_path / 'test.db'}",
        DATA_ROOT=tmp_path / "data",
        EXAMPLES_DIR=EXAMPLES,
        SESSION_SECRET=secret,
        PREVIEW_TTL_SECONDS=3600,
        EXPORT_TTL_SECONDS=3600,
    )
    app = create_app(settings=settings)
    return app, settings


def _drain(app) -> None:
    drain_queue(app.state.session_factory, app.state.storage, app.state.settings)


def test_full_january_february_march_workflow(tmp_path: Path) -> None:
    app, _ = _make_app(tmp_path)
    client = TestClient(app)

    # Create dataset
    r = client.post("/api/v1/datasets", json={"name": "Monthly orders"}, headers={"Idempotency-Key": "ds-1"})
    assert r.status_code == 201
    ds_id = r.json()["id"]

    # Idempotency replay
    r_dup = client.post("/api/v1/datasets", json={"name": "Monthly orders"}, headers={"Idempotency-Key": "ds-1"})
    assert r_dup.status_code == 201
    assert r_dup.json()["id"] == ds_id

    # Idempotency conflict
    r_conf = client.post("/api/v1/datasets", json={"name": "Other"}, headers={"Idempotency-Key": "ds-1"})
    assert r_conf.status_code == 409

    # Ingest January sample
    r = client.post(f"/api/v1/datasets/{ds_id}/samples/orders")
    assert r.status_code == 202
    ingest_run_id = r.json()["run_id"]
    _drain(app)

    run_data = client.get(f"/api/v1/runs/{ingest_run_id}").json()
    assert run_data["run"]["state"] == "succeeded"
    v1_id = run_data["run"]["result_version_id"]

    # Profile and rows
    prof = client.get(f"/api/v1/versions/{v1_id}/profile").json()
    assert prof["row_count"] == 8
    rows = client.get(f"/api/v1/versions/{v1_id}/rows?cursor=0&limit=3").json()
    assert len(rows["rows"]) == 3
    assert rows["next_cursor"] == 3
    assert rows["rows"][0]["values"]["order_id"] == "0001"

    # Confirm policy
    policy_payload = json.loads((EXAMPLES / "policy.json").read_text(encoding="utf-8"))
    policy_payload.pop("version")
    pol = client.post(f"/api/v1/datasets/{ds_id}/policies", json=policy_payload)
    assert pol.status_code == 201
    pol_id = pol.json()["id"]

    # Scan v1
    scan_req = client.post(f"/api/v1/versions/{v1_id}/scans", json={"policy_revision_id": pol_id})
    assert scan_req.status_code == 202
    _drain(app)
    scan_id = client.get(f"/api/v1/runs/{scan_req.json()['run_id']}").json()["run"]["result_scan_id"]
    scan = client.get(f"/api/v1/scans/{scan_id}").json()
    assert scan["score"] == 90.4
    assert scan["issue_count"] == 5
    assert scan["needs_review"] is True

    # Ignore finding requires reason
    finding_id = scan["findings"][0]["id"]
    assert client.patch(f"/api/v1/findings/{finding_id}", json={"review_status": "ignored"}).status_code == 422
    assert client.patch(
        f"/api/v1/findings/{finding_id}",
        json={"review_status": "ignored", "review_reason": "Verified with finance"},
    ).status_code == 200

    # Evidence pagination
    ev = client.get(f"/api/v1/findings/{finding_id}/records").json()
    assert ev["total"] >= 1

    # Create pipeline and revision via list recipe
    pipe = client.post(f"/api/v1/datasets/{ds_id}/pipelines", json={"name": "Monthly orders"}).json()
    recipe_payload = json.loads((EXAMPLES / "recipe.json").read_text(encoding="utf-8"))
    rev_list = client.post(
        f"/api/v1/pipelines/{pipe['id']}/revisions",
        json={"policy_revision_id": pol_id, "recipe": recipe_payload},
    )
    assert rev_list.status_code == 201
    pipe_rev_id = rev_list.json()["id"]

    # Same pipeline via DataFlow graph produces identical digest
    graph = {
        "nodes": [
            {"id": "src", "type": "source", "position": {"x": 0, "y": 0}},
            {"id": "scan", "type": "initial_scan", "position": {"x": 150, "y": 0}},
            {"id": "s1", "type": "transform", "data": recipe_payload["steps"][0], "position": {"x": 300, "y": 42}},
            {"id": "s2", "type": "transform", "data": recipe_payload["steps"][1], "position": {"x": 450, "y": -10}},
            {"id": "s3", "type": "transform", "data": recipe_payload["steps"][2], "position": {"x": 600, "y": 99}},
            {"id": "val", "type": "final_validation", "position": {"x": 750, "y": 0}},
            {"id": "rev", "type": "review", "position": {"x": 900, "y": 0}},
        ],
        "edges": [
            {"id": "e1", "source": "src", "target": "scan"},
            {"id": "e2", "source": "scan", "target": "s1"},
            {"id": "e3", "source": "s1", "target": "s2"},
            {"id": "e4", "source": "s2", "target": "s3"},
            {"id": "e5", "source": "s3", "target": "val"},
            {"id": "e6", "source": "val", "target": "rev"},
        ],
    }
    rev_graph = client.post(
        f"/api/v1/pipelines/{pipe['id']}/revisions",
        json={"policy_revision_id": pol_id, "graph": graph},
    )
    assert rev_graph.status_code == 201
    assert rev_graph.json()["digest"] == rev_list.json()["digest"]

    # Preview on v1
    prev_run = client.post(f"/api/v1/versions/{v1_id}/previews", json={"pipeline_revision_id": pipe_rev_id}).json()
    _drain(app)
    prev_id = client.get(f"/api/v1/runs/{prev_run['run_id']}").json()["run"]["result_preview_id"]
    prev = client.get(f"/api/v1/previews/{prev_id}").json()
    assert prev["before"]["rows"] == 8
    assert prev["before"]["score"] == 90.4
    assert prev["after"]["rows"] == 7
    assert prev["after"]["score"] == 97.1
    assert prev["after"]["issues"] == 2
    assert prev["changes_total"] == 3

    # Head unchanged before apply
    assert client.get(f"/api/v1/datasets/{ds_id}").json()["current_version_id"] == v1_id

    # Wrong digest rejected
    assert client.post(
        f"/api/v1/previews/{prev_id}/apply",
        json={"expected_digest": "bad", "expected_head_id": v1_id},
    ).status_code == 409

    # Apply twice -> no duplicate child
    a1 = client.post(
        f"/api/v1/previews/{prev_id}/apply",
        json={"expected_digest": prev["digest"], "expected_head_id": v1_id},
    )
    assert a1.status_code == 202
    a2 = client.post(
        f"/api/v1/previews/{prev_id}/apply",
        json={"expected_digest": prev["digest"], "expected_head_id": v1_id},
    )
    assert a2.status_code == 202
    assert a2.json()["already_approved"] is True
    _drain(app)

    pub_run = client.get(f"/api/v1/runs/{a1.json()['run_id']}").json()["run"]
    assert pub_run["state"] == "succeeded"
    v2_id = pub_run["result_version_id"]
    versions = client.get(f"/api/v1/datasets/{ds_id}/versions").json()["versions"]
    assert len(versions) == 2

    # Compare v1 vs v2
    cmp = client.get(f"/api/v1/datasets/{ds_id}/compare?left={v1_id}&right={v2_id}").json()
    assert cmp["same_source_lineage"] is True
    assert cmp["changed_cells_total"] == 2
    assert cmp["removed_records"] == [4]

    # Export CSV & report JSON
    exp = client.post(f"/api/v1/versions/{v2_id}/exports", json={"format": "csv", "mode": "standard"}).json()
    _drain(app)
    dl = client.get(f"/api/v1/exports/{exp['export_id']}/download")
    assert dl.status_code == 200
    assert len(dl.text.strip().splitlines()) == 8  # header + 7 rows

    # Restore v1 -> creates v3
    res = client.post(f"/api/v1/datasets/{ds_id}/restore", json={"source_version_id": v1_id, "expected_head_id": v2_id})
    assert res.status_code == 201
    assert res.json()["sequence"] == 3
    assert res.json()["kind"] == "restored"

    # February replay
    feb_run = client.post(f"/api/v1/datasets/{ds_id}/samples/orders_feb").json()
    _drain(app)
    v_feb = client.get(f"/api/v1/runs/{feb_run['run_id']}").json()["run"]["result_version_id"]
    feb_prev_run = client.post(f"/api/v1/versions/{v_feb}/previews", json={"pipeline_revision_id": pipe_rev_id}).json()
    _drain(app)
    feb_prev_id = client.get(f"/api/v1/runs/{feb_prev_run['run_id']}").json()["run"]["result_preview_id"]
    feb_prev = client.get(f"/api/v1/previews/{feb_prev_id}").json()
    assert feb_prev["before"]["rows"] == 6
    assert feb_prev["after"]["rows"] == 5
    assert feb_prev["after"]["score"] == 93.3
    assert feb_prev["after"]["issues"] == 1

    # March replay -> blocked with SCHEMA_DRIFT
    mar_run = client.post(f"/api/v1/datasets/{ds_id}/samples/orders_drift").json()
    _drain(app)
    v_mar = client.get(f"/api/v1/runs/{mar_run['run_id']}").json()["run"]["result_version_id"]
    mar_prev_run = client.post(f"/api/v1/versions/{v_mar}/previews", json={"pipeline_revision_id": pipe_rev_id}).json()
    _drain(app)
    mar_res = client.get(f"/api/v1/runs/{mar_prev_run['run_id']}").json()["run"]
    assert mar_res["state"] == "blocked"
    assert mar_res["error_code"] == "SCHEMA_DRIFT"
    assert mar_res["error_detail"]["missing_columns"] == ["amount"]
    assert mar_res["error_detail"]["added_columns"] == ["total"]

    # Delete dataset removes access immediately and worker cleans artifacts
    del_r = client.delete(f"/api/v1/datasets/{ds_id}")
    assert del_r.status_code == 202
    assert client.get(f"/api/v1/datasets/{ds_id}").status_code == 404
    _drain(app)


def test_expired_preview_and_malformed_upload(tmp_path: Path) -> None:
    app, _ = _make_app(tmp_path)
    client = TestClient(app)

    ds_id = client.post("/api/v1/datasets", json={"name": "Edge"}).json()["id"]
    bad = client.post(
        f"/api/v1/datasets/{ds_id}/uploads",
        files={"file": ("bad.csv", b"a,a\n1,2\n", "text/csv")},
    )
    assert bad.status_code == 202
    _drain(app)
    bad_run = client.get(f"/api/v1/runs/{bad.json()['run_id']}").json()["run"]
    assert bad_run["state"] == "failed"
    assert bad_run["error_code"] == "DUPLICATE_HEADER"
    assert client.get(f"/api/v1/datasets/{ds_id}").json()["current_version_id"] is None

    # Now ingest valid sample and expire preview
    ing = client.post(f"/api/v1/datasets/{ds_id}/samples/orders").json()
    _drain(app)
    v1 = client.get(f"/api/v1/runs/{ing['run_id']}").json()["run"]["result_version_id"]
    pol_id = client.post(
        f"/api/v1/datasets/{ds_id}/policies",
        json={"columns": ["order_id", "ordered_on", "amount", "status"], "required": [], "key": [], "rules": []},
    ).json()["id"]
    pipe_id = client.post(f"/api/v1/datasets/{ds_id}/pipelines", json={"name": "P"}).json()["id"]
    rev_id = client.post(
        f"/api/v1/pipelines/{pipe_id}/revisions",
        json={"policy_revision_id": pol_id, "recipe": {"schema_version": 1, "policy_version": 1, "steps": []}},
    ).json()["id"]
    pr = client.post(f"/api/v1/versions/{v1}/previews", json={"pipeline_revision_id": rev_id}).json()
    _drain(app)
    prev_id = client.get(f"/api/v1/runs/{pr['run_id']}").json()["run"]["result_preview_id"]
    prev = client.get(f"/api/v1/previews/{prev_id}").json()

    with session_scope(app.state.session_factory) as s:
        p_obj = s.get(Preview, prev_id)
        assert p_obj is not None
        p_obj.expires_at = utcnow() - dt.timedelta(seconds=10)

    assert client.post(
        f"/api/v1/previews/{prev_id}/apply",
        json={"expected_digest": prev["digest"], "expected_head_id": v1},
    ).status_code == 410


def test_workspace_isolation_and_demo_mode(tmp_path: Path) -> None:
    app, _ = _make_app(tmp_path, mode="demo")
    c1 = TestClient(app)
    c2 = TestClient(app)

    s1 = c1.post("/api/v1/sessions/demo")
    s2 = c2.post("/api/v1/sessions/demo")
    assert s1.status_code == 201 and s2.status_code == 201
    assert s1.json()["workspace_id"] != s2.json()["workspace_id"]

    ds_id = c1.post("/api/v1/datasets", json={"name": "Private"}).json()["id"]
    # Demo mode blocks arbitrary CSV upload
    up = c1.post(f"/api/v1/datasets/{ds_id}/uploads", files={"file": ("x.csv", b"a\n1\n", "text/csv")})
    assert up.status_code == 403

    # Sample ingestion works
    ing = c1.post(f"/api/v1/datasets/{ds_id}/samples/orders")
    assert ing.status_code == 202
    run_id = ing.json()["run_id"]
    _drain(app)
    v1 = c1.get(f"/api/v1/runs/{run_id}").json()["run"]["result_version_id"]

    # Visitor 2 cannot see anything belonging to visitor 1
    assert c2.get("/api/v1/datasets").json()["datasets"] == []
    assert c2.get(f"/api/v1/datasets/{ds_id}").status_code == 404
    assert c2.get(f"/api/v1/versions/{v1}/rows").status_code == 404
    assert c2.get(f"/api/v1/runs/{run_id}").status_code == 404


def test_expired_lease_reclamation(tmp_path: Path) -> None:
    app, settings = _make_app(tmp_path)
    client = TestClient(app)
    ds_id = client.post("/api/v1/datasets", json={"name": "Lease"}).json()["id"]
    run_id = client.post(f"/api/v1/datasets/{ds_id}/samples/orders").json()["run_id"]

    claimed1 = claim_next_run(app.state.session_factory, lease_seconds=60, is_sqlite=True)
    assert claimed1 is not None and claimed1[0] == run_id

    # Simulate worker crash & lease expiry
    with session_scope(app.state.session_factory) as s:
        run = s.get(Run, run_id)
        assert run is not None
        run.lease_until = utcnow() - dt.timedelta(seconds=5)

    claimed2 = claim_next_run(app.state.session_factory, lease_seconds=60, is_sqlite=True)
    assert claimed2 is not None and claimed2[0] == run_id and claimed2[1] != claimed1[1]

    # Old stale worker attempt is discarded
    assert execute_run(app.state.session_factory, app.state.storage, settings, run_id, claimed1[1]) == "stale"
    # New worker succeeds
    assert execute_run(app.state.session_factory, app.state.storage, settings, run_id, claimed2[1]) == "succeeded"


def test_public_mode_allows_uploads_and_isolates(tmp_path: Path) -> None:
    app, _ = _make_app(tmp_path, mode="public")
    c1 = TestClient(app)
    c2 = TestClient(app)

    s1 = c1.get("/api/v1/session").json()
    s2 = c2.get("/api/v1/session").json()
    assert s1["mode"] == "public"
    assert s1["uploads_enabled"] is True
    assert s1["is_demo"] is False
    assert s1["workspace_id"] != s2["workspace_id"]

    ds_id = c1.post("/api/v1/datasets", json={"name": "User upload"}).json()["id"]
    up = c1.post(
        f"/api/v1/datasets/{ds_id}/uploads",
        files={"file": ("orders.csv", b"order_id,amount\n0001,12.50\n", "text/csv")},
    )
    assert up.status_code == 202
    _drain(app)
    run = c1.get(f"/api/v1/runs/{up.json()['run_id']}").json()["run"]
    assert run["state"] == "succeeded"

    assert c2.get("/api/v1/datasets").json()["datasets"] == []
    assert c2.get(f"/api/v1/datasets/{ds_id}").status_code == 404


def test_hosted_mode_safety_checks(tmp_path: Path) -> None:
    with pytest.raises(RuntimeError, match="SQLite"):
        Settings(
            APP_MODE="hosted",
            DATABASE_URL=f"sqlite:///{tmp_path / 'x.db'}",
            SESSION_SECRET="a-very-long-random-secret-key-0123456789",
        ).validate_safety()

    with pytest.raises(RuntimeError, match="SESSION_SECRET"):
        Settings(
            APP_MODE="hosted",
            DATABASE_URL="postgresql+psycopg://u:p@localhost:5432/dd",
            SESSION_SECRET="short",
        ).validate_safety()


def test_excel_import_export_and_sample_identity(tmp_path: Path) -> None:
    from datadoctor.core.excel import XLSX_MIME, export_xlsx_bytes, ingest_xlsx_bytes
    from datadoctor.core.ingest import ingest_csv_bytes

    app, _ = _make_app(tmp_path)
    client = TestClient(app)
    base = "/api/v1/datasets"
    name = {"name":"Monthly orders (sample)"}
    sample = client.post(base,json=name).json()["id"]
    client.post(f"{base}/{sample}/samples/orders")
    _drain(app)
    dataset = client.post(base,json=name).json()["id"]
    source = ingest_csv_bytes((EXAMPLES/"orders.csv").read_bytes()).table
    files = {"file":("ORDERS.XLSX", export_xlsx_bytes(source), XLSX_MIME)}
    assert client.post(f"{base}/{dataset}/uploads?sheet=0",files=files).status_code == 422
    r = client.post(f"{base}/{dataset}/uploads?sheet=1",files=files)
    assert r.status_code == 202
    _drain(app)
    by_id = {d["id"]:d for d in client.get(base).json()["datasets"]}
    assert by_id[sample]["is_sample"] and not by_id[dataset]["is_sample"]
    version = by_id[dataset]["current_version_id"]
    assert version and by_id[dataset]["current_version"]["row_count"] == 8
    job = client.post(f"/api/v1/versions/{version}/exports",json={"format":"xlsx"}).json()
    _drain(app)
    download = client.get(f"/api/v1/exports/{job['export_id']}/download")
    assert download.headers["content-type"] == XLSX_MIME
    assert ingest_xlsx_bytes(download.content).table.iter_records() == source.iter_records()
