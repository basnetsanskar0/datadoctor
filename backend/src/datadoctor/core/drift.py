"""Schema compatibility and drift detection."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict


class SchemaDiff(BaseModel):
    model_config = ConfigDict(extra="forbid")

    compatible: bool
    code: str | None = None
    expected_columns: list[str]
    incoming_columns: list[str]
    missing_columns: list[str]
    added_columns: list[str]
    reordered: bool
    message: str


def compare_schema(expected: list[str], incoming: list[str]) -> SchemaDiff:
    """Compare incoming column names against an expected contract.

    First-release semantics:
    - Match columns by exact name.
    - Column reorder is compatible.
    - Missing or added columns block execution with code SCHEMA_DRIFT.
    """
    expected_set = set(expected)
    incoming_set = set(incoming)
    missing = [c for c in expected if c not in incoming_set]
    added = [c for c in incoming if c not in expected_set]
    compatible = not missing and not added
    reordered = compatible and expected != incoming

    if compatible:
        msg = "Schema matches expected columns."
        if reordered:
            msg = "Schema is compatible; columns are in a different order."
        return SchemaDiff(
            compatible=True,
            code=None,
            expected_columns=list(expected),
            incoming_columns=list(incoming),
            missing_columns=[],
            added_columns=[],
            reordered=reordered,
            message=msg,
        )

    parts: list[str] = []
    if missing:
        parts.append(f"missing: {', '.join(missing)}")
    if added:
        parts.append(f"unexpected: {', '.join(added)}")
    msg = f"SCHEMA_DRIFT expected {expected}, received {incoming} ({'; '.join(parts)})."
    return SchemaDiff(
        compatible=False,
        code="SCHEMA_DRIFT",
        expected_columns=list(expected),
        incoming_columns=list(incoming),
        missing_columns=missing,
        added_columns=added,
        reordered=False,
        message=msg,
    )
