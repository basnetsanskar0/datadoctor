"""Column profiling and conservative type/key inference."""

from __future__ import annotations

from collections import Counter
from decimal import Decimal, InvalidOperation

from pydantic import BaseModel, ConfigDict, Field

from datadoctor.core.ingest import Table
from datadoctor.core.rules.validators import is_valid_iso_date, is_valid_nonnegative_money


class CategoryCount(BaseModel):
    model_config = ConfigDict(extra="forbid")

    value: str
    count: int


class NumericStats(BaseModel):
    model_config = ConfigDict(extra="forbid")

    valid_count: int
    parse_failures: int
    min: str | None = None
    max: str | None = None
    median: str | None = None
    q1: str | None = None
    q3: str | None = None


class ColumnProfile(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    present_count: int
    missing_count: int
    distinct_count: int
    candidate_type: str
    type_confidence: float
    examples: list[str] = Field(default_factory=list)
    top_categories: list[CategoryCount] = Field(default_factory=list)
    numeric_stats: NumericStats | None = None
    has_leading_zeros: bool = False
    is_unique_when_present: bool = False


class TableProfile(BaseModel):
    model_config = ConfigDict(extra="forbid")

    row_count: int
    column_count: int
    columns: list[ColumnProfile]
    suggested_key: list[str] = Field(default_factory=list)
    sampled: bool = False


def _quantile(sorted_vals: list[Decimal], q: float) -> Decimal:
    if not sorted_vals:
        raise ValueError("Empty list")
    if len(sorted_vals) == 1:
        return sorted_vals[0]
    pos = (len(sorted_vals) - 1) * q
    lo = int(pos)
    hi = min(lo + 1, len(sorted_vals) - 1)
    frac = Decimal(str(pos - lo))
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * frac


def _infer_column(name: str, values: list[str], top_k: int = 12) -> ColumnProfile:
    present = [v for v in values if v.strip()]
    present_count = len(present)
    missing_count = len(values) - present_count
    counter = Counter(present)
    distinct_count = len(counter)
    is_unique = present_count > 0 and distinct_count == present_count
    has_leading_zeros = any(len(v) > 1 and v[0] == "0" and v[1].isdigit() for v in present)

    examples: list[str] = []
    seen_ex: set[str] = set()
    for v in values:
        if v not in seen_ex:
            seen_ex.add(v)
            examples.append(v)
        if len(examples) >= 5:
            break

    top_categories = [
        CategoryCount(value=k, count=c)
        for k, c in counter.most_common(top_k)
    ]

    candidate_type = "text"
    confidence = 1.0
    numeric_stats: NumericStats | None = None

    if present_count > 0:
        iso_ok = sum(1 for v in present if is_valid_iso_date(v))
        money_ok = sum(1 for v in present if is_valid_nonnegative_money(v))
        if iso_ok / present_count >= 0.7:
            candidate_type = "iso_date"
            confidence = round(iso_ok / present_count, 3)
        elif not has_leading_zeros and money_ok / present_count >= 0.7:
            candidate_type = "nonnegative_money"
            confidence = round(money_ok / present_count, 3)
            parsed: list[Decimal] = []
            failures = 0
            for v in present:
                if is_valid_nonnegative_money(v):
                    try:
                        parsed.append(Decimal(v))
                    except InvalidOperation:
                        failures += 1
                else:
                    failures += 1
            parsed.sort()
            if parsed:
                numeric_stats = NumericStats(
                    valid_count=len(parsed),
                    parse_failures=failures,
                    min=str(parsed[0]),
                    max=str(parsed[-1]),
                    median=str(_quantile(parsed, 0.5).quantize(Decimal("0.01"))),
                    q1=str(_quantile(parsed, 0.25).quantize(Decimal("0.01"))),
                    q3=str(_quantile(parsed, 0.75).quantize(Decimal("0.01"))),
                )
        elif distinct_count <= min(10, max(3, present_count // 2)) and not is_unique:
            candidate_type = "category"
            confidence = 0.85

    return ColumnProfile(
        name=name,
        present_count=present_count,
        missing_count=missing_count,
        distinct_count=distinct_count,
        candidate_type=candidate_type,
        type_confidence=confidence,
        examples=examples,
        top_categories=top_categories,
        numeric_stats=numeric_stats,
        has_leading_zeros=has_leading_zeros,
        is_unique_when_present=is_unique,
    )


def profile_table(table: Table) -> TableProfile:
    """Compute exact per-column profile statistics over all rows."""
    col_profiles: list[ColumnProfile] = []
    for col in table.columns:
        vals = [str(v) for v in table.df[col].to_list()] if table.df.height > 0 else []
        col_profiles.append(_infer_column(col, vals))

    suggested_key: list[str] = []
    for cp in col_profiles:
        if cp.missing_count == 0 and (cp.name.endswith("_id") or cp.name == "id"):
            suggested_key = [cp.name]
            break
    if not suggested_key:
        for cp in col_profiles:
            if cp.missing_count == 0 and cp.is_unique_when_present:
                suggested_key = [cp.name]
                break

    return TableProfile(
        row_count=table.row_count,
        column_count=len(table.columns),
        columns=col_profiles,
        suggested_key=suggested_key,
        sampled=False,
    )
