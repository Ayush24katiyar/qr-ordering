"""Kya karta hai: Staff list/create/update (owner only) — role, disable aur password reset.
Kya nahi karna: password plaintext me store/return mat karo; last active owner ko disable/demote mat karo; dusre restaurant ke staff ko id se touch mat karo (404)."""
import uuid

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import StaffContext, get_db, require_roles
from app.core.security import hash_password
from app.models.base import utcnow
from app.models.user import User
from app.schemas.admin import StaffCreate, StaffListOut, StaffUpdate
from app.schemas.auth import StaffUserOut
from app.services.accounts import consume_open_login_challenges, revoke_user_sessions
from app.services.audit import write_audit

router = APIRouter()


@router.get("/staff", response_model=StaffListOut)
def list_staff(
    ctx: StaffContext = Depends(require_roles("owner")),
    db: Session = Depends(get_db),
):
    staff = list(
        db.execute(
            select(User)
            .where(User.restaurant_id == ctx.restaurant.id)
            .order_by(User.created_at, User.name)
        ).scalars()
    )
    return {"staff": [StaffUserOut.model_validate(u) for u in staff]}


@router.post("/staff", response_model=StaffUserOut, status_code=201)
def create_staff(
    payload: StaffCreate,
    ctx: StaffContext = Depends(require_roles("owner")),
    db: Session = Depends(get_db),
):
    email = str(payload.email).strip().lower()
    if db.execute(select(User.id).where(User.email == email)).first() is not None:
        raise HTTPException(status_code=409, detail="Email already registered")

    user = User(
        restaurant_id=ctx.restaurant.id,
        name=payload.name,
        email=email,
        password_hash=hash_password(payload.password),
        role=payload.role,
    )
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Email already registered")
    write_audit(
        db,
        restaurant_id=ctx.restaurant.id,
        actor_type="staff",
        actor_id=ctx.user.id,
        action="staff.create",
        entity_type="user",
        entity_id=user.id,
        details={"email": email, "role": user.role},
    )
    db.commit()
    db.refresh(user)
    return StaffUserOut.model_validate(user)


@router.patch("/staff/{user_id}", response_model=StaffUserOut)
def update_staff(
    user_id: uuid.UUID,
    payload: StaffUpdate,
    ctx: StaffContext = Depends(require_roles("owner")),
    db: Session = Depends(get_db),
):
    user = db.execute(
        select(User).where(User.id == user_id, User.restaurant_id == ctx.restaurant.id)
    ).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=404, detail="Staff member not found")

    fields = payload.model_fields_set
    new_role = payload.role if ("role" in fields and payload.role is not None) else user.role
    new_disabled = (
        payload.disabled if ("disabled" in fields and payload.disabled is not None) else user.disabled
    )

    # Last active owner ko disable/demote karna restaurant ko lock kar dega, isliye block.
    if user.role == "owner" and not user.disabled and (new_role != "owner" or new_disabled):
        other_owners = db.execute(
            select(func.count())
            .select_from(User)
            .where(
                User.restaurant_id == ctx.restaurant.id,
                User.role == "owner",
                User.disabled.is_(False),
                User.id != user.id,
            )
        ).scalar_one()
        if other_owners == 0:
            raise HTTPException(
                status_code=400, detail="Cannot disable or demote the last active owner"
            )

    now = utcnow()
    changes: list[str] = []
    if "name" in fields and payload.name is not None:
        user.name = payload.name
        changes.append("name")
    if "role" in fields and payload.role is not None:
        user.role = payload.role
        changes.append("role")
    if "disabled" in fields and payload.disabled is not None:
        user.disabled = payload.disabled
        changes.append("disabled")
        if payload.disabled:
            # Disable = turant logout: active sessions revoke + password-step ke baad ke pending challenges consume.
            revoke_user_sessions(db, user.id, now)
            consume_open_login_challenges(db, user.id, now)
    if "new_password" in fields and payload.new_password:
        user.password_hash = hash_password(payload.new_password)
        # Admin ne password reset kiya = us user ke sab sessions turant revoke aur pending 2FA challenges bhi cancel.
        revoke_user_sessions(db, user.id, now)
        consume_open_login_challenges(db, user.id, now)
        changes.append("password")

    write_audit(
        db,
        restaurant_id=ctx.restaurant.id,
        actor_type="staff",
        actor_id=ctx.user.id,
        action="staff.update",
        entity_type="user",
        entity_id=user.id,
        details={"fields": changes, "role": user.role, "disabled": bool(user.disabled)},
    )
    db.commit()
    db.refresh(user)
    return StaffUserOut.model_validate(user)
