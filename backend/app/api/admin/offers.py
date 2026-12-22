"""Kya karta hai: Admin offers list/create/update (flat/percent, cap, days/time window, code).
Kya nahi karna: percent value 1..100 ya flat value >=1 ke bahar save mat karo; same restaurant me duplicate code (case-insensitive) mat banao; code ko lowercase store mat karo."""
import uuid

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import StaffContext, get_db, require_roles
from app.models.offer import Offer
from app.schemas.admin import OfferCreate, OfferListOut, OfferOut, OfferUpdate
from app.services.audit import write_audit

router = APIRouter()

OFFER_ROLES = ("owner", "manager")


def _code_taken(db: Session, restaurant_id: uuid.UUID, code: str, exclude_id: uuid.UUID | None = None) -> bool:
    query = select(Offer.id).where(
        Offer.restaurant_id == restaurant_id, func.upper(Offer.code) == code.upper()
    )
    if exclude_id is not None:
        query = query.where(Offer.id != exclude_id)
    return db.execute(query).first() is not None


@router.get("/offers", response_model=OfferListOut)
def list_offers(
    ctx: StaffContext = Depends(require_roles(*OFFER_ROLES)),
    db: Session = Depends(get_db),
):
    offers = list(
        db.execute(
            select(Offer)
            .where(Offer.restaurant_id == ctx.restaurant.id)
            .order_by(Offer.created_at.desc(), Offer.name)
        ).scalars()
    )
    return {"offers": [OfferOut.model_validate(o) for o in offers]}


@router.post("/offers", response_model=OfferOut, status_code=201)
def create_offer(
    payload: OfferCreate,
    ctx: StaffContext = Depends(require_roles(*OFFER_ROLES)),
    db: Session = Depends(get_db),
):
    if payload.code and _code_taken(db, ctx.restaurant.id, payload.code):
        raise HTTPException(status_code=409, detail="Offer code already exists")

    offer = Offer(
        restaurant_id=ctx.restaurant.id,
        name=payload.name,
        code=payload.code or None,
        discount_type=payload.discount_type,
        value=payload.value,
        min_order_paise=payload.min_order_paise,
        max_discount_paise=payload.max_discount_paise,
        active=payload.active,
        active_days=payload.active_days,
        start_time=payload.start_time or None,
        end_time=payload.end_time or None,
    )
    db.add(offer)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Offer code already exists")
    write_audit(
        db,
        restaurant_id=ctx.restaurant.id,
        actor_type="staff",
        actor_id=ctx.user.id,
        action="offer.create",
        entity_type="offer",
        entity_id=offer.id,
        details={"name": offer.name, "code": offer.code},
    )
    db.commit()
    db.refresh(offer)
    return OfferOut.model_validate(offer)


@router.patch("/offers/{offer_id}", response_model=OfferOut)
def update_offer(
    offer_id: uuid.UUID,
    payload: OfferUpdate,
    ctx: StaffContext = Depends(require_roles(*OFFER_ROLES)),
    db: Session = Depends(get_db),
):
    offer = db.execute(
        select(Offer).where(Offer.id == offer_id, Offer.restaurant_id == ctx.restaurant.id)
    ).scalar_one_or_none()
    if offer is None:
        raise HTTPException(status_code=404, detail="Offer not found")

    fields = payload.model_fields_set

    # Partial update me type/value merge karke validate karo taaki DB check constraint na toote.
    new_type = payload.discount_type if ("discount_type" in fields and payload.discount_type) else offer.discount_type
    new_value = payload.value if ("value" in fields and payload.value is not None) else int(offer.value)
    if new_type == "percent" and not (1 <= int(new_value) <= 100):
        raise HTTPException(status_code=400, detail="Percent discount value must be between 1 and 100")
    if new_type == "flat" and int(new_value) < 1:
        raise HTTPException(status_code=400, detail="Flat discount value must be at least 1")

    if "code" in fields:
        if payload.code and _code_taken(db, ctx.restaurant.id, payload.code, exclude_id=offer.id):
            raise HTTPException(status_code=409, detail="Offer code already exists")
        offer.code = payload.code or None

    for field in ("name", "discount_type", "value", "min_order_paise", "active"):
        if field in fields and getattr(payload, field) is not None:
            setattr(offer, field, getattr(payload, field))
    if "active_days" in fields and payload.active_days is not None:
        offer.active_days = payload.active_days
    if "max_discount_paise" in fields:
        offer.max_discount_paise = payload.max_discount_paise
    if "start_time" in fields:
        offer.start_time = payload.start_time or None
    if "end_time" in fields:
        offer.end_time = payload.end_time or None

    write_audit(
        db,
        restaurant_id=ctx.restaurant.id,
        actor_type="staff",
        actor_id=ctx.user.id,
        action="offer.update",
        entity_type="offer",
        entity_id=offer.id,
        details={"fields": sorted(fields)},
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Offer code already exists")
    db.refresh(offer)
    return OfferOut.model_validate(offer)
