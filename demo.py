"""Small local reference for DataDoctor. Python 3.10+. Bundled synthetic data only."""
import argparse
import csv
import datetime as dt
import hashlib
import json
import re
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

BASE = Path(__file__).resolve().parent
EX = BASE / "examples"


def valid(value, rule):
    kind = rule["kind"]
    if kind == "iso_date":
        try:
            return dt.date.fromisoformat(value).isoformat() == value
        except ValueError:
            return False
    if kind == "nonnegative_money":
        return re.fullmatch(r"[0-9]+(?:\.[0-9]{1,2})?", value) is not None
    if kind == "one_of":
        return value in rule["values"]
    raise ValueError(f"Unknown rule {kind}")


def percent(ratio):
    return float((100 * ratio).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def scan(rows, policy):
    issues, seen = [], {}
    missing = invalid = checks = repeats = keys = 0
    for n, row in rows:
        for col in policy["required"]:
            if not row[col].strip():
                missing += 1
                issues.append({"record": n, "field": col, "code": "missing"})
        for rule in policy["rules"]:
            col = rule["field"]
            if row[col].strip():
                checks += 1
                if not valid(row[col], rule):
                    invalid += 1
                    issues.append({"record": n, "field": col, "code": rule["kind"]})
        key = tuple(row[c] for c in policy["key"])
        if all(v.strip() for v in key):
            keys += 1
            if key in seen:
                repeats += 1
                first, prior = seen[key]
                code = "duplicate_row" if row == prior else "key_conflict"
                issues.append({"record": n, "code": code, "first": first})
            else:
                seen[key] = (n, row)
    cells = len(rows) * len(policy["required"])
    counts = {"completeness": (cells - missing, cells),
              "validity": (checks - invalid, checks),
              "uniqueness": (keys - repeats, keys)}
    ratios = [Decimal(a) / b for a, b in counts.values() if b]
    return {"rows": len(rows), "checks_passed_and_eligible": counts,
            "score": percent(sum(ratios) / len(ratios)) if ratios else None,
            "issues": issues}


def transform(rows, recipe):
    current = [(n, dict(row)) for n, row in rows]
    changes = []
    for step in recipe["steps"]:
        seen, result = {}, []
        for n, row in current:
            change = {"step": step["id"], "record": n}
            if step["op"] == "dedupe_exact" and step["keep"] == "first":
                key = tuple(sorted(row.items()))
                if key in seen:
                    changes.append(dict(change, removed=True, retained=seen[key]))
                    continue
                seen[key] = n
            else:
                col = step["column"]
                old = row[col]
                if step["op"] == "trim":
                    new = old.strip()
                elif step["op"] == "map_exact":
                    new = step["mapping"].get(old, old)
                else:
                    raise ValueError("Unknown step")
                if old != new:
                    row[col] = new
                    changes.append(dict(change, field=col, before=old, after=new))
            result.append((n, row))
        current = result
    return current, changes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset", choices=["orders", "orders_feb", "orders_drift"],
                        nargs="?", default="orders")
    parser.add_argument("--apply", action="store_true", help="Save the previewed result locally")
    args = parser.parse_args()
    source = EX / (args.dataset + ".csv")
    policy_path, recipe_path = EX / "policy.json", EX / "recipe.json"
    policy = json.loads(policy_path.read_text(encoding="utf-8"))
    recipe = json.loads(recipe_path.read_text(encoding="utf-8"))
    if recipe["schema_version"] != 1 or recipe["policy_version"] != policy["version"]:
        raise SystemExit("Unsupported recipe or policy version")
    with source.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        cols, expected = reader.fieldnames or [], policy["columns"]
        if len(set(cols)) != len(cols) or set(cols) != set(expected):
            raise SystemExit(f"SCHEMA_DRIFT expected {expected}, received {cols}. No output written.")
        rows = list(enumerate(reader, 1))
    if any(None in row or None in row.values() for _, row in rows):
        raise SystemExit("Malformed record")
    changed, edits = transform(rows, recipe)
    report = {"sha256": {p.name: hashlib.sha256(p.read_bytes()).hexdigest()
                         for p in (source, policy_path, recipe_path, Path(__file__))},
              "before": scan(rows, policy), "changes": edits, "after": scan(changed, policy)}
    body = json.dumps(report, indent=2)
    print(body)
    if args.apply:
        folder = BASE / "runs" / args.dataset / dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        folder.mkdir(parents=True, exist_ok=False)
        with (folder / "cleaned.csv").open("w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=expected)
            writer.writeheader()
            writer.writerows(row for _, row in changed)
        (folder / "report.json").write_text(body + "\n", encoding="utf-8")
        print(f"Saved {folder}")


if __name__ == "__main__":
    main()
