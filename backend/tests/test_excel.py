"""Excel compatibility and validation checks."""

import datetime as dt
from io import BytesIO

import pytest
from openpyxl import Workbook, load_workbook

from datadoctor.core.excel import export_xlsx_bytes, ingest_xlsx_bytes
from datadoctor.core.ingest import IngestError, IngestLimits, ingest_csv_bytes


def workbook_bytes(rows):
    book = Workbook()
    book.active.append(["Other sheet"])
    sheet = book.create_sheet("Orders")
    for row in rows:
        sheet.append(row)
    sheet["A2"].number_format = "0000"
    buf = BytesIO()
    book.save(buf)
    return buf.getvalue()


def test_sheet_selection_and_typed_values():
    raw = workbook_bytes(
        [["id", "day", "value", "notes", "optional"], [7, dt.date(2026, 1, 1), False, " café,\n東京 "]]
    )
    assert ingest_xlsx_bytes(raw).table.columns == ["Other sheet"]
    assert ingest_xlsx_bytes(raw, sheet=2).table.iter_records() == [
        (1, {"id": "0007", "day": "2026-01-01", "value": "FALSE", "notes": " café,\n東京 ", "optional": ""})
    ]


@pytest.mark.parametrize(
    "rows,code",
    [
        ([["id", "id"], [1, 2]], "DUPLICATE_HEADER"),
        ([["id", ""], [1, 2]], "EMPTY_HEADER"),
        ([["id"], ["=1+1"]], "EXCEL_CELL"),
        ([["id"], [1, 2]], "MALFORMED_ROW"),
        ([["__dd_private"], [1]], "RESERVED_COLUMN"),
    ],
)
def test_invalid_sheet(rows, code):
    with pytest.raises(IngestError) as exc:
        ingest_xlsx_bytes(workbook_bytes(rows), sheet=2)
    assert exc.value.code == code


def test_limit_and_format_errors():
    raw = workbook_bytes([["id"], [1]])
    for payload, sheet, limits, code in [
        (b"invalid", 1, None, "INVALID_XLSX"),
        (raw, 3, None, "INVALID_SHEET"),
        (raw, 2, IngestLimits(max_rows=0), "MAX_ROWS_EXCEEDED"),
        (raw, 2, IngestLimits(max_upload_bytes=1), "UPLOAD_TOO_LARGE"),
        (raw, 2, IngestLimits(max_field_bytes=1), "FIELD_TOO_LARGE"),
    ]:
        with pytest.raises(IngestError) as exc:
            ingest_xlsx_bytes(payload, limits, sheet)
        assert exc.value.code == code


def test_literal_text_round_trip():
    source = ingest_csv_bytes(b"id,notes\n0001,=1+1\n0002, paid \n0003,\n").table
    raw = export_xlsx_bytes(source)
    assert load_workbook(BytesIO(raw)).active["B2"].data_type == "s"
    assert ingest_xlsx_bytes(raw).table.iter_records() == source.iter_records()
