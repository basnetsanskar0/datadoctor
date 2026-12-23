"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  GitBranch,
  History,
  Loader2,
  Play,
  RotateCcw,
  Save,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Upload,
  Workflow,
} from "lucide-react";
import { api, ApiError, waitForRun } from "@/lib/api/client";
import type {
  PolicyRule,
  PreviewDetail,
  RecipeStep,
  SchemaDiff,
  SuggestedStep,
} from "@/lib/api/types";
import { formatCellVisible, formatDateTime, formatScore } from "@/lib/formatting/format";
import { StatusBadge } from "@/components/status-badge";
import { Panel, Skeleton } from "@/components/ui/primitives";
import {
  CompletenessHeatmap,
  DimensionChart,
  DistributionChart,
  IssueBreakdownChart,
} from "@/components/quality/score-chart";
import { FindingCard } from "@/components/quality/finding-card";
import { ReviewDiffTable } from "@/components/review/review-table";
import {
  DataFlowEditor,
  buildPipelineGraphPayload,
} from "@/components/pipeline/dataflow-editor";
import { useToast } from "@/components/toast-provider";

type TabId = "overview" | "import" | "issues" | "review" | "dataflow" | "versions" | "runs";

const TABS: { id: TabId; label: string; icon: typeof Activity }[] = [
  { id: "overview", label: "Diagnostics", icon: CheckCircle2 },
  { id: "import", label: "Data & rules", icon: SlidersHorizontal },
  { id: "issues", label: "Issues", icon: AlertTriangle },
  { id: "review", label: "Review", icon: FileSpreadsheet },
  { id: "dataflow", label: "DataFlow", icon: Workflow },
  { id: "versions", label: "Versions & export", icon: History },
  { id: "runs", label: "Runs", icon: Activity },
];

type RuleDraft = {
  required: boolean;
  key: boolean;
  ruleKind: "none" | "iso_date" | "nonnegative_money" | "one_of";
  oneOfText: string;
};

function DatasetWorkspaceInner() {
  const searchParams = useSearchParams();
  const id = searchParams.get("id") || "";
  const router = useRouter();
  const qc = useQueryClient();
  const { notify } = useToast();
  const [sheet, setSheet] = useState(1);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const initialTab = (searchParams.get("tab") as TabId) || "overview";
  const [tab, setTab] = useState<TabId>(
    TABS.some((t) => t.id === initialTab) ? initialTab : "overview"
  );
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [rowsCursor, setRowsCursor] = useState(0);

  // Policy draft
  const [policyDraft, setPolicyDraft] = useState<Record<string, RuleDraft>>({});
  const [policyInitializedFor, setPolicyInitializedFor] = useState<string | null>(null);

  // Issue filters
  const [sevFilter, setSevFilter] = useState("");
  const [colFilter, setColFilter] = useState("");

  // Recipe / DataFlow draft
  const [pipelineName, setPipelineName] = useState("Cleaning steps");
  const [steps, setSteps] = useState<RecipeStep[]>([]);
  const [layout, setLayout] = useState<{ nodes: Record<string, { x: number; y: number }> }>({
    nodes: {},
  });
  const [activePreviewId, setActivePreviewId] = useState<string | null>(null);
  const [previewStale, setPreviewStale] = useState(false);
  const [driftBlock, setDriftBlock] = useState<SchemaDiff | null>(null);

  // Replay & compare selectors
  const [replayVersionId, setReplayVersionId] = useState<string>("");
  const [replayRevisionId, setReplayRevisionId] = useState<string>("");
  const [compareLeft, setCompareLeft] = useState<string>("");
  const [compareRight, setCompareRight] = useState<string>("");

  // Feedback
  const [busy, setBusy] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerInfo, setBannerInfo] = useState<string | null>(null);

  const { data: session } = useQuery({ queryKey: ["session"], queryFn: api.getSession });
  const { data: dataset, isLoading } = useQuery({
    queryKey: ["dataset", id],
    queryFn: () => api.getDataset(id),
    enabled: Boolean(id),
  });

  const activeVersion = useMemo(() => {
    if (!dataset || dataset.versions.length === 0) return null;
    if (selectedVersionId) {
      return dataset.versions.find((v) => v.id === selectedVersionId) || dataset.versions[0];
    }
    return (
      dataset.versions.find((v) => v.id === dataset.current_version_id) || dataset.versions[0]
    );
  }, [dataset, selectedVersionId]);

  const latestPolicy = dataset?.policies[0] || null;
  const allRevisions = useMemo(() => {
    if (!dataset) return [];
    return dataset.pipelines.flatMap((p) =>
      p.revisions.map((r) => ({ ...r, pipeline_name: p.name }))
    );
  }, [dataset]);

  useEffect(() => {
    if (dataset && dataset.versions.length > 0 && !replayVersionId) {
      setReplayVersionId(dataset.current_version_id || dataset.versions[0].id);
    }
    if (dataset && dataset.versions.length >= 2 && !compareLeft && !compareRight) {
      setCompareLeft(dataset.versions[dataset.versions.length - 1].id);
      setCompareRight(dataset.versions[0].id);
    }
    if (allRevisions.length > 0 && !replayRevisionId) {
      setReplayRevisionId(allRevisions[0].id);
    }
  }, [dataset, allRevisions, replayVersionId, replayRevisionId, compareLeft, compareRight]);

  const { data: profile } = useQuery({
    queryKey: ["profile", activeVersion?.id],
    queryFn: () => api.getVersionProfile(activeVersion!.id),
    enabled: Boolean(activeVersion?.id),
  });

  const { data: rowsPage } = useQuery({
    queryKey: ["rows", activeVersion?.id, rowsCursor],
    queryFn: () => api.getVersionRows(activeVersion!.id, rowsCursor, 20),
    enabled: Boolean(activeVersion?.id) && tab === "import",
  });

  const { data: versionScans } = useQuery({
    queryKey: ["version-scans", activeVersion?.id],
    queryFn: () => api.listVersionScans(activeVersion!.id),
    enabled: Boolean(activeVersion?.id),
  });

  const latestScanId = versionScans?.scans[0]?.id || null;
  const { data: scanDetail, refetch: refetchScan } = useQuery({
    queryKey: ["scan", latestScanId, sevFilter, colFilter],
    queryFn: () =>
      api.getScan(latestScanId!, {
        severity: sevFilter || undefined,
        column: colFilter || undefined,
      }),
    enabled: Boolean(latestScanId),
  });

  const { data: previewDetail, refetch: refetchPreview } = useQuery<PreviewDetail>({
    queryKey: ["preview", activePreviewId],
    queryFn: () => api.getPreview(activePreviewId!, 0, 100),
    enabled: Boolean(activePreviewId),
  });

  const { data: compareData } = useQuery({
    queryKey: ["compare", id, compareLeft, compareRight],
    queryFn: () => api.compareVersions(id, compareLeft, compareRight),
    enabled:
      tab === "versions" && Boolean(compareLeft) && Boolean(compareRight) && compareLeft !== compareRight,
  });

  useEffect(() => {
    if (!activeVersion || !profile) return;
    const key = `${activeVersion.id}:${latestPolicy?.id || "none"}`;
    if (policyInitializedFor === key) return;
    const draft: Record<string, RuleDraft> = {};
    for (const cp of profile.columns) {
      const existingRule = latestPolicy?.rules.rules.find((r) => r.field === cp.name);
      if (latestPolicy && latestPolicy.rules.columns.includes(cp.name)) {
        draft[cp.name] = {
          required: latestPolicy.rules.required.includes(cp.name),
          key: latestPolicy.rules.key.includes(cp.name),
          ruleKind: existingRule ? existingRule.kind : "none",
          oneOfText:
            existingRule && existingRule.kind === "one_of" ? existingRule.values.join(", ") : "",
        };
      } else {
        draft[cp.name] = {
          required: true,
          key: profile.suggested_key.includes(cp.name),
          ruleKind:
            cp.candidate_type === "iso_date"
              ? "iso_date"
              : cp.candidate_type === "nonnegative_money"
              ? "nonnegative_money"
              : "none",
          oneOfText: "",
        };
      }
    }
    setPolicyDraft(draft);
    setPolicyInitializedFor(key);
  }, [activeVersion, profile, latestPolicy, policyInitializedFor]);

  function switchTab(next: TabId) {
    setTab(next);
    router.replace(`/dataset?id=${id}&tab=${next}`, { scroll: false });
  }

  function updateSteps(next: RecipeStep[]) {
    setSteps(next);
    if (activePreviewId) setPreviewStale(true);
    setDriftBlock(null);
  }

  async function refreshAll() {
    await qc.invalidateQueries({ queryKey: ["dataset", id] });
    await qc.invalidateQueries({ queryKey: ["datasets"] });
    if (activeVersion) {
      await qc.invalidateQueries({ queryKey: ["version-scans", activeVersion.id] });
    }
    if (latestScanId) {
      await qc.invalidateQueries({ queryKey: ["scan", latestScanId] });
    }
  }

  async function handleLoadBundledPolicy() {
    try {
      const pol = await api.getSamplePolicy();
      const draft: Record<string, RuleDraft> = {};
      for (const col of pol.columns) {
        const rule = pol.rules.find((r) => r.field === col);
        draft[col] = {
          required: pol.required.includes(col),
          key: pol.key.includes(col),
          ruleKind: rule ? rule.kind : "none",
          oneOfText: rule && rule.kind === "one_of" ? rule.values.join(", ") : "",
        };
      }
      setPolicyDraft(draft);
      setBannerInfo("Loaded bundled orders.csv policy. Review and click Confirm & scan.");
      notify("info", "Loaded bundled orders policy", "Review rules then click Confirm & scan.");
    } catch (e) {
      setBannerError(e instanceof Error ? e.message : "Could not load sample policy");
    }
  }

  async function handleConfirmPolicyAndScan() {
    if (!activeVersion) return;
    setBannerError(null);
    setBannerInfo(null);
    setDriftBlock(null);
    setBusy("Saving policy revision and evaluating rules...");
    try {
      const columns = activeVersion.schema.columns;
      const required = columns.filter((c) => policyDraft[c]?.required);
      const key = columns.filter((c) => policyDraft[c]?.key);
      const rules: PolicyRule[] = [];
      for (const col of columns) {
        const d = policyDraft[col];
        if (!d || d.ruleKind === "none") continue;
        if (d.ruleKind === "one_of") {
          const vals = d.oneOfText
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean);
          if (vals.length === 0) {
            throw new Error(`Provide at least one allowed value for '${col}' (comma-separated).`);
          }
          rules.push({ field: col, kind: "one_of", values: Array.from(new Set(vals)) });
        } else {
          rules.push({ field: col, kind: d.ruleKind });
        }
      }
      const pol = await api.createPolicy(id, { columns, required, key, rules });
      const { run_id } = await api.createScan(activeVersion.id, pol.id);
      const run = await waitForRun(run_id);
      if (run.state === "blocked") {
        setDriftBlock(run.error_detail as unknown as SchemaDiff);
        setBannerError(run.error_message || "Scan blocked by schema drift.");
      } else if (run.state !== "succeeded") {
        setBannerError(run.error_message || `Scan failed (${run.error_code}).`);
      } else {
        setBannerInfo(`Policy r${pol.revision} confirmed and scan finished.`);
        notify("success", `Policy r${pol.revision} scanned`, "Diagnostic report updated.");
        await refreshAll();
        switchTab("overview");
      }
    } catch (e) {
      setBannerError(e instanceof ApiError ? `${e.code}: ${e.message}` : (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function handleAddSuggestion(s: SuggestedStep) {
    const nextNum =
      steps.reduce((max, st) => {
        const m = /^s(\d+)$/.exec(st.id);
        return m ? Math.max(max, Number(m[1])) : max;
      }, 0) + 1;
    const step = { ...s.step, id: `s${nextNum}` } as RecipeStep;
    const exists = steps.some((st) => {
      if (st.op !== step.op) return false;
      if (st.op === "dedupe_exact") return true;
      if (st.op === "trim" && step.op === "trim") return st.column === step.column;
      if (st.op === "map_exact" && step.op === "map_exact") {
        return st.column === step.column && JSON.stringify(st.mapping) === JSON.stringify(step.mapping);
      }
      return false;
    });
    if (exists) {
      notify("info", "Step already in recipe", s.label);
      return;
    }
    updateSteps([...steps, step]);
    setBannerInfo(`Added "${s.label}" to your recipe (${steps.length + 1} steps).`);
    notify("success", "Added step to fix recipe", s.label);
  }

  async function savePipelineRevision(useGraph: boolean): Promise<string> {
    if (!latestPolicy) {
      throw new Error("Confirm a rule policy in Data & rules before saving a pipeline.");
    }
    let pipelineId = dataset?.pipelines.find((p) => p.name === pipelineName.trim())?.id;
    if (!pipelineId) {
      const created = await api.createPipeline(id, pipelineName.trim() || "Cleaning steps");
      pipelineId = created.id;
    }
    const payload = useGraph
      ? {
          policy_revision_id: latestPolicy.id,
          input_contract: { columns: latestPolicy.rules.columns },
          graph: buildPipelineGraphPayload(steps, layout.nodes),
        }
      : {
          policy_revision_id: latestPolicy.id,
          input_contract: { columns: latestPolicy.rules.columns },
          recipe: { schema_version: 1 as const, policy_version: 1, steps },
          layout,
        };
    const rev = await api.createPipelineRevision(pipelineId, payload);
    setReplayRevisionId(rev.id);
    await qc.invalidateQueries({ queryKey: ["dataset", id] });
    return rev.id;
  }

  async function handleGeneratePreview(targetVersionId?: string, revisionId?: string, useGraph = false) {
    const vId = targetVersionId || activeVersion?.id;
    if (!vId) return;
    setBannerError(null);
    setBannerInfo(null);
    setDriftBlock(null);
    setBusy("Saving revision and computing full preview snapshot...");
    try {
      const revId = revisionId || (await savePipelineRevision(useGraph));
      const { run_id } = await api.createPreview(vId, revId);
      const run = await waitForRun(run_id);
      await qc.invalidateQueries({ queryKey: ["dataset", id] });
      if (run.state === "blocked") {
        setDriftBlock(run.error_detail as unknown as SchemaDiff);
        setActivePreviewId(null);
        setBannerError(run.error_message || "Preview blocked by schema drift. No output published.");
        notify("warning", "Blocked by SCHEMA_DRIFT", "Review column diff before updating recipe.");
        switchTab("review");
      } else if (run.state !== "succeeded" || !run.result_preview_id) {
        setBannerError(run.error_message || `Preview failed (${run.error_code}).`);
      } else {
        setActivePreviewId(run.result_preview_id);
        setPreviewStale(false);
        setBannerInfo("Preview ready. Inspect every change before approving.");
        notify("success", "Preview ready", "Inspect before/after diff prior to publishing.");
        switchTab("review");
      }
    } catch (e) {
      setBannerError(e instanceof ApiError ? `${e.code}: ${e.message}` : (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveDataFlowOnly() {
    setBannerError(null);
    setBannerInfo(null);
    setBusy("Validating graph on server and saving immutable revision...");
    try {
      const revId = await savePipelineRevision(true);
      setBannerInfo(`Saved immutable pipeline revision (${revId.slice(0, 8)}).`);
      notify("success", "Pipeline revision saved", `Immutable revision ${revId.slice(0, 8)}`);
    } catch (e) {
      setBannerError(e instanceof ApiError ? `${e.code}: ${e.message}` : (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function handleApprovePreview() {
    if (!previewDetail || !dataset?.current_version_id) return;
    setBannerError(null);
    setBannerInfo(null);
    setBusy("Approving digest and publishing immutable child version...");
    try {
      const idemKey = `approve-${previewDetail.id}-${previewDetail.digest.slice(0, 12)}`;
      const res = await api.applyPreview(
        previewDetail.id,
        previewDetail.digest,
        dataset.current_version_id,
        idemKey
      );
      if (res.run_id) {
        const run = await waitForRun(res.run_id);
        if (run.state !== "succeeded") {
          setBannerError(run.error_message || `Publish failed (${run.error_code}).`);
          await refetchPreview();
          return;
        }
        if (run.result_version_id) {
          setSelectedVersionId(run.result_version_id);
        }
      }
      await refetchPreview();
      await refreshAll();
      setBannerInfo("Approved and published a new immutable version.");
      notify("success", "Version published", "Cleaned snapshot is now the dataset head.");
    } catch (e) {
      setBannerError(e instanceof ApiError ? `${e.code}: ${e.message}` : (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function handleIngestNextSample(sample: "orders_feb" | "orders_drift") {
    setBannerError(null);
    setBannerInfo(null);
    setDriftBlock(null);
    setBusy(`Ingesting bundled ${sample}.csv as a new version...`);
    try {
      const { run_id } = await api.ingestSample(id, sample);
      const run = await waitForRun(run_id);
      if (run.state !== "succeeded" || !run.result_version_id) {
        throw new Error(run.error_message || "Sample ingest failed");
      }
      setSelectedVersionId(run.result_version_id);
      setReplayVersionId(run.result_version_id);
      await qc.invalidateQueries({ queryKey: ["dataset", id] });
      setBannerInfo(
        `Ingested ${sample}.csv as a new version. Replay your saved recipe from the DataFlow tab.`
      );
      notify("success", `Ingested ${sample}.csv`, "Ready to replay in DataFlow.");
    } catch (e) {
      setBannerError(e instanceof Error ? e.message : "Ingest failed");
    } finally {
      setBusy(null);
    }
  }

  async function handleUploadNextFile(file: File) {
    setBannerError(null);
    setBannerInfo(null);
    setBusy(`Uploading ${file.name} as a new immutable version...`);
    try {
      const { run_id } = await api.uploadCsv(id, file, /\.xlsx$/i.test(file.name) ? sheet : 1);
      const run = await waitForRun(run_id);
      if (run.state !== "succeeded" || !run.result_version_id) {
        throw new Error(run.error_message || `Ingest failed (${run.error_code})`);
      }
      setSelectedVersionId(run.result_version_id);
      setReplayVersionId(run.result_version_id);
      await qc.invalidateQueries({ queryKey: ["dataset", id] });
      await qc.invalidateQueries({ queryKey: ["datasets"] });
      setBannerInfo(`Uploaded ${file.name} as a new version.`);
      notify("success", `Uploaded ${file.name}`, "New immutable version created.");
    } catch (e) {
      setBannerError(e instanceof ApiError ? `${e.code}: ${e.message}` : (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function handleExport(
    versionId: string,
    format: "csv" | "xlsx" | "parquet" | "report_json",
    mode: "standard" | "spreadsheet_safe" = "standard"
  ) {
    setBannerError(null);
    setBusy(`Generating ${format} export...`);
    try {
      const { export_id, run_id } = await api.createExport(versionId, format, mode);
      const run = await waitForRun(run_id);
      if (run.state !== "succeeded") {
        throw new Error(run.error_message || "Export failed");
      }
      notify("success", `Export ready (${format})`, "Download started.");
      window.location.href = `/api/v1/exports/${export_id}/download`;
    } catch (e) {
      setBannerError(e instanceof Error ? e.message : "Export failed");
    } finally {
      setBusy(null);
    }
  }

  async function handleRestore(sourceVersionId: string) {
    if (!dataset?.current_version_id) return;
    setBannerError(null);
    setBusy("Creating restored head version (history preserved)...");
    try {
      const v = await api.restoreVersion(id, sourceVersionId, dataset.current_version_id);
      setSelectedVersionId(v.id);
      await refreshAll();
      setBannerInfo(`Restored as new head v${v.sequence}. Previous versions remain intact.`);
      notify("success", `Restored as v${v.sequence}`, "Full lineage preserved.");
    } catch (e) {
      setBannerError(e instanceof ApiError ? `${e.code}: ${e.message}` : (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-10 w-full" />
        <div className="grid gap-4 lg:grid-cols-12">
          <Skeleton className="lg:col-span-4 h-48" />
          <Skeleton className="lg:col-span-8 h-48" />
        </div>
      </div>
    );
  }
  if (!dataset) {
    return (
      <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-rose-300">
        Dataset not found.
      </div>
    );
  }

  const columns = activeVersion?.schema.columns || [];

  return (
    <div className="space-y-5">
      {/* Contextual Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <h1 className="truncate text-xl font-semibold tracking-[-0.025em] text-ink-primary">
            {dataset.name}
          </h1>
          {activeVersion && (
            <select
              aria-label="Select dataset version"
              value={activeVersion.id}
              onChange={(e) => {
                setSelectedVersionId(e.target.value);
                setRowsCursor(0);
              }}
              className="rounded-md border border-line-strong bg-surface px-2.5 py-1 font-mono text-xs text-ink-primary tabular-nums focus:border-brand focus:outline-none"
            >
              {dataset.versions.map((v) => (
                <option key={v.id} value={v.id}>
                  v{v.sequence} · {v.kind} · {v.row_count} rows{v.is_current ? " (head)" : ""}
                </option>
              ))}
            </select>
          )}
          {scanDetail && (
            <StatusBadge
              status={scanDetail.needs_review ? "needs_review" : "clean"}
              label={
                scanDetail.needs_review
                  ? `${scanDetail.issue_count} open issue${scanDetail.issue_count === 1 ? "" : "s"}`
                  : "Healthy"
              }
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {dataset.name === "Monthly orders (sample)" && <>
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => handleIngestNextSample("orders_feb")}
            className="rounded-md border border-line-strong bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-elevated hover:text-ink-primary disabled:opacity-50"
          >
            + Feb sample
          </button>
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => handleIngestNextSample("orders_drift")}
            className="rounded-md border border-line-strong bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-elevated hover:text-ink-primary disabled:opacity-50"
          >
            + March (drift)
          </button>
          </>}
          {session?.uploads_enabled !== false && (
            <>
              <label className="text-xs text-ink-secondary">Excel sheet
                <input type="number" aria-label="Excel worksheet number" min={1} max={2000}
                  className="ml-2 w-16 rounded-md border bg-surface p-1.5" value={sheet}
                  onChange={e => setSheet(Math.max(1, Math.min(2000, Math.trunc(Number(e.target.value)))))} />
              </label>
              <input
                ref={uploadInputRef}
                type="file"
                accept=".csv,.xlsx,text/csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleUploadNextFile(f);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => uploadInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-md bg-elevated border border-line-strong px-3 py-1.5 text-xs font-medium text-ink-primary transition-colors hover:border-brand/50 disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                Upload next file
              </button>
            </>
          )}
        </div>
      </div>

      {/* Minimal line-based tabs */}
      <div className="border-b border-line">
        <nav className="-mb-px flex flex-wrap gap-0.5" aria-label="Dataset sections">
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            const badge =
              t.id === "issues" && scanDetail && scanDetail.issue_count > 0
                ? scanDetail.issue_count
                : t.id === "review" && steps.length > 0
                ? steps.length
                : null;
            return (
              <button
                key={t.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => switchTab(t.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-2.5 text-xs font-medium transition-colors ${
                  active
                    ? "border-brand text-ink-primary"
                    : "border-transparent text-ink-secondary hover:border-line-strong hover:text-ink-primary"
                }`}
              >
                <Icon
                  className={`h-3.5 w-3.5 ${active ? "text-brand" : "text-ink-muted"}`}
                  aria-hidden="true"
                />
                {t.label}
                {badge !== null && (
                  <span
                    className={`ml-0.5 rounded-full px-1.5 py-0.2 font-mono text-[10px] tabular-nums ${
                      active
                        ? "bg-brand-muted text-brand"
                        : "bg-elevated text-ink-secondary"
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Inline status banners */}
      {busy && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-2.5 text-xs text-sky-300"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          {busy}
        </div>
      )}
      {bannerError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300"
        >
          {bannerError}
        </div>
      )}
      {bannerInfo && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          {bannerInfo}
        </div>
      )}

      {!activeVersion ? (
        <Panel className="p-8 text-center text-xs text-ink-muted">
          No valid version has been ingested for this dataset yet. Check the Runs tab for ingest
          errors, or upload a CSV or XLSX file above.
        </Panel>
      ) : (
        <>
          {/* DIAGNOSTICS (OVERVIEW) */}
          {tab === "overview" && (
            <div className="space-y-5">
              {!scanDetail ? (
                <Panel className="border-amber-500/30 bg-amber-500/5 p-5 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-sm font-semibold text-amber-300">
                      Confirm rules before scoring
                    </h2>
                    <p className="text-xs text-ink-secondary mt-1">
                      DataDoctor only evaluates rules you explicitly accept. Inspect the parsed
                      records and confirm your policy first.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => switchTab("import")}
                    className="rounded-md bg-brand px-3.5 py-2 text-xs font-semibold text-brand-ink hover:bg-brand-strong"
                  >
                    Open Data &amp; rules
                  </button>
                </Panel>
              ) : (
                <>
                  {/* Asymmetrical Health Header */}
                  <div className="grid gap-4 lg:grid-cols-12">
                    <Panel className="lg:col-span-4 p-5 flex flex-col justify-between bg-tech-grid">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">
                            Dataset Health Score
                          </div>
                          <div className="mt-1.5 flex items-baseline gap-2">
                            <span className="text-5xl font-semibold tracking-[-0.04em] tabular-nums text-ink-primary">
                              {formatScore(scanDetail.score)}
                            </span>
                            <span className="font-mono text-xs text-ink-muted">/ 100</span>
                          </div>
                        </div>
                        <StatusBadge status={scanDetail.needs_review ? "needs_review" : "clean"} />
                      </div>
                      <div className="mt-5 space-y-2 border-t border-line pt-3.5 text-xs">
                        <div className="flex items-center justify-between font-mono text-[11px] text-ink-secondary tabular-nums">
                          <span>{scanDetail.rows_count} records</span>
                          <span>{scanDetail.issue_count} open issues</span>
                          <span>
                            {scanDetail.score_summary.coverage_assessed}/
                            {scanDetail.score_summary.coverage_total} dims
                          </span>
                        </div>
                        <p className="text-[11px] text-ink-muted leading-relaxed">
                          Unweighted mean of assessed rule dimensions. Never infer factual accuracy
                          from a high score.
                        </p>
                      </div>
                    </Panel>

                    <Panel className="lg:col-span-8 p-5">
                      <div className="flex items-center justify-between mb-1">
                        <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                          Dimension breakdown
                        </h2>
                        <span className="font-mono text-[11px] text-ink-muted">
                          Policy rev · Engine v{scanDetail.engine_version}
                        </span>
                      </div>
                      <DimensionChart summary={scanDetail.score_summary} />
                      <div className="mt-2 grid gap-2.5 sm:grid-cols-3 text-xs">
                        {["completeness", "validity", "uniqueness"].map((k) => {
                          const d = scanDetail.score_summary.dimensions[k];
                          if (!d) return null;
                          return (
                            <div
                              key={k}
                              className="rounded-lg border border-line bg-canvas/50 p-2.5"
                            >
                              <div className="flex items-center justify-between font-medium text-ink-primary capitalize">
                                <span>{d.name}</span>
                                <span className="font-mono text-[11px] text-brand tabular-nums">
                                  {d.status === "assessed" ? `${d.passed}/${d.eligible}` : "N/A"}
                                </span>
                              </div>
                              <p className="mt-1 text-[11px] text-ink-muted">{d.definition}</p>
                            </div>
                          );
                        })}
                      </div>
                    </Panel>
                  </div>

                  {/* Action callout + Issue Severity Breakdown */}
                  <div className="grid gap-4 lg:grid-cols-12">
                    <Panel className="lg:col-span-7 p-5 space-y-2">
                      <div className="flex items-center justify-between">
                        <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                          Issue severity &amp; rule breakdown
                        </h2>
                        <button
                          type="button"
                          onClick={() => switchTab("issues")}
                          className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline"
                        >
                          Explore all findings
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      </div>
                      <IssueBreakdownChart findings={scanDetail.findings} />
                    </Panel>

                    <Panel className="lg:col-span-5 p-5 flex flex-col justify-between">
                      <div className="space-y-2">
                        <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                          Diagnostic summary
                        </h2>
                        {scanDetail.needs_review ? (
                          <p className="text-xs text-ink-secondary leading-relaxed">
                            <strong className="text-amber-300">
                              {scanDetail.issue_count} record issue(s)
                            </strong>{" "}
                            across {scanDetail.findings.length} rule group(s) require human review.
                            Inspect exact failing values and add safe deterministic fixes to a
                            previewable recipe.
                          </p>
                        ) : (
                          <p className="text-xs text-emerald-300 leading-relaxed">
                            All assessed policy checks passed with zero open findings. You can
                            export this snapshot or save the recipe in DataFlow.
                          </p>
                        )}
                      </div>
                      <div className="mt-4 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => switchTab("issues")}
                          className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-1.5 text-xs font-semibold text-brand-ink hover:bg-brand-strong"
                        >
                          Inspect issues
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => switchTab("versions")}
                          className="inline-flex items-center gap-1.5 rounded-md border border-line-strong bg-elevated px-3 py-1.5 text-xs font-medium text-ink-primary hover:border-brand/50"
                        >
                          <Download className="h-3.5 w-3.5 text-ink-secondary" />
                          Export snapshot
                        </button>
                      </div>
                    </Panel>
                  </div>
                </>
              )}

              {/* Data Visualizations: Completeness Heatmap + Distribution Explorer */}
              {profile && (
                <>
                  <div className="grid gap-4 lg:grid-cols-12">
                    <Panel className="lg:col-span-6 p-5 space-y-2">
                      <div className="flex items-center justify-between">
                        <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                          Column completeness &amp; missing-value matrix
                        </h2>
                        <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                          {profile.column_count} cols
                        </span>
                      </div>
                      <CompletenessHeatmap profile={profile} />
                    </Panel>

                    <Panel className="lg:col-span-6 p-5 space-y-2">
                      <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                        Column distribution explorer
                      </h2>
                      <DistributionChart profile={profile} />
                    </Panel>
                  </div>

                  {/* Column Profiles Telemetry Table */}
                  <Panel className="overflow-hidden">
                    <div className="flex items-center justify-between border-b border-line px-5 py-3">
                      <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                        Column profile statistics
                      </h2>
                      <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                        Full scan · {profile.row_count.toLocaleString()} rows · {profile.column_count}{" "}
                        columns
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="min-w-full divide-y divide-line text-xs">
                        <thead className="bg-sidebar text-left text-[11px] font-medium uppercase tracking-wider text-ink-muted">
                          <tr>
                            <th className="px-4 py-2.5">Column</th>
                            <th className="px-3 py-2.5">Candidate Type</th>
                            <th className="px-3 py-2.5 text-right">Present</th>
                            <th className="px-3 py-2.5 text-right">Missing</th>
                            <th className="px-3 py-2.5 text-right">Distinct</th>
                            <th className="px-4 py-2.5">Range / Top Values</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {profile.columns.map((cp) => (
                            <tr key={cp.name} className="hover:bg-elevated/40">
                              <td className="px-4 py-2.5 font-mono font-semibold text-ink-primary">
                                {cp.name}
                              </td>
                              <td className="px-3 py-2.5">
                                <span className="rounded bg-elevated px-1.5 py-0.5 font-mono text-[11px] text-brand">
                                  {cp.candidate_type}
                                </span>{" "}
                                <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                                  {Math.round(cp.type_confidence * 100)}%
                                </span>
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-ink-secondary">
                                {cp.present_count.toLocaleString()}
                              </td>
                              <td
                                className={`px-3 py-2.5 text-right font-mono tabular-nums ${
                                  cp.missing_count > 0 ? "text-amber-400 font-semibold" : "text-ink-muted"
                                }`}
                              >
                                {cp.missing_count.toLocaleString()}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-ink-secondary">
                                {cp.distinct_count.toLocaleString()}
                              </td>
                              <td className="px-4 py-2.5 font-mono text-[11px] text-ink-secondary">
                                {cp.numeric_stats
                                  ? `min ${cp.numeric_stats.min} · med ${cp.numeric_stats.median} · max ${cp.numeric_stats.max}`
                                  : cp.top_categories
                                      .slice(0, 3)
                                      .map((tc) => `${formatCellVisible(tc.value)} (${tc.count})`)
                                      .join(", ")}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </Panel>
                </>
              )}
            </div>
          )}

          {/* EXPLORER & POLICY */}
          {tab === "import" && (
            <div className="space-y-5">
              <Panel className="p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-ink-primary">Choose validation rules</h2>
                    <p className="text-xs text-ink-muted mt-0.5">
                      {activeVersion.schema.worksheet ? `Excel worksheet ${activeVersion.schema.worksheet}` :
                        activeVersion.kind === "upload" ? "CSV" : "Saved version"} · {activeVersion.row_count.toLocaleString()} rows · {columns.length} columns
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {JSON.stringify(columns) ===
                      JSON.stringify(["order_id", "ordered_on", "amount", "status"]) && (
                      <button
                        type="button"
                        onClick={handleLoadBundledPolicy}
                        className="rounded-md border border-line-strong bg-elevated px-3 py-1.5 text-xs font-medium text-ink-primary hover:border-brand/50"
                      >
                        Load bundled orders policy
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={handleConfirmPolicyAndScan}
                      className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3.5 py-1.5 text-xs font-semibold text-brand-ink hover:bg-brand-strong disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      Confirm policy &amp; run scan
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-lg border border-line bg-canvas/40">
                  <table className="min-w-full divide-y divide-line text-xs">
                    <thead className="bg-sidebar text-left text-[11px] font-medium uppercase tracking-wider text-ink-muted">
                      <tr>
                        <th className="px-3.5 py-2.5">Column</th>
                        <th className="px-3 py-2.5 text-center">Required</th>
                        <th className="px-3 py-2.5 text-center">Key</th>
                        <th className="px-3 py-2.5">Value Rule</th>
                        <th className="px-3.5 py-2.5">Allowed values</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {columns.map((col) => {
                        const d = policyDraft[col] || {
                          required: true,
                          key: false,
                          ruleKind: "none" as const,
                          oneOfText: "",
                        };
                        return (
                          <tr key={col} className="hover:bg-elevated/30">
                            <td className="px-3.5 py-2.5 font-mono font-semibold text-ink-primary">
                              {col}
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              <input
                                type="checkbox"
                                aria-label={`${col} required`}
                                checked={d.required}
                                className="accent-teal-400"
                                onChange={(e) =>
                                  setPolicyDraft({
                                    ...policyDraft,
                                    [col]: { ...d, required: e.target.checked },
                                  })
                                }
                              />
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              <input
                                type="checkbox"
                                aria-label={`${col} key`}
                                checked={d.key}
                                className="accent-teal-400"
                                onChange={(e) =>
                                  setPolicyDraft({
                                    ...policyDraft,
                                    [col]: { ...d, key: e.target.checked },
                                  })
                                }
                              />
                            </td>
                            <td className="px-3 py-2.5">
                              <select
                                aria-label={`${col} value rule`}
                                value={d.ruleKind}
                                onChange={(e) =>
                                  setPolicyDraft({
                                    ...policyDraft,
                                    [col]: {
                                      ...d,
                                      ruleKind: e.target.value as RuleDraft["ruleKind"],
                                    },
                                  })
                                }
                                className="rounded-md border border-line-strong bg-surface px-2.5 py-1 text-xs text-ink-primary focus:border-brand focus:outline-none"
                              >
                                <option value="none">None (text / key only)</option>
                                <option value="iso_date">Strict ISO date (YYYY-MM-DD)</option>
                                <option value="nonnegative_money">Nonnegative money (≤ 2 dp)</option>
                                <option value="one_of">Exact category list (one_of)</option>
                              </select>
                            </td>
                            <td className="px-3.5 py-2.5 min-w-[210px]">
                              <input
                                type="text"
                                disabled={d.ruleKind !== "one_of"}
                                placeholder="paid, pending, refunded"
                                value={d.oneOfText}
                                onChange={(e) =>
                                  setPolicyDraft({
                                    ...policyDraft,
                                    [col]: { ...d, oneOfText: e.target.value },
                                  })
                                }
                                className="w-full rounded-md border border-line-strong bg-surface px-2.5 py-1 text-xs font-mono text-ink-primary placeholder:text-ink-muted disabled:opacity-40 focus:border-brand focus:outline-none"
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Panel>

              <Panel className="overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                    Data preview
                  </h2>
                  <span className="font-mono text-[11px] text-ink-muted">
                    Spaces rendered as <code>·</code> to expose padding
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-line text-xs font-mono">
                    <thead className="bg-sidebar text-left text-[11px] text-ink-muted">
                      <tr>
                        <th className="px-3.5 py-2.5">#</th>
                        {columns.map((c) => (
                          <th key={c} className="px-3.5 py-2.5">
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {(rowsPage?.rows || []).map((row) => (
                        <tr key={row.record_id} className="hover:bg-elevated/40">
                          <td className="px-3.5 py-2 text-ink-muted tabular-nums">{row.record_id}</td>
                          {columns.map((c) => {
                            const val = row.values[c];
                            const empty = val === "" || val === null || val === undefined;
                            return (
                              <td
                                key={c}
                                className={`px-3.5 py-2 whitespace-pre-wrap ${
                                  empty ? "text-amber-400/80 italic" : "text-ink-primary"
                                }`}
                              >
                                {formatCellVisible(val)}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {rowsPage && rowsPage.total > 20 && (
                  <div className="flex items-center justify-between border-t border-line bg-sidebar px-4 py-2.5 text-xs text-ink-secondary">
                    <span className="tabular-nums font-mono">
                      Showing {rowsCursor + 1}–{Math.min(rowsCursor + 20, rowsPage.total)} of{" "}
                      {rowsPage.total}
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={rowsCursor === 0}
                        onClick={() => setRowsCursor(Math.max(0, rowsCursor - 20))}
                        className="rounded border border-line-strong bg-surface px-2.5 py-1 text-ink-primary disabled:opacity-40"
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        disabled={rowsPage.next_cursor === null}
                        onClick={() =>
                          rowsPage.next_cursor !== null && setRowsCursor(rowsPage.next_cursor)
                        }
                        className="rounded border border-line-strong bg-surface px-2.5 py-1 text-ink-primary disabled:opacity-40"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </Panel>
            </div>
          )}

          {/* ISSUE REPORTS */}
          {tab === "issues" && (
            <div className="space-y-4">
              {!scanDetail ? (
                <Panel className="p-6 text-xs text-ink-secondary">
                  Run a scan from <strong>Data &amp; rules</strong> to inspect issues.
                </Panel>
              ) : (
                <>
                  <Panel className="flex flex-wrap items-center justify-between gap-3 p-3.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Filter by severity"
                        value={sevFilter}
                        onChange={(e) => setSevFilter(e.target.value)}
                        className="rounded-md border border-line-strong bg-canvas px-2.5 py-1.5 text-xs text-ink-primary focus:border-brand focus:outline-none"
                      >
                        <option value="">All severities</option>
                        <option value="error">Critical (Error)</option>
                        <option value="warning">Warning</option>
                      </select>
                      <select
                        aria-label="Filter by column"
                        value={colFilter}
                        onChange={(e) => setColFilter(e.target.value)}
                        className="rounded-md border border-line-strong bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink-primary focus:border-brand focus:outline-none"
                      >
                        <option value="">All columns</option>
                        {columns.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                        {scanDetail.findings.length} finding group(s)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => switchTab("review")}
                      className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-1.5 text-xs font-semibold text-brand-ink hover:bg-brand-strong"
                    >
                      Go to Fix Review ({steps.length} step{steps.length === 1 ? "" : "s"})
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </Panel>

                  {scanDetail.findings.length === 0 ? (
                    <Panel className="border-emerald-500/30 bg-emerald-500/10 p-6 text-center text-xs text-emerald-300">
                      No findings match the current filters.
                    </Panel>
                  ) : (
                    <div className="space-y-3">
                      {scanDetail.findings.map((f) => (
                        <FindingCard
                          key={f.id}
                          finding={f}
                          onAddSuggestion={handleAddSuggestion}
                          onUpdated={() => refetchScan()}
                        />
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* FIX REVIEW */}
          {tab === "review" && (
            <div className="space-y-5">
              {driftBlock && (
                <div
                  role="alert"
                  className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-5 space-y-3"
                >
                  <div className="flex items-center gap-2 text-amber-300 font-semibold text-sm">
                    <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                    Blocked by SCHEMA_DRIFT — no output was published
                  </div>
                  <p className="text-xs text-ink-secondary">{driftBlock.message}</p>
                  <div className="grid gap-3 sm:grid-cols-2 rounded-lg border border-line bg-surface p-3 text-xs">
                    <div>
                      <div className="font-semibold text-rose-400">Missing expected columns</div>
                      <div className="mt-1 font-mono text-ink-primary">
                        {driftBlock.missing_columns.join(", ") || "None"}
                      </div>
                    </div>
                    <div>
                      <div className="font-semibold text-amber-300">Unexpected new columns</div>
                      <div className="mt-1 font-mono text-ink-primary">
                        {driftBlock.added_columns.join(", ") || "None"}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <Panel className="p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-ink-primary">
                      Selected fixes (ordered recipe)
                    </h2>
                    <p className="text-xs text-ink-muted">
                      Steps execute strictly in order. Editing any step invalidates prior previews.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      aria-label="Pipeline name"
                      value={pipelineName}
                      onChange={(e) => setPipelineName(e.target.value)}
                      className="rounded-md border border-line-strong bg-canvas px-2.5 py-1.5 text-xs text-ink-primary focus:border-brand focus:outline-none"
                      placeholder="Recipe name"
                    />
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={() => handleGeneratePreview()}
                      className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3.5 py-1.5 text-xs font-semibold text-brand-ink hover:bg-brand-strong disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      Generate preview
                    </button>
                  </div>
                </div>

                {steps.length === 0 ? (
                  <p className="text-xs text-ink-muted">
                    No steps selected yet. Add suggested fixes from Issue Reports or build a chain
                    in DataFlow.
                  </p>
                ) : (
                  <ol className="divide-y divide-line rounded-lg border border-line bg-canvas/40 text-xs">
                    {steps.map((s, idx) => (
                      <li key={s.id} className="flex items-center justify-between px-3.5 py-2.5">
                        <div className="flex items-center gap-2.5">
                          <span className="font-mono font-semibold text-ink-muted tabular-nums">
                            {idx + 1}.
                          </span>
                          <span className="font-mono text-brand">{s.id}</span>
                          <span className="font-medium text-ink-primary">{s.op}</span>
                          <span className="font-mono text-ink-secondary">
                            {s.op === "trim"
                              ? s.column
                              : s.op === "map_exact"
                              ? `${s.column}: ${JSON.stringify(s.mapping)}`
                              : `keep=${s.keep}`}
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => {
                              const copy = [...steps];
                              const [item] = copy.splice(idx, 1);
                              copy.splice(idx - 1, 0, item);
                              updateSteps(copy);
                            }}
                            aria-label="Move step up"
                            className="rounded p-1 text-ink-muted hover:bg-elevated hover:text-ink-primary disabled:opacity-30"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === steps.length - 1}
                            onClick={() => {
                              const copy = [...steps];
                              const [item] = copy.splice(idx, 1);
                              copy.splice(idx + 1, 0, item);
                              updateSteps(copy);
                            }}
                            aria-label="Move step down"
                            className="rounded p-1 text-ink-muted hover:bg-elevated hover:text-ink-primary disabled:opacity-30"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => updateSteps(steps.filter((_, i) => i !== idx))}
                            aria-label="Remove step"
                            className="rounded p-1 text-ink-muted hover:bg-rose-500/10 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </Panel>

              {previewDetail && (
                <Panel className="p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-ink-primary">
                          Before / after comparison
                        </h3>
                        <StatusBadge status={previewStale ? "stale" : previewDetail.state} />
                      </div>
                      <p className="text-xs text-ink-secondary tabular-nums">
                        <strong className="text-ink-primary">{previewDetail.after.rows} records</strong> ·{" "}
                        <strong className="text-ink-primary">{previewDetail.changes_total} changes</strong> ·{" "}
                        <strong className="text-amber-300">
                          {previewDetail.after.issues} issues remaining
                        </strong>{" "}
                        <span className="text-ink-muted">
                          (from {previewDetail.before.rows} records · score{" "}
                          {formatScore(previewDetail.before.score)} →{" "}
                          <span className="text-brand font-semibold">
                            {formatScore(previewDetail.after.score)}
                          </span>
                          )
                        </span>
                      </p>
                      <p className="font-mono text-[11px] text-ink-muted">
                        Digest: {previewDetail.digest.slice(0, 16)}… · Expires{" "}
                        {formatDateTime(previewDetail.expires_at)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {previewDetail.state === "published" && previewDetail.output_version_id ? (
                        <>
                        <button type="button" className="rounded-md border bg-surface px-3 py-2 text-xs font-medium text-brand"
                          onClick={() => handleExport(previewDetail.output_version_id!, "xlsx")}>Download Excel</button>
                        <button
                          type="button"
                          onClick={() => handleExport(previewDetail.output_version_id!, "csv")}
                          className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3.5 py-2 text-xs font-semibold text-brand-ink hover:bg-brand-strong"
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          Download cleaned CSV
                        </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={
                            Boolean(busy) || previewStale || previewDetail.state !== "ready"
                          }
                          onClick={handleApprovePreview}
                          className="inline-flex items-center gap-1.5 rounded-md bg-brand px-4 py-2 text-xs font-semibold text-brand-ink hover:bg-brand-strong disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Approve &amp; publish version
                        </button>
                      )}
                    </div>
                  </div>

                  {previewStale && (
                    <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                      Recipe steps changed after this preview was computed. Click{" "}
                      <strong>Generate preview</strong> again before approving.
                    </div>
                  )}

                  <ReviewDiffTable changes={previewDetail.changes} />

                  {previewDetail.step_summaries.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                        Per-step telemetry
                      </h4>
                      <div className="grid gap-2.5 sm:grid-cols-3 text-xs">
                        {previewDetail.step_summaries.map((ss) => (
                          <div
                            key={ss.step_id}
                            className="rounded-lg border border-line bg-canvas/50 p-3"
                          >
                            <div className="font-medium text-ink-primary">
                              <span className="font-mono text-brand mr-1">{ss.step_id}:</span>
                              {ss.explanation.action_label}
                            </div>
                            <div className="mt-1 font-mono text-[11px] text-ink-secondary tabular-nums">
                              {ss.rows_in} → {ss.rows_out} rows · {ss.changes_count} change(s)
                            </div>
                            {ss.explanation.example && (
                              <div className="mt-1 font-mono text-[11px] text-ink-muted">
                                {ss.explanation.example}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {previewDetail.after.needs_review && (
                    <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200 space-y-1.5">
                      <div className="font-semibold text-amber-300">
                        Still needs human review ({previewDetail.after.issues} issue
                        {previewDetail.after.issues === 1 ? "" : "s"} remain)
                      </div>
                      <p className="text-ink-secondary">
                        Unresolved records stay in the output so missing amounts or invalid dates
                        are never silently fabricated:
                      </p>
                      <ul className="list-disc pl-5 font-mono text-[11px] text-ink-primary">
                        {previewDetail.after_issues.map((ai, i) => (
                          <li key={i}>
                            Record #{ai.record}: {ai.code}
                            {ai.field ? ` (${ai.field})` : ""}
                            {ai.first ? ` — first seen at #${ai.first}` : ""}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </Panel>
              )}
            </div>
          )}

          {/* DATAFLOW */}
          {tab === "dataflow" && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-ink-primary">DataFlow visual editor</h2>
                  <p className="text-xs text-ink-muted">
                    Linear pipeline compiled server-side into an immutable canonical recipe.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={pipelineName}
                    onChange={(e) => setPipelineName(e.target.value)}
                    className="rounded-md border border-line-strong bg-surface px-2.5 py-1.5 text-xs text-ink-primary focus:border-brand focus:outline-none"
                    placeholder="Pipeline name"
                  />
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={handleSaveDataFlowOnly}
                    className="inline-flex items-center gap-1.5 rounded-md border border-line-strong bg-elevated px-3 py-1.5 text-xs font-medium text-ink-primary hover:border-brand/50 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5 text-ink-secondary" aria-hidden="true" />
                    Save revision
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => handleGeneratePreview(activeVersion.id, undefined, true)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-1.5 text-xs font-semibold text-brand-ink hover:bg-brand-strong disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    Compile &amp; preview on v{activeVersion.sequence}
                  </button>
                </div>
              </div>

              <DataFlowEditor
                columns={latestPolicy?.rules.columns || columns}
                steps={steps}
                onChangeSteps={updateSteps}
                onLayoutChange={setLayout}
                initialLayout={layout}
              />

              <Panel className="p-5 space-y-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  Saved revisions &amp; replay
                </h3>
                {allRevisions.length === 0 ? (
                  <p className="text-xs text-ink-muted">
                    No saved pipeline revisions yet. Save a revision above or generate a preview.
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-line bg-canvas/50 p-3.5">
                      <label className="text-xs">
                        <span className="block text-[11px] font-medium text-ink-secondary mb-1">
                          Pinned pipeline revision
                        </span>
                        <select
                          value={replayRevisionId}
                          onChange={(e) => setReplayRevisionId(e.target.value)}
                          className="rounded-md border border-line-strong bg-surface px-2.5 py-1.5 text-xs text-ink-primary"
                        >
                          {allRevisions.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.pipeline_name} · r{r.revision} ({r.recipe.steps.length} steps ·{" "}
                              {r.digest.slice(0, 8)})
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="text-xs">
                        <span className="block text-[11px] font-medium text-ink-secondary mb-1">
                          Target input version
                        </span>
                        <select
                          value={replayVersionId}
                          onChange={(e) => setReplayVersionId(e.target.value)}
                          className="rounded-md border border-line-strong bg-surface px-2.5 py-1.5 text-xs text-ink-primary"
                        >
                          {dataset.versions.map((v) => (
                            <option key={v.id} value={v.id}>
                              v{v.sequence} · {v.source_filename || v.kind} ({v.row_count} rows)
                            </option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        disabled={Boolean(busy) || !replayRevisionId || !replayVersionId}
                        onClick={() => handleGeneratePreview(replayVersionId, replayRevisionId)}
                        className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-1.5 text-xs font-semibold text-brand-ink hover:bg-brand-strong disabled:opacity-50"
                      >
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        Replay as preview
                      </button>
                    </div>

                    <ul className="divide-y divide-line text-xs">
                      {allRevisions.map((r) => (
                        <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                          <div>
                            <span className="font-semibold text-ink-primary">{r.pipeline_name}</span>{" "}
                            <span className="font-mono text-brand">r{r.revision}</span>{" "}
                            <span className="text-ink-muted tabular-nums">
                              · {r.recipe.steps.length} step(s) · digest{" "}
                              <code className="font-mono">{r.digest.slice(0, 12)}</code>
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setPipelineName(r.pipeline_name);
                              updateSteps(r.recipe.steps);
                              if (r.layout?.nodes) setLayout({ nodes: r.layout.nodes });
                            }}
                            className="rounded-md border border-line-strong bg-elevated px-2.5 py-1 text-[11px] font-medium text-ink-primary hover:border-brand/50"
                          >
                            Load into editor
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </Panel>
            </div>
          )}

          {/* VERSIONS */}
          {tab === "versions" && (
            <div className="space-y-5">
              <Panel className="overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-line text-xs">
                    <thead className="bg-sidebar text-left text-[11px] font-medium uppercase tracking-wider text-ink-muted">
                      <tr>
                        <th className="px-4 py-3">Version</th>
                        <th className="px-3 py-3">Kind</th>
                        <th className="px-3 py-3">Source</th>
                        <th className="px-3 py-3 text-right">Rows</th>
                        <th className="px-3 py-3">Created</th>
                        <th className="px-4 py-3 text-right">Exports &amp; Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {dataset.versions.map((v) => (
                        <tr key={v.id} className="hover:bg-elevated/40">
                          <td className="px-4 py-3 font-mono font-semibold tabular-nums">
                            <Link
                              href={`/version?datasetId=${id}&id=${v.id}`}
                              className="text-brand hover:underline"
                            >
                              v{v.sequence}
                            </Link>
                            {v.is_current && (
                              <span className="ml-1.5 rounded border border-brand/35 bg-brand-muted px-1.5 py-0.5 text-[10px] font-medium text-brand">
                                head
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <span className="inline-flex items-center gap-1 capitalize text-ink-secondary">
                              <GitBranch className="h-3 w-3 text-ink-muted" aria-hidden="true" />
                              {v.kind}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-ink-secondary font-mono">
                            {v.source_filename || "—"}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-ink-primary">
                            {v.row_count.toLocaleString()}
                          </td>
                          <td className="px-3 py-3 text-ink-muted">{formatDateTime(v.created_at)}</td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex flex-wrap justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleExport(v.id, "csv", "standard")}
                                className="rounded border border-line-strong bg-canvas px-2 py-1 text-[11px] text-ink-primary hover:border-brand/50"
                              >
                                CSV
                              </button>
                              <button
                                type="button"
                                onClick={() => handleExport(v.id, "csv", "spreadsheet_safe")}
                                className="rounded border border-line-strong bg-canvas px-2 py-1 text-[11px] text-ink-primary hover:border-brand/50"
                                title="Escapes formula-like text while keeping negative numbers numeric"
                              >
                                Safe CSV
                              </button>
                              <button type="button" onClick={() => handleExport(v.id, "xlsx")}
                                className="rounded border border-line-strong bg-brand-muted px-2 py-1 text-xs text-brand">
                                Excel
                              </button>
                              <button
                                type="button"
                                onClick={() => handleExport(v.id, "parquet")}
                                className="rounded border border-line-strong bg-canvas px-2 py-1 text-[11px] text-ink-primary hover:border-brand/50"
                              >
                                Parquet
                              </button>
                              <button
                                type="button"
                                onClick={() => handleExport(v.id, "report_json")}
                                className="rounded border border-line-strong bg-canvas px-2 py-1 text-[11px] text-ink-primary hover:border-brand/50"
                              >
                                Report JSON
                              </button>
                              {!v.is_current && (
                                <button
                                  type="button"
                                  onClick={() => handleRestore(v.id)}
                                  className="inline-flex items-center gap-1 rounded border border-line-strong bg-elevated px-2 py-1 text-[11px] font-medium text-ink-primary hover:border-brand/50"
                                >
                                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                                  Restore
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>

              {dataset.versions.length >= 2 && (
                <Panel className="p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                      Compare versions
                    </h3>
                    <div className="flex items-center gap-2 text-xs">
                      <select
                        value={compareLeft}
                        onChange={(e) => setCompareLeft(e.target.value)}
                        className="rounded-md border border-line-strong bg-canvas px-2 py-1 text-ink-primary"
                      >
                        {dataset.versions.map((v) => (
                          <option key={v.id} value={v.id}>
                            v{v.sequence} ({v.kind})
                          </option>
                        ))}
                      </select>
                      <span className="text-ink-muted">vs</span>
                      <select
                        value={compareRight}
                        onChange={(e) => setCompareRight(e.target.value)}
                        className="rounded-md border border-line-strong bg-canvas px-2 py-1 text-ink-primary"
                      >
                        {dataset.versions.map((v) => (
                          <option key={v.id} value={v.id}>
                            v{v.sequence} ({v.kind})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {compareData && (
                    <div className="text-xs space-y-2">
                      <p className="text-ink-secondary tabular-nums">
                        Rows: {compareData.left_rows} → {compareData.right_rows} ·{" "}
                        {compareData.same_source_lineage
                          ? `${compareData.changed_cells_total} changed cell(s), ${compareData.removed_records_total} removed record(s)`
                          : "Independent uploads (schema & aggregate comparison only)"}
                      </p>
                      {!compareData.schema_diff.compatible && (
                        <p className="text-amber-300">{compareData.schema_diff.message}</p>
                      )}
                      {compareData.changed_cells.length > 0 && (
                        <ul className="font-mono text-[11px] text-ink-primary space-y-1">
                          {compareData.changed_cells.map((cc, i) => (
                            <li key={i}>
                              #{cc.record} {cc.field}:{" "}
                              <span className="text-rose-300">{formatCellVisible(cc.before)}</span> →{" "}
                              <span className="text-emerald-300">{formatCellVisible(cc.after)}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </Panel>
              )}
            </div>
          )}

          {/* RUNS */}
          {tab === "runs" && (
            <Panel className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-line text-xs">
                  <thead className="bg-sidebar text-left text-[11px] font-medium uppercase tracking-wider text-ink-muted">
                    <tr>
                      <th className="px-4 py-3">Kind</th>
                      <th className="px-3 py-3">State</th>
                      <th className="px-3 py-3">Stage</th>
                      <th className="px-3 py-3">Error</th>
                      <th className="px-3 py-3">Created</th>
                      <th className="px-4 py-3 text-right">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {dataset.recent_runs.map((r) => (
                      <tr key={r.id} className="hover:bg-elevated/40">
                        <td className="px-4 py-2.5 font-mono font-medium text-ink-primary">{r.kind}</td>
                        <td className="px-3 py-2.5">
                          <StatusBadge status={r.state} />
                        </td>
                        <td className="px-3 py-2.5 font-mono text-ink-secondary">{r.stage}</td>
                        <td className="px-3 py-2.5 font-mono text-rose-400">{r.error_code || "—"}</td>
                        <td className="px-3 py-2.5 text-ink-muted">{formatDateTime(r.created_at)}</td>
                        <td className="px-4 py-2.5 text-right">
                          <Link
                            href={`/run?id=${r.id}`}
                            className="text-brand font-medium hover:underline"
                          >
                            Inspect
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}

export default function DatasetWorkspacePage() {
  return (
    <Suspense fallback={<div className="p-8 text-xs text-ink-muted">Loading dataset workspace...</div>}>
      <DatasetWorkspaceInner />
    </Suspense>
  );
}
