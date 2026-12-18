"""Runtime configuration and mode-safety startup checks."""

from __future__ import annotations

from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

AppMode = Literal["local", "public", "demo", "hosted"]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_mode: AppMode = Field(default="local", alias="APP_MODE")
    database_url: str = Field(
        default="sqlite:///./data/datadoctor.db",
        alias="DATABASE_URL",
    )
    storage_backend: Literal["local", "s3"] = Field(default="local", alias="STORAGE_BACKEND")
    data_root: Path = Field(default=Path("./data"), alias="DATA_ROOT")
    examples_dir: Path = Field(default=Path("./examples"), alias="EXAMPLES_DIR")
    static_dir: Path | None = Field(default=None, alias="STATIC_DIR")

    bind_host: str = Field(default="127.0.0.1", alias="BIND_HOST")
    bind_port: int = Field(default=8000, alias="BIND_PORT")

    max_upload_bytes: int = Field(default=10 * 1024 * 1024, alias="MAX_UPLOAD_BYTES")
    max_rows: int = Field(default=100_000, alias="MAX_ROWS")
    max_columns: int = Field(default=100, alias="MAX_COLUMNS")
    max_field_bytes: int = Field(default=64 * 1024, alias="MAX_FIELD_BYTES")

    preview_ttl_seconds: int = Field(default=3600, alias="PREVIEW_TTL_SECONDS")
    export_ttl_seconds: int = Field(default=3600, alias="EXPORT_TTL_SECONDS")
    demo_workspace_ttl_seconds: int = Field(default=86400, alias="DEMO_WORKSPACE_TTL_SECONDS")

    session_secret: str = Field(default="dev-insecure-local-only-secret", alias="SESSION_SECRET")
    allowed_origins: str = Field(default="http://127.0.0.1:3000,http://localhost:3000", alias="ALLOWED_ORIGINS")

    worker_concurrency: int = Field(default=1, alias="WORKER_CONCURRENCY")
    inline_worker: bool = Field(default=False, alias="INLINE_WORKER")
    job_timeout_seconds: int = Field(default=300, alias="JOB_TIMEOUT_SECONDS")
    lease_seconds: int = Field(default=60, alias="LEASE_SECONDS")
    worker_poll_interval_seconds: float = Field(default=0.5, alias="WORKER_POLL_INTERVAL_SECONDS")
    max_job_attempts: int = Field(default=3, alias="MAX_JOB_ATTEMPTS")

    def allowed_origin_list(self) -> list[str]:
        return [o.strip() for o in self.allowed_origins.split(",") if o.strip()]

    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")

    def validate_safety(self) -> None:
        """Refuse unsafe runtime combinations at boot."""
        if self.app_mode == "hosted":
            if self.is_sqlite():
                raise RuntimeError("Refusing to start in hosted mode with SQLite. Use PostgreSQL.")
            if self.session_secret in ("", "dev-insecure-local-only-secret") or len(self.session_secret) < 24:
                raise RuntimeError(
                    "Refusing to start in hosted mode without a strong SESSION_SECRET (>= 24 chars)."
                )
        if self.app_mode in ("demo", "public"):
            if self.session_secret in ("", "dev-insecure-local-only-secret") or len(self.session_secret) < 16:
                raise RuntimeError(
                    f"Refusing to start in {self.app_mode} mode without a configured SESSION_SECRET (>= 16 chars)."
                )
        if self.storage_backend == "s3":
            raise RuntimeError(
                "S3 storage backend is declared as an interface target; only 'local' filesystem "
                "storage is implemented in this release."
            )

    def resolved_examples_dir(self) -> Path:
        if self.examples_dir.exists():
            return self.examples_dir.resolve()
        # Fallback relative to repository root (backend/src/datadoctor/config.py -> repo/examples)
        candidate = Path(__file__).resolve().parents[3] / "examples"
        if candidate.exists():
            return candidate
        return self.examples_dir.resolve()
