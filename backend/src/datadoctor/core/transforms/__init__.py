"""Transforms package: registry of allowlisted operations and execution."""

from datadoctor.core.transforms.execute import Change, ChangeSet, StepExplanation, StepSummary, execute
from datadoctor.core.transforms.registry import (
    OPERATION_REGISTRY,
    DedupeExactStep,
    MapExactStep,
    OperationSpec,
    RecipeStep,
    TrimStep,
    get_operation,
)

__all__ = [
    "Change",
    "ChangeSet",
    "DedupeExactStep",
    "MapExactStep",
    "OPERATION_REGISTRY",
    "OperationSpec",
    "RecipeStep",
    "StepExplanation",
    "StepSummary",
    "TrimStep",
    "execute",
    "get_operation",
]
