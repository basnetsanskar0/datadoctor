"""Unit tests for the pure datadoctor.core engine."""

from __future__ import annotations

import ast
import json
from pathlib import Path

import pytest

from datadoctor.core.drift import compare_schema
from datadoctor.core.ingest import IngestError, IngestLimits, Table, ingest_csv_bytes
from datadoctor.core.policy import load_policy
from datadoctor.core.profile import profile_table
from datadoctor.core.recipes import GraphCompileError, compile_graph, load_recipe, validate_recipe
from datadoctor.core.reporting import export_csv_bytes
from datadoctor.core.rules.evaluate import evaluate
from datadoctor.core.scoring import compute_score
from datadoctor.core.transforms.execute import execute

REPO_ROOT = Path(__file__).resolve().parents[2]
EXAMPLES = REPO_ROOT / "examples"


def test_january_acceptance_example() -> None:
    policy = load_policy(EXAMPLES / "policy.json")
    recipe = load_recipe(EXAMPLES / "recipe.json")
    raw = (EXAMPLES / "orders.csv").read_bytes()
    ingested = ingest_csv_bytes(raw)
    assert ingested.table.row_count == 8

    before = evaluate(ingested.table, policy)
    assert before.rows == 8
    assert before.issue_count == 5
    assert before.needs_review is True
    assert before.checks_passed_and_eligible() == {
        "completeness": [31, 32],
        "validity": [20, 23],
        "uniqueness": [7, 8],
    }
    assert before.score == 90.4
    assert before.score_summary.coverage_assessed == 3

    plan = validate_recipe(recipe, ingested.table.columns)
    after_table, changeset = execute(ingested.table, plan)
    assert changeset.total_edits == 2
    assert changeset.total_removals == 1
    assert after_table.row_count == 7

    after = evaluate(after_table, policy)
    assert after.rows == 7
    assert after.issue_count == 2
    assert after.needs_review is True
    assert after.checks_passed_and_eligible() == {
        "completeness": [27, 28],
        "validity": [19, 20],
        "uniqueness": [7, 7],
    }
    assert after.score == 97.1
    assert {(i.record, i.code) for i in after.issues} == {(2, "missing"), (3, "iso_date")}


def test_february_retains_key_conflict() -> None:
    policy = load_policy(EXAMPLES / "policy.json")
    recipe = load_recipe(EXAMPLES / "recipe.json")
    ingested = ingest_csv_bytes((EXAMPLES / "orders_feb.csv").read_bytes())
    assert ingested.table.row_count == 6

    before = evaluate(ingested.table, policy)
    assert before.score == 85.2
    assert before.issue_count == 4

    plan = validate_recipe(recipe, ingested.table.columns)
    after_table, changeset = execute(ingested.table, plan)
    assert after_table.row_count == 5
    assert changeset.total_removals == 1

    after = evaluate(after_table, policy)
    assert after.score == 93.3
    assert after.issue_count == 1
    assert after.issues[0].code == "key_conflict"
    assert after.issues[0].record == 6
    assert after.issues[0].first == 5

    # Both 0011 orders remain
    ids = [row["order_id"] for _, row in after_table.iter_records()]
    assert ids.count("0011") == 2


def test_march_schema_drift_and_reorder() -> None:
    policy = load_policy(EXAMPLES / "policy.json")
    ingested = ingest_csv_bytes((EXAMPLES / "orders_drift.csv").read_bytes())
    diff = compare_schema(policy.columns, ingested.table.columns)
    assert diff.compatible is False
    assert diff.code == "SCHEMA_DRIFT"
    assert diff.missing_columns == ["amount"]
    assert diff.added_columns == ["total"]

    reordered = compare_schema(policy.columns, ["status", "amount", "ordered_on", "order_id"])
    assert reordered.compatible is True
    assert reordered.reordered is True


def test_csv_edge_cases_and_parquet_roundtrip() -> None:
    csv_text = (
        "\ufeffid,note,amount\n"
        '0001,"hello, world",10.00\n'
        '0002,"line1\nline2",NA\n'
        '0003," spaced café ",0\n'
    )
    ingested = ingest_csv_bytes(csv_text.encode("utf-8"))
    assert ingested.encoding == "utf-8-sig"
    assert ingested.table.row_count == 3

    parquet = ingested.table.to_parquet_bytes()
    restored = Table.from_parquet_bytes(parquet)
    recs = dict(restored.iter_records())
    assert recs[1]["id"] == "0001"
    assert recs[1]["note"] == "hello, world"
    assert recs[2]["note"] == "line1\nline2"
    assert recs[2]["amount"] == "NA"
    assert recs[3]["note"] == " spaced café "


def test_csv_empty_dataset_allowed_and_malformed_rejected() -> None:
    empty = ingest_csv_bytes(b"a,b,c\n")
    assert empty.table.row_count == 0
    assert empty.table.columns == ["a", "b", "c"]

    with pytest.raises(IngestError) as exc:
        ingest_csv_bytes(b"a,a\n1,2\n")
    assert exc.value.code == "DUPLICATE_HEADER"

    with pytest.raises(IngestError) as exc:
        ingest_csv_bytes(b"a,,c\n1,2,3\n")
    assert exc.value.code == "EMPTY_HEADER"

    with pytest.raises(IngestError) as exc:
        ingest_csv_bytes(b"a,b\n1\n")
    assert exc.value.code == "MALFORMED_ROW"

    with pytest.raises(IngestError) as exc:
        ingest_csv_bytes(b"a,b\n1,2,3\n")
    assert exc.value.code == "MALFORMED_ROW"

    with pytest.raises(IngestError) as exc:
        ingest_csv_bytes(b"\xff\xfe")
    assert exc.value.code == "INVALID_ENCODING"

    with pytest.raises(IngestError) as exc:
        ingest_csv_bytes(b"a,b\n1,2\n3,4\n", limits=IngestLimits(max_rows=1))
    assert exc.value.code == "MAX_ROWS_EXCEEDED"


def test_scoring_zero_denominators_and_half_up() -> None:
    summary = compute_score((0, 0), (0, 0), (0, 0))
    assert summary.overall is None
    assert summary.coverage_assessed == 0
    for dim in summary.dimensions.values():
        assert dim.status == "not_assessed"
        assert dim.percent is None

    partial = compute_score((2, 4), (0, 0), (3, 3))
    assert partial.coverage_assessed == 2
    assert partial.dimensions["validity"].status == "not_assessed"
    assert partial.overall == 75.0


def test_spreadsheet_safe_csv_export() -> None:
    table = Table.from_records(
        ["id", "val"],
        [
            (1, {"id": "0001", "val": "=SUM(A1:A2)"}),
            (2, {"id": "0002", "val": "-12.50"}),
            (3, {"id": "0003", "val": "-cmd|'/C calc'!A0"}),
            (4, {"id": "0004", "val": "+1+2"}),
            (5, {"id": "0005", "val": "@evil"}),
        ],
    )
    safe = export_csv_bytes(table, mode="spreadsheet_safe").decode("utf-8")
    assert "'=SUM(A1:A2)" in safe
    assert "0002,-12.50\n" in safe
    assert "'-cmd" in safe
    assert "'+1+2" in safe
    assert "'@evil" in safe


def test_profile_preserves_leading_zeros_as_text() -> None:
    ingested = ingest_csv_bytes((EXAMPLES / "orders.csv").read_bytes())
    prof = profile_table(ingested.table)
    by_name = {c.name: c for c in prof.columns}
    assert by_name["order_id"].candidate_type == "text"
    assert by_name["order_id"].has_leading_zeros is True
    assert by_name["ordered_on"].candidate_type == "iso_date"
    assert by_name["amount"].candidate_type == "nonnegative_money"
    assert by_name["amount"].numeric_stats is not None
    assert by_name["amount"].numeric_stats.min == "9.00"
    assert by_name["amount"].numeric_stats.max == "25000.00"
    assert prof.suggested_key == ["order_id"]


def test_graph_compiler_linear_and_tampering() -> None:
    base_graph = {
        "nodes": [
            {"id": "src", "type": "source", "position": {"x": 0, "y": 0}},
            {"id": "s1", "type": "transform", "data": {"id": "s1", "op": "trim", "column": "status"}, "position": {"x": 100, "y": 0}},
            {"id": "s2", "type": "transform", "data": {"id": "s2", "op": "dedupe_exact", "keep": "first"}, "position": {"x": 200, "y": 0}},
            {"id": "rev", "type": "review", "position": {"x": 300, "y": 0}},
        ],
        "edges": [
            {"id": "e1", "source": "src", "target": "s1"},
            {"id": "e2", "source": "s1", "target": "s2"},
            {"id": "e3", "source": "s2", "target": "rev"},
        ],
    }
    r1, _ = compile_graph(base_graph, input_columns=["order_id", "status"])
    moved = json.loads(json.dumps(base_graph))
    moved["nodes"][1]["position"] = {"x": 999, "y": -50}
    r2, _ = compile_graph(moved, input_columns=["order_id", "status"])
    assert r1.digest() == r2.digest()
    assert [s.id for s in r1.steps] == ["s1", "s2"]

    # Cycle
    cycle = json.loads(json.dumps(base_graph))
    cycle["edges"][1] = {"id": "e2", "source": "s1", "target": "s1"}
    with pytest.raises(GraphCompileError):
        compile_graph(cycle)

    # Disconnected node
    disc = json.loads(json.dumps(base_graph))
    disc["nodes"].append({"id": "orphan", "type": "transform", "data": {"op": "dedupe_exact"}})
    with pytest.raises(GraphCompileError):
        compile_graph(disc)

    # Unknown op
    bad_op = json.loads(json.dumps(base_graph))
    bad_op["nodes"][1]["data"] = {"id": "s1", "op": "exec_python", "code": "1+1"}
    with pytest.raises(GraphCompileError):
        compile_graph(bad_op)


def test_core_dependency_rule() -> None:
    core_dir = REPO_ROOT / "backend" / "src" / "datadoctor" / "core"
    forbidden = {"fastapi", "sqlalchemy", "starlette", "uvicorn", "alembic"}
    for py_file in core_dir.rglob("*.py"):
        tree = ast.parse(py_file.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    assert alias.name.split(".")[0] not in forbidden, f"{py_file} imports {alias.name}"
            elif isinstance(node, ast.ImportFrom) and node.module:
                assert node.module.split(".")[0] not in forbidden, f"{py_file} imports {node.module}"
