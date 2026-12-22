"""Kya karta hai: Owner ke liye kitchen pairing code generate (8-digit, 10 min), paired devices list aur device revoke.
Kya nahi karna: pairing code plaintext store mat karo (sha256 hash hi); manager ko pairing/revoke mat karne do; dusre restaurant ka device revoke mat karo (404)."""
import secrets
import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import StaffContext, get_db, require_roles
from app.core.config import settings
from app.core.security import hash_kitchen_pairing_code
from app.models.base import utcnow
from app.models.kitchen import KitchenDevice, KitchenPairingCode
from app.schemas.admin import (
    KitchenDeviceListOut,
    PairingCodeOut,
    PairingCodeRequest,
)
from app.services.audit import write_audit

router = APIRouter()


@router.post("/kitchen/pairing-codes", response_model=PairingCodeOut)
def create_pairing_code(
    payload: PairingCodeRequest | None = None,
    ctx: StaffContext = Depends(require_roles("owner")),
    db: Session = Depends(get_db),
):
    code = f"{secrets.randbelow(10**8):08d}"  # leading zeros preserve karne ke liye 8-digit string
    expires_at = utcnow() + timedelta(minutes=settings.kitchen_pairing_minutes)
    row = KitchenPairingCode(
        restaurant_id=ctx.restaurant.id,
        code_hash=hash_kitchen_pairing_code(code),  # plain sha256 nahi: 8-digit code offline crack ho jata
        expires_at=expires_at,
        created_by=ctx.user.id,
    )
    db.add(row)
    db.flush()
    write_audit(
        db,
        restaurant_id=ctx.restaurant.id,
        actor_type="staff",
        actor_id=ctx.user.id,
        action="kitchen.pairing_code.generate",
        entity_type="kitchen_pairing_code",
        entity_id=row.id,
        details={"expires_at": expires_at},
    )
    db.commit()
    return {"code": code, "expires_at": expires_at}


@router.get("/kitchen/devices", response_model=KitchenDeviceListOut)
def list_kitchen_devices(
    ctx: StaffContext = Depends(require_roles("owner")),
    db: Session = Depends(get_db),
):
    devices = list(
        db.execute(
            select(KitchenDevice)
            .where(KitchenDevice.restaurant_id == ctx.restaurant.id)
            .order_by(KitchenDevice.paired_at.desc())
        ).scalars()
    )
    return {
        "devices": [
            {
                "id": d.id,
                "label": d.label,
                "paired_at": d.paired_at,
                "last_seen_at": d.last_seen_at,
                "revoked_at": d.revoked_at,
                "active": d.revoked_at is None,
            }
            for d in devices
        ]
    }


@router.delete("/kitchen/devices/{device_id}", status_code=204)
def revoke_kitchen_device(
    device_id: uuid.UUID,
    ctx: StaffContext = Depends(require_roles("owner")),
    db: Session = Depends(get_db),
):
    device = db.execute(
        select(KitchenDevice).where(
            KitchenDevice.id == device_id, KitchenDevice.restaurant_id == ctx.restaurant.id
        )
    ).scalar_one_or_none()
    if device is None:
        raise HTTPException(status_code=404, detail="Kitchen device not found")
    if device.revoked_at is None:
        device.revoked_at = utcnow()
    write_audit(
        db,
        restaurant_id=ctx.restaurant.id,
        actor_type="staff",
        actor_id=ctx.user.id,
        action="kitchen.device.revoke",
        entity_type="kitchen_device",
        entity_id=device.id,
        details={"label": device.label},
    )
    db.commit()
    return Response(status_code=204)
