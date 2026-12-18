"""Durable job queue claiming, heartbeats, lease reclamation, and progress events."""

from __future__ import annotations

import datetime as dt
import secrets
from typing import Any

from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session, sessionmaker

from datadoctor.adapters.db import Run, RunEvent, ensure_utc, session_scope, utcnow


def append_run_event(
    session: Session,
    run: Run,
    stage: str,
    message_code: str,
    counts: dict[str, Any] | None = None,
) -> RunEvent:
    """Append an ordered, value-free progress event for a run."""
    max_no = session.scalar(
        select(func.coalesce(func.max(RunEvent.event_no), 0)).where(RunEvent.run_id == run.id)
    )
    ev = RunEvent(
        workspace_id=run.workspace_id,
        run_id=run.id,
        event_no=int(max_no or 0) + 1,
        stage=stage,
        message_code=message_code,
        counts_json=counts,
    )
    session.add(ev)
    run.stage = stage
    return ev


def claim_next_run(
    factory: sessionmaker[Session],
    *,
    lease_seconds: int = 60,
    is_sqlite: bool = False,
) -> tuple[str, str] | None:
    """Claim the oldest eligible queued run (or reclaim an expired running lease).

    Uses SELECT ... FOR UPDATE SKIP LOCKED on PostgreSQL.
    On SQLite (local/test fallback), uses an atomic conditional UPDATE.
    Returns (run_id, lease_token) or None if queue is empty.
    """
    now = utcnow()
    lease_until = now + dt.timedelta(seconds=lease_seconds)
    token = secrets.token_hex(24)

    with session_scope(factory) as session:
        eligible = or_(
            (Run.state == "queued") & (Run.available_at <= now),
            (Run.state == "running") & (Run.lease_until <= now),
        )
        stmt = (
            select(Run)
            .where(eligible)
            .order_by(Run.available_at.asc(), Run.created_at.asc())
            .limit(1)
        )
        if not is_sqlite:
            stmt = stmt.with_for_update(skip_locked=True)

        run = session.scalars(stmt).first()
        if run is None:
            return None

        if is_sqlite:
            prev_attempt = run.attempt
            prev_state = run.state
            res = session.execute(
                update(Run)
                .where(Run.id == run.id, Run.state == prev_state, Run.attempt == prev_attempt)
                .values(
                    state="running",
                    attempt=prev_attempt + 1,
                    lease_token=token,
                    lease_until=lease_until,
                    started_at=run.started_at or now,
                    last_heartbeat_at=now,
                    stage="claimed",
                )
            )
            if res.rowcount != 1:
                return None
            session.refresh(run)
        else:
            run.state = "running"
            run.attempt += 1
            run.lease_token = token
            run.lease_until = lease_until
            if run.started_at is None:
                run.started_at = now
            run.last_heartbeat_at = now

        append_run_event(session, run, "claimed", "RUN_CLAIMED", {"attempt": run.attempt})
        return run.id, token


def heartbeat_run(
    factory: sessionmaker[Session],
    run_id: str,
    lease_token: str,
    *,
    lease_seconds: int = 60,
    stage: str | None = None,
) -> bool:
    """Extend lease only if lease_token matches and run is still running."""
    now = utcnow()
    with session_scope(factory) as session:
        run = session.get(Run, run_id)
        if run is None or run.state != "running" or run.lease_token != lease_token:
            return False
        run.lease_until = now + dt.timedelta(seconds=lease_seconds)
        run.last_heartbeat_at = now
        if stage:
            run.stage = stage
        return True


def is_lease_active(session: Session, run: Run, lease_token: str) -> bool:
    if run.state != "running" or run.lease_token != lease_token:
        return False
    lu = ensure_utc(run.lease_until)
    if lu is not None and lu < utcnow():
        return False
    return True
