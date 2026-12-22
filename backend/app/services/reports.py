"""Kya karta hai: Dashboard ke liye report summary — KPIs, daily rollup series, hourly orders, top/zero sellers, category mix, offers, tables aur day-end.
Kya nahi karna: cancelled orders ko sales me mat gino; dusre restaurant ka data query me mat lao; daily series ko orders se alag mat gino (rollups hi source hain)."""
from datetime import date, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.base import utcnow
from app.models.menu import MenuItem
from app.models.offer import Offer  # noqa: F401  (metadata registration ke liye)
from app.models.ops import DailySalesRollup
from app.models.order import Order, OrderItem
from app.models.restaurant import Restaurant
from app.models.table import DiningTable
from app.services.orders import DEFAULT_TIMEZONE, day_bounds_utc


def build_summary(db: Session, restaurant: Restaurant, days: int) -> dict:
    tz_name = restaurant.timezone or DEFAULT_TIMEZONE
    tz = ZoneInfo(tz_name)
    to_date = utcnow().astimezone(tz).date()
    from_date = to_date - timedelta(days=days - 1)
    start_utc, _ = day_bounds_utc(tz_name, from_date)
    _, end_utc = day_bounds_utc(tz_name, to_date)

    in_range = (
        Order.restaurant_id == restaurant.id,
        Order.placed_at >= start_utc,
        Order.placed_at < end_utc,
    )
    # Sales metrics sirf non-cancelled orders par (gross = bill total, net = taxable value).
    sales_filter = in_range + (Order.status != "cancelled",)

    # ---- KPIs ----
    count, gross, net, tax, discounts = db.execute(
        select(
            func.count(Order.id),
            func.coalesce(func.sum(Order.total_paise), 0),
            func.coalesce(func.sum(Order.taxable_paise), 0),
            func.coalesce(func.sum(Order.tax_paise), 0),
            func.coalesce(func.sum(Order.discount_paise), 0),
        ).where(*sales_filter)
    ).one()
    orders_count = int(count or 0)
    kpis = {
        "orders": orders_count,
        "gross_sales_paise": int(gross or 0),
        "net_sales_paise": int(net or 0),
        "tax_paise": int(tax or 0),
        "discounts_paise": int(discounts or 0),
        "avg_order_value_paise": int(gross or 0) // orders_count if orders_count else 0,
    }

    # ---- Daily series (rollups se; missing dates zero par) ----
    rollups = {
        r.business_date: r
        for r in db.execute(
            select(DailySalesRollup).where(
                DailySalesRollup.restaurant_id == restaurant.id,
                DailySalesRollup.business_date >= from_date,
                DailySalesRollup.business_date <= to_date,
            )
        ).scalars()
    }
    daily = []
    cursor: date = from_date
    while cursor <= to_date:
        r = rollups.get(cursor)
        daily.append(
            {
                "date": cursor.isoformat(),
                "orders": int(r.orders_count) if r else 0,
                "gross_sales_paise": int(r.gross_sales_paise) if r else 0,
                "net_sales_paise": int(r.net_sales_paise) if r else 0,
                "tax_paise": int(r.tax_paise) if r else 0,
                "discounts_paise": int(r.discounts_paise) if r else 0,
                "cancelled_orders": int(r.cancelled_orders) if r else 0,
            }
        )
        cursor += timedelta(days=1)

    # ---- Hourly (restaurant-local placed_at hour) ----
    local_hour = func.extract("hour", func.timezone(tz_name, Order.placed_at))
    hour_rows = db.execute(
        select(local_hour, func.count(Order.id)).where(*sales_filter).group_by(local_hour)
    ).all()
    hourly = [{"hour": h, "orders": 0} for h in range(24)]
    for hour, cnt in hour_rows:
        hourly[int(hour)]["orders"] = int(cnt)

    # ---- Top items (qty desc) ----
    top_rows = db.execute(
        select(OrderItem.item_name, func.sum(OrderItem.qty), func.sum(OrderItem.line_total_paise))
        .join(Order, Order.id == OrderItem.order_id)
        .where(*sales_filter)
        .group_by(OrderItem.item_name)
        .order_by(func.sum(OrderItem.qty).desc(), func.sum(OrderItem.line_total_paise).desc(), OrderItem.item_name.asc())
        .limit(10)
    ).all()
    top_items = [
        {"name": name, "qty": int(qty or 0), "revenue_paise": int(rev or 0)} for name, qty, rev in top_rows
    ]

    # ---- Zero sellers (non-archived items jinka koi qty nahi bika) ----
    sold_item_ids = (
        select(OrderItem.menu_item_id)
        .join(Order, Order.id == OrderItem.order_id)
        .where(*sales_filter, OrderItem.menu_item_id.is_not(None))
    )
    zero_rows = db.execute(
        select(MenuItem.name)
        .where(
            MenuItem.restaurant_id == restaurant.id,
            MenuItem.is_archived.is_(False),
            MenuItem.id.not_in(sold_item_ids),
        )
        .distinct()
        .order_by(MenuItem.name.asc())
    ).scalars()
    zero_sellers = list(zero_rows)

    # ---- Category mix ----
    cat_rows = db.execute(
        select(OrderItem.category_name, func.sum(OrderItem.qty), func.sum(OrderItem.line_total_paise))
        .join(Order, Order.id == OrderItem.order_id)
        .where(*sales_filter)
        .group_by(OrderItem.category_name)
        .order_by(func.sum(OrderItem.line_total_paise).desc(), OrderItem.category_name.asc())
    ).all()
    category_mix = [
        {"category": name, "qty": int(qty or 0), "revenue_paise": int(rev or 0)} for name, qty, rev in cat_rows
    ]

    # ---- Offer usage ----
    offer_rows = db.execute(
        select(Order.offer_name, func.count(Order.id), func.coalesce(func.sum(Order.offer_discount_paise), 0))
        .where(*sales_filter, Order.offer_name.is_not(None), Order.offer_discount_paise > 0)
        .group_by(Order.offer_name)
        .order_by(func.count(Order.id).desc(), Order.offer_name.asc())
    ).all()
    offer_usage = [
        {"offer_name": name, "orders": int(cnt or 0), "discount_paise": int(disc or 0)}
        for name, cnt, disc in offer_rows
    ]

    # ---- Table performance ----
    table_rows = db.execute(
        select(DiningTable.name, func.count(Order.id), func.coalesce(func.sum(Order.total_paise), 0))
        .join(DiningTable, DiningTable.id == Order.table_id)
        .where(*sales_filter)
        .group_by(DiningTable.name)
        .order_by(func.sum(Order.total_paise).desc(), DiningTable.name.asc())
    ).all()
    table_performance = [
        {"table_name": name, "orders": int(cnt or 0), "revenue_paise": int(rev or 0)}
        for name, cnt, rev in table_rows
    ]

    # ---- Day-end (today local) ----
    today_start, today_end = day_bounds_utc(tz_name, to_date)
    today_orders = list(
        db.execute(
            select(Order).where(
                Order.restaurant_id == restaurant.id,
                Order.placed_at >= today_start,
                Order.placed_at < today_end,
            )
        ).scalars()
    )
    today_paid = [o for o in today_orders if o.status != "cancelled"]
    day_end = {
        "date": to_date.isoformat(),
        "orders": len(today_paid),
        "gross_sales_paise": sum(int(o.total_paise) for o in today_paid),
        "net_sales_paise": sum(int(o.taxable_paise) for o in today_paid),
        "tax_paise": sum(int(o.tax_paise) for o in today_paid),
        "discounts_paise": sum(int(o.discount_paise) for o in today_paid),
        "cancelled_orders": sum(1 for o in today_orders if o.status == "cancelled"),
        "paid_total_paise": sum(int(o.total_paise) for o in today_paid if o.payment_status == "paid"),
        "unpaid_total_paise": sum(int(o.total_paise) for o in today_paid if o.payment_status != "paid"),
    }

    return {
        "days": days,
        "from_date": from_date.isoformat(),
        "to_date": to_date.isoformat(),
        "kpis": kpis,
        "daily": daily,
        "hourly": hourly,
        "top_items": top_items,
        "zero_sellers": zero_sellers,
        "category_mix": category_mix,
        "offer_usage": offer_usage,
        "table_performance": table_performance,
        "day_end": day_end,
    }
