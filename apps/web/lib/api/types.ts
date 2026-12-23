export interface SessionInfo {
  mode: "local" | "public" | "demo" | "hosted";
  workspace_id: string;
  workspace_name: string;
  user_id: string;
  role: string;
  is_demo: boolean;
  expires_at: string | null;
  uploads_enabled: boolean;
  limits: {
    max_upload_bytes: number;
    max_rows: number;
    max_columns: number;
    preview_ttl_seconds: number;
    export_ttl_seconds: number;
  };
  engine_version: string;
}

export interface DatasetVersionSummary {
  id: string;
  dataset_id: string;
  sequence: number;
  parent_version_id: string | null;
  restored_from_version_id: string | null;
  kind: "upload" | "cleaned" | "restored";
  row_count: number;
  schema: {
    columns: string[];
    worksheet?: number;
    encoding?: string;
    delimiter?: string;
    sha256?: string;
  };
  source_filename: string | null;
  produced_by_run_id: string | null;
  is_current: boolean;
  created_at: string;
}

export interface ScanBrief {
  id: string;
  policy_revision_id?: string;
  score: number | null;
  issue_count: number;
  needs_review: boolean;
  rows_count?: number;
  created_at?: string;
}

export interface DatasetListItem {
  is_sample?: boolean;
  id: string;
  name: string;
  current_version_id: string | null;
  version_count: number;
  current_version: DatasetVersionSummary | null;
  latest_scan: ScanBrief | null;
  created_at: string;
  updated_at: string;
}

export type PolicyRule =
  | { field: string; kind: "iso_date"; id?: string }
  | { field: string; kind: "nonnegative_money"; id?: string }
  | { field: string; kind: "one_of"; values: string[]; id?: string };

export interface PolicyBody {
  version?: number;
  columns: string[];
  required: string[];
  key: string[];
  rules: PolicyRule[];
}

export interface PolicyRevision {
  id: string;
  dataset_id: string;
  revision: number;
  rules: PolicyBody;
  digest: string;
  created_at: string;
}

export type RecipeStep =
  | { id: string; op: "trim"; column: string }
  | { id: string; op: "map_exact"; column: string; mapping: Record<string, string> }
  | { id: string; op: "dedupe_exact"; keep: "first" };

export interface Recipe {
  schema_version: 1;
  policy_version: number;
  steps: RecipeStep[];
}

export interface PipelineRevision {
  id: string;
  pipeline_id: string;
  revision: number;
  policy_revision_id: string;
  recipe: Recipe;
  layout: { nodes?: Record<string, { x: number; y: number }> } | null;
  input_contract: { columns: string[] };
  engine_version: string;
  digest: string;
  created_at: string;
}

export interface PipelineItem {
  id: string;
  dataset_id?: string;
  name: string;
  created_at: string;
  revisions: PipelineRevision[];
}

export interface RunItem {
  id: string;
  dataset_id: string;
  kind: "ingest" | "scan" | "preview" | "publish" | "export" | "delete_dataset";
  state: "queued" | "running" | "succeeded" | "failed" | "blocked" | "cancelled";
  stage: string;
  attempt: number;
  max_attempts: number;
  engine_version: string;
  input_version_id: string | null;
  policy_revision_id: string | null;
  pipeline_revision_id: string | null;
  preview_id: string | null;
  export_job_id: string | null;
  result_version_id: string | null;
  result_scan_id: string | null;
  result_preview_id: string | null;
  error_code: string | null;
  error_message: string | null;
  error_detail: SchemaDiff | Record<string, unknown> | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
}

export interface RunEventItem {
  event_no: number;
  stage: string;
  message_code: string;
  counts: Record<string, unknown> | null;
  created_at: string;
}

export interface DatasetDetail {
  id: string;
  name: string;
  current_version_id: string | null;
  created_at: string;
  updated_at: string;
  versions: DatasetVersionSummary[];
  policies: PolicyRevision[];
  pipelines: PipelineItem[];
  recent_runs: RunItem[];
}

export interface DimensionScore {
  name: "completeness" | "validity" | "uniqueness";
  passed: number;
  eligible: number;
  status: "assessed" | "not_assessed";
  percent: number | null;
  definition: string;
}

export interface ScoreSummary {
  dimensions: Record<string, DimensionScore>;
  overall: number | null;
  coverage_assessed: number;
  coverage_total: number;
}

export interface SuggestedStep {
  label: string;
  reason: string;
  step: Omit<RecipeStep, "id"> & { op: string };
}

export interface FindingItem {
  id: string;
  scan_id: string;
  rule_id: string;
  code: string;
  severity: "error" | "warning" | "info";
  column: string | null;
  affected_count: number;
  eligible_count: number;
  message: string;
  risk: string;
  suggested_steps: SuggestedStep[];
  review_status: "open" | "ignored";
  review_reason: string | null;
  created_at: string;
}

export interface ScanDetail {
  id: string;
  dataset_id: string;
  version_id: string | null;
  policy_revision_id: string;
  engine_version: string;
  rows_count: number;
  score: number | null;
  score_summary: ScoreSummary;
  issue_count: number;
  needs_review: boolean;
  created_at: string;
  findings: FindingItem[];
}

export interface EvidenceRecord {
  record_id: number;
  field: string | null;
  value: string | null;
  first_record_id: number | null;
  detail: string;
}

export interface ColumnProfile {
  name: string;
  present_count: number;
  missing_count: number;
  distinct_count: number;
  candidate_type: string;
  type_confidence: number;
  examples: string[];
  top_categories: { value: string; count: number }[];
  numeric_stats: {
    valid_count: number;
    parse_failures: number;
    min: string | null;
    max: string | null;
    median: string | null;
    q1: string | null;
    q3: string | null;
  } | null;
  has_leading_zeros: boolean;
  is_unique_when_present: boolean;
}

export interface TableProfile {
  row_count: number;
  column_count: number;
  columns: ColumnProfile[];
  suggested_key: string[];
  sampled: boolean;
}

export interface PreviewChange {
  step: string;
  record: number;
  field?: string;
  before?: string;
  after?: string;
  removed?: boolean;
  retained?: number;
}

export interface StepSummary {
  step_id: string;
  op: string;
  rows_in: number;
  rows_out: number;
  changes_count: number;
  rows_removed: number;
  explanation: {
    step_id: string;
    op: string;
    action_label: string;
    affected_count: number;
    rows_removed: number;
    potential_loss: string;
    example: string | null;
  };
}

export interface PreviewDetail {
  id: string;
  dataset_id: string;
  base_version_id: string;
  policy_revision_id: string;
  pipeline_revision_id: string;
  state: "ready" | "approved" | "published" | "expired" | "stale";
  before: {
    rows: number;
    score: number | null;
    issues: number;
    score_summary: ScoreSummary;
  };
  after: {
    rows: number;
    score: number | null;
    issues: number;
    needs_review: boolean;
    score_summary: ScoreSummary;
  };
  step_summaries: StepSummary[];
  changes: PreviewChange[];
  changes_total: number;
  next_cursor: number | null;
  after_findings: Omit<FindingItem, "id" | "scan_id" | "review_status" | "review_reason" | "created_at">[];
  after_issues: { record: number; code: string; field?: string; first?: number }[];
  digest: string;
  expires_at: string;
  output_version_id: string | null;
  created_at: string;
}

export interface SchemaDiff {
  compatible: boolean;
  code: string | null;
  expected_columns: string[];
  incoming_columns: string[];
  missing_columns: string[];
  added_columns: string[];
  reordered: boolean;
  message: string;
}

export interface VersionCompare {
  left_version_id: string;
  right_version_id: string;
  left_rows: number;
  right_rows: number;
  same_source_lineage: boolean;
  schema_diff: SchemaDiff;
  changed_cells: { record: number; field: string; before: string; after: string }[];
  changed_cells_total: number;
  removed_records: number[];
  removed_records_total: number;
  added_records: number[];
  added_records_total: number;
}
