"""Export helpers for faithful CSV, spreadsheet-safe CSV, Parquet, and reports."""

from __future__ import annotations

import csv
import io
import re
from typing import Literal

from datadoctor.core.ingest import Table

FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")
NUMERIC_RE = re.compile(r"^-?[0-9]+(?:\.[0-9]+)?$")


def _escape_spreadsheet_cell(value: str) -> str:
    """Neutralize spreadsheet formula triggers while keeping legitimate numbers numeric."""
    if not value:
        return value
    if value[0] in FORMULA_PREFIXES:
        # Leave plain negative numbers (e.g., -12.50) untouched so spreadsheets keep them numeric
        if value[0] == "-" and NUMERIC_RE.match(value):
            return value
        return "'" + value
    return value


def export_csv_bytes(
    table: Table,
    *,
    columns: list[str] | None = None,
    mode: Literal["standard", "spreadsheet_safe"] = "standard",
) -> bytes:
    """Serialize a Table to UTF-8 CSV bytes without internal ordinal column."""
    fieldnames = list(columns) if columns is not None else list(table.columns)
    buf = io.StringIO(newline="")
    writer = csv.DictWriter(buf, fieldnames=fieldnames, lineterminator="\n")
    writer.writeheader()
    for _, row in table.iter_records():
        if mode == "spreadsheet_safe":
            writer.writerow({c: _escape_spreadsheet_cell(row[c]) for c in fieldnames})
        else:
            writer.writerow({c: row[c] for c in fieldnames})
    return buf.getvalue().encode("utf-8")


def export_parquet_bytes(table: Table) -> bytes:
    """Serialize a Table (including internal ordinal column) to Parquet bytes."""
    return table.to_parquet_bytes()
