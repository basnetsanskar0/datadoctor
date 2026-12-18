"""FastAPI application factory."""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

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
    return app


def get_app() -> FastAPI:
    return create_app()
