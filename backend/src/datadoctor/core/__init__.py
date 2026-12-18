"""Pure domain engine for DataDoctor.

Dependency rule: this package must NOT import FastAPI, SQLAlchemy, React,
or object storage adapters.
"""

from datadoctor.core.canonical import canonical_json_bytes, sha256_bytes, sha256_canonical
from datadoctor.core.drift import SchemaDiff, compare_schema
from datadoctor.core.ingest import IngestError, IngestLimits, IngestResult, Table, ingest_csv_bytes
from datadoctor.core.policy import Policy, PolicyRule, load_policy
from datadoctor.core.profile import ColumnProfile, TableProfile, profile_table
from datadoctor.core.recipes import (
    ExecutionPlan,
    GraphCompileError,
    PipelineGraph,
    Recipe,
    RecipeValidationError,
    compile_graph,
    validate_recipe,
)
from datadoctor.core.reporting import export_csv_bytes, export_parquet_bytes
from datadoctor.core.rules.evaluate import Finding, RecordIssue, ScanReport, evaluate
from datadoctor.core.scoring import DimensionScore, ScoreSummary, compute_score
from datadoctor.core.transforms.execute import Change, ChangeSet, StepSummary, execute
from datadoctor.core.transforms.registry import OPERATION_REGISTRY, get_operation

__all__ = [
    "Change",
    "ChangeSet",
    "ColumnProfile",
    "DimensionScore",
    "ExecutionPlan",
    "Finding",
    "GraphCompileError",
    "IngestError",
    "IngestLimits",
    "IngestResult",
    "OPERATION_REGISTRY",
    "PipelineGraph",
    "Policy",
    "PolicyRule",
    "Recipe",
    "RecipeValidationError",
    "RecordIssue",
    "ScanReport",
    "SchemaDiff",
    "ScoreSummary",
    "StepSummary",
    "Table",
    "TableProfile",
    "canonical_json_bytes",
    "compare_schema",
    "compile_graph",
    "compute_score",
    "evaluate",
    "execute",
    "export_csv_bytes",
    "export_parquet_bytes",
    "get_operation",
    "ingest_csv_bytes",
    "load_policy",
    "profile_table",
    "sha256_bytes",
    "sha256_canonical",
    "validate_recipe",
]
