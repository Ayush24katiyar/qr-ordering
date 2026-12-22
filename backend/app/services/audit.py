"""Kya karta hai: Audit log rows add karta hai (kaun, kya, kis entity par). Commit caller karta hai taaki action ke saath atomic rahe.
Kya nahi karna: details me password, token, OTP ya poora phone number mat likho."""
import uuid
from datetime import date, datetime

from sqlalchemy.orm import Session

from app.models.ops import AuditLog


def _json_safe(value):
    if isinstance(value, dict):
        return {str(k): _json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_json_safe(v) for v in value]
    if isinstance(value, (uuid.UUID, datetime, date)):
        return str(value)
    return value


def write_audit(
    db: Session,
    *,
    restaurant_id: uuid.UUID,
    actor_type: str,
    action: str,
    actor_id: uuid.UUID | None = None,
    entity_type: str | None = None,
    entity_id: uuid.UUID | None = None,
    details: dict | None = None,
) -> None:
    db.add(
        AuditLog(
            restaurant_id=restaurant_id,
            actor_type=actor_type,
            actor_id=actor_id,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            details=_json_safe(details) if details is not None else None,
        )
    )
