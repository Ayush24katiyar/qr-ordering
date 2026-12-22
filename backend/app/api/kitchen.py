"""Kya karta hai: Kitchen device routes — pairing code exchange, device me, active orders, status/item-ready updates aur menu availability.
Kya nahi karna: kitchen ko prices/taxes/reports mat bhejo; device ke restaurant ke bahar ka order/item touch mat karo (404); revoke ke baad access mat do."""
import uuid
from collections import defaultdict

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.api.deps import KitchenContext, get_db, get_kitchen_device
from app.core.config import settings
from app.core.rate_limit import enforce_rate_limit, get_client_ip
from app.core.security import hash_kitchen_pairing_code, new_token, set_session_cookies, sha256_hex
from app.models.base import utcnow
from app.models.kitchen import KitchenDevice, KitchenPairingCode
from app.models.menu import MenuCategory, MenuItem
from app.models.order import Order, OrderItem
from app.models.restaurant import Restaurant
from app.models.table import DiningTable
from app.schemas.kitchen import (
    KitchenAvailabilityOut,
    KitchenAvailabilityUpdate,
    KitchenItemReadyOut,
    KitchenItemReadyUpdate,
    KitchenMeOut,
    KitchenMenuOut,
    KitchenOrderListOut,
    KitchenPairRequest,
    KitchenStatusOut,
    KitchenStatusUpdate,
)
from app.services.audit import write_audit
from app.services.orders import KITCHEN_ACTIVE_STATUSES, refresh_rollup_for_order

router = APIRouter(prefix="/api/kitchen", tags=["kitchen"])

UNDO_SERVE_WINDOW_SECONDS = 15


def _device_info(device: KitchenDevice, restaurant: Restaurant) -> dict:
    return {
        "device": {"id": device.id, "label": device.label},
        "restaurant": {"id": restaurant.id, "name": restaurant.name},
    }


@router.post("/pair", response_model=KitchenMeOut)
def pair_kitchen(
    payload: KitchenPairRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    # Global bucket IP rotate hone par bhi guessing cap rakhta hai; per-IP bucket ek IP se spam rokta hai.
    enforce_rate_limit(db, "kitchen_pair:global", settings.kitchen_pair_global_limit, 900)
    enforce_rate_limit(
        db, f"kitchen_pair:ip:{get_client_ip(request)}", settings.kitchen_pair_ip_limit, 900
    )

    now = utcnow()
    code_hash = hash_kitchen_pairing_code(payload.code.strip())
    tbl = KitchenPairingCode.__table__
    # Atomic single-use consume: sirf ek request used_at NULL -> now kar payegi.
    claimed = db.execute(
        update(tbl)
        .where(tbl.c.code_hash == code_hash, tbl.c.used_at.is_(None), tbl.c.expires_at > now)
        .values(used_at=now)
        .returning(tbl.c.restaurant_id)
    ).first()
    if claimed is None:
        raise HTTPException(status_code=400, detail="Invalid or expired pairing code")
    restaurant = db.get(Restaurant, claimed[0])
    if restaurant is None:
        raise HTTPException(status_code=400, detail="Invalid or expired pairing code")

    label = (payload.label or "").strip()[:60] or "Kitchen"
    token = new_token(32)
    csrf_token = new_token(24)
    device = KitchenDevice(
        restaurant_id=restaurant.id,
        label=label,
        token_hash=sha256_hex(token),
        csrf_hash=sha256_hex(csrf_token),
        paired_at=now,
        last_seen_at=now,
    )
    db.add(device)
    db.commit()
    set_session_cookies(response, "kitchen", token, csrf_token, max_age=400 * 24 * 3600)
    return _device_info(device, restaurant)


@router.get("/me", response_model=KitchenMeOut)
def kitchen_me(ctx: KitchenContext = Depends(get_kitchen_device)):
    return _device_info(ctx.device, ctx.restaurant)


@router.get("/orders", response_model=KitchenOrderListOut)
def kitchen_orders(
    ctx: KitchenContext = Depends(get_kitchen_device),
    db: Session = Depends(get_db),
):
    rows = db.execute(
        select(Order, DiningTable.name)
        .join(DiningTable, DiningTable.id == Order.table_id)
        .where(
            Order.restaurant_id == ctx.restaurant.id,
            Order.status.in_(KITCHEN_ACTIVE_STATUSES),
        )
        .order_by(Order.placed_at.asc(), Order.id.asc())
    ).all()
    order_ids = [order.id for order, _ in rows]
    items = (
        list(
            db.execute(
                select(OrderItem).where(OrderItem.order_id.in_(order_ids)).order_by(OrderItem.id)
            ).scalars()
        )
        if order_ids
        else []
    )
    items_by_order: dict[uuid.UUID, list[OrderItem]] = defaultdict(list)
    for item in items:
        items_by_order[item.order_id].append(item)

    return {
        "orders": [
            {
                "id": order.id,
                "order_number": order.order_number,
                "table_name": table_name,
                "guest_name": order.guest_name,
                "status": order.status,
                "placed_at": order.placed_at,
                "accepted_at": order.accepted_at,
                "preparing_at": order.preparing_at,
                "ready_at": order.ready_at,
                "served_at": order.served_at,
                "items": [
                    {
                        "id": item.id,
                        "name": item.item_name,
                        "quantity": int(item.qty),
                        "options": [
                            {"name": str(o.get("name", "")), "price_paise": int(o.get("price_paise", 0))}
                            for o in (item.options or [])
                            if isinstance(o, dict)
                        ],
                        "notes": item.notes,
                        "is_ready": bool(item.is_ready),
                    }
                    for item in items_by_order.get(order.id, [])
                ],
            }
            for order, table_name in rows
        ]
    }


def _kitchen_order_or_404(db: Session, ctx: KitchenContext, order_id: uuid.UUID) -> Order:
    order = db.execute(
        select(Order).where(Order.id == order_id, Order.restaurant_id == ctx.restaurant.id)
    ).scalar_one_or_none()
    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")
    return order


@router.patch("/orders/{order_id}/status", response_model=KitchenStatusOut)
def kitchen_update_order_status(
    order_id: uuid.UUID,
    payload: KitchenStatusUpdate,
    ctx: KitchenContext = Depends(get_kitchen_device),
    db: Session = Depends(get_db),
):
    order = _kitchen_order_or_404(db, ctx, order_id)
    current = order.status
    target = payload.status
    now = utcnow()

    if target == "preparing":
        if current not in ("placed", "accepted"):
            raise HTTPException(
                status_code=409, detail=f"Cannot change status from '{current}' to '{target}'"
            )
        # Kitchen placed se seedha start kare to accepted_at bhi set (staff ne accept nahi kiya tha).
        if order.accepted_at is None:
            order.accepted_at = now
        order.preparing_at = now
    elif target == "ready":
        if current == "served":
            # Undo: served ke sirf 15s ke andar wapas Ready kiya ja sakta hai.
            if (
                order.served_at is None
                or (now - order.served_at).total_seconds() > UNDO_SERVE_WINDOW_SECONDS
            ):
                raise HTTPException(status_code=409, detail="Undo window has passed")
            order.served_at = None
        elif current == "preparing":
            order.ready_at = now
        else:
            raise HTTPException(
                status_code=409, detail=f"Cannot change status from '{current}' to '{target}'"
            )
    elif target == "served":
        if current != "ready":
            raise HTTPException(
                status_code=409, detail=f"Cannot change status from '{current}' to '{target}'"
            )
        order.served_at = now

    order.status = target
    write_audit(
        db,
        restaurant_id=ctx.restaurant.id,
        actor_type="kitchen",
        actor_id=ctx.device.id,
        action="order.status",
        entity_type="order",
        entity_id=order.id,
        details={"from": current, "to": target},
    )
    refresh_rollup_for_order(db, order, ctx.restaurant.timezone)
    db.commit()
    return {"id": order.id, "status": order.status, "served_at": order.served_at}


@router.patch("/orders/{order_id}/items/{item_id}", response_model=KitchenItemReadyOut)
def kitchen_set_item_ready(
    order_id: uuid.UUID,
    item_id: uuid.UUID,
    payload: KitchenItemReadyUpdate,
    ctx: KitchenContext = Depends(get_kitchen_device),
    db: Session = Depends(get_db),
):
    order = _kitchen_order_or_404(db, ctx, order_id)
    item = db.execute(
        select(OrderItem).where(OrderItem.id == item_id, OrderItem.order_id == order.id)
    ).scalar_one_or_none()
    if item is None:
        raise HTTPException(status_code=404, detail="Order item not found")
    item.is_ready = payload.is_ready
    db.commit()
    return {"id": item.id, "is_ready": bool(item.is_ready)}


@router.get("/menu", response_model=KitchenMenuOut)
def kitchen_menu(
    ctx: KitchenContext = Depends(get_kitchen_device),
    db: Session = Depends(get_db),
):
    rows = db.execute(
        select(MenuItem, MenuCategory.name)
        .join(MenuCategory, MenuCategory.id == MenuItem.category_id)
        .where(
            MenuItem.restaurant_id == ctx.restaurant.id,
            MenuItem.category_id == MenuCategory.id,
            MenuCategory.restaurant_id == ctx.restaurant.id,
            MenuItem.is_archived.is_(False),
        )
        .order_by(MenuCategory.sort_order, MenuCategory.name, MenuItem.sort_order, MenuItem.name)
    ).all()
    return {
        "items": [
            {
                "id": item.id,
                "name": item.name,
                "category_name": category_name,
                "is_available": bool(item.is_available),
            }
            for item, category_name in rows
        ]
    }


@router.patch("/menu/items/{item_id}/availability", response_model=KitchenAvailabilityOut)
def kitchen_set_availability(
    item_id: uuid.UUID,
    payload: KitchenAvailabilityUpdate,
    ctx: KitchenContext = Depends(get_kitchen_device),
    db: Session = Depends(get_db),
):
    item = db.execute(
        select(MenuItem).where(
            MenuItem.id == item_id,
            MenuItem.restaurant_id == ctx.restaurant.id,
            MenuItem.is_archived.is_(False),
        )
    ).scalar_one_or_none()
    if item is None:
        raise HTTPException(status_code=404, detail="Menu item not found")
    item.is_available = payload.is_available
    write_audit(
        db,
        restaurant_id=ctx.restaurant.id,
        actor_type="kitchen",
        actor_id=ctx.device.id,
        action="menu.item.availability",
        entity_type="menu_item",
        entity_id=item.id,
        details={"name": item.name, "is_available": bool(item.is_available)},
    )
    db.commit()
    return {"id": item.id, "is_available": bool(item.is_available)}
