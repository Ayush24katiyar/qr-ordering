"""Kya karta hai: Order number sequence, order creation (idempotent), daily rollup refresh aur order detail builders.
Kya nahi karna: client ke price/total par bharosa mat karo; duplicate idempotency key par naya order mat banao; rollup ko update kiye bina order status mat badlo."""
import uuid
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.security import mask_phone
from app.models.base import utcnow
from app.models.guest import GuestSession
from app.models.ops import DailySalesRollup
from app.models.order import Order, OrderCounter, OrderItem
from app.models.restaurant import Restaurant
from app.models.table import DiningTable
from app.services.pricing import LineInput, PricingError, quote_cart

DEFAULT_TIMEZONE = "Asia/Kolkata"

# Staff/guest ke liye active (bill khula hai) statuses; kitchen sirf in char me kaam karta hai.
ACTIVE_STATUSES = ("placed", "accepted", "preparing", "ready", "served")
KITCHEN_ACTIVE_STATUSES = ("placed", "accepted", "preparing", "ready")

STAFF_TRANSITIONS: dict[str, set[str]] = {
    "placed": {"accepted", "cancelled"},
    "accepted": {"preparing", "cancelled"},
    "preparing": {"ready", "cancelled"},
    "ready": {"served", "cancelled"},
}


def restaurant_tz(restaurant: Restaurant) -> ZoneInfo:
    return ZoneInfo(restaurant.timezone or DEFAULT_TIMEZONE)


def local_date_for(restaurant: Restaurant, dt: datetime) -> date:
    return dt.astimezone(restaurant_tz(restaurant)).date()


def day_bounds_utc(tz_name: str | None, business_date: date) -> tuple[datetime, datetime]:
    """Local business date ke [start, end) ko UTC me convert karta hai (reports/rollups ke liye)."""
    tz = ZoneInfo(tz_name or DEFAULT_TIMEZONE)
    start_local = datetime.combine(business_date, time.min, tzinfo=tz)
    end_local = start_local + timedelta(days=1)
    return start_local.astimezone(timezone.utc), end_local.astimezone(timezone.utc)


def table_code(table: DiningTable) -> str:
    """Table name se short code: digits mile to 'T7', warna 'T' + pehle 3 alnum uppercase."""
    digits = "".join(ch for ch in (table.name or "") if ch.isdigit())
    if digits:
        return f"T{digits}"
    alnum = "".join(ch for ch in (table.name or "").upper() if ch.isalnum())
    return "T" + (alnum[:3] or "X")


def next_order_number(db: Session, restaurant: Restaurant, table: DiningTable) -> tuple[str, date]:
    """Per-restaurant per-local-day sequence. Counter row lock hoti hai; pehli baar row insert race par ek retry."""
    tz = restaurant_tz(restaurant)
    business_date = utcnow().astimezone(tz).date()
    code = table_code(table)
    for _ in range(2):
        counter = db.execute(
            select(OrderCounter)
            .where(OrderCounter.restaurant_id == restaurant.id, OrderCounter.business_date == business_date)
            .with_for_update()
        ).scalar_one_or_none()
        if counter is None:
            try:
                with db.begin_nested():  # savepoint: unique violation ke baad outer transaction zinda rahe
                    db.add(OrderCounter(restaurant_id=restaurant.id, business_date=business_date, seq=1))
                    db.flush()
                seq = 1
            except IntegrityError:
                # Dusre request ne counter row pehle bana di; dobara lock karke increment karo.
                continue
        else:
            counter.seq = int(counter.seq) + 1
            db.flush()
            seq = int(counter.seq)
        return f"{code}-{seq:04d}", business_date
    raise RuntimeError("Could not allocate order number")


def _ensure_rollup_row(db: Session, restaurant_id: uuid.UUID, business_date: date) -> None:
    """Rollup row pehle se ensure karta hai (Postgres par INSERT ... ON CONFLICT DO NOTHING, warna generic fallback)."""
    if db.get_bind().dialect.name == "postgresql":
        stmt = (
            pg_insert(DailySalesRollup)
            .values(
                restaurant_id=restaurant_id,
                business_date=business_date,
                orders_count=0,
                gross_sales_paise=0,
                net_sales_paise=0,
                tax_paise=0,
                discounts_paise=0,
                cancelled_orders=0,
                updated_at=utcnow(),
            )
            .on_conflict_do_nothing(index_elements=["restaurant_id", "business_date"])
        )
        db.execute(stmt)
        return
    if db.get(DailySalesRollup, (restaurant_id, business_date)) is None:
        try:
            with db.begin_nested():
                db.add(DailySalesRollup(restaurant_id=restaurant_id, business_date=business_date))
                db.flush()
        except IntegrityError:
            pass  # dusre transaction ne row bana di


def refresh_daily_rollup(db: Session, restaurant_id: uuid.UUID, business_date: date) -> DailySalesRollup:
    """Us local din ke orders se rollup recompute karta hai (cancelled alag count, sales me shamil nahi)."""
    db.flush()  # pending order/status changes query me dikhne chahiye
    # Lock order: pehle rollup row ensure karo, phir usi row par FOR UPDATE lock lo, uske BAAD orders padho.
    # Is se ek hi (restaurant, business_date) ke concurrent refreshes serialize hote hain aur ek dusre ka rollup clobber nahi karte.
    _ensure_rollup_row(db, restaurant_id, business_date)
    rollup = db.execute(
        select(DailySalesRollup)
        .where(
            DailySalesRollup.restaurant_id == restaurant_id,
            DailySalesRollup.business_date == business_date,
        )
        .with_for_update()
    ).scalar_one()

    restaurant = db.get(Restaurant, restaurant_id)
    tz_name = restaurant.timezone if restaurant is not None else DEFAULT_TIMEZONE
    start_utc, end_utc = day_bounds_utc(tz_name, business_date)
    orders = list(
        db.execute(
            select(Order).where(
                Order.restaurant_id == restaurant_id,
                Order.placed_at >= start_utc,
                Order.placed_at < end_utc,
            )
        ).scalars()
    )
    paid = [o for o in orders if o.status != "cancelled"]
    cancelled = [o for o in orders if o.status == "cancelled"]

    rollup.orders_count = len(paid)
    rollup.gross_sales_paise = sum(int(o.total_paise) for o in paid)
    rollup.net_sales_paise = sum(int(o.taxable_paise) for o in paid)
    rollup.tax_paise = sum(int(o.tax_paise) for o in paid)
    rollup.discounts_paise = sum(int(o.discount_paise) for o in paid)
    rollup.cancelled_orders = len(cancelled)
    rollup.updated_at = utcnow()
    db.flush()
    return rollup


def refresh_rollup_for_order(db: Session, order: Order, tz_name: str | None) -> None:
    tz = ZoneInfo(tz_name or DEFAULT_TIMEZONE)
    refresh_daily_rollup(db, order.restaurant_id, order.placed_at.astimezone(tz).date())


def create_order(
    db: Session,
    restaurant: Restaurant,
    table: DiningTable,
    guest: GuestSession,
    items: list[LineInput],
    offer_code: str | None,
    idempotency_key: str,
) -> tuple[Order, bool]:
    """Naya order banata hai. Same (restaurant, idempotency_key) mile to existing order (False) return karta hai."""
    existing = db.execute(
        select(Order).where(Order.restaurant_id == restaurant.id, Order.idempotency_key == idempotency_key)
    ).scalar_one_or_none()
    if existing is not None:
        return existing, False

    quote = quote_cart(db, restaurant, items, offer_code)
    order_number, business_date = next_order_number(db, restaurant, table)
    applied = quote.applied_offer
    order = Order(
        restaurant_id=restaurant.id,
        table_id=table.id,
        guest_session_id=guest.id,
        order_number=order_number,
        guest_name=guest.name,
        guest_phone=guest.phone,
        status="placed",
        payment_status="unpaid",
        subtotal_paise=quote.subtotal_paise,
        offer_id=applied.id if applied is not None else None,
        offer_name=applied.name if applied is not None else None,
        offer_code=applied.code if applied is not None else None,
        offer_discount_paise=quote.discount_paise if applied is not None else 0,
        manual_discount_paise=0,
        discount_paise=quote.discount_paise,
        taxable_paise=quote.taxable_paise,
        tax_paise=quote.tax_paise,
        cgst_paise=quote.cgst_paise,
        sgst_paise=quote.sgst_paise,
        round_off_paise=quote.round_off_paise,
        total_paise=quote.total_paise,
        tax_inclusive=quote.prices_tax_inclusive,
        placed_at=utcnow(),
        idempotency_key=idempotency_key,
    )
    db.add(order)
    try:
        db.flush()
        for line in quote.lines:
            db.add(
                OrderItem(
                    order_id=order.id,
                    menu_item_id=line.menu_item_id,
                    item_name=line.name,
                    category_name=line.category_name,
                    is_veg=line.is_veg,
                    unit_price_paise=line.unit_price_paise,
                    qty=line.quantity,
                    options=line.options,
                    notes=line.notes,
                    tax_rate_bp=line.tax_rate_bp,
                    line_gross_paise=line.line_gross_paise,
                    line_discount_paise=line.line_discount_paise,
                    line_taxable_paise=line.line_taxable_paise,
                    line_tax_paise=line.line_tax_paise,
                    line_total_paise=line.line_total_paise,
                    is_ready=False,
                )
            )
        db.flush()
        refresh_daily_rollup(db, restaurant.id, business_date)
        db.commit()
    except IntegrityError:
        # Race: dusre request ne same idempotency key insert kar di; usi ka order return karo.
        db.rollback()
        existing = db.execute(
            select(Order).where(Order.restaurant_id == restaurant.id, Order.idempotency_key == idempotency_key)
        ).scalar_one_or_none()
        if existing is not None:
            return existing, False
        raise
    return order, True


def order_item_dict(item: OrderItem) -> dict:
    options = [
        {"name": str(o.get("name", "")), "price_paise": int(o.get("price_paise", 0))}
        for o in (item.options or [])
        if isinstance(o, dict)
    ]
    return {
        "id": item.id,
        "name": item.item_name,
        "quantity": int(item.qty),
        "unit_price_paise": int(item.unit_price_paise),
        "line_total_paise": int(item.line_total_paise),
        "options": options,
        "notes": item.notes,
        "is_ready": bool(item.is_ready),
    }


def _base_order_detail(db: Session, order: Order) -> dict:
    table = db.get(DiningTable, order.table_id)
    items = list(
        db.execute(select(OrderItem).where(OrderItem.order_id == order.id).order_by(OrderItem.id)).scalars()
    )
    applied = (
        {"name": order.offer_name, "code": order.offer_code} if order.offer_name else None
    )
    return {
        "id": order.id,
        "order_number": order.order_number,
        "table_id": order.table_id,
        "table_name": table.name if table is not None else "",
        "status": order.status,
        "payment_status": order.payment_status,
        "guest_name": order.guest_name,
        "guest_phone_masked": mask_phone(order.guest_phone),
        "items": [order_item_dict(it) for it in items],
        "subtotal_paise": int(order.subtotal_paise),
        "offer_discount_paise": int(order.offer_discount_paise),
        "manual_discount_paise": int(order.manual_discount_paise),
        "discount_paise": int(order.discount_paise),
        "taxable_paise": int(order.taxable_paise),
        "tax_paise": int(order.tax_paise),
        "cgst_paise": int(order.cgst_paise),
        "sgst_paise": int(order.sgst_paise),
        "round_off_paise": int(order.round_off_paise),
        "total_paise": int(order.total_paise),
        "applied_offer": applied,
        "placed_at": order.placed_at,
        "accepted_at": order.accepted_at,
        "preparing_at": order.preparing_at,
        "ready_at": order.ready_at,
        "served_at": order.served_at,
        "closed_at": order.closed_at,
        "cancelled_at": order.cancelled_at,
        "can_cancel": order.status == "placed",
    }


def guest_order_detail(db: Session, order: Order) -> dict:
    return _base_order_detail(db, order)


def admin_order_detail(db: Session, order: Order) -> dict:
    detail = _base_order_detail(db, order)
    detail.update(
        {
            "guest_phone": order.guest_phone,
            "payment_method": order.payment_method,
            "cancel_reason": order.cancel_reason,
        }
    )
    return detail


def count_table_open_orders(db: Session, table_ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    if not table_ids:
        return {}
    rows = db.execute(
        select(Order.table_id, func.count())
        .where(Order.table_id.in_(table_ids), Order.status.in_(ACTIVE_STATUSES))
        .group_by(Order.table_id)
    ).all()
    return {row[0]: int(row[1]) for row in rows}
