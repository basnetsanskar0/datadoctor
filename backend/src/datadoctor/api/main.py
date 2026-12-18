"""FastAPI application factory."""

from __future__ import annotations

import logging
import threading
import time
import uuid
from typing import Any

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from datadoctor import ENGINE_VERSION
from datadoctor.adapters.db import build_engine, build_session_factory, init_db
from datadoctor.adapters.storage import LocalFilesystemStorage, StorageAdapter
from datadoctor.api.routes.v1 import router as v1_router
from datadoctor.config import Settings
from datadoctor.services.errors import ServiceError


def create_app(
    *,
    settings: Settings | None = None,
    storage: StorageAdapter | None = None,
    check_startup: bool = True,
) -> FastAPI:
    cfg = settings or Settings()
    if check_startup:
        cfg.validate_safety()

    app = FastAPI(
        title="DataDoctor API",
        version=ENGINE_VERSION,
        description="Data quality diagnostics, previewed cleaning, and DataFlow pipelines.",
        docs_url="/api/docs" if cfg.app_mode == "local" else None,
        redoc_url=None,
    )

    engine = build_engine(cfg.database_url)
    if cfg.is_sqlite():
        init_db(engine)
    session_factory = build_session_factory(engine)
    store = storage or LocalFilesystemStorage(cfg.data_root / "objects")

    app.state.settings = cfg
    app.state.engine = engine
    app.state.session_factory = session_factory
    app.state.storage = store

    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.allowed_origin_list(),
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Idempotency-Key", "X-Request-Id"],
    )

    @app.middleware("http")
    async def attach_request_id(request: Request, call_next: Any) -> Any:
        req_id = request.headers.get("X-Request-Id") or str(uuid.uuid4())
        request.state.request_id = req_id
        response = await call_next(request)
        response.headers["X-Request-Id"] = req_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    @app.exception_handler(ServiceError)
    async def handle_service_error(request: Request, exc: ServiceError) -> JSONResponse:
        req_id = getattr(request.state, "request_id", str(uuid.uuid4()))
        body: dict[str, Any] = {
            "code": exc.code,
            "message": exc.message,
            "request_id": req_id,
        }
        if exc.detail is not None:
            body["detail"] = exc.detail
        return JSONResponse(status_code=exc.status_code, content=body)

    @app.get("/healthz")
    def healthz() -> dict[str, str]:
        return {"status": "ok", "mode": cfg.app_mode, "engine_version": ENGINE_VERSION}

    app.include_router(v1_router)

    if cfg.static_dir is not None:
        static_root = cfg.static_dir.resolve()
        if static_root.is_dir():
            next_assets = static_root / "_next"
            if next_assets.is_dir():
                app.mount("/_next", StaticFiles(directory=str(next_assets)), name="next_assets")

            @app.get("/{full_path:path}", include_in_schema=False)
            def serve_spa(full_path: str) -> FileResponse:
                rel = full_path.strip("/")
                candidates = [
                    static_root / rel,
                    static_root / rel / "index.html",
                    static_root / f"{rel}.html",
                ] if rel else [static_root / "index.html"]
                for cand in candidates:
                    try:
                        resolved = cand.resolve()
                    except OSError:
                        continue
                    if (
                        resolved.is_file()
                        and (resolved == static_root or static_root in resolved.parents)
                    ):
                        return FileResponse(resolved)
                not_found = static_root / "404.html"
                if not_found.is_file():
                    return FileResponse(not_found, status_code=404)
                return FileResponse(static_root / "index.html")

    if check_startup and cfg.inline_worker:
        from datadoctor.worker.execute import run_once

        logger = logging.getLogger("datadoctor.inline_worker")

        def _worker_loop() -> None:
            logger.info("Inline worker thread started (poll=%.2fs)", cfg.worker_poll_interval_seconds)
            while True:
                try:
                    did_work = run_once(session_factory, store, cfg)
                except Exception:
                    logger.exception("Unexpected error in inline worker thread")
                    did_work = False
                if not did_work:
                    time.sleep(cfg.worker_poll_interval_seconds)

        t = threading.Thread(target=_worker_loop, name="datadoctor-worker", daemon=True)
        t.start()

    return app


def get_app() -> FastAPI:
    return create_app()
