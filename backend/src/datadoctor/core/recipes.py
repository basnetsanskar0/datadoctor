"""Recipe and DataFlow linear graph validation and canonical compilation."""

from __future__ import annotations

import json
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, field_validator

from datadoctor.core.canonical import sha256_canonical
from datadoctor.core.transforms.registry import OPERATION_REGISTRY, RecipeStep, get_operation

MAX_RECIPE_STEPS = 50
_STEP_ADAPTER = TypeAdapter(RecipeStep)


class RecipeValidationError(ValueError):
    """Raised when a recipe fails schema or precondition validation."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


class GraphCompileError(RecipeValidationError):
    """Raised when a DataFlow canvas graph cannot be compiled to a valid linear recipe."""


class Recipe(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schema_version: Literal[1] = 1
    policy_version: int = Field(ge=1, default=1)
    steps: list[RecipeStep] = Field(default_factory=list, max_length=MAX_RECIPE_STEPS)

    @field_validator("steps")
    @classmethod
    def _unique_step_ids(cls, v: list[RecipeStep]) -> list[RecipeStep]:
        seen: set[str] = set()
        for step in v:
            if step.id in seen:
                raise ValueError(f"Duplicate step id '{step.id}'")
            seen.add(step.id)
        return v

    def digest(self) -> str:
        return sha256_canonical(self.model_dump(mode="json"))


@dataclass(frozen=True)
class ExecutionPlan:
    recipe: Recipe
    input_columns: list[str]
    digest: str


def validate_recipe(recipe: Recipe | dict[str, Any], input_columns: list[str]) -> ExecutionPlan:
    """Validate recipe steps against allowlisted operations and the input schema."""
    if isinstance(recipe, dict):
        try:
            parsed = Recipe.model_validate(recipe)
        except Exception as exc:
            raise RecipeValidationError("INVALID_RECIPE", str(exc)) from exc
    else:
        parsed = recipe

    if len(parsed.steps) > MAX_RECIPE_STEPS:
        raise RecipeValidationError(
            "TOO_MANY_STEPS",
            f"Recipe has {len(parsed.steps)} steps; limit is {MAX_RECIPE_STEPS}.",
        )

    for step in parsed.steps:
        spec = OPERATION_REGISTRY.get(step.op)
        if spec is None:
            raise RecipeValidationError("UNKNOWN_OPERATION", f"Unknown operation '{step.op}'")
        try:
            spec.validate_preconditions(step, input_columns)
        except ValueError as exc:
            raise RecipeValidationError("STEP_PRECONDITION_FAILED", str(exc)) from exc

    return ExecutionPlan(recipe=parsed, input_columns=list(input_columns), digest=parsed.digest())


def load_recipe(path: Path) -> Recipe:
    data = json.loads(path.read_text(encoding="utf-8"))
    return Recipe.model_validate(data)


# --- DataFlow graph compiler ---

NodeKind = Literal["source", "initial_scan", "transform", "final_validation", "review"]


class GraphPosition(BaseModel):
    model_config = ConfigDict(extra="forbid")

    x: float
    y: float


class GraphNode(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    type: NodeKind
    data: dict[str, Any] = Field(default_factory=dict)
    position: GraphPosition | None = None


class GraphEdge(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=128)
    source: str = Field(min_length=1, max_length=64)
    target: str = Field(min_length=1, max_length=64)


class PipelineGraph(BaseModel):
    model_config = ConfigDict(extra="forbid")

    nodes: list[GraphNode] = Field(min_length=2)
    edges: list[GraphEdge] = Field(min_length=1)


def compile_graph(
    graph: PipelineGraph | dict[str, Any],
    *,
    policy_version: int = 1,
    input_columns: list[str] | None = None,
    max_steps: int = MAX_RECIPE_STEPS,
) -> tuple[Recipe, dict[str, Any]]:
    """Compile a DataFlow canvas graph into a canonical linear Recipe and separate layout JSON.

    Enforces:
    - Unique node IDs, valid edge endpoints, no self-loops.
    - Exactly one 'source' node (in-degree 0) and one 'review' terminal node (out-degree 0).
    - Single linear path: every other node has in-degree 1 and out-degree 1 (no branches/merges).
    - No cycles; every node reachable from 'source'.
    - Transform nodes validated against the strict operation registry.
    - Positions are stripped into layout_json so moving a node never changes recipe digest.
    """
    if isinstance(graph, dict):
        try:
            g = PipelineGraph.model_validate(graph)
        except Exception as exc:
            raise GraphCompileError("INVALID_GRAPH", str(exc)) from exc
    else:
        g = graph

    nodes_by_id: dict[str, GraphNode] = {}
    for node in g.nodes:
        if node.id in nodes_by_id:
            raise GraphCompileError("DUPLICATE_NODE", f"Duplicate node id '{node.id}'")
        nodes_by_id[node.id] = node

    sources = [n for n in g.nodes if n.type == "source"]
    terminals = [n for n in g.nodes if n.type == "review"]
    if len(sources) != 1:
        raise GraphCompileError(
            "INVALID_SOURCE", f"Graph must have exactly one source node (found {len(sources)})."
        )
    if len(terminals) != 1:
        raise GraphCompileError(
            "INVALID_TERMINAL",
            f"Graph must have exactly one review terminal node (found {len(terminals)}).",
        )

    source_node = sources[0]
    terminal_node = terminals[0]

    outgoing: dict[str, list[str]] = defaultdict(list)
    incoming: dict[str, list[str]] = defaultdict(list)
    seen_edges: set[tuple[str, str]] = set()

    for edge in g.edges:
        if edge.source not in nodes_by_id:
            raise GraphCompileError("UNKNOWN_EDGE_NODE", f"Edge source '{edge.source}' not found.")
        if edge.target not in nodes_by_id:
            raise GraphCompileError("UNKNOWN_EDGE_NODE", f"Edge target '{edge.target}' not found.")
        if edge.source == edge.target:
            raise GraphCompileError("GRAPH_CYCLE", f"Self-loop detected on node '{edge.source}'.")
        pair = (edge.source, edge.target)
        if pair in seen_edges:
            raise GraphCompileError("DUPLICATE_EDGE", f"Duplicate edge {edge.source} -> {edge.target}.")
        seen_edges.add(pair)
        outgoing[edge.source].append(edge.target)
        incoming[edge.target].append(edge.source)

    for node in g.nodes:
        in_deg = len(incoming[node.id])
        out_deg = len(outgoing[node.id])
        if node.id == source_node.id:
            if in_deg != 0:
                raise GraphCompileError("GRAPH_CYCLE", "Source node cannot have incoming edges.")
            if out_deg != 1:
                raise GraphCompileError("INVALID_BRANCH", "Source node must have exactly one outgoing edge.")
        elif node.id == terminal_node.id:
            if in_deg != 1:
                raise GraphCompileError("INVALID_MERGE", "Review node must have exactly one incoming edge.")
            if out_deg != 0:
                raise GraphCompileError("GRAPH_CYCLE", "Review node cannot have outgoing edges.")
        else:
            if in_deg == 0 or out_deg == 0:
                raise GraphCompileError(
                    "DISCONNECTED_NODE", f"Node '{node.id}' is not connected into the linear path."
                )
            if in_deg > 1:
                raise GraphCompileError(
                    "INVALID_MERGE", f"Merges are not supported (node '{node.id}' has {in_deg} inputs)."
                )
            if out_deg > 1:
                raise GraphCompileError(
                    "INVALID_BRANCH", f"Branches are not supported (node '{node.id}' has {out_deg} outputs)."
                )

    # Walk from source to terminal
    ordered_nodes: list[GraphNode] = []
    visited: set[str] = set()
    curr: str | None = source_node.id
    while curr is not None:
        if curr in visited:
            raise GraphCompileError("GRAPH_CYCLE", f"Cycle detected involving node '{curr}'.")
        visited.add(curr)
        ordered_nodes.append(nodes_by_id[curr])
        if curr == terminal_node.id:
            break
        nxt = outgoing[curr]
        curr = nxt[0] if nxt else None

    if len(visited) != len(g.nodes):
        unreachable = sorted(set(nodes_by_id.keys()) - visited)
        raise GraphCompileError(
            "DISCONNECTED_NODE", f"Unreachable node(s) detected: {', '.join(unreachable)}"
        )

    steps: list[RecipeStep] = []
    seen_step_ids: set[str] = set()
    for node in ordered_nodes:
        if node.type != "transform":
            continue
        raw_step = dict(node.data)
        raw_step.setdefault("id", node.id)
        op = raw_step.get("op")
        if not isinstance(op, str):
            raise GraphCompileError("UNKNOWN_OPERATION", f"Transform node '{node.id}' missing 'op'.")
        try:
            get_operation(op)
        except ValueError as exc:
            raise GraphCompileError("UNKNOWN_OPERATION", str(exc)) from exc
        try:
            step = _STEP_ADAPTER.validate_python(raw_step)
        except Exception as exc:
            raise GraphCompileError("INVALID_STEP", f"Node '{node.id}': {exc}") from exc
        if step.id in seen_step_ids:
            raise GraphCompileError("DUPLICATE_STEP_ID", f"Duplicate step id '{step.id}'")
        seen_step_ids.add(step.id)
        steps.append(step)

    if len(steps) > max_steps:
        raise GraphCompileError("TOO_MANY_STEPS", f"Pipeline exceeds {max_steps} transform steps.")

    recipe = Recipe(schema_version=1, policy_version=policy_version, steps=steps)
    if input_columns is not None:
        validate_recipe(recipe, input_columns)

    layout = {
        "nodes": {
            n.id: {"x": n.position.x, "y": n.position.y}
            for n in g.nodes
            if n.position is not None
        }
    }
    return recipe, layout
