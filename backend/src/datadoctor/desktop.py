"""Native desktop launcher for DataDoctor using pywebview + embedded FastAPI."""

from __future__ import annotations

import argparse
import logging
import os
import secrets
import socket
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

import uvicorn

from datadoctor.api.main import create_app
from datadoctor.config import Settings

logger = logging.getLogger("datadoctor.desktop")


def _bundle_root() -> Path:
    """Return the PyInstaller extraction root when frozen, or the repo root in dev."""
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS)  # type: ignore[attr-defined]
    # backend/src/datadoctor/desktop.py -> repo root
    return Path(__file__).resolve().parents[3]


def _default_data_dir() -> Path:
    """Return persistent per-user application data directory."""
    override = os.environ.get("DATADOCTOR_DATA_DIR")
    if override:
        return Path(override).expanduser().resolve()
    if sys.platform == "win32":
        base = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        return Path(base) / "DataDoctor"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "DataDoctor"
    base = os.environ.get("XDG_DATA_HOME") or str(Path.home() / ".local" / "share")
    return Path(base) / "datadoctor"


def _find_free_port(host: str = "127.0.0.1") -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind((host, 0))
        return int(s.getsockname()[1])


def _load_or_create_secret(data_dir: Path) -> str:
    secret_file = data_dir / ".session_secret"
    if secret_file.is_file():
        val = secret_file.read_text(encoding="utf-8").strip()
        if len(val) >= 24:
            return val
    val = secrets.token_urlsafe(32)
    secret_file.write_text(val, encoding="utf-8")
    return val


def _wait_ready(url: str, timeout: float = 20.0) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.0) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            time.sleep(0.15)
    return False


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Launch DataDoctor desktop application.")
    parser.add_argument("--browser", action="store_true", help="Open in system browser instead of native window.")
    parser.add_argument("--port", type=int, default=0, help="Loopback port (0 = choose automatically).")
    parser.add_argument("--smoke-test", action="store_true", help="Start server, verify endpoints, and exit 0.")
    args = parser.parse_args(argv)

    root = _bundle_root()
    static_dir = root / "web_dist"
    if not static_dir.is_dir():
        static_dir = root / "apps" / "web" / "out"
    examples_dir = root / "examples"

    data_dir = _default_data_dir()
    data_dir.mkdir(parents=True, exist_ok=True)
    if sys.stdout is None:
        sys.stdout = open(data_dir / "desktop.log", "a", encoding="utf-8")
    if sys.stderr is None:
        sys.stderr = open(data_dir / "desktop.log", "a", encoding="utf-8")
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        stream=sys.stderr,
        force=True,
    )
    db_path = data_dir / "datadoctor.db"
    db_url = f"sqlite:///{db_path.as_posix()}"

    host = "127.0.0.1"
    port = args.port or _find_free_port(host)
    url = f"http://{host}:{port}"

    settings = Settings(
        APP_MODE="local",
        DATABASE_URL=db_url,
        STORAGE_BACKEND="local",
        DATA_ROOT=data_dir,
        EXAMPLES_DIR=examples_dir,
        STATIC_DIR=static_dir if static_dir.is_dir() else None,
        INLINE_WORKER=True,
        SESSION_SECRET=_load_or_create_secret(data_dir),
        ALLOWED_ORIGINS=f"{url},http://localhost:{port}",
        # Generous local desktop bounds
        MAX_UPLOAD_BYTES=100 * 1024 * 1024,
        MAX_ROWS=500_000,
    )

    app = create_app(settings=settings)
    config = uvicorn.Config(app, host=host, port=port, log_level="warning", log_config=None)
    server = uvicorn.Server(config)

    thread = threading.Thread(target=server.run, name="datadoctor-server", daemon=True)
    thread.start()

    if not _wait_ready(f"{url}/healthz", timeout=20.0):
        print("ERROR: DataDoctor backend failed to start.", file=sys.stderr)
        sys.exit(1)

    if args.smoke_test:
        from datadoctor.core.excel import export_xlsx_bytes, ingest_xlsx_bytes
        from datadoctor.core.ingest import ingest_csv_bytes

        fixture = ingest_csv_bytes((examples_dir / "orders.csv").read_bytes()).table
        assert ingest_xlsx_bytes(export_xlsx_bytes(fixture)).table.iter_records() == fixture.iter_records()
        for path in ("/healthz", "/api/v1/session", "/", "/dataset/", "/runs/", "/run/", "/version/"):
            with urllib.request.urlopen(f"{url}{path}", timeout=5.0) as resp:
                assert resp.status == 200, f"{path} returned {resp.status}"
        print(f"SMOKE_TEST_OK {url} static={static_dir.is_dir()} examples={examples_dir.is_dir()}")
        server.should_exit = True
        thread.join(timeout=3.0)
        return

    if args.browser:
        print(f"DataDoctor running at {url} (data stored in {data_dir}). Press Ctrl+C to quit.")
        webbrowser.open(url)
        try:
            while thread.is_alive():
                time.sleep(0.5)
        except KeyboardInterrupt:
            pass
    else:
        try:
            import webview

            webview.settings["ALLOW_DOWNLOADS"] = True
            webview.create_window(
                "DataDoctor",
                url,
                width=1360,
                height=860,
                min_size=(1024, 680),
                text_select=True,
            )
            webview.start(private_mode=False)
        except Exception as exc:
            logger.warning("Native window unavailable (%s); opening in default browser.", exc)
            print(f"DataDoctor running at {url}. Press Ctrl+C to quit.")
            webbrowser.open(url)
            try:
                while thread.is_alive():
                    time.sleep(0.5)
            except KeyboardInterrupt:
                pass

    server.should_exit = True
    thread.join(timeout=3.0)


if __name__ == "__main__":
    main()
