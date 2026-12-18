"""Execute a validated ExecutionPlan against a Table."""

from __future__ import annotations

from typing import TYPE_CHECKING

from pydantic import BaseModel, ConfigDict

from datadoctor.core.ingest import Table
from datadoctor.core.transforms.registry import Change, StepExplanation, get_operation

if TYPE_CHECKING:
    from datadoctor.core.recipes import ExecutionPlan


class StepSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    step_id: str
    op: str
    rows_in: int
    rows_out: int
    changes_count: int
    rows_removed: int
    explanation: StepExplanation


class ChangeSet(BaseModel):
    model_config = ConfigDict(extra="forbid")

    changes: list[Change]
    step_summaries: list[StepSummary]
    total_edits: int
    total_removals: int

    def compact_changes(self) -> list[dict[str, object]]:
        return [c.to_compact_dict() for c in self.changes]


def execute(table: Table, plan: ExecutionPlan) -> tuple[Table, ChangeSet]:
    """Run all steps in plan order, returning a new Table and full ChangeSet."""
    current = table
    all_changes: list[Change] = []
    summaries: list[StepSummary] = []

    for step in plan.recipe.steps:
        spec = get_operation(step.op)
        rows_in = current.row_count
        next_table, step_changes = spec.execute(current, step)
        rows_out = next_table.row_count
        removed = sum(1 for c in step_changes if c.removed)
        explanation = spec.explain(step, step_changes)
        summaries.append(
            StepSummary(
                step_id=step.id,
                op=step.op,
                rows_in=rows_in,
                rows_out=rows_out,
                changes_count=len(step_changes),
                rows_removed=removed,
                explanation=explanation,
            )
        )
        all_changes.extend(step_changes)
        current = next_table

    total_removals = sum(1 for c in all_changes if c.removed)
    total_edits = len(all_changes) - total_removals
    return (
        current,
        ChangeSet(
            changes=all_changes,
            step_summaries=summaries,
            total_edits=total_edits,
            total_removals=total_removals,
        ),
    )
