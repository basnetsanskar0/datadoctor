"""Single registry of allowlisted transformation operations.

Every operation declares:
1. Parameters with a strict typed schema (extra='forbid').
2. Preconditions checking column existence and constraints.
3. Execution returning a new Table and ordered list of Change items.
4. Explanation summarizing action, affected count, potential loss, and example.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from datadoctor.core.ingest import Table


class TrimStep(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    op: Literal["trim"]
    column: str = Field(min_length=1)


class MapExactStep(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    op: Literal["map_exact"]
    column: str = Field(min_length=1)
    mapping: dict[str, str] = Field(min_length=1, max_length=500)

    @field_validator("mapping")
    @classmethod
    def _validate_mapping(cls, v: dict[str, str]) -> dict[str, str]:
        if any(len(k) > 4096 or len(val) > 4096 for k, val in v.items()):
            raise ValueError("Mapping key/value exceeds maximum length of 4096 characters")
        return v


class DedupeExactStep(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    op: Literal["dedupe_exact"]
    keep: Literal["first"] = "first"


RecipeStep = Annotated[
    TrimStep | MapExactStep | DedupeExactStep,
    Field(discriminator="op"),
]


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid")

    step: str
    record: int
    field: str | None = None
    before: str | None = None
    after: str | None = None
    removed: bool | None = None
    retained: int | None = None

    def to_compact_dict(self) -> dict[str, Any]:
        return self.model_dump(exclude_none=True)


class StepExplanation(BaseModel):
    model_config = ConfigDict(extra="forbid")

    step_id: str
    op: str
    action_label: str
    affected_count: int
    rows_removed: int
    potential_loss: str
    example: str | None = None


@dataclass(frozen=True)
class OperationSpec:
    op: str
    label: str
    description: str
    schema_model: type[BaseModel]
    validate_preconditions: Callable[[Any, list[str]], None]
    execute: Callable[[Table, Any], tuple[Table, list[Change]]]
    explain: Callable[[Any, list[Change]], StepExplanation]


def _check_column_exists(step: TrimStep | MapExactStep, columns: list[str]) -> None:
    if step.column not in columns:
        raise ValueError(
            f"Step '{step.id}' ({step.op}) references unknown column '{step.column}'. "
            f"Available columns: {columns}"
        )


def _check_dedupe_preconditions(step: DedupeExactStep, columns: list[str]) -> None:
    if not columns:
        raise ValueError(f"Step '{step.id}' (dedupe_exact) requires at least one business column.")


def _exec_trim(table: Table, step: TrimStep) -> tuple[Table, list[Change]]:
    records = table.iter_records()
    updated: list[tuple[int, dict[str, str]]] = []
    changes: list[Change] = []
    col = step.column
    for ordinal, row in records:
        old = row[col]
        new = old.strip()
        if old != new:
            new_row = dict(row)
            new_row[col] = new
            updated.append((ordinal, new_row))
            changes.append(Change(step=step.id, record=ordinal, field=col, before=old, after=new))
        else:
            updated.append((ordinal, row))
    return Table.from_records(table.columns, updated), changes


def _explain_trim(step: TrimStep, changes: list[Change]) -> StepExplanation:
    example = None
    if changes:
        c = changes[0]
        example = f"Record {c.record}: {c.field} '{c.before}' -> '{c.after}'"
    return StepExplanation(
        step_id=step.id,
        op=step.op,
        action_label=f"Trim whitespace in '{step.column}'",
        affected_count=len(changes),
        rows_removed=0,
        potential_loss="None (no rows removed; leading/trailing whitespace stripped).",
        example=example,
    )


def _exec_map_exact(table: Table, step: MapExactStep) -> tuple[Table, list[Change]]:
    records = table.iter_records()
    updated: list[tuple[int, dict[str, str]]] = []
    changes: list[Change] = []
    col = step.column
    mapping = step.mapping
    for ordinal, row in records:
        old = row[col]
        new = mapping.get(old, old)
        if old != new:
            new_row = dict(row)
            new_row[col] = new
            updated.append((ordinal, new_row))
            changes.append(Change(step=step.id, record=ordinal, field=col, before=old, after=new))
        else:
            updated.append((ordinal, row))
    return Table.from_records(table.columns, updated), changes


def _explain_map_exact(step: MapExactStep, changes: list[Change]) -> StepExplanation:
    example = None
    if changes:
        c = changes[0]
        example = f"Record {c.record}: {c.field} '{c.before}' -> '{c.after}'"
    pairs = ", ".join(f"'{k}' -> '{v}'" for k, v in list(step.mapping.items())[:5])
    return StepExplanation(
        step_id=step.id,
        op=step.op,
        action_label=f"Map exact values in '{step.column}' ({pairs})",
        affected_count=len(changes),
        rows_removed=0,
        potential_loss="Original spelling replaced for matched cells; prior version stays intact.",
        example=example,
    )


def _exec_dedupe_exact(table: Table, step: DedupeExactStep) -> tuple[Table, list[Change]]:
    """Remove later records identical across every business column, keeping lowest ordinal."""
    records = table.iter_records()
    # Sort by ordinal ascending only if needed to guarantee lowest ordinal kept;
    # preserve original relative order otherwise.
    seen: dict[tuple[tuple[str, str], ...], int] = {}
    kept: list[tuple[int, dict[str, str]]] = []
    changes: list[Change] = []
    sorted_cols = sorted(table.columns)
    for ordinal, row in records:
        key = tuple((c, row[c]) for c in sorted_cols)
        if key in seen:
            changes.append(
                Change(step=step.id, record=ordinal, removed=True, retained=seen[key])
            )
            continue
        seen[key] = ordinal
        kept.append((ordinal, row))
    return Table.from_records(table.columns, kept), changes


def _explain_dedupe_exact(step: DedupeExactStep, changes: list[Change]) -> StepExplanation:
    example = None
    if changes:
        c = changes[0]
        example = f"Record {c.record} removed (identical to retained record {c.retained})"
    return StepExplanation(
        step_id=step.id,
        op=step.op,
        action_label="Remove exact duplicate rows (keep first)",
        affected_count=len(changes),
        rows_removed=len(changes),
        potential_loss=f"{len(changes)} identical row(s) removed; conflicting keys are kept.",
        example=example,
    )


OPERATION_REGISTRY: dict[str, OperationSpec] = {
    "trim": OperationSpec(
        op="trim",
        label="Trim whitespace",
        description="Strip leading and trailing whitespace from a single text column.",
        schema_model=TrimStep,
        validate_preconditions=_check_column_exists,
        execute=_exec_trim,
        explain=_explain_trim,
    ),
    "map_exact": OperationSpec(
        op="map_exact",
        label="Map exact values",
        description="Replace literal exact-match values in a single column using an explicit map.",
        schema_model=MapExactStep,
        validate_preconditions=_check_column_exists,
        execute=_exec_map_exact,
        explain=_explain_map_exact,
    ),
    "dedupe_exact": OperationSpec(
        op="dedupe_exact",
        label="Remove exact duplicates",
        description="Drop later rows identical across every business column, keeping the earliest record.",
        schema_model=DedupeExactStep,
        validate_preconditions=_check_dedupe_preconditions,
        execute=_exec_dedupe_exact,
        explain=_explain_dedupe_exact,
    ),
}


def get_operation(op: str) -> OperationSpec:
    spec = OPERATION_REGISTRY.get(op)
    if spec is None:
        allowed = sorted(OPERATION_REGISTRY.keys())
        raise ValueError(f"Unknown operation '{op}'. Allowed operations: {allowed}")
    return spec
