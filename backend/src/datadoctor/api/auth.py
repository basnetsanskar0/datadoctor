"""Session authentication and workspace authorization.

Never trust a client-supplied workspace ID header or body field.
Workspace membership is always derived from a verified signed session cookie
or, in APP_MODE=local, the single local development workspace.
"""

from __future__ import annotations

import datetime as dt
import secrets
from dataclasses import dataclass

from fastapi import Depends, Request, Response
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer
from sqlalchemy import select
from sqlalchemy.orm import Session

from datadoctor.adapters.db import Membership, Workspace, ensure_utc, new_uuid, utcnow
from datadoctor.config import Settings
from datadoctor.services.errors import ServiceError

SESSION_COOKIE = "dd_session"
LOCAL_WORKSPACE_NAME = "Local development workspace"
LOCAL_USER_ID = "local-owner"
MUTATING_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


@dataclass(frozen=True)
class AuthContext:
    workspace_id: str
    workspace_name: str
    user_id: str
    role: str
    is_demo: bool
    expires_at: dt.datetime | None


def _serializer(settings: Settings) -> URLSafeTimedSerializer:
    return URLSafeTimedSerializer(settings.session_secret, salt="datadoctor-session-v1")


def issue_session_cookie(response: Response, settings: Settings, ctx: AuthContext) -> None:
    token = _serializer(settings).dumps(
        {"workspace_id": ctx.workspace_id, "user_id": ctx.user_id}
    )
    max_age = settings.demo_workspace_ttl_seconds if ctx.is_demo else 7 * 86400
    response.set_cookie(
        key=SESSION_COOKIE,
        value=token,
        max_age=max_age,
        httponly=True,
        samesite="lax",
        secure=(settings.app_mode == "hosted"),
        path="/",
    )


def ensure_local_workspace(session: Session) -> AuthContext:
    ws = session.scalars(
        select(Workspace).where(Workspace.is_demo.is_(False), Workspace.name == LOCAL_WORKSPACE_NAME).limit(1)
    ).first()
    if ws is None:
        ws = Workspace(id=new_uuid(), name=LOCAL_WORKSPACE_NAME, is_demo=False)
        session.add(ws)
        session.flush()
    mem = session.scalars(
        select(Membership).where(Membership.workspace_id == ws.id, Membership.user_id == LOCAL_USER_ID).limit(1)
    ).first()
    if mem is None:
        mem = Membership(id=new_uuid(), workspace_id=ws.id, user_id=LOCAL_USER_ID, role="owner")
        session.add(mem)
        session.flush()
    return AuthContext(
        workspace_id=ws.id,
        workspace_name=ws.name,
        user_id=mem.user_id,
        role=mem.role,
        is_demo=False,
        expires_at=None,
    )


def create_ephemeral_workspace(
    session: Session,
    settings: Settings,
    *,
    is_demo: bool = True,
    name: str | None = None,
) -> AuthContext:
    expires_at = utcnow() + dt.timedelta(seconds=settings.demo_workspace_ttl_seconds)
    ws = Workspace(
        id=new_uuid(),
        name=name or ("Sample workspace" if is_demo else "Private session"),
        is_demo=is_demo,
        expires_at=expires_at,
    )
    prefix = "demo" if is_demo else "anon"
    user_id = f"{prefix}-{secrets.token_hex(8)}"
    session.add(ws)
    session.flush()
    mem = Membership(id=new_uuid(), workspace_id=ws.id, user_id=user_id, role="owner")
    session.add(mem)
    session.flush()
    return AuthContext(
        workspace_id=ws.id,
        workspace_name=ws.name,
        user_id=user_id,
        role=mem.role,
        is_demo=is_demo,
        expires_at=expires_at,
    )


def create_demo_workspace(session: Session, settings: Settings) -> AuthContext:
    return create_ephemeral_workspace(session, settings, is_demo=True, name="Sample workspace")


def _decode_cookie(
    session: Session, settings: Settings, raw_cookie: str
) -> AuthContext | None:
    try:
        data = _serializer(settings).loads(raw_cookie, max_age=30 * 86400)
    except (BadSignature, SignatureExpired):
        return None
    ws_id = data.get("workspace_id")
    user_id = data.get("user_id")
    if not isinstance(ws_id, str) or not isinstance(user_id, str):
        return None
    ws = session.get(Workspace, ws_id)
    if ws is None:
        return None
    exp = ensure_utc(ws.expires_at)
    if exp is not None and exp <= utcnow():
        return None
    mem = session.scalars(
        select(Membership).where(Membership.workspace_id == ws.id, Membership.user_id == user_id).limit(1)
    ).first()
    if mem is None:
        return None
    return AuthContext(
        workspace_id=ws.id,
        workspace_name=ws.name,
        user_id=mem.user_id,
        role=mem.role,
        is_demo=ws.is_demo,
        expires_at=exp,
    )


def get_settings(request: Request) -> Settings:
    return request.app.state.settings  # type: ignore[no-any-return]


def get_db(request: Request):  # type: ignore[no-untyped-def]
    factory = request.app.state.session_factory
    session: Session = factory()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def require_auth(
    request: Request,
    response: Response,
    session: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AuthContext:
    if request.method in MUTATING_METHODS:
        origin = request.headers.get("origin")
        if origin and origin not in settings.allowed_origin_list():
            raise ServiceError(403, "CSRF_ORIGIN_DENIED", "Request origin is not permitted.")

    raw_cookie = request.cookies.get(SESSION_COOKIE)
    if raw_cookie:
        ctx = _decode_cookie(session, settings, raw_cookie)
        if ctx is not None:
            return ctx
        if settings.app_mode == "hosted":
            raise ServiceError(401, "SESSION_INVALID", "Session is invalid or expired.")

    if settings.app_mode == "local":
        ctx = ensure_local_workspace(session)
        return ctx

    if settings.app_mode == "demo":
        ctx = create_ephemeral_workspace(session, settings, is_demo=True)
        issue_session_cookie(response, settings, ctx)
        return ctx

    if settings.app_mode == "public":
        ctx = create_ephemeral_workspace(session, settings, is_demo=False, name="Private session")
        issue_session_cookie(response, settings, ctx)
        return ctx

    raise ServiceError(401, "UNAUTHENTICATED", "Authentication is required.")
