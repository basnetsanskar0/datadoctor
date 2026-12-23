import type {
  DatasetDetail,
  DatasetListItem,
  EvidenceRecord,
  FindingItem,
  PipelineItem,
  PipelineRevision,
  PolicyBody,
  PolicyRevision,
  PreviewDetail,
  Recipe,
  RunEventItem,
  RunItem,
  ScanDetail,
  SessionInfo,
  TableProfile,
  VersionCompare,
  DatasetVersionSummary,
} from "./types";

export class ApiError extends Error {
  status: number;
  code: string;
  detail?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, detail?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    let body: { code?: string; message?: string; detail?: Record<string, unknown> } = {};
    try {
      body = await res.json();
    } catch {
      body = { code: "HTTP_ERROR", message: res.statusText || `HTTP ${res.status}` };
    }
    throw new ApiError(res.status, body.code || "HTTP_ERROR", body.message || "Request failed", body.detail);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getSession: () => request<SessionInfo>("/api/v1/session"),
  startDemoSession: () => request<{ workspace_id: string }>("/api/v1/sessions/demo", { method: "POST" }),
  getSamplePolicy: () => request<PolicyBody>("/api/v1/samples/policy"),

  listDatasets: () => request<{ datasets: DatasetListItem[] }>("/api/v1/datasets"),
  createDataset: (name: string) =>
    request<{ id: string; name: string }>("/api/v1/datasets", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  getDataset: (id: string) => request<DatasetDetail>(`/api/v1/datasets/${id}`),
  deleteDataset: (id: string) =>
    request<{ run_id: string }>(`/api/v1/datasets/${id}`, { method: "DELETE" }),

  uploadCsv: (datasetId: string, file: File, sheet = 1) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<{ run_id: string; state: string }>(`/api/v1/datasets/${datasetId}/uploads?sheet=${sheet}`, {
      method: "POST",
      body: fd,
    });
  },
  uploadCsvWithProgress: (
    datasetId: string,
    file: File,
    onProgress?: (pct: number) => void,
    sheet = 1
  ): Promise<{ run_id: string; state: string }> =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `/api/v1/datasets/${datasetId}/uploads?sheet=${sheet}`, true);
      xhr.withCredentials = true;
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && onProgress) {
          onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
        }
      };
      xhr.onload = () => {
        try {
          const parsed = JSON.parse(xhr.responseText || "{}");
          if (xhr.status >= 200 && xhr.status < 300) {
            onProgress?.(100);
            resolve(parsed);
          } else {
            reject(
              new ApiError(
                xhr.status,
                parsed.code || "HTTP_ERROR",
                parsed.message || xhr.statusText || `HTTP ${xhr.status}`,
                parsed.detail
              )
            );
          }
        } catch {
          reject(new ApiError(xhr.status, "HTTP_ERROR", xhr.statusText || `HTTP ${xhr.status}`));
        }
      };
      xhr.onerror = () => reject(new ApiError(0, "NETWORK_ERROR", "Network error while uploading file."));
      const fd = new FormData();
      fd.append("file", file);
      xhr.send(fd);
    }),
  ingestSample: (datasetId: string, sample: "orders" | "orders_feb" | "orders_drift") =>
    request<{ run_id: string; state: string }>(`/api/v1/datasets/${datasetId}/samples/${sample}`, {
      method: "POST",
    }),

  getVersion: (versionId: string) =>
    request<{
      version: DatasetVersionSummary;
      lineage: Record<string, string | null>;
      scans: { id: string; score: number | null; issue_count: number; needs_review: boolean; created_at: string }[];
    }>(`/api/v1/versions/${versionId}`),
  getVersionProfile: (versionId: string) => request<TableProfile>(`/api/v1/versions/${versionId}/profile`),
  getVersionRows: (versionId: string, cursor = 0, limit = 20) =>
    request<{
      columns: string[];
      rows: { record_id: number; values: Record<string, string> }[];
      total: number;
      next_cursor: number | null;
    }>(`/api/v1/versions/${versionId}/rows?cursor=${cursor}&limit=${limit}`),

  compareVersions: (datasetId: string, left: string, right: string) =>
    request<VersionCompare>(`/api/v1/datasets/${datasetId}/compare?left=${left}&right=${right}`),
  restoreVersion: (datasetId: string, sourceVersionId: string, expectedHeadId: string) =>
    request<DatasetVersionSummary>(`/api/v1/datasets/${datasetId}/restore`, {
      method: "POST",
      body: JSON.stringify({ source_version_id: sourceVersionId, expected_head_id: expectedHeadId }),
    }),

  createPolicy: (datasetId: string, policy: Omit<PolicyBody, "version">) =>
    request<PolicyRevision>(`/api/v1/datasets/${datasetId}/policies`, {
      method: "POST",
      body: JSON.stringify(policy),
    }),

  createScan: (versionId: string, policyRevisionId: string) =>
    request<{ run_id: string }>(`/api/v1/versions/${versionId}/scans`, {
      method: "POST",
      body: JSON.stringify({ policy_revision_id: policyRevisionId }),
    }),
  listVersionScans: (versionId: string) =>
    request<{ scans: { id: string; policy_revision_id: string; score: number | null; issue_count: number; needs_review: boolean; created_at: string }[] }>(
      `/api/v1/versions/${versionId}/scans`
    ),
  getScan: (scanId: string, filters?: { severity?: string; column?: string; code?: string }) => {
    const params = new URLSearchParams();
    if (filters?.severity) params.set("severity", filters.severity);
    if (filters?.column) params.set("column", filters.column);
    if (filters?.code) params.set("code", filters.code);
    const qs = params.toString();
    return request<ScanDetail>(`/api/v1/scans/${scanId}${qs ? `?${qs}` : ""}`);
  },
  getFindingRecords: (findingId: string, cursor = 0, limit = 50) =>
    request<{ records: EvidenceRecord[]; total: number; next_cursor: number | null }>(
      `/api/v1/findings/${findingId}/records?cursor=${cursor}&limit=${limit}`
    ),
  updateFinding: (findingId: string, review_status: "open" | "ignored", review_reason?: string) =>
    request<FindingItem>(`/api/v1/findings/${findingId}`, {
      method: "PATCH",
      body: JSON.stringify({ review_status, review_reason }),
    }),

  createPipeline: (datasetId: string, name: string) =>
    request<PipelineItem>(`/api/v1/datasets/${datasetId}/pipelines`, {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  createPipelineRevision: (
    pipelineId: string,
    payload: {
      policy_revision_id: string;
      recipe?: Recipe;
      graph?: unknown;
      layout?: unknown;
      input_contract?: { columns: string[] };
    }
  ) =>
    request<PipelineRevision>(`/api/v1/pipelines/${pipelineId}/revisions`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  compileGraph: (graph: unknown, input_columns?: string[]) =>
    request<{ recipe: Recipe; digest: string }>("/api/v1/pipelines/compile", {
      method: "POST",
      body: JSON.stringify({ graph, policy_version: 1, input_columns }),
    }),

  createPreview: (versionId: string, pipelineRevisionId: string) =>
    request<{ run_id: string }>(`/api/v1/versions/${versionId}/previews`, {
      method: "POST",
      body: JSON.stringify({ pipeline_revision_id: pipelineRevisionId }),
    }),
  getPreview: (previewId: string, cursor = 0, limit = 50) =>
    request<PreviewDetail>(`/api/v1/previews/${previewId}?cursor=${cursor}&limit=${limit}`),
  applyPreview: (previewId: string, expectedDigest: string, expectedHeadId: string, idemKey?: string) =>
    request<{ run_id: string | null; state: string; output_version_id: string | null; already_approved: boolean }>(
      `/api/v1/previews/${previewId}/apply`,
      {
        method: "POST",
        headers: idemKey ? { "Idempotency-Key": idemKey } : undefined,
        body: JSON.stringify({ expected_digest: expectedDigest, expected_head_id: expectedHeadId }),
      }
    ),

  createExport: (versionId: string, format: "csv" | "xlsx" | "parquet" | "report_json", mode: "standard" | "spreadsheet_safe" = "standard") =>
    request<{ export_id: string; run_id: string }>(`/api/v1/versions/${versionId}/exports`, {
      method: "POST",
      body: JSON.stringify({ format, mode }),
    }),

  listRuns: (datasetId?: string) =>
    request<{ runs: RunItem[] }>(`/api/v1/runs${datasetId ? `?dataset_id=${datasetId}` : ""}`),
  getRun: (runId: string, afterEvent = 0) =>
    request<{ run: RunItem; events: RunEventItem[] }>(`/api/v1/runs/${runId}?after_event=${afterEvent}`),
  retryRun: (runId: string) =>
    request<{ run_id: string }>(`/api/v1/runs/${runId}/retry`, { method: "POST" }),
};

export async function waitForRun(runId: string, timeoutMs = 30000): Promise<RunItem> {
  const start = Date.now();
  let delay = 250;
  while (Date.now() - start < timeoutMs) {
    const { run } = await api.getRun(runId);
    if (["succeeded", "failed", "blocked", "cancelled"].includes(run.state)) {
      return run;
    }
    await new Promise((r) => setTimeout(r, delay));
    delay = Math.min(1200, Math.round(delay * 1.25));
  }
  throw new Error("Timed out waiting for background run to finish. Check that the worker is running.");
}
