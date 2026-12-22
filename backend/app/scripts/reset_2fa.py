"""Kya karta hai: Kisi staff email ka TOTP reset karta hai (secret/enabled clear) aur uske saare admin sessions revoke karta hai.
Kya nahi karna: password mat badlo; email ke alawa koi identifier accept mat karo; ye script sirf server shell se chalao."""
import sys

from sqlalchemy import select, update

from app.core.db import SessionLocal
from app.models.base import utcnow
from app.models.user import User
from app.services.accounts import consume_open_login_challenges, revoke_user_sessions


def main() -> int:
    if len(sys.argv) != 2 or not sys.argv[1].strip():
        print("Usage: uv run python -m app.scripts.reset_2fa <email>")
        return 1
    email = sys.argv[1].strip().lower()

    db = SessionLocal()
    try:
        user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
        if user is None:
            print(f"No staff user found for {email}")
            return 1
        user.totp_secret = None
        user.totp_enabled_at = None
        user.totp_last_used_at = None
        user.totp_last_used_step = None  # naye secret ka current step purane step se block na ho
        now = utcnow()
        revoke_user_sessions(db, user.id, now)
        consume_open_login_challenges(db, user.id, now)
        db.commit()
        print(f"2FA reset for {email}. Active sessions revoked aur pending challenges cancel. Next login par naya TOTP setup hoga.")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
