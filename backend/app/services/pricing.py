"""Kya karta hai: Cart pricing engine — item/option validation, offer selection, discount allocation, per-line tax (inclusive/exclusive), round-off aur manual discount recalculation.
Kya nahi karna: client ke bheje price/total/discount par bharosa mat karo; money me float mat use karo; discount ko tax ke baad mat lagao."""
from __future__ import annotations

import uuid
from collections import defaultdict
from dataclasses import dataclass, field, replace
from datetime import datetime, timezone
from typing import Sequence
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.base import utcnow
from app.models.menu import MenuCategory, MenuItem, MenuOption, MenuOptionGroup
from app.models.offer import Offer
from app.models.restaurant import Restaurant

DEFAULT_TIMEZONE = "Asia/Kolkata"


class PricingError(ValueError):
    """Cart ya offer invalid ho to route isse 400 me convert karta hai."""


@dataclass
class LineInput:
    menu_item_id: uuid.UUID
    quantity: int
    option_ids: list[uuid.UUID] = field(default_factory=list)
    notes: str | None = None


@dataclass
class PricedLine:
    menu_item_id: uuid.UUID
    name: str
    category_name: str
    is_veg: bool
    quantity: int
    unit_price_paise: int  # ek unit ka price, options samet
    options: list[dict]
    notes: str | None
    tax_rate_bp: int
    line_gross_paise: int
    line_discount_paise: int = 0
    line_taxable_paise: int = 0
    line_tax_paise: int = 0
    line_total_paise: int = 0


@dataclass
class OfferInfo:
    id: uuid.UUID | None
    name: str | None
    code: str | None
    discount_paise: int


@dataclass
class Totals:
    subtotal_paise: int
    discount_paise: int
    taxable_paise: int
    tax_paise: int
    cgst_paise: int
    sgst_paise: int
    round_off_paise: int
    total_paise: int


@dataclass
class CartQuote:
    lines: list[PricedLine]
    subtotal_paise: int
    discount_paise: int
    taxable_paise: int
    tax_paise: int
    cgst_paise: int
    sgst_paise: int
    round_off_paise: int
    total_paise: int
    prices_tax_inclusive: bool
    applied_offer: OfferInfo | None = None


# ---------- pure math helpers ----------

def round_half_up(num: int, den: int) -> int:
    """Non-negative integers ke liye half-up rounding: (num + den//2) // den."""
    if den <= 0:
        raise ValueError("denominator must be positive")
    return (num + den // 2) // den


def round_to_rupee(paise: int) -> int:
    """Nearest ₹1 (100 paise) me round; adjustment positive ya negative ho sakta hai."""
    return ((paise + 50) // 100) * 100


def allocate_discount(gross_values: Sequence[int], total_discount: int) -> list[int]:
    """Discount ko gross ke proportion me lines par baanto; integer-paise remainder deterministic tarike se distribute hota hai."""
    n = len(gross_values)
    if n == 0:
        return []
    total_gross = sum(gross_values)
    total_discount = max(0, min(int(total_discount), total_gross))
    if total_discount == 0 or total_gross == 0:
        return [0] * n
    shares = [(total_discount * g) // total_gross for g in gross_values]
    remainder = total_discount - sum(shares)
    if remainder > 0:
        # Sabse bade fractional hisse wali lines ko pehle +1 paisa (tie par line index).
        order = sorted(
            range(n),
            key=lambda i: (-((total_discount * gross_values[i]) % total_gross), i),
        )
        for i in order[:remainder]:
            shares[i] += 1
    return shares


# ---------- offers ----------

def _hhmm_to_minutes(value: str | None) -> int | None:
    if not value:
        return None
    try:
        hh, mm = value.split(":")
        h, m = int(hh), int(mm)
        if 0 <= h <= 23 and 0 <= m <= 59:
            return h * 60 + m
    except (ValueError, AttributeError):
        pass
    return None


def offer_is_active(offer: Offer, local_dt: datetime) -> bool:
    """Offer active flag, local weekday (0=Mon..6=Sun) aur local time window check karta hai; end < start = overnight."""
    if not offer.active:
        return False
    days = list(offer.active_days or [])
    if days and local_dt.weekday() not in days:
        return False
    if offer.start_time or offer.end_time:
        cur = local_dt.hour * 60 + local_dt.minute
        start_raw = offer.start_time
        end_raw = offer.end_time
        start = (_hhmm_to_minutes(start_raw) if start_raw else 0)
        end = (_hhmm_to_minutes(end_raw) if end_raw else 24 * 60)
        if start is None or end is None:
            return False  # corrupt time window = offer band
        if start_raw and end_raw and end <= start:
            return cur >= start or cur < end
        return start <= cur < end
    return True


def offer_discount(offer: Offer, subtotal: int) -> int:
    """Flat = min(value, subtotal); percent = subtotal*value//100 (max_discount se capped); kabhi subtotal se zyada nahi."""
    if subtotal <= 0:
        return 0
    if offer.discount_type == "flat":
        disc = int(offer.value)
    else:
        disc = (subtotal * int(offer.value)) // 100
        if offer.max_discount_paise is not None:
            disc = min(disc, int(offer.max_discount_paise))
    return max(0, min(disc, subtotal))


def select_offer(
    offers: Sequence[Offer],
    subtotal: int,
    local_dt: datetime,
    offer_code: str | None = None,
) -> tuple[Offer | None, int]:
    """Code diya ho to wahi offer (warna 400); bina code best qualifying code-less offer auto-apply. Ek order = ek offer."""
    wanted = (offer_code or "").strip().upper()
    if wanted:
        matches = [o for o in offers if (o.code or "").upper() == wanted and o.active]
        if not matches:
            raise PricingError("Invalid or inactive offer code")
        offer = matches[0]
        if not offer_is_active(offer, local_dt):
            raise PricingError("This offer is not valid at this time")
        min_order = int(offer.min_order_paise or 0)
        if subtotal < min_order:
            raise PricingError(f"Minimum order of ₹{min_order / 100:.2f} required for this offer")
        return offer, offer_discount(offer, subtotal)

    best: Offer | None = None
    best_discount = 0
    for offer in offers:
        if offer.code:
            continue  # coded offer sirf customer ke code daalne par lagta hai
        if not offer_is_active(offer, local_dt):
            continue
        if subtotal < int(offer.min_order_paise or 0):
            continue
        disc = offer_discount(offer, subtotal)
        if disc <= 0:
            continue
        if disc > best_discount or (
            disc == best_discount and best is not None and str(offer.id) < str(best.id)
        ):
            best, best_discount = offer, disc
    return best, best_discount


# ---------- totals ----------

def compute_totals(lines: list[PricedLine], prices_tax_inclusive: bool, total_discount: int) -> Totals:
    """Lines par discount + tax lagata hai (lines ko in-place update karta hai) aur order totals return karta hai."""
    subtotal = sum(line.line_gross_paise for line in lines)
    total_discount = max(0, min(int(total_discount), subtotal))
    shares = allocate_discount([line.line_gross_paise for line in lines], total_discount)
    taxable = 0
    tax = 0
    for line, share in zip(lines, shares):
        line.line_discount_paise = share
        after = line.line_gross_paise - share
        rate = int(line.tax_rate_bp)
        if prices_tax_inclusive:
            # Inclusive me price ke andar hi GST hai: tax = after * rate/(10000+rate), taxable = after - tax.
            line_tax = round_half_up(after * rate, 10000 + rate)
            line.line_taxable_paise = after - line_tax
            line.line_total_paise = after
        else:
            line_tax = round_half_up(after * rate, 10000)
            line.line_taxable_paise = after
            line.line_total_paise = after + line_tax
        line.line_tax_paise = line_tax
        taxable += line.line_taxable_paise
        tax += line_tax
    total_before_round = taxable + tax
    total = round_to_rupee(total_before_round)
    cgst = tax // 2
    sgst = tax - cgst
    return Totals(
        subtotal_paise=subtotal,
        discount_paise=total_discount,
        taxable_paise=taxable,
        tax_paise=tax,
        cgst_paise=cgst,
        sgst_paise=sgst,
        round_off_paise=total - total_before_round,
        total_paise=total,
    )


def compute_quote(
    base_lines: Sequence[PricedLine],
    prices_tax_inclusive: bool,
    offers: Sequence[Offer],
    local_dt: datetime,
    offer_code: str | None = None,
) -> CartQuote:
    """Pure pricing: base lines + offers + local time se final quote."""
    if not base_lines:
        raise PricingError("Cart is empty")
    lines = [replace(l, line_discount_paise=0, line_taxable_paise=0, line_tax_paise=0, line_total_paise=0) for l in base_lines]
    subtotal = sum(line.line_gross_paise for line in lines)
    offer, discount = select_offer(offers, subtotal, local_dt, offer_code)
    totals = compute_totals(lines, prices_tax_inclusive, discount)
    applied = (
        OfferInfo(id=offer.id, name=offer.name, code=offer.code, discount_paise=totals.discount_paise)
        if offer is not None
        else None
    )
    return CartQuote(
        lines=lines,
        subtotal_paise=totals.subtotal_paise,
        discount_paise=totals.discount_paise,
        taxable_paise=totals.taxable_paise,
        tax_paise=totals.tax_paise,
        cgst_paise=totals.cgst_paise,
        sgst_paise=totals.sgst_paise,
        round_off_paise=totals.round_off_paise,
        total_paise=totals.total_paise,
        prices_tax_inclusive=prices_tax_inclusive,
        applied_offer=applied,
    )


# ---------- DB-backed helpers ----------

def local_now(tz_name: str | None, now: datetime | None = None) -> datetime:
    tz = ZoneInfo(tz_name or DEFAULT_TIMEZONE)
    base = now or utcnow()
    if base.tzinfo is None:
        base = base.replace(tzinfo=timezone.utc)
    return base.astimezone(tz)


def build_base_lines(db: Session, restaurant: Restaurant, items: Sequence[LineInput]) -> list[PricedLine]:
    """Cart inputs ko DB ke against validate karke priced lines banata hai (item + options + tax rate)."""
    if not items:
        raise PricingError("Cart is empty")
    if len(items) > 100:
        raise PricingError("Too many items in cart")

    item_ids = {line.menu_item_id for line in items}
    menu_items = {
        m.id: m
        for m in db.execute(
            select(MenuItem).where(MenuItem.restaurant_id == restaurant.id, MenuItem.id.in_(item_ids))
        ).scalars()
    }
    cat_ids = {m.category_id for m in menu_items.values()}
    categories = (
        {
            c.id: c
            for c in db.execute(
                select(MenuCategory).where(
                    MenuCategory.restaurant_id == restaurant.id, MenuCategory.id.in_(cat_ids)
                )
            ).scalars()
        }
        if cat_ids
        else {}
    )

    groups = list(
        db.execute(
            select(MenuOptionGroup)
            .where(MenuOptionGroup.item_id.in_(item_ids))
            .order_by(MenuOptionGroup.sort_order, MenuOptionGroup.id)
        ).scalars()
    )
    groups_by_item: dict[uuid.UUID, list[MenuOptionGroup]] = defaultdict(list)
    group_by_id: dict[uuid.UUID, MenuOptionGroup] = {}
    for group in groups:
        groups_by_item[group.item_id].append(group)
        group_by_id[group.id] = group

    option_ids = {oid for line in items for oid in (line.option_ids or [])}
    options_by_id: dict[uuid.UUID, MenuOption] = {}
    if option_ids:
        options_by_id = {
            o.id: o
            for o in db.execute(select(MenuOption).where(MenuOption.id.in_(option_ids))).scalars()
        }

    default_rate = int(restaurant.default_tax_rate_bp)
    result: list[PricedLine] = []
    for line_in in items:
        qty = int(line_in.quantity)
        if qty < 1 or qty > 50:
            raise PricingError("Quantity must be between 1 and 50")
        notes = (line_in.notes or "").strip() or None
        if notes is not None and len(notes) > 300:
            raise PricingError("Notes can be at most 300 characters")

        item = menu_items.get(line_in.menu_item_id)
        if item is None:
            raise PricingError("A menu item in your cart is no longer available")
        category = categories.get(item.category_id)
        if category is None:
            raise PricingError(f"'{item.name}' is not available right now")
        if item.is_archived or not item.is_available:
            raise PricingError(f"'{item.name}' is not available right now")

        chosen_ids = list(line_in.option_ids or [])
        if len(set(chosen_ids)) != len(chosen_ids):
            raise PricingError(f"Duplicate options selected for '{item.name}'")

        selected_by_group: dict[uuid.UUID, list[MenuOption]] = defaultdict(list)
        for oid in chosen_ids:
            option = options_by_id.get(oid)
            group = group_by_id.get(option.group_id) if option is not None else None
            if option is None or group is None or group.item_id != item.id:
                raise PricingError(f"Invalid option selected for '{item.name}'")
            if not option.is_available:
                raise PricingError(f"Option '{option.name}' for '{item.name}' is not available")
            selected_by_group[group.id].append(option)

        item_groups = groups_by_item.get(item.id, [])
        for group in item_groups:
            chosen = selected_by_group.get(group.id, [])
            min_required = max(int(group.min_select), 1) if group.required else int(group.min_select)
            if len(chosen) < min_required:
                raise PricingError(f"Select at least {min_required} option(s) in '{group.name}' for '{item.name}'")
            if int(group.max_select) > 0 and len(chosen) > int(group.max_select):
                raise PricingError(f"Select at most {int(group.max_select)} option(s) in '{group.name}' for '{item.name}'")

        selected_options: list[dict] = []
        for group in item_groups:
            for option in selected_by_group.get(group.id, []):
                selected_options.append({"name": option.name, "price_paise": int(option.price_delta_paise)})

        unit_price = int(item.price_paise) + sum(opt["price_paise"] for opt in selected_options)
        rate = int(item.tax_rate_bp) if item.tax_rate_bp is not None else default_rate
        result.append(
            PricedLine(
                menu_item_id=item.id,
                name=item.name,
                category_name=category.name,
                is_veg=bool(item.is_veg),
                quantity=qty,
                unit_price_paise=unit_price,
                options=selected_options,
                notes=notes,
                tax_rate_bp=rate,
                line_gross_paise=unit_price * qty,
            )
        )
    return result


def quote_cart(
    db: Session,
    restaurant: Restaurant,
    items: Sequence[LineInput],
    offer_code: str | None = None,
    now: datetime | None = None,
) -> CartQuote:
    """DB se items/offers load karke poora quote compute karta hai (guest quote aur order creation dono yahi use karte hain)."""
    local_dt = local_now(restaurant.timezone, now)
    base_lines = build_base_lines(db, restaurant, items)
    offers = list(
        db.execute(
            select(Offer).where(Offer.restaurant_id == restaurant.id, Offer.active.is_(True))
        ).scalars()
    )
    return compute_quote(base_lines, bool(restaurant.prices_tax_inclusive), offers, local_dt, offer_code)


def recalculate_order_totals(order) -> None:
    """Manual discount ke baad stored item snapshots se lines/order totals dobara compute karta hai.
    Offer discount fixed rehta hai; manual discount aise cap hota hai ki total discount <= subtotal."""
    items = sorted(list(order.items), key=lambda it: str(it.id))
    subtotal = sum(int(it.line_gross_paise) for it in items)
    offer_disc = max(0, min(int(order.offer_discount_paise or 0), subtotal))
    manual_disc = max(0, min(int(order.manual_discount_paise or 0), subtotal - offer_disc))
    total_discount = offer_disc + manual_disc

    shares = allocate_discount([int(it.line_gross_paise) for it in items], total_discount)
    taxable = 0
    tax = 0
    inclusive = bool(order.tax_inclusive)
    for item, share in zip(items, shares):
        after = int(item.line_gross_paise) - share
        rate = int(item.tax_rate_bp)
        if inclusive:
            line_tax = round_half_up(after * rate, 10000 + rate)
            item.line_taxable_paise = after - line_tax
            item.line_total_paise = after
        else:
            line_tax = round_half_up(after * rate, 10000)
            item.line_taxable_paise = after
            item.line_total_paise = after + line_tax
        item.line_discount_paise = share
        item.line_tax_paise = line_tax
        taxable += item.line_taxable_paise
        tax += line_tax

    total_before_round = taxable + tax
    total = round_to_rupee(total_before_round)
    order.subtotal_paise = subtotal
    order.offer_discount_paise = offer_disc
    order.manual_discount_paise = manual_disc
    order.discount_paise = total_discount
    order.taxable_paise = taxable
    order.tax_paise = tax
    order.cgst_paise = tax // 2
    order.sgst_paise = tax - tax // 2
    order.round_off_paise = total - total_before_round
    order.total_paise = total
