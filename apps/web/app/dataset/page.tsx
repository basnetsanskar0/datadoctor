"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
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
import { DimensionChart } from "@/components/quality/score-chart";
import { FindingCard } from "@/components/quality/finding-card";
import { ReviewDiffTable } from "@/components/review/review-table";
import {
  DataFlowEditor,
  buildPipelineGraphPayload,
} from "@/components/pipeline/dataflow-editor";

type TabId = "overview" | "import" | "issues" | "review" | "dataflow" | "versions" | "runs";

const TABS: { id: TabId; label: string; icon: typeof Activity }[] = [
  { id: "overview", label: "Overview", icon: CheckCircle2 },
  { id: "import", label: "Import & Policy", icon: SlidersHorizontal },
  { id: "issues", label: "Issues", icon: AlertTriangle },
  { id: "review", label: "Review", icon: FileSpreadsheet },
  { id: "dataflow", label: "DataFlow", icon: Workflow },
  { id: "versions", label: "Versions", icon: History },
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

  // Recipe / DataFlow draft (shared between Review list & DataFlow canvas)
  const [pipelineName, setPipelineName] = useState("Monthly orders");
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
    enabled: tab === "versions" && Boolean(compareLeft) && Boolean(compareRight) && compareLeft !== compareRight,
  });

  // Initialize policy draft once profile or latest policy loads for the active version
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
    } catch (e) {
      setBannerError(e instanceof Error ? e.message : "Could not load sample policy");
    }
  }

  async function handleConfirmPolicyAndScan() {
    if (!activeVersion) return;
    setBannerError(null);
    setBannerInfo(null);
    setDriftBlock(null);
    setBusy("Saving policy revision and running scan...");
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
    // Avoid exact duplicate of same op+column+mapping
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
      setBannerInfo("That step is already in your recipe draft.");
      return;
    }
    updateSteps([...steps, step]);
    setBannerInfo(`Added "${s.label}" to your recipe (${steps.length + 1} steps).`);
  }

  async function savePipelineRevision(useGraph: boolean): Promise<string> {
    if (!latestPolicy) {
      throw new Error("Confirm a rule policy in the Import & Policy tab before saving a pipeline.");
    }
    let pipelineId = dataset?.pipelines.find((p) => p.name === pipelineName.trim())?.id;
    if (!pipelineId) {
      const created = await api.createPipeline(id, pipelineName.trim() || "Monthly orders");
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
        switchTab("review");
      } else if (run.state !== "succeeded" || !run.result_preview_id) {
        setBannerError(run.error_message || `Preview failed (${run.error_code}).`);
      } else {
        setActivePreviewId(run.result_preview_id);
        setPreviewStale(false);
        setBannerInfo("Preview ready. Inspect every change before approving.");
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
      const { run_id } = await api.uploadCsv(id, file);
      const run = await waitForRun(run_id);
      if (run.state !== "succeeded" || !run.result_version_id) {
        throw new Error(run.error_message || `Ingest failed (${run.error_code})`);
      }
      setSelectedVersionId(run.result_version_id);
      setReplayVersionId(run.result_version_id);
      await qc.invalidateQueries({ queryKey: ["dataset", id] });
      setBannerInfo(`Uploaded ${file.name} as a new version.`);
    } catch (e) {
      setBannerError(e instanceof ApiError ? `${e.code}: ${e.message}` : (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function handleExport(
    versionId: string,
    format: "csv" | "parquet" | "report_json",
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
    } catch (e) {
      setBannerError(e instanceof ApiError ? `${e.code}: ${e.message}` : (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (isLoading) {
    return <div className="p-8 text-sm text-slate-500">Loading dataset workspace...</div>;
  }
  if (!dataset) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
        Dataset not found.
      </div>
    );
  }

  const columns = activeVersion?.schema.columns || [];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <Link
            href="/"
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            All datasets
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{dataset.name}</h1>
            {activeVersion && (
              <select
                aria-label="Select dataset version"
                value={activeVersion.id}
                onChange={(e) => {
                  setSelectedVersionId(e.target.value);
                  setRowsCursor(0);
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 tabular-nums"
              >
                {dataset.versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    v{v.sequence} · {v.kind} · {v.row_count} rows{v.is_current ? " (head)" : ""}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => handleIngestNextSample("orders_feb")}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            + Load Feb sample
          </button>
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => handleIngestNextSample("orders_drift")}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            + Load March (drift)
          </button>
          {session?.uploads_enabled !== false && (
            <>
              <input
                ref={uploadInputRef}
                type="file"
                accept=".csv,text/csv"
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
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                Upload next CSV
              </button>
            </>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="border-b border-slate-200">
        <nav className="-mb-px flex gap-1 overflow-x-auto" aria-label="Dataset sections">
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
                onClick={() => switchTab(t.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? "border-accent-600 text-accent-700"
                    : "border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900"
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {t.label}
                {badge !== null && (
                  <span className="ml-0.5 rounded-full bg-slate-100 px-1.5 py-0.2 text-xs tabular-nums text-slate-700">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {busy && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-sm text-sky-800"
        >
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {busy}
        </div>
      )}
      {bannerError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-800"
        >
          {bannerError}
        </div>
      )}
      {bannerInfo && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          {bannerInfo}
        </div>
      )}

      {!activeVersion ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
          No valid version has been ingested for this dataset yet. Check the Runs tab for ingest
          errors, or upload a valid UTF-8 CSV above.
        </div>
      ) : (
        <>
          {/* OVERVIEW */}
          {tab === "overview" && (
            <div className="space-y-6">
              {!scanDetail ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold text-amber-900">
                      Confirm rules before scoring
                    </h2>
                    <p className="text-sm text-amber-800 mt-0.5">
                      DataDoctor only measures rules you explicitly accept. Inspect the parsed rows
                      and confirm your policy first.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => switchTab("import")}
                    className="rounded-lg bg-accent-600 px-4 py-2 text-sm font-medium text-white hover:bg-accent-700"
                  >
                    Review import &amp; policy
                  </button>
                </div>
              ) : (
                <>
                  <div className="grid gap-4 lg:grid-cols-3">
                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm flex flex-col justify-between">
                      <div className="flex items-start justify-between">
                        <div>
                          <div className="text-xs font-medium uppercase tracking-wider text-slate-500">
                            Quality score
                          </div>
                          <div className="mt-1 text-4xl font-semibold tabular-nums text-slate-900">
                            {formatScore(scanDetail.score)}
                          </div>
                        </div>
                        <StatusBadge status={scanDetail.needs_review ? "needs_review" : "clean"} />
                      </div>
                      <div className="mt-4 space-y-1 text-xs text-slate-600">
                        <div className="tabular-nums">
                          {scanDetail.rows_count} records · {scanDetail.issue_count} open issue
                          {scanDetail.issue_count === 1 ? "" : "s"} · coverage{" "}
                          {scanDetail.score_summary.coverage_assessed} of{" "}
                          {scanDetail.score_summary.coverage_total} dimensions
                        </div>
                        <p className="text-slate-500">
                          Unweighted mean of assessed rule dimensions. Never infer factual accuracy
                          from a high score.
                        </p>
                      </div>
                    </div>

                    <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                      <h2 className="text-sm font-semibold text-slate-900 mb-1">
                        Dimension breakdown
                      </h2>
                      <DimensionChart summary={scanDetail.score_summary} />
                      <div className="mt-2 grid gap-2 sm:grid-cols-3 text-xs">
                        {["completeness", "validity", "uniqueness"].map((k) => {
                          const d = scanDetail.score_summary.dimensions[k];
                          if (!d) return null;
                          return (
                            <div key={k} className="rounded-lg border border-slate-100 bg-slate-50 p-2.5">
                              <div className="flex items-center justify-between font-medium text-slate-800 capitalize">
                                <span>{d.name}</span>
                                <span className="tabular-nums">
                                  {d.status === "assessed" ? `${d.passed}/${d.eligible}` : "Not assessed"}
                                </span>
                              </div>
                              <p className="mt-1 text-[11px] text-slate-500">{d.definition}</p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {scanDetail.needs_review && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-3.5 text-sm text-amber-900">
                      <span>
                        <strong>{scanDetail.issue_count} record issue(s)</strong> still need human
                        review. Inspect evidence and pick approved fixes.
                      </span>
                      <button
                        type="button"
                        onClick={() => switchTab("issues")}
                        className="inline-flex items-center gap-1 rounded-md bg-white border border-amber-300 px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100"
                      >
                        Open issues
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </>
              )}

              {profile && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-slate-900">Column profiles</h2>
                    <span className="text-xs text-slate-500 tabular-nums">
                      Full scan · {profile.row_count} rows · {profile.column_count} columns
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-200 text-xs">
                      <thead className="bg-slate-50 text-left font-medium text-slate-500">
                        <tr>
                          <th className="px-3 py-2">Column</th>
                          <th className="px-3 py-2">Inferred type</th>
                          <th className="px-3 py-2 text-right">Present</th>
                          <th className="px-3 py-2 text-right">Missing</th>
                          <th className="px-3 py-2 text-right">Distinct</th>
                          <th className="px-3 py-2">Stats / Top values</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {profile.columns.map((cp) => (
                          <tr key={cp.name}>
                            <td className="px-3 py-2 font-mono font-semibold text-slate-800">
                              {cp.name}
                            </td>
                            <td className="px-3 py-2 text-slate-600">
                              <span className="font-mono">{cp.candidate_type}</span>{" "}
                              <span className="text-slate-400 tabular-nums">
                                ({Math.round(cp.type_confidence * 100)}%)
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">{cp.present_count}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{cp.missing_count}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{cp.distinct_count}</td>
                            <td className="px-3 py-2 font-mono text-slate-600">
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
                </div>
              )}
            </div>
          )}

          {/* IMPORT & POLICY */}
          {tab === "import" && (
            <div className="space-y-6">
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      Confirm rule policy
                    </h2>
                    <p className="text-xs text-slate-500">
                      All values were parsed as raw strings (encoding:{" "}
                      <code>{activeVersion.schema.encoding || "utf-8"}</code>, delimiter:{" "}
                      <code>{activeVersion.schema.delimiter || ","}</code>, rows:{" "}
                      {activeVersion.row_count}). Leading zeros and whitespace are preserved.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {JSON.stringify(columns) ===
                      JSON.stringify(["order_id", "ordered_on", "amount", "status"]) && (
                      <button
                        type="button"
                        onClick={handleLoadBundledPolicy}
                        className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Load bundled orders policy
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={handleConfirmPolicyAndScan}
                      className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-accent-700 disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      Confirm policy &amp; run scan
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-50 text-left font-medium text-slate-500">
                      <tr>
                        <th className="px-3 py-2">Column</th>
                        <th className="px-3 py-2 text-center">Required</th>
                        <th className="px-3 py-2 text-center">Key</th>
                        <th className="px-3 py-2">Value rule</th>
                        <th className="px-3 py-2">Allowed values (for one_of)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {columns.map((col) => {
                        const d = policyDraft[col] || {
                          required: true,
                          key: false,
                          ruleKind: "none" as const,
                          oneOfText: "",
                        };
                        return (
                          <tr key={col}>
                            <td className="px-3 py-2 font-mono font-semibold text-slate-800">{col}</td>
                            <td className="px-3 py-2 text-center">
                              <input
                                type="checkbox"
                                aria-label={`${col} required`}
                                checked={d.required}
                                onChange={(e) =>
                                  setPolicyDraft({
                                    ...policyDraft,
                                    [col]: { ...d, required: e.target.checked },
                                  })
                                }
                              />
                            </td>
                            <td className="px-3 py-2 text-center">
                              <input
                                type="checkbox"
                                aria-label={`${col} key`}
                                checked={d.key}
                                onChange={(e) =>
                                  setPolicyDraft({
                                    ...policyDraft,
                                    [col]: { ...d, key: e.target.checked },
                                  })
                                }
                              />
                            </td>
                            <td className="px-3 py-2">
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
                                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                              >
                                <option value="none">None (text / key only)</option>
                                <option value="iso_date">Strict ISO date (YYYY-MM-DD)</option>
                                <option value="nonnegative_money">Nonnegative money (≤ 2 dp)</option>
                                <option value="one_of">Exact category list (one_of)</option>
                              </select>
                            </td>
                            <td className="px-3 py-2">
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
                                className="w-full rounded border border-slate-300 px-2 py-1 text-xs font-mono disabled:bg-slate-100"
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Parsed records preview (server-side paged)
                  </h2>
                  <span className="text-xs text-slate-500 tabular-nums">
                    Spaces are shown as <code>·</code> to make whitespace visible.
                  </span>
                </div>
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="min-w-full divide-y divide-slate-200 text-xs font-mono">
                    <thead className="bg-slate-50 text-left text-slate-500">
                      <tr>
                        <th className="px-3 py-2">#</th>
                        {columns.map((c) => (
                          <th key={c} className="px-3 py-2">
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(rowsPage?.rows || []).map((row) => (
                        <tr key={row.record_id}>
                          <td className="px-3 py-2 text-slate-400 tabular-nums">{row.record_id}</td>
                          {columns.map((c) => (
                            <td key={c} className="px-3 py-2 text-slate-800 whitespace-pre-wrap">
                              {formatCellVisible(row.values[c])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {rowsPage && rowsPage.total > 20 && (
                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span className="tabular-nums">
                      Showing {rowsCursor + 1}–{Math.min(rowsCursor + 20, rowsPage.total)} of{" "}
                      {rowsPage.total}
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={rowsCursor === 0}
                        onClick={() => setRowsCursor(Math.max(0, rowsCursor - 20))}
                        className="rounded border border-slate-200 px-2.5 py-1 disabled:opacity-40"
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        disabled={rowsPage.next_cursor === null}
                        onClick={() =>
                          rowsPage.next_cursor !== null && setRowsCursor(rowsPage.next_cursor)
                        }
                        className="rounded border border-slate-200 px-2.5 py-1 disabled:opacity-40"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ISSUES */}
          {tab === "issues" && (
            <div className="space-y-4">
              {!scanDetail ? (
                <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
                  Run a scan from the Import &amp; Policy tab to inspect issues.
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Filter by severity"
                        value={sevFilter}
                        onChange={(e) => setSevFilter(e.target.value)}
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="">All severities</option>
                        <option value="error">Error</option>
                        <option value="warning">Warning</option>
                      </select>
                      <select
                        aria-label="Filter by column"
                        value={colFilter}
                        onChange={(e) => setColFilter(e.target.value)}
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="">All columns</option>
                        {columns.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => switchTab("review")}
                      className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-700"
                    >
                      Go to Review ({steps.length} step{steps.length === 1 ? "" : "s"})
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  {scanDetail.findings.length === 0 ? (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-6 text-center text-sm text-emerald-800">
                      No findings match the current filters.
                    </div>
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

          {/* REVIEW */}
          {tab === "review" && (
            <div className="space-y-5">
              {driftBlock && (
                <div
                  role="alert"
                  className="rounded-xl border border-amber-300 bg-amber-50 p-5 space-y-3"
                >
                  <div className="flex items-center gap-2 text-amber-900 font-semibold">
                    <ShieldAlert className="h-5 w-5" aria-hidden="true" />
                    Blocked by SCHEMA_DRIFT — no output was published
                  </div>
                  <p className="text-sm text-amber-800">{driftBlock.message}</p>
                  <div className="grid gap-3 sm:grid-cols-2 rounded-lg border border-amber-200 bg-white p-3 text-xs">
                    <div>
                      <div className="font-semibold text-rose-700">Missing expected columns</div>
                      <div className="mt-1 font-mono">
                        {driftBlock.missing_columns.join(", ") || "None"}
                      </div>
                    </div>
                    <div>
                      <div className="font-semibold text-amber-800">Unexpected new columns</div>
                      <div className="mt-1 font-mono">
                        {driftBlock.added_columns.join(", ") || "None"}
                      </div>
                    </div>
                  </div>
                  <p className="text-xs text-amber-800">
                    Review whether a column was renamed or added, update your policy contract, and
                    create a new pipeline revision before re-running.
                  </p>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      Selected fixes (ordered recipe)
                    </h2>
                    <p className="text-xs text-slate-500">
                      Steps run in exact order. Editing any step invalidates prior previews.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      aria-label="Pipeline name"
                      value={pipelineName}
                      onChange={(e) => setPipelineName(e.target.value)}
                      className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                      placeholder="Recipe name"
                    />
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={() => handleGeneratePreview()}
                      className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-accent-700 disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      Generate preview
                    </button>
                  </div>
                </div>

                {steps.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No steps selected yet. Add suggested fixes from the Issues tab or configure
                    steps in DataFlow.
                  </p>
                ) : (
                  <ol className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-xs">
                    {steps.map((s, idx) => (
                      <li key={s.id} className="flex items-center justify-between px-3 py-2">
                        <div className="flex items-center gap-2.5">
                          <span className="font-mono font-semibold text-slate-400 tabular-nums">
                            {idx + 1}.
                          </span>
                          <span className="font-mono text-accent-700">{s.id}</span>
                          <span className="font-medium text-slate-800">{s.op}</span>
                          <span className="font-mono text-slate-500">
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
                            className="rounded p-1 hover:bg-slate-100 disabled:opacity-30"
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
                            className="rounded p-1 hover:bg-slate-100 disabled:opacity-30"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => updateSteps(steps.filter((_, i) => i !== idx))}
                            aria-label="Remove step"
                            className="rounded p-1 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>

              {previewDetail && (
                <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-slate-900">
                          Before / after comparison
                        </h3>
                        <StatusBadge status={previewStale ? "stale" : previewDetail.state} />
                      </div>
                      <p className="text-sm text-slate-700 tabular-nums">
                        <strong>{previewDetail.after.rows} records</strong> ·{" "}
                        <strong>{previewDetail.changes_total} changes</strong> ·{" "}
                        <strong>{previewDetail.after.issues} issues remaining</strong>{" "}
                        <span className="text-slate-500">
                          (from {previewDetail.before.rows} records, score{" "}
                          {formatScore(previewDetail.before.score)} →{" "}
                          {formatScore(previewDetail.after.score)})
                        </span>
                      </p>
                      <p className="font-mono text-[11px] text-slate-400">
                        Digest: {previewDetail.digest.slice(0, 16)}… · Expires{" "}
                        {formatDateTime(previewDetail.expires_at)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {previewDetail.state === "published" && previewDetail.output_version_id ? (
                        <button
                          type="button"
                          onClick={() => handleExport(previewDetail.output_version_id!, "csv")}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-accent-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-accent-700"
                        >
                          <Download className="h-4 w-4" aria-hidden="true" />
                          Download cleaned CSV
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={
                            Boolean(busy) || previewStale || previewDetail.state !== "ready"
                          }
                          onClick={handleApprovePreview}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-accent-600 px-4 py-2 text-xs font-medium text-white hover:bg-accent-700 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                          Approve &amp; publish version
                        </button>
                      )}
                    </div>
                  </div>

                  {previewStale && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                      Recipe steps were edited after this preview was generated. Click{" "}
                      <strong>Generate preview</strong> again before approving.
                    </div>
                  )}

                  <ReviewDiffTable changes={previewDetail.changes} />

                  {previewDetail.step_summaries.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Per-step summary
                      </h4>
                      <div className="grid gap-2 sm:grid-cols-3 text-xs">
                        {previewDetail.step_summaries.map((ss) => (
                          <div
                            key={ss.step_id}
                            className="rounded-lg border border-slate-200 bg-slate-50 p-3"
                          >
                            <div className="font-semibold text-slate-900">
                              {ss.step_id}: {ss.explanation.action_label}
                            </div>
                            <div className="mt-1 text-slate-600 tabular-nums">
                              {ss.rows_in} → {ss.rows_out} rows · {ss.changes_count} change(s)
                            </div>
                            {ss.explanation.example && (
                              <div className="mt-1 font-mono text-[11px] text-slate-500">
                                {ss.explanation.example}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {previewDetail.after.needs_review && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 space-y-1">
                      <div className="font-semibold">
                        Still needs human review ({previewDetail.after.issues} issue
                        {previewDetail.after.issues === 1 ? "" : "s"} remain)
                      </div>
                      <p>
                        A successful computation does not mean the dataset is clean. Unresolved
                        records remain in the output so no missing values or invalid dates are
                        silently invented:
                      </p>
                      <ul className="list-disc pl-5 font-mono">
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
                </div>
              )}
            </div>
          )}

          {/* DATAFLOW */}
          {tab === "dataflow" && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">DataFlow visual editor</h2>
                  <p className="text-xs text-slate-500">
                    Linear pipeline compiled on the server into an immutable canonical recipe.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={pipelineName}
                    onChange={(e) => setPipelineName(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    placeholder="Pipeline name"
                  />
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={handleSaveDataFlowOnly}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    Save revision
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => handleGeneratePreview(activeVersion.id, undefined, true)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-700 disabled:opacity-50"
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

              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
                <h3 className="text-sm font-semibold text-slate-900">
                  Saved revisions &amp; replay
                </h3>
                {allRevisions.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No saved pipeline revisions yet. Save a revision above or generate a preview.
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <label className="text-xs">
                        <span className="block font-medium text-slate-700 mb-1">
                          Pinned pipeline revision
                        </span>
                        <select
                          value={replayRevisionId}
                          onChange={(e) => setReplayRevisionId(e.target.value)}
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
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
                        <span className="block font-medium text-slate-700 mb-1">
                          Target input version
                        </span>
                        <select
                          value={replayVersionId}
                          onChange={(e) => setReplayVersionId(e.target.value)}
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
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
                        className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-700 disabled:opacity-50"
                      >
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        Replay as preview
                      </button>
                    </div>

                    <ul className="divide-y divide-slate-100 text-xs">
                      {allRevisions.map((r) => (
                        <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                          <div>
                            <span className="font-semibold text-slate-900">{r.pipeline_name}</span>{" "}
                            <span className="font-mono text-accent-700">r{r.revision}</span>{" "}
                            <span className="text-slate-500 tabular-nums">
                              · {r.recipe.steps.length} step(s) · digest{" "}
                              <code>{r.digest.slice(0, 12)}</code>
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setPipelineName(r.pipeline_name);
                              updateSteps(r.recipe.steps);
                              if (r.layout?.nodes) setLayout({ nodes: r.layout.nodes });
                            }}
                            className="rounded border border-slate-200 px-2 py-0.5 text-slate-700 hover:bg-slate-50"
                          >
                            Load into editor
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            </div>
          )}

          {/* VERSIONS */}
          {tab === "versions" && (
            <div className="space-y-6">
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50 text-left font-medium uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Version</th>
                      <th className="px-4 py-3">Kind</th>
                      <th className="px-4 py-3">Source</th>
                      <th className="px-4 py-3 text-right">Rows</th>
                      <th className="px-4 py-3">Created</th>
                      <th className="px-4 py-3 text-right">Exports &amp; actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dataset.versions.map((v) => (
                      <tr key={v.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono font-semibold text-slate-900 tabular-nums">
                          <Link
                            href={`/version?datasetId=${id}&id=${v.id}`}
                            className="text-accent-700 hover:underline"
                          >
                            v{v.sequence}
                          </Link>
                          {v.is_current && (
                            <span className="ml-1.5 rounded bg-accent-50 px-1.5 py-0.5 text-[10px] font-medium text-accent-800 border border-accent-200">
                              head
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center gap-1 capitalize text-slate-700">
                            <GitBranch className="h-3 w-3 text-slate-400" aria-hidden="true" />
                            {v.kind}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-600 font-mono">
                          {v.source_filename || "—"}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-slate-800">
                          {v.row_count}
                        </td>
                        <td className="px-4 py-3 text-slate-500">{formatDateTime(v.created_at)}</td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleExport(v.id, "csv", "standard")}
                              className="rounded border border-slate-200 bg-white px-2 py-1 hover:bg-slate-50"
                            >
                              CSV
                            </button>
                            <button
                              type="button"
                              onClick={() => handleExport(v.id, "csv", "spreadsheet_safe")}
                              className="rounded border border-slate-200 bg-white px-2 py-1 hover:bg-slate-50"
                              title="Neutralizes formula-like text while keeping negative numbers numeric"
                            >
                              Safe CSV
                            </button>
                            <button
                              type="button"
                              onClick={() => handleExport(v.id, "parquet")}
                              className="rounded border border-slate-200 bg-white px-2 py-1 hover:bg-slate-50"
                            >
                              Parquet
                            </button>
                            <button
                              type="button"
                              onClick={() => handleExport(v.id, "report_json")}
                              className="rounded border border-slate-200 bg-white px-2 py-1 hover:bg-slate-50"
                            >
                              Report JSON
                            </button>
                            {!v.is_current && (
                              <button
                                type="button"
                                onClick={() => handleRestore(v.id)}
                                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-50 px-2 py-1 font-medium text-slate-700 hover:bg-slate-100"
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

              {dataset.versions.length >= 2 && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">Compare versions</h3>
                    <div className="flex items-center gap-2 text-xs">
                      <select
                        value={compareLeft}
                        onChange={(e) => setCompareLeft(e.target.value)}
                        className="rounded border border-slate-300 px-2 py-1"
                      >
                        {dataset.versions.map((v) => (
                          <option key={v.id} value={v.id}>
                            v{v.sequence} ({v.kind})
                          </option>
                        ))}
                      </select>
                      <span>vs</span>
                      <select
                        value={compareRight}
                        onChange={(e) => setCompareRight(e.target.value)}
                        className="rounded border border-slate-300 px-2 py-1"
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
                      <p className="text-slate-600 tabular-nums">
                        Rows: {compareData.left_rows} → {compareData.right_rows} ·{" "}
                        {compareData.same_source_lineage
                          ? `${compareData.changed_cells_total} changed cell(s), ${compareData.removed_records_total} removed record(s)`
                          : "Independent uploads (schema & aggregate comparison only)"}
                      </p>
                      {!compareData.schema_diff.compatible && (
                        <p className="text-amber-800">{compareData.schema_diff.message}</p>
                      )}
                      {compareData.changed_cells.length > 0 && (
                        <ul className="font-mono text-slate-700 space-y-0.5">
                          {compareData.changed_cells.map((cc, i) => (
                            <li key={i}>
                              #{cc.record} {cc.field}: {formatCellVisible(cc.before)} →{" "}
                              {formatCellVisible(cc.after)}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* RUNS */}
          {tab === "runs" && (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 text-left font-medium uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Kind</th>
                    <th className="px-4 py-3">State</th>
                    <th className="px-4 py-3">Stage</th>
                    <th className="px-4 py-3">Error</th>
                    <th className="px-4 py-3">Created</th>
                    <th className="px-4 py-3 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dataset.recent_runs.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2.5 font-mono font-medium text-slate-900">{r.kind}</td>
                      <td className="px-4 py-2.5">
                        <StatusBadge status={r.state} />
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-600">{r.stage}</td>
                      <td className="px-4 py-2.5 font-mono text-rose-700">{r.error_code || "—"}</td>
                      <td className="px-4 py-2.5 text-slate-500">{formatDateTime(r.created_at)}</td>
                      <td className="px-4 py-2.5 text-right">
                        <Link
                          href={`/run?id=${r.id}`}
                          className="text-accent-700 font-medium hover:underline"
                        >
                          Inspect
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function DatasetWorkspacePage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-slate-500">Loading dataset workspace...</div>}>
      <DatasetWorkspaceInner />
    </Suspense>
  );
}
