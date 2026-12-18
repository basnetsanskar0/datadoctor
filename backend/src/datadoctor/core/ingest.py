"""String-preserving CSV ingestion and Polars Table representation with source ordinals."""

from __future__ import annotations

import csv
import io
from dataclasses import dataclass

import polars as pl
from pydantic import BaseModel, ConfigDict, Field

from datadoctor.core.canonical import sha256_bytes

ORDINAL_COL = "__dd_record_id__"
RESERVED_PREFIX = "__dd_"


class IngestError(ValueError):
    """Structured error raised when CSV bytes fail safety or format validation."""

    def __init__(self, code: str, message: str, record: int | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.record = record


class IngestLimits(BaseModel):
    model_config = ConfigDict(extra="forbid")

    max_upload_bytes: int = Field(default=10 * 1024 * 1024, ge=1)
    max_rows: int = Field(default=100_000, ge=0)
    max_columns: int = Field(default=100, ge=1)
    max_field_bytes: int = Field(default=64 * 1024, ge=1)


@dataclass(frozen=True)
class Table:
    """Immutable tabular snapshot backed by a Polars DataFrame.

    The DataFrame always includes ORDINAL_COL (pl.Int64, 1-based source data record
    ordinal) followed by business columns stored strictly as non-null pl.String.
    """

    df: pl.DataFrame
    columns: list[str]

    @property
    def row_count(self) -> int:
        return self.df.height

    def iter_records(self) -> list[tuple[int, dict[str, str]]]:
        """Return (ordinal, row_dict) pairs preserving exact string values."""
        if self.df.height == 0:
            return []
        records: list[tuple[int, dict[str, str]]] = []
        for row in self.df.iter_rows(named=True):
            ordinal = int(row[ORDINAL_COL])
            records.append((ordinal, {col: str(row[col]) for col in self.columns}))
        return records

    def to_parquet_bytes(self) -> bytes:
        buf = io.BytesIO()
        self.df.write_parquet(buf)
        return buf.getvalue()

    @classmethod
    def from_parquet_bytes(cls, data: bytes) -> Table:
        df = pl.read_parquet(io.BytesIO(data))
        if ORDINAL_COL not in df.columns:
            raise IngestError("INVALID_SNAPSHOT", "Parquet snapshot missing internal ordinal column")
        business_cols = [c for c in df.columns if c != ORDINAL_COL]
        return cls(df=df, columns=business_cols)

    @classmethod
    def from_records(cls, columns: list[str], records: list[tuple[int, dict[str, str]]]) -> Table:
        schema: dict[str, pl.DataType] = {ORDINAL_COL: pl.Int64()}
        for col in columns:
            schema[col] = pl.String()
        if not records:
            return cls(df=pl.DataFrame(schema=schema), columns=list(columns))
        data: dict[str, list[object]] = {ORDINAL_COL: [n for n, _ in records]}
        for col in columns:
            data[col] = [row[col] for _, row in records]
        return cls(df=pl.DataFrame(data, schema=schema), columns=list(columns))

    def slice_rows(self, offset: int, limit: int) -> list[dict[str, object]]:
        """Return a bounded page of rows including record_id and column values."""
        sub = self.df.slice(offset, limit)
        out: list[dict[str, object]] = []
        for row in sub.iter_rows(named=True):
            out.append(
                {
                    "record_id": int(row[ORDINAL_COL]),
                    "values": {col: str(row[col]) for col in self.columns},
                }
            )
        return out


@dataclass(frozen=True)
class IngestResult:
    table: Table
    sha256: str
    size_bytes: int
    encoding: str
    delimiter: str


def ingest_csv_bytes(raw: bytes, limits: IngestLimits | None = None) -> IngestResult:
    """Validate and parse UTF-8 CSV bytes into a string-preserving Polars Table.

    Rules:
    - UTF-8 with optional BOM, strict decoding.
    - Comma delimiter, standard CSV quoting (RFC 4180).
    - Preserves leading zeros, whitespace, Unicode, quoted commas, and embedded newlines.
    - Rejects empty files, duplicate/empty/reserved headers, malformed row lengths,
      and inputs exceeding configured limits.
    - Allows an empty dataset (header row only, 0 data records).
    """
    lim = limits or IngestLimits()
    size_bytes = len(raw)
    if size_bytes > lim.max_upload_bytes:
        raise IngestError(
            "UPLOAD_TOO_LARGE",
            f"File size {size_bytes} bytes exceeds limit of {lim.max_upload_bytes} bytes.",
        )
    if size_bytes == 0:
        raise IngestError("EMPTY_FILE", "Uploaded CSV file is empty.")

    has_bom = raw.startswith(b"\xef\xbb\xbf")
    try:
        text = raw.decode("utf-8-sig", errors="strict")
    except UnicodeDecodeError as exc:
        raise IngestError(
            "INVALID_ENCODING",
            f"File must be valid UTF-8 (decode failed at byte offset {exc.start}).",
        ) from exc

    # Ensure Python's csv module can read fields up to at least max_field_bytes + 1
    # so we raise our own readable error rather than a generic _csv.Error.
    prev_limit = csv.field_size_limit()
    target_limit = max(lim.max_field_bytes * 4, prev_limit)
    try:
        csv.field_size_limit(target_limit)
    except OverflowError:
        csv.field_size_limit(2**31 - 1)

    try:
        reader = csv.reader(io.StringIO(text, newline=""), delimiter=",", quotechar='"', strict=True)
        try:
            header = next(reader)
        except StopIteration as exc:
            raise IngestError("EMPTY_FILE", "Uploaded CSV file contains no header row.") from exc
        except csv.Error as exc:
            raise IngestError("MALFORMED_CSV", f"Malformed CSV header: {exc}") from exc

        if not header:
            raise IngestError("EMPTY_HEADER", "CSV header row is empty.")
        if len(header) > lim.max_columns:
            raise IngestError(
                "MAX_COLUMNS_EXCEEDED",
                f"CSV has {len(header)} columns; limit is {lim.max_columns}.",
            )

        seen_headers: set[str] = set()
        for idx, col in enumerate(header, start=1):
            if len(col.encode("utf-8")) > lim.max_field_bytes:
                raise IngestError(
                    "FIELD_TOO_LARGE",
                    f"Header column {idx} exceeds maximum field size of {lim.max_field_bytes} bytes.",
                )
            if not col.strip():
                raise IngestError("EMPTY_HEADER", f"Header column {idx} is empty.")
            if col.startswith(RESERVED_PREFIX):
                raise IngestError(
                    "RESERVED_COLUMN",
                    f"Header column '{col}' uses reserved prefix '{RESERVED_PREFIX}'.",
                )
            if col in seen_headers:
                raise IngestError("DUPLICATE_HEADER", f"Duplicate header column '{col}'.")
            seen_headers.add(col)

        expected_len = len(header)
        ordinals: list[int] = []
        col_buffers: list[list[str]] = [[] for _ in range(expected_len)]
        row_num = 0

        while True:
            try:
                raw_row = next(reader)
            except StopIteration:
                break
            except csv.Error as exc:
                raise IngestError(
                    "MALFORMED_CSV",
                    f"Malformed CSV near record {row_num + 1}: {exc}",
                    record=row_num + 1,
                ) from exc

            row_num += 1
            if row_num > lim.max_rows:
                raise IngestError(
                    "MAX_ROWS_EXCEEDED",
                    f"CSV exceeds maximum allowed row count of {lim.max_rows}.",
                    record=row_num,
                )
            if len(raw_row) != expected_len:
                raise IngestError(
                    "MALFORMED_ROW",
                    f"Record {row_num} has {len(raw_row)} fields; expected {expected_len}.",
                    record=row_num,
                )
            for c_idx, cell in enumerate(raw_row):
                if len(cell.encode("utf-8")) > lim.max_field_bytes:
                    raise IngestError(
                        "FIELD_TOO_LARGE",
                        f"Record {row_num}, column '{header[c_idx]}' exceeds {lim.max_field_bytes} bytes.",
                        record=row_num,
                    )
                col_buffers[c_idx].append(cell)
            ordinals.append(row_num)
    finally:
        csv.field_size_limit(prev_limit)

    schema: dict[str, pl.DataType] = {ORDINAL_COL: pl.Int64()}
    data: dict[str, list[object]] = {ORDINAL_COL: list(ordinals)}
    for c_idx, col in enumerate(header):
        schema[col] = pl.String()
        data[col] = list(col_buffers[c_idx])

    df = pl.DataFrame(data, schema=schema)
    return IngestResult(
        table=Table(df=df, columns=list(header)),
        sha256=sha256_bytes(raw),
        size_bytes=size_bytes,
        encoding="utf-8-sig" if has_bom else "utf-8",
        delimiter=",",
    )
