"""Strict policy and value-rule domain models."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from datadoctor.core.canonical import sha256_canonical


class IsoDateRule(BaseModel):
    model_config = ConfigDict(extra="forbid")

    field: str = Field(min_length=1)
    kind: Literal["iso_date"]
    id: str | None = None

    @property
    def rule_id(self) -> str:
        return self.id or f"rule:{self.field}:{self.kind}"


class NonnegativeMoneyRule(BaseModel):
    model_config = ConfigDict(extra="forbid")

    field: str = Field(min_length=1)
    kind: Literal["nonnegative_money"]
    id: str | None = None

    @property
    def rule_id(self) -> str:
        return self.id or f"rule:{self.field}:{self.kind}"


class OneOfRule(BaseModel):
    model_config = ConfigDict(extra="forbid")

    field: str = Field(min_length=1)
    kind: Literal["one_of"]
    values: list[str] = Field(min_length=1, max_length=1000)
    id: str | None = None

    @field_validator("values")
    @classmethod
    def _unique_values(cls, v: list[str]) -> list[str]:
        if len(set(v)) != len(v):
            raise ValueError("one_of values must be unique")
        return v

    @property
    def rule_id(self) -> str:
        return self.id or f"rule:{self.field}:{self.kind}"


PolicyRule = Annotated[
    IsoDateRule | NonnegativeMoneyRule | OneOfRule,
    Field(discriminator="kind"),
]


class Policy(BaseModel):
    """Confirmed rule policy for a dataset."""

    model_config = ConfigDict(extra="forbid")

    version: int = Field(ge=1, default=1)
    columns: list[str] = Field(min_length=1, max_length=100)
    required: list[str] = Field(default_factory=list)
    key: list[str] = Field(default_factory=list)
    rules: list[PolicyRule] = Field(default_factory=list)

    @field_validator("columns")
    @classmethod
    def _valid_columns(cls, v: list[str]) -> list[str]:
        cleaned = [c.strip() for c in v]
        if any(not c for c in cleaned):
            raise ValueError("Column names must be non-empty")
        if len(set(v)) != len(v):
            raise ValueError("Column names must be unique")
        return v

    @model_validator(mode="after")
    def _check_references(self) -> Policy:
        col_set = set(self.columns)
        for col in self.required:
            if col not in col_set:
                raise ValueError(f"Required column '{col}' is not in policy columns")
        if len(set(self.required)) != len(self.required):
            raise ValueError("Required columns must be unique")
        for col in self.key:
            if col not in col_set:
                raise ValueError(f"Key column '{col}' is not in policy columns")
        if len(set(self.key)) != len(self.key):
            raise ValueError("Key columns must be unique")
        for rule in self.rules:
            if rule.field not in col_set:
                raise ValueError(f"Rule field '{rule.field}' is not in policy columns")
        return self

    def digest(self) -> str:
        """Return canonical SHA-256 digest of this policy."""
        return sha256_canonical(self.model_dump(mode="json", exclude_none=True))


def load_policy(path: Path) -> Policy:
    """Load and validate a policy JSON file."""
    data = json.loads(path.read_text(encoding="utf-8"))
    return Policy.model_validate(data)
