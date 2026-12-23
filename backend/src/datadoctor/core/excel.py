"""Single-sheet Excel adapter for the string-preserving table engine."""

from __future__ import annotations

import csv
import io
import re
from datetime import datetime, time
from zipfile import ZipFile

from openpyxl import Workbook, load_workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.styles import Font, PatternFill

from datadoctor.core.canonical import sha256_bytes
from datadoctor.core.ingest import IngestError, IngestLimits, IngestResult, Table, ingest_csv_bytes

XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
MAX_EXPANDED = 64 * 1024 * 1024


def _text(cell) -> str:
    value = cell.value
    if value is None:
        return ""
    if cell.data_type in ("f", "e"):
        raise IngestError("EXCEL_CELL", f"Replace formulas and errors with values first ({cell.coordinate}).")
    if isinstance(value, datetime) and value.time() == time.min:
        return value.date().isoformat()
    if hasattr(value, "isoformat"):
        return str(value.isoformat())
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, int) and re.fullmatch(r"0{2,32}", cell.number_format):
        return str(value).zfill(len(cell.number_format))
    return str(value)


def ingest_xlsx_bytes(raw: bytes, limits: IngestLimits | None = None, sheet: int = 1) -> IngestResult:
    lim = limits or IngestLimits()
    if len(raw) > lim.max_upload_bytes:
        raise IngestError("UPLOAD_TOO_LARGE", "Workbook exceeds the upload limit.")
    try:
        with ZipFile(io.BytesIO(raw)) as archive:
            entries = archive.infolist()
            if len(entries) > 2000 or sum(e.file_size for e in entries) > MAX_EXPANDED:
                raise IngestError("WORKBOOK_TOO_LARGE", "Workbook exceeds the expanded size or file count limit.")
            if any(e.flag_bits & 1 or e.filename.lower().endswith("vbaproject.bin") for e in entries):
                raise IngestError("INVALID_XLSX", "Use an unencrypted, macro-free XLSX file.")
        book = load_workbook(io.BytesIO(raw), read_only=True, keep_links=False)
        try:
            if not 1 <= sheet <= len(book.worksheets):
                raise IngestError("INVALID_SHEET", f"Choose a worksheet from 1 to {len(book.worksheets)}.")
            ws = book.worksheets[sheet - 1]
            ws.reset_dimensions()
            stream = io.StringIO(newline="")
            writer = csv.writer(stream)
            width = 0
            for number, row in enumerate(ws.iter_rows(), 1):
                if number > lim.max_rows + 1:
                    raise IngestError("MAX_ROWS_EXCEEDED", "Worksheet exceeds the row limit.")
                if len(row) > lim.max_columns:
                    raise IngestError("MAX_COLUMNS_EXCEEDED", "Worksheet exceeds the column limit.")
                values = [_text(c) for c in row]
                if number == 1:
                    width = len(values)
                if len(values) > width:
                    raise IngestError("MALFORMED_ROW", f"Row {number} extends beyond the header.")
                if any(len(v.encode()) > lim.max_field_bytes for v in values):
                    raise IngestError("FIELD_TOO_LARGE", f"Cell exceeds field limit in row {number}.")
                writer.writerow(values + [""] * (width - len(values)))
                if stream.tell() > MAX_EXPANDED:
                    raise IngestError("WORKBOOK_TOO_LARGE", "Expanded sheet exceeds the text limit.")
            payload = stream.getvalue().encode()
            if len(payload) > MAX_EXPANDED:
                raise IngestError("WORKBOOK_TOO_LARGE", "Expanded sheet exceeds the text limit.")
            table = ingest_csv_bytes(payload, lim.model_copy(update={"max_upload_bytes": MAX_EXPANDED})).table
            return IngestResult(table, sha256_bytes(raw), len(raw), "xlsx", "")
        finally:
            book.close()
    except IngestError:
        raise
    except Exception as exc:
        raise IngestError(
            "INVALID_XLSX", "Cannot read workbook. Save an unencrypted .xlsx with headers in row 1."
        ) from exc


def export_xlsx_bytes(table: Table) -> bytes:
    """Write only text cells, including formula-like user input and IDs."""
    book = Workbook(write_only=True)
    ws = book.create_sheet("Data")
    ws.freeze_panes = "A2"
    from openpyxl.utils import get_column_letter

    for i, col in enumerate(table.columns, 1):
        ws.column_dimensions[get_column_letter(i)].width = min(48, max(18, len(col) + 5))
    ws.auto_filter.ref = f"A1:{get_column_letter(len(table.columns))}{table.row_count + 1}"

    def cells(values, header=False):
        for value in values:
            if len(value) > 32767 or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", value):
                raise IngestError("EXCEL_LIMIT", "A cell cannot be represented in Excel. Export CSV instead.")
            cell = WriteOnlyCell(ws, value=value)
            cell.data_type = "s"
            if header:
                cell.font = Font(bold=True, color="FFFFFF")
                cell.fill = PatternFill("solid", fgColor="164F47")
            yield cell

    ws.append(cells(table.columns, True))
    for row in table.df.select(table.columns).iter_rows():
        ws.append(cells(row))
    buf = io.BytesIO()
    book.save(buf)
    return buf.getvalue()
