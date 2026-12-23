"""Command-line interface for the DataDoctor engine."""

from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from pathlib import Path

from datadoctor import ENGINE_VERSION
from datadoctor.core.canonical import sha256_bytes
from datadoctor.core.drift import compare_schema
from datadoctor.core.excel import ingest_xlsx_bytes
from datadoctor.core.ingest import IngestError, ingest_csv_bytes
from datadoctor.core.policy import Policy, load_policy
from datadoctor.core.profile import profile_table
from datadoctor.core.recipes import Recipe, RecipeValidationError, load_recipe, validate_recipe
from datadoctor.core.reporting import export_csv_bytes
from datadoctor.core.rules.evaluate import evaluate
from datadoctor.core.transforms.execute import execute


def _cmd_scan(args: argparse.Namespace) -> int:
    csv_path = Path(args.csv)
    policy_path = Path(args.policy)
    raw = csv_path.read_bytes()
    try:
        ingested = ingest_xlsx_bytes(raw, sheet=args.sheet) if args.csv.lower().endswith(".xlsx") else ingest_csv_bytes(raw)
    except IngestError as exc:
        print(f"{exc.code}: {exc.message}", file=sys.stderr)
        return 1

    policy = load_policy(policy_path)
    diff = compare_schema(policy.columns, ingested.table.columns)
    if not diff.compatible:
        print(diff.message, file=sys.stderr)
        return 2

    report = evaluate(ingested.table, policy)
    payload = {
        "engine_version": ENGINE_VERSION,
        "sha256": ingested.sha256,
        "report": report.model_dump(mode="json", exclude_none=True),
    }
    print(json.dumps(payload, indent=2))
    return 0


def _cmd_profile(args: argparse.Namespace) -> int:
    raw = Path(args.csv).read_bytes()
    try:
        ingested = ingest_xlsx_bytes(raw, sheet=args.sheet) if args.csv.lower().endswith(".xlsx") else ingest_csv_bytes(raw)
    except IngestError as exc:
        print(f"{exc.code}: {exc.message}", file=sys.stderr)
        return 1
    prof = profile_table(ingested.table)
    print(json.dumps(prof.model_dump(mode="json"), indent=2))
    return 0


def _cmd_preview(args: argparse.Namespace) -> int:
    csv_path = Path(args.csv)
    policy_path = Path(args.policy)
    recipe_path = Path(args.recipe)
    raw = csv_path.read_bytes()
    try:
        ingested = ingest_xlsx_bytes(raw, sheet=args.sheet) if args.csv.lower().endswith(".xlsx") else ingest_csv_bytes(raw)
    except IngestError as exc:
        print(f"{exc.code}: {exc.message}", file=sys.stderr)
        return 1

    policy = load_policy(policy_path)
    recipe = load_recipe(recipe_path)
    if recipe.policy_version != policy.version:
        print("Unsupported recipe or policy version", file=sys.stderr)
        return 1

    diff = compare_schema(policy.columns, ingested.table.columns)
    if not diff.compatible:
        print(f"{diff.message} No output written.", file=sys.stderr)
        return 2

    try:
        plan = validate_recipe(recipe, ingested.table.columns)
    except RecipeValidationError as exc:
        print(f"{exc.code}: {exc.message}", file=sys.stderr)
        return 1

    before = evaluate(ingested.table, policy)
    after_table, changeset = execute(ingested.table, plan)
    after = evaluate(after_table, policy)
    candidate_parquet = after_table.to_parquet_bytes()
    payload = {
        "engine_version": ENGINE_VERSION,
        "input_sha256": ingested.sha256,
        "candidate_sha256": sha256_bytes(candidate_parquet),
        "before": {
            "rows": before.rows,
            "checks_passed_and_eligible": before.checks_passed_and_eligible(),
            "score": before.score,
            "issues": [i.model_dump(exclude_none=True) for i in before.issues],
        },
        "changes": changeset.compact_changes(),
        "step_summaries": [s.model_dump(mode="json") for s in changeset.step_summaries],
        "after": {
            "rows": after.rows,
            "checks_passed_and_eligible": after.checks_passed_and_eligible(),
            "score": after.score,
            "issues": [i.model_dump(exclude_none=True) for i in after.issues],
        },
        "needs_review": after.needs_review,
    }
    body = json.dumps(payload, indent=2)
    print(body)

    if args.output_dir:
        out_dir = Path(args.output_dir) / dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        out_dir.mkdir(parents=True, exist_ok=False)
        csv_mode = "spreadsheet_safe" if args.spreadsheet_safe else "standard"
        (out_dir / "cleaned.csv").write_bytes(
            export_csv_bytes(after_table, columns=policy.columns, mode=csv_mode)
        )
        (out_dir / "snapshot.parquet").write_bytes(candidate_parquet)
        (out_dir / "report.json").write_text(body + "\n", encoding="utf-8")
        print(f"Saved {out_dir}")
    return 0


def _cmd_export_contracts(args: argparse.Namespace) -> int:
    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    (out / "policy.schema.json").write_text(
        json.dumps(Policy.model_json_schema(), indent=2) + "\n", encoding="utf-8"
    )
    (out / "recipe.schema.json").write_text(
        json.dumps(Recipe.model_json_schema(), indent=2) + "\n", encoding="utf-8"
    )
    from datadoctor.api.main import create_app

    app = create_app(check_startup=False)
    (out / "openapi.json").write_text(
        json.dumps(app.openapi(), indent=2) + "\n", encoding="utf-8"
    )
    print(f"Exported contracts to {out}")
    return 0


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="datadoctor", description="DataDoctor CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    p_scan = sub.add_parser("scan", help="Scan a CSV or XLSX against a policy JSON")
    p_scan.add_argument("csv")
    p_scan.add_argument("--policy", required=True)
    p_scan.set_defaults(func=_cmd_scan)

    p_prof = sub.add_parser("profile", help="Profile a CSV or XLSX")
    p_prof.add_argument("csv")
    p_prof.set_defaults(func=_cmd_profile)

    p_prev = sub.add_parser("preview", help="Preview a recipe against a CSV or XLSX and policy")
    p_prev.add_argument("csv")
    p_prev.add_argument("--policy", required=True)
    p_prev.add_argument("--recipe", required=True)
    p_prev.add_argument("--output-dir", help="If set, write cleaned.csv, snapshot.parquet, report.json")
    p_prev.add_argument("--spreadsheet-safe", action="store_true")
    p_prev.set_defaults(func=_cmd_preview)

    p_contracts = sub.add_parser("export-contracts", help="Export OpenAPI and JSON schemas")
    p_contracts.add_argument("--out-dir", default="../contracts")
    p_contracts.set_defaults(func=_cmd_export_contracts)

    for command in (p_scan, p_prof, p_prev):
        command.add_argument("--sheet", type=int, default=1, help="Excel worksheet number, starting at 1")
    args = parser.parse_args(argv)
    raise SystemExit(args.func(args))


if __name__ == "__main__":
    main()
