"use client";

import { useMemo, useState, useEffect, useCallback } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  type Node,
  type Edge,
  type NodeChange,
  applyNodeChanges,
  MarkerType,
  Position,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import type { RecipeStep } from "@/lib/api/types";

interface DataFlowEditorProps {
  columns: string[];
  steps: RecipeStep[];
  onChangeSteps: (next: RecipeStep[]) => void;
  onLayoutChange?: (layout: { nodes: Record<string, { x: number; y: number }> }) => void;
  initialLayout?: { nodes?: Record<string, { x: number; y: number }> } | null;
}

function stepLabel(step: RecipeStep): string {
  if (step.op === "trim") return `Trim: ${step.column}`;
  if (step.op === "map_exact") {
    const pairs = Object.entries(step.mapping)
      .slice(0, 2)
      .map(([k, v]) => `${k} → ${v}`)
      .join(", ");
    return `Map: ${step.column} (${pairs}${Object.keys(step.mapping).length > 2 ? "…" : ""})`;
  }
  return "Dedupe exact (keep first)";
}

export function buildPipelineGraphPayload(
  steps: RecipeStep[],
  positions: Record<string, { x: number; y: number }>
) {
  const nodes = [
    { id: "src", type: "source", position: positions["src"] || { x: 20, y: 90 } },
    { id: "scan", type: "initial_scan", position: positions["scan"] || { x: 200, y: 90 } },
    ...steps.map((s, i) => ({
      id: s.id,
      type: "transform",
      data: s,
      position: positions[s.id] || { x: 380 + i * 210, y: 90 },
    })),
    {
      id: "val",
      type: "final_validation",
      position: positions["val"] || { x: 380 + steps.length * 210, y: 90 },
    },
    {
      id: "rev",
      type: "review",
      position: positions["rev"] || { x: 580 + steps.length * 210, y: 90 },
    },
  ];
  const edges = [];
  for (let i = 0; i < nodes.length - 1; i++) {
    edges.push({
      id: `e-${nodes[i].id}-${nodes[i + 1].id}`,
      source: nodes[i].id,
      target: nodes[i + 1].id,
    });
  }
  return { nodes, edges };
}

export function DataFlowEditor({
  columns,
  steps,
  onChangeSteps,
  onLayoutChange,
  initialLayout,
}: DataFlowEditorProps) {
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>(
    initialLayout?.nodes || {}
  );
  const [newOp, setNewOp] = useState<"trim" | "map_exact" | "dedupe_exact">("trim");
  const [newCol, setNewCol] = useState<string>(columns[0] || "status");
  const [mapFrom, setMapFrom] = useState("pendng");
  const [mapTo, setMapTo] = useState("pending");

  useEffect(() => {
    if (columns.length > 0 && !columns.includes(newCol)) {
      setNewCol(columns[0]);
    }
  }, [columns, newCol]);

  const computedNodes: Node[] = useMemo(() => {
    const baseStyle = {
      borderRadius: 10,
      fontSize: 12,
      padding: "8px 12px",
      width: 170,
      textAlign: "center" as const,
      border: "1px solid #cbd5e1",
      background: "#ffffff",
      color: "#0f172a",
    };
    const boundaryStyle = {
      ...baseStyle,
      width: 145,
      background: "#f1f5f9",
      border: "1px dashed #94a3b8",
      color: "#334155",
      fontWeight: 600,
    };
    return [
      {
        id: "src",
        data: { label: "Source version" },
        position: positions["src"] || { x: 20, y: 90 },
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
        style: boundaryStyle,
      },
      {
        id: "scan",
        data: { label: "Initial scan" },
        position: positions["scan"] || { x: 200, y: 90 },
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
        style: boundaryStyle,
      },
      ...steps.map((s, i) => ({
        id: s.id,
        data: {
          label: (
            <div>
              <div className="text-[10px] font-mono uppercase tracking-wider text-accent-700">
                {s.id} · {s.op}
              </div>
              <div className="mt-0.5 font-medium text-slate-900">{stepLabel(s)}</div>
            </div>
          ),
        },
        position: positions[s.id] || { x: 380 + i * 210, y: 82 },
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
        style: {
          ...baseStyle,
          border: "1.5px solid #0d9488",
          background: "#f0fdfa",
        },
      })),
      {
        id: "val",
        data: { label: "Final validation" },
        position: positions["val"] || { x: 380 + steps.length * 210, y: 90 },
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
        style: boundaryStyle,
      },
      {
        id: "rev",
        data: { label: "Human review" },
        position: positions["rev"] || { x: 560 + steps.length * 210, y: 90 },
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
        style: {
          ...boundaryStyle,
          background: "#ecfdf5",
          border: "1px dashed #10b981",
          color: "#065f46",
        },
      },
    ];
  }, [steps, positions]);

  const edges: Edge[] = useMemo(() => {
    const out: Edge[] = [];
    for (let i = 0; i < computedNodes.length - 1; i++) {
      out.push({
        id: `e-${computedNodes[i].id}-${computedNodes[i + 1].id}`,
        source: computedNodes[i].id,
        target: computedNodes[i + 1].id,
        markerEnd: { type: MarkerType.ArrowClosed, color: "#64748b" },
        style: { stroke: "#64748b", strokeWidth: 1.5 },
      });
    }
    return out;
  }, [computedNodes]);

  const [rfNodes, setRfNodes] = useState<Node[]>(computedNodes);
  useEffect(() => {
    setRfNodes(computedNodes);
  }, [computedNodes]);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      setRfNodes((nds) => {
        const updated = applyNodeChanges(changes, nds);
        const nextPos: Record<string, { x: number; y: number }> = { ...positions };
        let moved = false;
        for (const ch of changes) {
          if (ch.type === "position" && ch.position && ch.id) {
            nextPos[ch.id] = { x: Math.round(ch.position.x), y: Math.round(ch.position.y) };
            moved = true;
          }
        }
        if (moved) {
          setPositions(nextPos);
          onLayoutChange?.({ nodes: nextPos });
        }
        return updated;
      });
    },
    [positions, onLayoutChange]
  );

  function addStep() {
    const nextNum =
      steps.reduce((max, s) => {
        const m = /^s(\d+)$/.exec(s.id);
        return m ? Math.max(max, Number(m[1])) : max;
      }, 0) + 1;
    const id = `s${nextNum}`;
    if (newOp === "trim") {
      onChangeSteps([...steps, { id, op: "trim", column: newCol }]);
    } else if (newOp === "map_exact") {
      if (!mapFrom) return;
      onChangeSteps([...steps, { id, op: "map_exact", column: newCol, mapping: { [mapFrom]: mapTo } }]);
    } else {
      onChangeSteps([...steps, { id, op: "dedupe_exact", keep: "first" }]);
    }
  }

  function moveStep(idx: number, dir: -1 | 1) {
    const target = idx + dir;
    if (target < 0 || target >= steps.length) return;
    const copy = [...steps];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    onChangeSteps(copy);
  }

  function removeStep(idx: number) {
    onChangeSteps(steps.filter((_, i) => i !== idx));
  }

  return (
    <div className="space-y-4">
      <div className="h-64 w-full overflow-hidden rounded-xl border border-slate-200 bg-white">
        <ReactFlow
          nodes={rfNodes}
          edges={edges}
          onNodesChange={onNodesChange}
          fitView
          fitViewOptions={{ padding: 0.2 }}
          nodesConnectable={false}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={18} size={1} color="#e2e8f0" />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
      <p className="text-xs text-slate-500">
        Dragging nodes only updates visual coordinates. The server compiles a single linear path from{" "}
        <strong>Source</strong> to <strong>Human review</strong>; moving a node never changes the
        canonical recipe digest.
      </p>

      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
        <h3 className="text-sm font-semibold text-slate-900">
          Accessible ordered step list (synced with canvas)
        </h3>

        <div className="flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <label className="text-xs">
            <span className="block font-medium text-slate-700 mb-1">Operation</span>
            <select
              value={newOp}
              onChange={(e) => setNewOp(e.target.value as "trim" | "map_exact" | "dedupe_exact")}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
            >
              <option value="trim">Trim whitespace</option>
              <option value="map_exact">Map exact value</option>
              <option value="dedupe_exact">Remove exact duplicates</option>
            </select>
          </label>
          {newOp !== "dedupe_exact" && (
            <label className="text-xs">
              <span className="block font-medium text-slate-700 mb-1">Column</span>
              <select
                value={newCol}
                onChange={(e) => setNewCol(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
              >
                {columns.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          )}
          {newOp === "map_exact" && (
            <>
              <label className="text-xs">
                <span className="block font-medium text-slate-700 mb-1">Exact value</span>
                <input
                  type="text"
                  value={mapFrom}
                  onChange={(e) => setMapFrom(e.target.value)}
                  className="w-32 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono"
                />
              </label>
              <label className="text-xs">
                <span className="block font-medium text-slate-700 mb-1">Replace with</span>
                <input
                  type="text"
                  value={mapTo}
                  onChange={(e) => setMapTo(e.target.value)}
                  className="w-32 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono"
                />
              </label>
            </>
          )}
          <button
            type="button"
            onClick={addStep}
            className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-700"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add step
          </button>
        </div>

        {steps.length === 0 ? (
          <p className="text-xs text-slate-500">
            No transform steps yet. Add a step above or accept a suggestion from the Issues tab.
          </p>
        ) : (
          <ol className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {steps.map((s, idx) => (
              <li key={s.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                <div className="flex items-center gap-3">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 font-mono text-xs font-semibold text-slate-700 tabular-nums">
                    {idx + 1}
                  </span>
                  <div>
                    <span className="font-mono text-xs text-accent-700 mr-2">{s.id}</span>
                    <span className="font-medium text-slate-900">{stepLabel(s)}</span>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => moveStep(idx, -1)}
                    disabled={idx === 0}
                    aria-label={`Move ${s.id} up`}
                    className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                  >
                    <ArrowUp className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveStep(idx, 1)}
                    disabled={idx === steps.length - 1}
                    aria-label={`Move ${s.id} down`}
                    className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                  >
                    <ArrowDown className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeStep(idx)}
                    aria-label={`Remove ${s.id}`}
                    className="rounded p-1 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
