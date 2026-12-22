"""Kya karta hai: Admin orders — list (active/today/all), detail, status transitions, close (paid), manual discount.
Kya nahi karna: state machine skip mat karo; closed/cancelled order ko dobara mutate mat karo; dusre restaurant ka order id se mat dikhao (404); client se total/price mat lo."""
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from zoneinfo import ZoneInfo

from app.api.deps import StaffContext, get_db, require_roles
from app.models.base import utcnow
from app.models.order import Order, OrderItem
from app.models.table import DiningTable
from app.schemas.admin import (
    AdminOrderListOut,
    ManualDiscountRequest,
    OrderCloseRequest,
    OrderStatusUpdate,
)
from app.schemas.guest import AdminOrderDetailOut
from app.services.audit import write_audit
from app.services.orders import (
    ACTIVE_STATUSES,
    DEFAULT_TIMEZONE,
    STAFF_TRANSITIONS,
    admin_order_detail,
    day_bounds_utc,
    refresh_rollup_for_order,
)
from app.services.pricing import recalculate_order_totals

router = APIRouter()

ORDER_ROLES = ("owner", "manager")


def _get_order(db: Session, restaurant_id: uuid.UUID, order_id: uuid.UUID) -> Order:
    order = db.execute(
        select(Order).where(Order.id == order_id, Order.restaurant_id == restaurant_id)
    ).scalar_one_or_none()
    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")
    return order


@router.get("/orders", response_model=AdminOrderListOut)
def list_orders(
    scope: Literal["active", "today", "all"] = "active",
    ctx: StaffContext = Depends(require_roles(*ORDER_ROLES)),
    db: Session = Depends(get_db),
):
    query = (
        select(Order, DiningTable.name)
        .join(DiningTable, DiningTable.id == Order.table_id)
        .where(Order.restaurant_id == ctx.restaurant.id)
    )
    if scope == "active":
        query = query.where(Order.status.in_(ACTIVE_STATUSES))
    elif scope == "today":
        tz = ZoneInfo(ctx.restaurant.timezone or DEFAULT_TIMEZONE)
        today_local = utcnow().astimezone(tz).date()
        start_utc, end_utc = day_bounds_utc(ctx.restaurant.timezone, today_local)
        query = query.where(Order.placed_at >= start_utc, Order.placed_at < end_utc)
    query = query.order_by(Order.placed_at.desc(), Order.id.desc())
    if scope == "all":
        query = query.limit(100)
    rows = db.execute(query).all()

    order_ids = [order.id for order, _ in rows]
    qty_rows = (
        db.execute(
            select(OrderItem.order_id, func.coalesce(func.sum(OrderItem.qty), 0))
            .where(OrderItem.order_id.in_(order_ids))
            .group_by(OrderItem.order_id)
        ).all()
        if order_ids
        else []
    )
    qty_by_order = {row[0]: int(row[1]) for row in qty_rows}

    return {
        "orders": [
            {
                "id": order.id,
                "order_number": order.order_number,
                "table_id": order.table_id,
                "table_name": table_name,
                "guest_name": order.guest_name,
                "guest_phone": order.guest_phone,
                "status": order.status,
                "payment_status": order.payment_status,
                "total_paise": int(order.total_paise),
                "item_count": qty_by_order.get(order.id, 0),
                "placed_at": order.placed_at,
            }
            for order, table_name in rows
        ]
    }


@router.get("/orders/{order_id}", response_model=AdminOrderDetailOut)
def get_order(
    order_id: uuid.UUID,
    ctx: StaffContext = Depends(require_roles(*ORDER_ROLES)),
    db: Session = Depends(get_db),
):
    order = _get_order(db, ctx.restaurant.id, order_id)
    return admin_order_detail(db, order)


@router.patch("/orders/{order_id}/status", response_model=AdminOrderDetailOut)
def update_order_status(
    order_id: uuid.UUID,
    payload: OrderStatusUpdate,
    ctx: StaffContext = Depends(require_roles(*ORDER_ROLES)),
    db: Session = Depends(get_db),
):
    order = _get_order(db, ctx.restaurant.id, order_id)
    current = order.status
    target = payload.status
    # Explicit state machine: placed -> accepted -> preparing -> ready -> served; beech me cancel allowed.
    if target not in STAFF_TRANSITIONS.get(current, set()):
        raise HTTPException(
            status_code=409, detail=f"Cannot change status from '{current}' to '{target}'"
        )

    now = utcnow()
    details: dict = {"from": current, "to": target}
    if target == "accepted":
        order.accepted_at = now
    elif target == "preparing":
        order.preparing_at = now
    elif target == "ready":
        order.ready_at = now
    elif target == "served":
        order.served_at = now
    elif target == "cancelled":
        reason = (payload.reason or "").strip() or "staff"
        order.cancelled_at = now
        order.cancel_reason = reason[:200]
        details["reason"] = order.cancel_reason
    order.status = target

    write_audit(
        db,
        restaurant_id=ctx.restaurant.id,
        actor_type="staff",
        actor_id=ctx.user.id,
        action="order.status",
        entity_type="order",
        entity_id=order.id,
        details=details,
    )
    refresh_rollup_for_order(db, order, ctx.restaurant.timezone)
    db.commit()
    db.refresh(order)
    return admin_order_detail(db, order)


@router.post("/orders/{order_id}/close", response_model=AdminOrderDetailOut)
def close_order(
    order_id: uuid.UUID,
    payload: OrderCloseRequest | None = None,
    ctx: StaffContext = Depends(require_roles(*ORDER_ROLES)),
    db: Session = Depends(get_db),
):
    order = _get_order(db, ctx.restaurant.id, order_id)
    if order.status != "served" or order.payment_status != "unpaid":
        raise HTTPException(
            status_code=409, detail="Only served and unpaid orders can be closed"
        )

    now = utcnow()
    method = (payload.payment_method if payload is not None else None) or "cash"
    order.payment_status = "paid"
    order.payment_method = method
    order.status = "closed"
    order.closed_at = now
    write_audit(
        db,
        restaurant_id=ctx.restaurant.id,
        actor_type="staff",
        actor_id=ctx.user.id,
        action="order.close",
        entity_type="order",
        entity_id=order.id,
        details={"payment_method": method, "total_paise": int(order.total_paise)},
    )
    refresh_rollup_for_order(db, order, ctx.restaurant.timezone)
    db.commit()
    db.refresh(order)
    return admin_order_detail(db, order)


@router.post("/orders/{order_id}/manual-discount", response_model=AdminOrderDetailOut)
def apply_manual_discount(
    order_id: uuid.UUID,
    payload: ManualDiscountRequest,
    ctx: StaffContext = Depends(require_roles(*ORDER_ROLES)),
    db: Session = Depends(get_db),
):
    order = _get_order(db, ctx.restaurant.id, order_id)
    if order.status in ("closed", "cancelled"):
        raise HTTPException(
            status_code=409, detail="Cannot discount a closed or cancelled order"
        )

    # Stored snapshots se totals recompute hote hain; offer discount fixed, manual discount subtotal tak capped.
    order.manual_discount_paise = payload.discount_paise
    _ = list(order.items)
    recalculate_order_totals(order)
    db.flush()
    write_audit(
        db,
        restaurant_id=ctx.restaurant.id,
        actor_type="staff",
        actor_id=ctx.user.id,
        action="order.manual_discount",
        entity_type="order",
        entity_id=order.id,
        details={
            "requested_discount_paise": payload.discount_paise,
            "manual_discount_paise": int(order.manual_discount_paise),
            "reason": payload.reason,
            "total_paise": int(order.total_paise),
        },
    )
    refresh_rollup_for_order(db, order, ctx.restaurant.timezone)
    db.commit()
    db.refresh(order)
    return admin_order_detail(db, order)
