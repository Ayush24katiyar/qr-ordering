"""Kya karta hai: Tables list/create/bulk/update, QR rotate aur table close (served unpaid orders paid+closed, guest sessions revoke).
Kya nahi karna: dusre restaurant ki table ko id se touch mat karo (404); active orders wali table close mat hone do (409); rotate ke baad purana token valid mat rakho."""
import secrets
import uuid

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import StaffContext, get_db, require_roles
from app.models.base import utcnow
from app.models.guest import GuestSession, OtpRequest
from app.models.order import Order
from app.models.table import DiningTable
from app.schemas.admin import (
    TableBulkCreate,
    TableCloseOut,
    TableCloseRequest,
    TableCreate,
    TableListOut,
    TableOut,
    TableUpdate,
)
from app.services.audit import write_audit
from app.services.orders import (
    count_table_open_orders,
    local_date_for,
    refresh_daily_rollup,
)

router = APIRouter()

TABLE_ROLES = ("owner", "manager")
# In statuses me order table par "live" hai, isliye table close block hota hai.
BLOCKING_STATUSES = ("placed", "accepted", "preparing", "ready")


def _new_qr_token() -> str:
    # 24 chars random URL-safe token; rotate karne par purana token turant dead ho jata hai.
    return secrets.token_urlsafe(18)


def _table_out(table: DiningTable, open_orders: int = 0) -> dict:
    return {
        "id": table.id,
        "name": table.name,
        "area": table.area,
        "qr_token": table.qr_token,
        "active": bool(table.active),
        "guest_path": f"/t/{table.qr_token}",
        "open_orders_count": int(open_orders),
    }


def _get_table(db: Session, restaurant_id: uuid.UUID, table_id: uuid.UUID) -> DiningTable:
    table = db.execute(
        select(DiningTable).where(
            DiningTable.id == table_id, DiningTable.restaurant_id == restaurant_id
        )
    ).scalar_one_or_none()
    if table is None:
        raise HTTPException(status_code=404, detail="Table not found")
    return table


def _ensure_name_free(
    db: Session, restaurant_id: uuid.UUID, name: str, exclude_id: uuid.UUID | None = None
) -> None:
    query = select(DiningTable.id).where(
        DiningTable.restaurant_id == restaurant_id, DiningTable.name == name
    )
    if exclude_id is not None:
        query = query.where(DiningTable.id != exclude_id)
    if db.execute(query).first() is not None:
        raise HTTPException(status_code=409, detail=f"Table name '{name}' already exists")


@router.get("/tables", response_model=TableListOut)
def list_tables(
    ctx: StaffContext = Depends(require_roles(*TABLE_ROLES)),
    db: Session = Depends(get_db),
):
    tables = list(
        db.execute(
            select(DiningTable)
            .where(DiningTable.restaurant_id == ctx.restaurant.id)
            .order_by(DiningTable.name, DiningTable.id)
        ).scalars()
    )
    counts = count_table_open_orders(db, [t.id for t in tables])
    return {"tables": [_table_out(t, counts.get(t.id, 0)) for t in tables]}


@router.post("/tables", response_model=TableOut, status_code=201)
def create_table(
    payload: TableCreate,
    ctx: StaffContext = Depends(require_roles(*TABLE_ROLES)),
    db: Session = Depends(get_db),
):
    _ensure_name_free(db, ctx.restaurant.id, payload.name)
    table = DiningTable(
        restaurant_id=ctx.restaurant.id,
        name=payload.name,
        area=payload.area or None,
        qr_token=_new_qr_token(),
        active=True,
    )
    db.add(table)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail=f"Table name '{payload.name}' already exists")
    write_audit(
        db,
        restaurant_id=ctx.restaurant.id,
        actor_type="staff",
        actor_id=ctx.user.id,
        action="table.create",
        entity_type="table",
        entity_id=table.id,
        details={"name": table.name},
    )
    db.commit()
    db.refresh(table)
    return _table_out(table, 0)


@router.post("/tables/bulk", response_model=TableListOut, status_code=201)
def bulk_create_tables(
    payload: TableBulkCreate,
    ctx: StaffContext = Depends(require_roles(*TABLE_ROLES)),
    db: Session = Depends(get_db),
):
    names = [f"{payload.prefix}{payload.start_number + i}" for i in range(payload.count)]
    existing = list(
        db.execute(
            select(DiningTable.name).where(
                DiningTable.restaurant_id == ctx.restaurant.id, DiningTable.name.in_(names)
            )
        ).scalars()
    )
    if existing:
        raise HTTPException(
            status_code=409,
            detail=f"Table name already exists: {', '.join(sorted(existing))}",
        )
    created: list[DiningTable] = []
    for name in names:
        table = DiningTable(
            restaurant_id=ctx.restaurant.id,
            name=name,
            area=payload.area or None,
            qr_token=_new_qr_token(),
            active=True,
        )
        db.add(table)
        created.append(table)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="One or more table names already exist")
    write_audit(
        db,
        restaurant_id=ctx.restaurant.id,
        actor_type="staff",
        actor_id=ctx.user.id,
        action="table.bulk_create",
        details={"count": len(created), "prefix": payload.prefix, "start_number": payload.start_number},
    )
    db.commit()
    return {"tables": [_table_out(t, 0) for t in created]}


@router.patch("/tables/{table_id}", response_model=TableOut)
def update_table(
    table_id: uuid.UUID,
    payload: TableUpdate,
    ctx: StaffContext = Depends(require_roles(*TABLE_ROLES)),
    db: Session = Depends(get_db),
):
    table = _get_table(db, ctx.restaurant.id, table_id)
    fields = payload.model_fields_set
    if "name" in fields and payload.name is not None and payload.name != table.name:
        _ensure_name_free(db, ctx.restaurant.id, payload.name, exclude_id=table.id)
        table.name = payload.name
    if "area" in fields:
        table.area = payload.area or None
    if "active" in fields and payload.active is not None:
        table.active = payload.active
    write_audit(
        db,
        restaurant_id=ctx.restaurant.id,
        actor_type="staff",
        actor_id=ctx.user.id,
        action="table.update",
        entity_type="table",
        entity_id=table.id,
        details={"fields": sorted(fields)},
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Table name already exists")
    db.refresh(table)
    counts = count_table_open_orders(db, [table.id])
    return _table_out(table, counts.get(table.id, 0))


@router.post("/tables/{table_id}/rotate-qr", response_model=TableOut)
def rotate_table_qr(
    table_id: uuid.UUID,
    ctx: StaffContext = Depends(require_roles(*TABLE_ROLES)),
    db: Session = Depends(get_db),
):
    table = _get_table(db, ctx.restaurant.id, table_id)
    now = utcnow()
    table.qr_token = _new_qr_token()
    # QR rotate = purane print/session dead: is table ke active guest sessions revoke aur pending OTPs consume,
    # sab ek hi transaction me taaki naya token aate hi purana access khatam ho.
    db.execute(
        update(GuestSession)
        .where(GuestSession.table_id == table.id, GuestSession.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    db.execute(
        update(OtpRequest)
        .where(OtpRequest.table_id == table.id, OtpRequest.consumed_at.is_(None))
        .values(consumed_at=now)
    )
    write_audit(
        db,
        restaurant_id=ctx.restaurant.id,
        actor_type="staff",
        actor_id=ctx.user.id,
        action="table.rotate_qr",
        entity_type="table",
        entity_id=table.id,
        details={"name": table.name},
    )
    db.commit()
    db.refresh(table)
    counts = count_table_open_orders(db, [table.id])
    return _table_out(table, counts.get(table.id, 0))


@router.post("/tables/{table_id}/close", response_model=TableCloseOut)
def close_table(
    table_id: uuid.UUID,
    payload: TableCloseRequest | None = None,
    ctx: StaffContext = Depends(require_roles(*TABLE_ROLES)),
    db: Session = Depends(get_db),
):
    table = _get_table(db, ctx.restaurant.id, table_id)
    blocking = db.execute(
        select(func.count())
        .select_from(Order)
        .where(Order.table_id == table.id, Order.status.in_(BLOCKING_STATUSES))
    ).scalar_one()
    if blocking > 0:
        raise HTTPException(
            status_code=409,
            detail="Table has active orders. Serve or cancel them first.",
        )

    now = utcnow()
    method = (payload.payment_method if payload is not None else None) or "cash"
    served_unpaid = list(
        db.execute(
            select(Order).where(
                Order.table_id == table.id,
                Order.status == "served",
                Order.payment_status == "unpaid",
            )
        ).scalars()
    )
    dates = set()
    for order in served_unpaid:
        order.payment_status = "paid"
        order.payment_method = method
        order.status = "closed"
        order.closed_at = now
        dates.add(local_date_for(ctx.restaurant, order.placed_at))

    # Table close = guest session khatam; dobara order ke liye naya OTP lagega.
    # Pending (unconsumed) OTPs bhi consume karo taaki closed table ke liye purana code verify na ho sake.
    db.execute(
        update(GuestSession)
        .where(GuestSession.table_id == table.id, GuestSession.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    db.execute(
        update(OtpRequest)
        .where(OtpRequest.table_id == table.id, OtpRequest.consumed_at.is_(None))
        .values(consumed_at=now)
    )
    for business_date in dates:
        refresh_daily_rollup(db, ctx.restaurant.id, business_date)
    write_audit(
        db,
        restaurant_id=ctx.restaurant.id,
        actor_type="staff",
        actor_id=ctx.user.id,
        action="table.close",
        entity_type="table",
        entity_id=table.id,
        details={"closed_orders": len(served_unpaid), "payment_method": method},
    )
    db.commit()
    return {"closed_orders": len(served_unpaid)}
