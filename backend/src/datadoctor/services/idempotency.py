"""Idempotency-Key persistence and conflict detection."""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from datadoctor.adapters.db import IdempotencyKey, new_uuid
from datadoctor.core.canonical import sha256_canonical
from datadoctor.services.errors import ServiceError


def check_idempotency(
    session: Session,
    *,
    workspace_id: str,
    actor_id: str,
    operation: str,
    key: str | None,
    payload: Any,
) -> tuple[str | None, tuple[int, dict[str, Any]] | None]:
    """Return (request_hash, cached_(status, response)) if an idempotency key was supplied."""
    if not key:
        return None, None
    req_hash = sha256_canonical(payload)
    existing = session.scalars(
        select(IdempotencyKey).where(
            IdempotencyKey.workspace_id == workspace_id,
            IdempotencyKey.actor_id == actor_id,
            IdempotencyKey.operation == operation,
            IdempotencyKey.key == key,
        )
    ).first()
    if existing is None:
        return req_hash, None
    if existing.request_hash != req_hash:
        raise ServiceError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "Idempotency-Key was already used with a different request payload.",
        )
    return req_hash, (existing.status_code, dict(existing.response_json))


def save_idempotency(
    session: Session,
    *,
    workspace_id: str,
    actor_id: str,
    operation: str,
    key: str | None,
    request_hash: str | None,
    status_code: int,
    response_body: dict[str, Any],
) -> None:
    if not key or not request_hash:
        return
    rec = IdempotencyKey(
        id=new_uuid(),
        workspace_id=workspace_id,
        actor_id=actor_id,
        operation=operation,
        key=key,
        request_hash=request_hash,
        status_code=status_code,
        response_json=response_body,
    )
    session.add(rec)
