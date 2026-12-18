"""Small local reference for DataDoctor. Python 3.10+. Bundled synthetic data only.

Uses the canonical datadoctor.core engine from backend/src.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent
EX = BASE / "examples"
BACKEND_SRC = BASE / "backend" / "src"
if BACKEND_SRC.exists() and str(BACKEND_SRC) not in sys.path:
    sys.path.insert(0, str(BACKEND_SRC))

from datadoctor.core.drift import compare_schema  # noqa: E402
from datadoctor.core.ingest import IngestError, ingest_csv_bytes  # noqa: E402
from datadoctor.core.policy import load_policy  # noqa: E402
from datadoctor.core.recipes import load_recipe, validate_recipe  # noqa: E402
from datadoctor.core.reporting import export_csv_bytes  # noqa: E402
from datadoctor.core.rules.evaluate import ScanReport, evaluate  # noqa: E402
from datadoctor.core.transforms.execute import execute  # noqa: E402


def _format_scan(report: ScanReport) -> dict[str, object]:
    return {
        "rows": report.rows,
        "checks_passed_and_eligible": report.checks_passed_and_eligible(),
        "score": report.score,
        "issues": [issue.model_dump(exclude_none=True) for issue in report.issues],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "dataset",
        choices=["orders", "orders_feb", "orders_drift"],
        nargs="?",
        default="orders",
    )
    parser.add_argument("--apply", action="store_true", help="Save the previewed result locally")
    args = parser.parse_args()

    source = EX / f"{args.dataset}.csv"
    policy_path, recipe_path = EX / "policy.json", EX / "recipe.json"
    policy = load_policy(policy_path)
    recipe = load_recipe(recipe_path)
    if recipe.schema_version != 1 or recipe.policy_version != policy.version:
        raise SystemExit("Unsupported recipe or policy version")

    try:
        ingested = ingest_csv_bytes(source.read_bytes())
    except IngestError as exc:
        raise SystemExit(exc.message) from exc

    diff = compare_schema(policy.columns, ingested.table.columns)
    if not diff.compatible:
        raise SystemExit(
            f"SCHEMA_DRIFT expected {policy.columns}, received {ingested.table.columns}. No output written."
        )

    plan = validate_recipe(recipe, ingested.table.columns)
    before = evaluate(ingested.table, policy)
    changed, changeset = execute(ingested.table, plan)
    after = evaluate(changed, policy)

    report = {
        "sha256": {
            p.name: hashlib.sha256(p.read_bytes()).hexdigest()
            for p in (source, policy_path, recipe_path, Path(__file__))
        },
        "before": _format_scan(before),
        "changes": changeset.compact_changes(),
        "after": _format_scan(after),
    }
    body = json.dumps(report, indent=2)
    print(body)

    if args.apply:
        folder = BASE / "runs" / args.dataset / dt.datetime.now(dt.timezone.utc).strftime(
            "%Y%m%dT%H%M%S%fZ"
        )
        folder.mkdir(parents=True, exist_ok=False)
        (folder / "cleaned.csv").write_bytes(export_csv_bytes(changed, columns=policy.columns))
        (folder / "report.json").write_text(body + "\n", encoding="utf-8")
        print(f"Saved {folder}")


if __name__ == "__main__":
    main()
