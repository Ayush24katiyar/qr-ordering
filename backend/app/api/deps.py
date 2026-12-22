"""Kya karta hai: FastAPI dependencies — DB session, staff/guest/kitchen auth, role check aur per-session CSRF verification.
Kya nahi karna: restaurant_id/role client input se mat lo; dusre tenant ki object par 403 mat do (404 do); session row ke bina auth pass mat karo."""
from dataclasses import dataclass
from datetime import timedelta
from typing import Callable

from fastapi import Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.db import SessionLocal
from app.core.security import COOKIE_NAMES, constant_time_equals, sha256_hex
from app.models.base import utcnow
from app.models.guest import GuestSession
from app.models.kitchen import KitchenDevice
from app.models.restaurant import Restaurant
from app.models.table import DiningTable
from app.models.user import AdminSession, User

UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


@dataclass
class StaffContext:
    user: User
    restaurant: Restaurant
    session: AdminSession


@dataclass
class GuestContext:
    session: GuestSession
    restaurant: Restaurant
    table: DiningTable


@dataclass
class KitchenContext:
    device: KitchenDevice
    restaurant: Restaurant


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _session_token_hash(request: Request, kind: str) -> str | None:
    session_cookie, _ = COOKIE_NAMES[kind]
    token = request.cookies.get(session_cookie)
    if not token:
        return None
    return sha256_hex(token)


def _enforce_row_csrf(request: Request, csrf_hash: str) -> None:
    """Unsafe methods par X-CSRF-Token header ka sha256 session row ke csrf_hash se match karna chahiye."""
    if request.method.upper() not in UNSAFE_METHODS:
        return
    header_token = request.headers.get("x-csrf-token") or ""
    if not header_token or not constant_time_equals(sha256_hex(header_token), csrf_hash):
        raise HTTPException(status_code=403, detail="CSRF check failed")


def get_staff(request: Request, db: Session = Depends(get_db)) -> StaffContext:
    token_hash = _session_token_hash(request, "admin")
    if not token_hash:
        raise HTTPException(status_code=401, detail="Not authenticated")
    session = db.execute(select(AdminSession).where(AdminSession.token_hash == token_hash)).scalar_one_or_none()
    now = utcnow()
    if session is None or session.revoked_at is not None or session.expires_at <= now:
        raise HTTPException(status_code=401, detail="Session expired. Please log in again.")
    if session.last_seen_at <= now - timedelta(minutes=settings.admin_idle_minutes):
        session.revoked_at = now
        db.commit()
        raise HTTPException(status_code=401, detail="Session expired due to inactivity.")
    user = db.get(User, session.user_id)
    if user is None or user.disabled:
        raise HTTPException(status_code=401, detail="Not authenticated")
    restaurant = db.get(Restaurant, user.restaurant_id)
    if restaurant is None:
        raise HTTPException(status_code=401, detail="Not authenticated")
    _enforce_row_csrf(request, session.csrf_hash)
    # last_seen_at write ko ~60s tak throttle: har GET par DB write na ho.
    if session.last_seen_at <= now - timedelta(seconds=60):
        session.last_seen_at = now
        db.commit()
    return StaffContext(user=user, restaurant=restaurant, session=session)


def require_roles(*roles: str) -> Callable:
    """Staff dependency + role check. Role match na ho to 403."""

    def dependency(ctx: StaffContext = Depends(get_staff)) -> StaffContext:
        if roles and ctx.user.role not in roles:
            raise HTTPException(status_code=403, detail="Forbidden")
        return ctx

    return dependency


def get_guest_session(request: Request, db: Session = Depends(get_db)) -> GuestContext:
    token_hash = _session_token_hash(request, "guest")
    if not token_hash:
        raise HTTPException(status_code=401, detail="Guest verification required")
    session = db.execute(select(GuestSession).where(GuestSession.token_hash == token_hash)).scalar_one_or_none()
    now = utcnow()
    if session is None or session.revoked_at is not None or session.expires_at <= now:
        raise HTTPException(status_code=401, detail="Guest session expired. Please verify your phone again.")
    table = db.get(DiningTable, session.table_id)
    if table is None or not table.active:
        raise HTTPException(status_code=401, detail="This table is no longer active.")
    restaurant = db.get(Restaurant, session.restaurant_id)
    if restaurant is None:
        raise HTTPException(status_code=401, detail="Guest session expired. Please verify your phone again.")
    _enforce_row_csrf(request, session.csrf_hash)
    # Sliding 2h idle: har authenticated request par expiry aage khiskti hai.
    session.last_seen_at = now
    session.expires_at = now + timedelta(hours=settings.guest_idle_hours)
    db.commit()
    return GuestContext(session=session, restaurant=restaurant, table=table)


def get_kitchen_device(request: Request, db: Session = Depends(get_db)) -> KitchenContext:
    token_hash = _session_token_hash(request, "kitchen")
    if not token_hash:
        raise HTTPException(status_code=401, detail="Kitchen device is not paired")
    device = db.execute(select(KitchenDevice).where(KitchenDevice.token_hash == token_hash)).scalar_one_or_none()
    if device is None or device.revoked_at is not None:
        raise HTTPException(status_code=401, detail="Kitchen device is not paired")
    restaurant = db.get(Restaurant, device.restaurant_id)
    if restaurant is None:
        raise HTTPException(status_code=401, detail="Kitchen device is not paired")
    _enforce_row_csrf(request, device.csrf_hash)
    now = utcnow()
    if device.last_seen_at is None or device.last_seen_at <= now - timedelta(seconds=60):
        device.last_seen_at = now
        db.commit()
    return KitchenContext(device=device, restaurant=restaurant)
