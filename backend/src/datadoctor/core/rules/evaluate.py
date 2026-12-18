"""Rule evaluation producing per-record issues, grouped findings, and transparent scores."""

from __future__ import annotations

from collections import defaultdict
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from datadoctor import ENGINE_VERSION
from datadoctor.core.ingest import Table
from datadoctor.core.policy import OneOfRule, Policy, PolicyRule
from datadoctor.core.rules.validators import validate_value
from datadoctor.core.scoring import ScoreSummary, compute_score


class RecordIssue(BaseModel):
    """Flat per-record issue matching the starter reference schema."""

    model_config = ConfigDict(extra="forbid")

    record: int
    code: str
    field: str | None = None
    first: int | None = None


class RecordEvidence(BaseModel):
    model_config = ConfigDict(extra="forbid")

    record_id: int
    field: str | None = None
    value: str | None = None
    first_record_id: int | None = None
    detail: str


class SuggestedStep(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str
    reason: str
    step: dict[str, Any]


class Finding(BaseModel):
    """Grouped quality finding with evidence records and safe suggested actions."""

    model_config = ConfigDict(extra="forbid")

    rule_id: str
    code: str
    severity: Literal["error", "warning", "info"]
    column: str | None = None
    affected_count: int
    eligible_count: int
    message: str
    risk: str
    suggested_steps: list[SuggestedStep] = Field(default_factory=list)
    evidence: list[RecordEvidence] = Field(default_factory=list)


class ScanReport(BaseModel):
    model_config = ConfigDict(extra="forbid")

    engine_version: str = ENGINE_VERSION
    policy_version: int
    rows: int
    columns: list[str]
    score_summary: ScoreSummary
    score: float | None
    issue_count: int
    needs_review: bool
    issues: list[RecordIssue]
    findings: list[Finding]

    def checks_passed_and_eligible(self) -> dict[str, list[int]]:
        return self.score_summary.checks_passed_and_eligible()


def _levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, start=1):
        curr = [i]
        for j, cb in enumerate(b, start=1):
            cost = 0 if ca == cb else 1
            curr.append(min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost))
        prev = curr
    return prev[-1]


def _plain_value_message(rule: PolicyRule, value: str, record_id: int) -> str:
    if rule.kind == "iso_date":
        return (
            f"Record {record_id} contains '{value}' in {rule.field}. "
            "That is not a valid calendar date in YYYY-MM-DD format. "
            "Check the source record before correcting it; it will remain in the output."
        )
    if rule.kind == "nonnegative_money":
        return (
            f"Record {record_id} contains '{value}' in {rule.field}. "
            "Expected a nonnegative decimal with up to two fractional digits."
        )
    if isinstance(rule, OneOfRule):
        allowed = ", ".join(rule.values[:10])
        if value != value.strip() and value.strip() in rule.values:
            return (
                f"Record {record_id} has extra whitespace around '{value}' in {rule.field}. "
                f"Allowed exact values are: {allowed}."
            )
        return (
            f"Record {record_id} contains '{value}' in {rule.field}, "
            f"which does not match the allowed values ({allowed})."
        )
    return f"Record {record_id} failed rule {rule.kind} on {rule.field}."


def _suggest_for_one_of(col: str, values: list[str], rule: OneOfRule) -> list[SuggestedStep]:
    suggestions: list[SuggestedStep] = []
    needs_trim = any(v != v.strip() and v.strip() in rule.values for v in values)
    if needs_trim:
        suggestions.append(
            SuggestedStep(
                label=f"Trim whitespace in {col}",
                reason="Removing leading and trailing spaces matches an allowed category.",
                step={"op": "trim", "column": col},
            )
        )
    mapping: dict[str, str] = {}
    for v in sorted(set(values)):
        if v in rule.values or v.strip() in rule.values:
            continue
        scored = [(target, _levenshtein(v.lower(), target.lower())) for target in rule.values]
        min_dist = min(d for _, d in scored)
        if 1 <= min_dist <= 2:
            matches = [t for t, d in scored if d == min_dist]
            if len(matches) == 1:
                mapping[v] = matches[0]
    if mapping:
        pairs = ", ".join(f"'{k}' -> '{v}'" for k, v in mapping.items())
        suggestions.append(
            SuggestedStep(
                label=f"Map {col}: {pairs}",
                reason="Confirm whether this spelling should map to the allowed category.",
                step={"op": "map_exact", "column": col, "mapping": mapping},
            )
        )
    return suggestions


def evaluate(table: Table, policy: Policy) -> ScanReport:
    """Evaluate all confirmed policy rules against a Table.

    Matches the exact semantics of the starter reference:
    - Completeness: required cells that are empty or whitespace-only fail.
    - Validity: nonblank cells checked against each configured value rule.
    - Uniqueness: records with a complete (all nonblank) key tuple checked for repeats.
      Identical rows are flagged as 'duplicate_row'; differing rows as 'key_conflict'.
    """
    records = table.iter_records()
    issues: list[RecordIssue] = []
    seen_keys: dict[tuple[str, ...], tuple[int, dict[str, str]]] = {}

    missing = 0
    invalid = 0
    checks = 0
    repeats = 0
    complete_keys = 0

    # Group accumulators keyed by (rule_id, code, column)
    grouped_evidence: dict[tuple[str, str, str | None], list[RecordEvidence]] = defaultdict(list)
    grouped_eligible: dict[tuple[str, str, str | None], int] = defaultdict(int)
    grouped_meta: dict[tuple[str, str, str | None], dict[str, Any]] = {}

    row_count = len(records)

    for col in policy.required:
        k = (f"required:{col}", "missing", col)
        grouped_eligible[k] = row_count
        grouped_meta[k] = {
            "severity": "error",
            "risk": "A missing value is not the same as zero. Confirm the source before filling.",
            "message": f"Required column '{col}' contains blank or whitespace-only values.",
            "rule": None,
        }

    for rule in policy.rules:
        k = (rule.rule_id, rule.kind, rule.field)
        grouped_eligible[k] = 0
        if rule.kind == "iso_date":
            risk = "Invalid dates cannot be inferred automatically and will stay in the output."
            msg = f"Column '{rule.field}' contains values that are not valid YYYY-MM-DD dates."
        elif rule.kind == "nonnegative_money":
            risk = "Malformed monetary values can break totals or downstream parsers."
            msg = f"Column '{rule.field}' contains invalid monetary amounts."
        else:
            risk = "Unexpected category values break exact grouping and filtering."
            msg = f"Column '{rule.field}' contains values outside the allowed set."
        grouped_meta[k] = {"severity": "error", "risk": risk, "message": msg, "rule": rule}

    for n, row in records:
        for col in policy.required:
            if not row[col].strip():
                missing += 1
                issues.append(RecordIssue(record=n, field=col, code="missing"))
                k = (f"required:{col}", "missing", col)
                grouped_evidence[k].append(
                    RecordEvidence(
                        record_id=n,
                        field=col,
                        value=row[col],
                        detail=(
                            f"Record {n} has a blank '{col}'. "
                            "Leave unresolved until the source value is confirmed."
                        ),
                    )
                )

        for rule in policy.rules:
            col = rule.field
            val = row[col]
            if val.strip():
                checks += 1
                k = (rule.rule_id, rule.kind, col)
                grouped_eligible[k] += 1
                if not validate_value(val, rule):
                    invalid += 1
                    issues.append(RecordIssue(record=n, field=col, code=rule.kind))
                    grouped_evidence[k].append(
                        RecordEvidence(
                            record_id=n,
                            field=col,
                            value=val,
                            detail=_plain_value_message(rule, val, n),
                        )
                    )

        if policy.key:
            key = tuple(row[c] for c in policy.key)
            if all(v.strip() for v in key):
                complete_keys += 1
                if key in seen_keys:
                    repeats += 1
                    first, prior = seen_keys[key]
                    key_label = ", ".join(policy.key)
                    if row == prior:
                        issues.append(RecordIssue(record=n, code="duplicate_row", first=first))
                        dk = (f"key:{key_label}", "duplicate_row", None)
                        grouped_meta.setdefault(
                            dk,
                            {
                                "severity": "warning",
                                "risk": "Exact repeated rows double-count transactions.",
                                "message": (
                                    f"Exact duplicate records share key ({key_label}) "
                                    "and identical values in every column."
                                ),
                                "rule": None,
                            },
                        )
                        grouped_evidence[dk].append(
                            RecordEvidence(
                                record_id=n,
                                value=" | ".join(key),
                                first_record_id=first,
                                detail=(
                                    f"Record {n} is identical to record {first}. "
                                    f"Exact deduplication would remove record {n} and retain record {first}."
                                ),
                            )
                        )
                    else:
                        issues.append(RecordIssue(record=n, code="key_conflict", first=first))
                        ck = (f"key:{key_label}", "key_conflict", None)
                        grouped_meta.setdefault(
                            ck,
                            {
                                "severity": "error",
                                "risk": (
                                    "Conflicting records share a key with different field values. "
                                    "Exact deduplication will NOT remove them."
                                ),
                                "message": (
                                    f"Conflicting records share key ({key_label}) "
                                    "with different values in other columns."
                                ),
                                "rule": None,
                            },
                        )
                        grouped_evidence[ck].append(
                            RecordEvidence(
                                record_id=n,
                                value=" | ".join(key),
                                first_record_id=first,
                                detail=(
                                    f"Record {n} shares key {' | '.join(key)} with record {first}, "
                                    "but their fields differ. Both records are retained for human review."
                                ),
                            )
                        )
                else:
                    seen_keys[key] = (n, row)

    total_required_cells = row_count * len(policy.required)
    score_summary = compute_score(
        completeness=(total_required_cells - missing, total_required_cells),
        validity=(checks - invalid, checks),
        uniqueness=(complete_keys - repeats, complete_keys),
    )

    findings: list[Finding] = []
    for k, ev_list in grouped_evidence.items():
        if not ev_list:
            continue
        rule_id, code, col = k
        meta = grouped_meta[k]
        eligible = complete_keys if code in ("duplicate_row", "key_conflict") else grouped_eligible[k]
        suggested: list[SuggestedStep] = []
        rule_obj = meta.get("rule")
        if isinstance(rule_obj, OneOfRule) and col is not None:
            bad_values = [e.value for e in ev_list if e.value is not None]
            suggested = _suggest_for_one_of(col, bad_values, rule_obj)
        elif code == "duplicate_row":
            suggested = [
                SuggestedStep(
                    label="Remove exact duplicate rows",
                    reason="Keeps the earliest record and removes later byte-identical copies.",
                    step={"op": "dedupe_exact", "keep": "first"},
                )
            ]

        findings.append(
            Finding(
                rule_id=rule_id,
                code=code,
                severity=meta["severity"],
                column=col,
                affected_count=len(ev_list),
                eligible_count=eligible,
                message=meta["message"],
                risk=meta["risk"],
                suggested_steps=suggested,
                evidence=ev_list,
            )
        )

    return ScanReport(
        policy_version=policy.version,
        rows=row_count,
        columns=list(table.columns),
        score_summary=score_summary,
        score=score_summary.overall,
        issue_count=len(issues),
        needs_review=len(issues) > 0,
        issues=issues,
        findings=findings,
    )
