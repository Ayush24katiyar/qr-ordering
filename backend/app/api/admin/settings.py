"""Kya karta hai: Restaurant settings GET/PATCH (profile, GSTIN, tax inclusive flag, default tax rate, timezone).
Kya nahi karna: PATCH ko manager ke liye mat kholo (sirf owner); tax bp 0..5000 se bahar ya invalid timezone save mat karo."""
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.api.deps import StaffContext, get_db, require_roles
from app.schemas.admin import SettingsUpdate
from app.schemas.auth import RestaurantOut
from app.services.audit import write_audit

router = APIRouter()

_NULLABLE_FIELDS = {"gstin"}
_NON_NULL_FIELDS = {"name", "phone", "address", "prices_tax_inclusive", "default_tax_rate_bp", "timezone"}


@router.get("/settings", response_model=RestaurantOut)
def get_settings(ctx: StaffContext = Depends(require_roles("owner", "manager"))):
    return RestaurantOut.model_validate(ctx.restaurant)


@router.patch("/settings", response_model=RestaurantOut)
def update_settings(
    payload: SettingsUpdate,
    ctx: StaffContext = Depends(require_roles("owner")),
    db: Session = Depends(get_db),
):
    restaurant = ctx.restaurant
    fields = payload.model_fields_set

    if "timezone" in fields and payload.timezone is not None:
        try:
            ZoneInfo(payload.timezone)
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid timezone")

    for field in payload.model_fields_set:
        value = getattr(payload, field)
        if field in _NON_NULL_FIELDS and value is None:
            continue  # non-nullable columns ko null se clear nahi karte
        if field == "gstin" and (value is None or value == ""):
            value = None
        if field == "gstin" and value is not None:
            value = value.upper()
        setattr(restaurant, field, value)

    write_audit(
        db,
        restaurant_id=restaurant.id,
        actor_type="staff",
        actor_id=ctx.user.id,
        action="settings.update",
        entity_type="restaurant",
        entity_id=restaurant.id,
        details={"fields": sorted(fields)},
    )
    db.commit()
    db.refresh(restaurant)
    return RestaurantOut.model_validate(restaurant)
