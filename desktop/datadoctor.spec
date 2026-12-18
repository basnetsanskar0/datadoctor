# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller spec for building the standalone DataDoctor desktop executable."""

from pathlib import Path
from PyInstaller.utils.hooks import collect_all, collect_submodules

ROOT = Path(SPECPATH).resolve().parent
WEB_OUT = ROOT / "apps" / "web" / "out"
EXAMPLES = ROOT / "examples"
ENTRY = ROOT / "backend" / "src" / "datadoctor" / "desktop.py"

if not WEB_OUT.is_dir():
    raise SystemExit(
        f"Static web export not found at {WEB_OUT}. "
        "Run `NEXT_STATIC_EXPORT=1 npm run build` in apps/web first."
    )

datas = [
    (str(WEB_OUT), "web_dist"),
    (str(EXAMPLES), "examples"),
]
binaries = []
hiddenimports = [
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "sqlalchemy.dialects.sqlite",
    "multipart",
    "python_multipart",
    "email.mime.multipart",
]

for pkg in ("polars", "webview", "clr_loader", "pythonnet", "pydantic"):
    try:
        p_datas, p_bins, p_hidden = collect_all(pkg)
        datas += p_datas
        binaries += p_bins
        hiddenimports += p_hidden
    except Exception:
        pass

hiddenimports += collect_submodules("datadoctor")

a = Analysis(
    [str(ENTRY)],
    pathex=[str(ROOT / "backend" / "src")],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=["pytest", "mypy", "ruff", "httpx", "tkinter", "matplotlib"],
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name="DataDoctor",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
