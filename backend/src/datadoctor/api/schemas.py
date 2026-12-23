"""Request and response Pydantic schemas for the HTTP API."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class ErrorResponse(BaseModel):
    code: str
    message: str
    request_id: str
    detail: dict[str, Any] | None = None


class CreateDatasetRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=200)


class CreatePolicyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    columns: list[str] = Field(min_length=1, max_length=100)
    required: list[str] = Field(default_factory=list)
    key: list[str] = Field(default_factory=list)
    rules: list[dict[str, Any]] = Field(default_factory=list)


class CreateScanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    policy_revision_id: str = Field(min_length=1)


class UpdateFindingRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    review_status: Literal["open", "ignored"]
    review_reason: str | None = Field(default=None, max_length=1000)


class CreatePipelineRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=200)


class CompileGraphRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    graph: dict[str, Any]
    policy_version: int = Field(default=1, ge=1)
    input_columns: list[str] | None = None


class CreatePipelineRevisionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    policy_revision_id: str = Field(min_length=1)
    input_contract: dict[str, Any] | None = None
    recipe: dict[str, Any] | None = None
    graph: dict[str, Any] | None = None
    layout: dict[str, Any] | None = None


class CreatePreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    pipeline_revision_id: str = Field(min_length=1)


class ApplyPreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_digest: str = Field(min_length=1)
    expected_head_id: str = Field(min_length=1)


class CreateExportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    format: Literal["csv", "xlsx", "parquet", "report_json"]
    mode: Literal["standard", "spreadsheet_safe"] = "standard"


class RestoreVersionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source_version_id: str = Field(min_length=1)
    expected_head_id: str = Field(min_length=1)
