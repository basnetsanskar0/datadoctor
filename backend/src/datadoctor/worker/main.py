"""Standalone DataDoctor background worker entrypoint."""

from __future__ import annotations

import logging
import signal
import time

from datadoctor.adapters.db import build_engine, build_session_factory, init_db
from datadoctor.adapters.storage import LocalFilesystemStorage
from datadoctor.config import Settings
from datadoctor.worker.execute import run_once

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("datadoctor.worker")


def main() -> None:
    settings = Settings()
    settings.validate_safety()
    engine = build_engine(settings.database_url)
    if settings.is_sqlite():
        init_db(engine)
    factory = build_session_factory(engine)
    storage = LocalFilesystemStorage(settings.data_root / "objects")

    stop = False

    def _handle_signal(_signum: int, _frame: object) -> None:
        nonlocal stop
        logger.info("Shutdown signal received; finishing current job.")
        stop = True

    signal.signal(signal.SIGINT, _handle_signal)
    signal.signal(signal.SIGTERM, _handle_signal)

    logger.info("Worker started (mode=%s, poll=%.2fs)", settings.app_mode, settings.worker_poll_interval_seconds)
    while not stop:
        try:
            did_work = run_once(factory, storage, settings)
        except Exception:
            logger.exception("Unexpected error in worker loop")
            did_work = False
        if not did_work:
            time.sleep(settings.worker_poll_interval_seconds)
    logger.info("Worker stopped.")


if __name__ == "__main__":
    main()
