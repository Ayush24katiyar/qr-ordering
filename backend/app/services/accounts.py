"""Kya karta hai: Staff account security helpers — pending login challenges consume karna aur admin sessions revoke karna.
Kya nahi karna: password change/reset ya disable ke baad purana 2FA challenge ya session zinda mat chhodo."""
from datetime import datetime

from sqlalchemy import update
from sqlalchemy.orm import Session

from app.models.user import AdminSession, LoginChallenge


def consume_open_login_challenges(db: Session, user_id, now: datetime) -> None:
    # Password change/reset ya disable se pehle issue hua 2FA challenge uske baad use nahi ho sakta.
    db.execute(
        update(LoginChallenge)
        .where(LoginChallenge.user_id == user_id, LoginChallenge.consumed_at.is_(None))
        .values(consumed_at=now)
    )


def revoke_user_sessions(db: Session, user_id, now: datetime) -> None:
    db.execute(
        update(AdminSession)
        .where(AdminSession.user_id == user_id, AdminSession.revoked_at.is_(None))
        .values(revoked_at=now)
    )
