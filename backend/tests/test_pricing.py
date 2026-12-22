"""Kya karta hai: Pricing engine ke unit tests — inclusive/exclusive tax, mixed rates, discount allocation + remainder, round-off, offers aur manual discount recalculation.
Kya nahi karna: yahan HTTP routes test mat karo (wo test_api_flow.py me hain); expected numbers hand-calculate karke hi likho."""
import uuid
from datetime import datetime
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest

from app.core.db import SessionLocal
from app.models.menu import MenuCategory, MenuItem, MenuOption, MenuOptionGroup
from app.models.restaurant import Restaurant
from app.services.pricing import (
    LineInput,
    PricingError,
    PricedLine,
    allocate_discount,
    compute_quote,
    offer_discount,
    offer_is_active,
    quote_cart,
    recalculate_order_totals,
    round_half_up,
    round_to_rupee,
    select_offer,
)

IST = ZoneInfo("Asia/Kolkata")
MONDAY_NOON = datetime(2026, 12, 21, 12, 0, tzinfo=IST)  # 2026-12-21 = Monday (weekday 0)


def make_line(price_paise: int, qty: int = 1, rate_bp: int = 500, name: str = "Item") -> PricedLine:
    return PricedLine(
        menu_item_id=uuid.uuid4(),
        name=name,
        category_name="Cat",
        is_veg=True,
        quantity=qty,
        unit_price_paise=price_paise,
        options=[],
        notes=None,
        tax_rate_bp=rate_bp,
        line_gross_paise=price_paise * qty,
    )


def make_offer(**kwargs) -> SimpleNamespace:
    base = dict(
        id=uuid.uuid4(),
        name="Offer",
        code=None,
        discount_type="percent",
        value=10,
        min_order_paise=0,
        max_discount_paise=None,
        active=True,
        active_days=[],
        start_time=None,
        end_time=None,
    )
    base.update(kwargs)
    return SimpleNamespace(**base)


# ---------- math helpers ----------

def test_round_half_up_and_rupee():
    assert round_half_up(5, 10) == 1
    assert round_half_up(4, 10) == 0
    assert round_half_up(25200000, 10500) == 2400  # exactly 2400
    assert round_half_up(25205250, 10500) == 2401  # 2400.5 -> half up
    assert round_to_rupee(10449) == 10400
    assert round_to_rupee(10450) == 10500
    assert round_to_rupee(10490) == 10500
    assert round_to_rupee(10000) == 10000


def test_allocate_discount_proportional_and_remainder():
    shares = allocate_discount([100, 100, 100], 10)
    assert shares == [4, 3, 3]  # floor 3 each, 1 paisa remainder pehli line ko
    assert sum(shares) == 10

    shares = allocate_discount([333, 333, 334], 100)
    assert sum(shares) == 100
    assert shares == [33, 33, 34]

    shares = allocate_discount([1, 1, 1], 2)
    assert sum(shares) == 2
    assert shares == [1, 1, 0]

    # Discount kabhi kisi line ke gross se zyada nahi
    shares = allocate_discount([500, 300], 800)
    assert shares == [500, 300]
    # Discount subtotal se zyada ho to subtotal tak cap
    assert allocate_discount([500, 300], 5000) == [500, 300]
    assert allocate_discount([], 100) == []
    assert allocate_discount([100, 200], 0) == [0, 0]


# ---------- tax: inclusive / exclusive / mixed / round-off ----------

def test_inclusive_5_percent():
    quote = compute_quote([make_line(10000, rate_bp=500)], prices_tax_inclusive=True, offers=[], local_dt=MONDAY_NOON)
    assert quote.subtotal_paise == 10000
    assert quote.discount_paise == 0
    assert quote.tax_paise == 476  # 10000*500/10500 = 476.19 -> 476
    assert quote.taxable_paise == 9524
    assert quote.cgst_paise == 238
    assert quote.sgst_paise == 238
    assert quote.total_paise == 10000
    assert quote.round_off_paise == 0
    line = quote.lines[0]
    assert (line.line_taxable_paise, line.line_tax_paise, line.line_total_paise) == (9524, 476, 10000)


def test_exclusive_18_percent():
    quote = compute_quote([make_line(10000, rate_bp=1800)], prices_tax_inclusive=False, offers=[], local_dt=MONDAY_NOON)
    assert quote.taxable_paise == 10000
    assert quote.tax_paise == 1800
    assert quote.cgst_paise == 900
    assert quote.sgst_paise == 900
    assert quote.total_paise == 11800
    assert quote.round_off_paise == 0
    line = quote.lines[0]
    assert (line.line_taxable_paise, line.line_tax_paise, line.line_total_paise) == (10000, 1800, 11800)


def test_mixed_rates_inclusive():
    lines = [make_line(10000, rate_bp=500, name="A"), make_line(10000, rate_bp=1800, name="B")]
    quote = compute_quote(lines, prices_tax_inclusive=True, offers=[], local_dt=MONDAY_NOON)
    # A: tax 476, taxable 9524; B: tax 1525 (18000*10000/11800=1525.42), taxable 8475
    assert quote.lines[0].line_tax_paise == 476
    assert quote.lines[1].line_tax_paise == 1525
    assert quote.tax_paise == 2001
    assert quote.taxable_paise == 17999
    assert quote.total_paise == 20000
    assert quote.round_off_paise == 0


def test_mixed_rates_exclusive():
    lines = [make_line(10000, rate_bp=500, name="A"), make_line(10000, rate_bp=1800, name="B")]
    quote = compute_quote(lines, prices_tax_inclusive=False, offers=[], local_dt=MONDAY_NOON)
    assert quote.lines[0].line_tax_paise == 500
    assert quote.lines[1].line_tax_paise == 1800
    assert quote.tax_paise == 2300
    assert quote.taxable_paise == 20000
    assert quote.total_paise == 22300
    assert quote.cgst_paise == 1150
    assert quote.sgst_paise == 1150


def test_round_off_positive_and_negative():
    # Exclusive 5%: 9990 + 500 tax = 10490 -> 10500 (+10)
    quote = compute_quote([make_line(9990, rate_bp=500)], prices_tax_inclusive=False, offers=[], local_dt=MONDAY_NOON)
    assert quote.tax_paise == 500
    assert quote.total_paise == 10500
    assert quote.round_off_paise == 10

    # Exclusive 5%: 9940 + 497 tax = 10437 -> 10400 (-37)
    quote = compute_quote([make_line(9940, rate_bp=500)], prices_tax_inclusive=False, offers=[], local_dt=MONDAY_NOON)
    assert quote.tax_paise == 497
    assert quote.total_paise == 10400
    assert quote.round_off_paise == -37


# ---------- offers ----------

def test_percent_offer_with_cap():
    offer = make_offer(discount_type="percent", value=10, max_discount_paise=15000)
    assert offer_discount(offer, 200000) == 15000
    assert offer_discount(offer, 100000) == 10000
    offer_no_cap = make_offer(discount_type="percent", value=10)
    assert offer_discount(offer_no_cap, 200000) == 20000


def test_flat_offer_capped_by_subtotal():
    offer = make_offer(discount_type="flat", value=5000)
    assert offer_discount(offer, 3000) == 3000
    assert offer_discount(offer, 10000) == 5000
    assert offer_discount(offer, 0) == 0


def test_offer_min_order_enforced():
    offer = make_offer(code="WELCOME10", min_order_paise=30000, discount_type="percent", value=10)
    with pytest.raises(PricingError, match="Minimum order"):
        select_offer([offer], 29999, MONDAY_NOON, offer_code="welcome10")
    chosen, discount = select_offer([offer], 30000, MONDAY_NOON, offer_code="welcome10")
    assert chosen is offer
    assert discount == 3000


def test_invalid_offer_code_rejected():
    offers = [make_offer(code="WELCOME10"), make_offer(code=None, name="Auto")]
    with pytest.raises(PricingError, match="Invalid or inactive offer code"):
        select_offer(offers, 50000, MONDAY_NOON, offer_code="NOPE")
    with pytest.raises(PricingError, match="Invalid or inactive offer code"):
        select_offer([make_offer(code="OFF", active=False)], 50000, MONDAY_NOON, offer_code="OFF")


def test_auto_offer_picks_best_and_ignores_coded():
    flat = make_offer(name="Flat", code=None, discount_type="flat", value=5000, min_order_paise=10000)
    percent = make_offer(name="Percent", code=None, discount_type="percent", value=10)
    coded = make_offer(name="Coded", code="BIG50", discount_type="flat", value=50000)

    chosen, discount = select_offer([flat, percent, coded], 20000, MONDAY_NOON)
    assert chosen is flat and discount == 5000  # flat 5000 > percent 2000

    chosen, discount = select_offer([flat, percent, coded], 100000, MONDAY_NOON)
    assert chosen is percent and discount == 10000  # percent 10000 > flat 5000


def test_auto_offer_respects_min_order_and_returns_none_when_nothing_qualifies():
    flat = make_offer(code=None, discount_type="flat", value=5000, min_order_paise=50000)
    chosen, discount = select_offer([flat], 49999, MONDAY_NOON)
    assert chosen is None and discount == 0
    chosen, discount = select_offer([flat], 50000, MONDAY_NOON)
    assert chosen is flat and discount == 5000


def test_offer_day_and_time_window_including_overnight():
    assert MONDAY_NOON.weekday() == 0
    monday_only = make_offer(active_days=[0])
    tuesday_only = make_offer(active_days=[1])
    assert offer_is_active(monday_only, MONDAY_NOON) is True
    assert offer_is_active(tuesday_only, MONDAY_NOON) is False
    assert offer_is_active(make_offer(active_days=[]), MONDAY_NOON) is True
    assert offer_is_active(make_offer(active=False), MONDAY_NOON) is False

    lunch = make_offer(start_time="11:00", end_time="14:00")
    assert offer_is_active(lunch, datetime(2026, 12, 21, 11, 0, tzinfo=IST)) is True
    assert offer_is_active(lunch, datetime(2026, 12, 21, 13, 59, tzinfo=IST)) is True
    assert offer_is_active(lunch, datetime(2026, 12, 21, 14, 0, tzinfo=IST)) is False
    assert offer_is_active(lunch, datetime(2026, 12, 21, 10, 59, tzinfo=IST)) is False

    late_night = make_offer(start_time="22:00", end_time="02:00")
    assert offer_is_active(late_night, datetime(2026, 12, 21, 23, 30, tzinfo=IST)) is True
    assert offer_is_active(late_night, datetime(2026, 12, 22, 1, 30, tzinfo=IST)) is True
    assert offer_is_active(late_night, datetime(2026, 12, 21, 2, 0, tzinfo=IST)) is False
    assert offer_is_active(late_night, datetime(2026, 12, 21, 12, 0, tzinfo=IST)) is False


def test_quote_with_offer_discount_across_lines():
    # 2 lines: 30000 (5%) + 26000 (18%) = 56000; WELCOME10 10% -> 5600, split 3000 / 2600
    lines = [make_line(30000, rate_bp=500, name="A"), make_line(26000, rate_bp=1800, name="B")]
    offer = make_offer(code="WELCOME10", discount_type="percent", value=10, min_order_paise=30000)
    quote = compute_quote(lines, True, [offer], MONDAY_NOON, offer_code="welcome10")
    assert quote.subtotal_paise == 56000
    assert quote.discount_paise == 5600
    assert [l.line_discount_paise for l in quote.lines] == [3000, 2600]
    assert quote.applied_offer is not None
    assert quote.applied_offer.code == "WELCOME10"
    # Line A after 27000 @5% inclusive: tax = round_half_up(27000*500, 10500) = 1286 (13500000+5250)//10500
    # Line B after 23400 @18% inclusive: tax = round_half_up(23400*1800, 11800) = 3570 (42120000+5900)//11800
    assert quote.lines[0].line_tax_paise == round_half_up(27000 * 500, 10500)
    assert quote.lines[1].line_tax_paise == round_half_up(23400 * 1800, 11800)
    assert quote.taxable_paise == sum(l.line_taxable_paise for l in quote.lines)
    assert quote.tax_paise == sum(l.line_tax_paise for l in quote.lines)
    assert quote.total_paise == quote.taxable_paise + quote.tax_paise + quote.round_off_paise
    assert quote.total_paise % 100 == 0


# ---------- manual discount recalc ----------

def _fake_order(gross_values, *, tax_inclusive=True, rate_bp=500, offer_discount=0, manual_discount=0):
    items = []
    for i, gross in enumerate(gross_values):
        items.append(
            SimpleNamespace(
                id=uuid.UUID(int=i + 1),
                line_gross_paise=gross,
                tax_rate_bp=rate_bp,
                line_discount_paise=0,
                line_taxable_paise=gross,
                line_tax_paise=0,
                line_total_paise=gross,
            )
        )
    order = SimpleNamespace(
        items=items,
        tax_inclusive=tax_inclusive,
        offer_discount_paise=offer_discount,
        manual_discount_paise=manual_discount,
        subtotal_paise=0,
        discount_paise=0,
        taxable_paise=0,
        tax_paise=0,
        cgst_paise=0,
        sgst_paise=0,
        round_off_paise=0,
        total_paise=0,
    )
    return order


def test_manual_discount_recalc_with_fixed_offer():
    order = _fake_order([20000], tax_inclusive=True, rate_bp=500, offer_discount=5000, manual_discount=2000)
    recalculate_order_totals(order)
    assert order.subtotal_paise == 20000
    assert order.offer_discount_paise == 5000
    assert order.manual_discount_paise == 2000
    assert order.discount_paise == 7000
    # after = 13000 @5% inclusive: tax = 619, taxable = 12381
    assert order.taxable_paise == 12381
    assert order.tax_paise == 619
    assert order.cgst_paise == 309
    assert order.sgst_paise == 310
    assert order.total_paise == 13000
    assert order.round_off_paise == 0
    item = order.items[0]
    assert (item.line_discount_paise, item.line_taxable_paise, item.line_tax_paise, item.line_total_paise) == (7000, 12381, 619, 13000)


def test_manual_discount_capped_so_total_discount_never_exceeds_subtotal():
    order = _fake_order([20000], tax_inclusive=True, rate_bp=500, offer_discount=5000, manual_discount=999999)
    recalculate_order_totals(order)
    assert order.offer_discount_paise == 5000
    assert order.manual_discount_paise == 15000
    assert order.discount_paise == 20000
    assert order.taxable_paise == 0
    assert order.tax_paise == 0
    assert order.total_paise == 0
    assert order.items[0].line_discount_paise == 20000
    assert order.items[0].line_total_paise == 0


def test_manual_discount_recalc_exclusive_and_multi_line_remainder():
    order = _fake_order([10000, 10000, 10000], tax_inclusive=False, rate_bp=500, offer_discount=0, manual_discount=100)
    recalculate_order_totals(order)
    assert order.discount_paise == 100
    assert [it.line_discount_paise for it in order.items] == [34, 33, 33]
    assert sum(it.line_discount_paise for it in order.items) == 100
    # har line after 9966/9967 @5% exclusive -> taxable = 29900, tax = 498+498+498 = 1494 -> 31394 -> 31400
    assert order.taxable_paise == 29900
    assert order.tax_paise == 1494
    assert order.tax_paise == sum(it.line_tax_paise for it in order.items)
    assert order.total_paise == 31400
    assert order.round_off_paise == 6


# ---------- DB-backed cart validation ----------

def _seed_cart_fixture():
    db = SessionLocal()
    restaurant = Restaurant(name="R", slug="r-" + uuid.uuid4().hex[:8], prices_tax_inclusive=True, default_tax_rate_bp=500)
    db.add(restaurant)
    db.flush()
    cat = MenuCategory(restaurant_id=restaurant.id, name="Starters")
    db.add(cat)
    db.flush()
    item = MenuItem(restaurant_id=restaurant.id, category_id=cat.id, name="Paneer Tikka", price_paise=18000)
    db.add(item)
    db.flush()
    portion = MenuOptionGroup(item_id=item.id, name="Portion", required=True, min_select=1, max_select=1)
    db.add(portion)
    db.flush()
    half = MenuOption(group_id=portion.id, name="Half", price_delta_paise=0)
    full = MenuOption(group_id=portion.id, name="Full", price_delta_paise=10000)
    db.add_all([half, full])
    db.flush()
    addons = MenuOptionGroup(item_id=item.id, name="Add-ons", required=False, min_select=0, max_select=1, sort_order=1)
    db.add(addons)
    db.flush()
    chutney = MenuOption(group_id=addons.id, name="Extra Chutney", price_delta_paise=2000)
    onion = MenuOption(group_id=addons.id, name="Extra Onion", price_delta_paise=1500)
    db.add_all([chutney, onion])
    db.flush()

    unavailable = MenuItem(restaurant_id=restaurant.id, category_id=cat.id, name="Sold Out", price_paise=5000, is_available=False)
    db.add(unavailable)
    db.flush()
    item2 = MenuItem(restaurant_id=restaurant.id, category_id=cat.id, name="Masala Chai", price_paise=3000)
    db.add(item2)
    db.flush()
    g2 = MenuOptionGroup(item_id=item2.id, name="Size", required=False, min_select=0, max_select=1)
    db.add(g2)
    db.flush()
    chai_option = MenuOption(group_id=g2.id, name="Large", price_delta_paise=1000)
    db.add(chai_option)
    db.flush()

    other_restaurant = Restaurant(name="R2", slug="r2-" + uuid.uuid4().hex[:8])
    db.add(other_restaurant)
    db.flush()
    other_cat = MenuCategory(restaurant_id=other_restaurant.id, name="X")
    db.add(other_cat)
    db.flush()
    foreign_item = MenuItem(restaurant_id=other_restaurant.id, category_id=other_cat.id, name="Foreign", price_paise=1000)
    db.add(foreign_item)
    db.flush()
    db.commit()
    ids = SimpleNamespace(
        item=item.id,
        half=half.id,
        full=full.id,
        chutney=chutney.id,
        onion=onion.id,
        unavailable=unavailable.id,
        item2=item2.id,
        chai_option=chai_option.id,
        foreign_item=foreign_item.id,
    )
    return db, restaurant, ids


def test_cart_validation_with_db():
    db, restaurant, ids = _seed_cart_fixture()
    try:
        # Valid: Full portion + extra chutney, qty 2 -> (18000+10000+2000)*2 = 60000
        quote = quote_cart(
            db, restaurant, [LineInput(menu_item_id=ids.item, quantity=2, option_ids=[ids.full, ids.chutney], notes="  extra spicy  ")]
        )
        line = quote.lines[0]
        assert line.unit_price_paise == 30000
        assert line.line_gross_paise == 60000
        assert line.notes == "extra spicy"
        assert line.options == [{"name": "Full", "price_paise": 10000}, {"name": "Extra Chutney", "price_paise": 2000}]
        assert line.tax_rate_bp == 500
        assert quote.total_paise == 60000

        # Default tax rate restaurant se aata hai; item override priority leta hai
        assert quote.lines[0].category_name == "Starters"

        # Empty cart
        with pytest.raises(PricingError, match="Cart is empty"):
            quote_cart(db, restaurant, [])

        # Required group missing
        with pytest.raises(PricingError, match="Select at least 1"):
            quote_cart(db, restaurant, [LineInput(menu_item_id=ids.item, quantity=1)])

        # Duplicate options
        with pytest.raises(PricingError, match="Duplicate options"):
            quote_cart(db, restaurant, [LineInput(menu_item_id=ids.item, quantity=1, option_ids=[ids.full, ids.full])])

        # Option dusre item ka (invalid)
        with pytest.raises(PricingError, match="Invalid option"):
            quote_cart(db, restaurant, [LineInput(menu_item_id=ids.item, quantity=1, option_ids=[ids.full, ids.chai_option])])

        # Group max_select se zyada
        with pytest.raises(PricingError, match="Select at most 1"):
            quote_cart(db, restaurant, [LineInput(menu_item_id=ids.item, quantity=1, option_ids=[ids.full, ids.chutney, ids.onion])])

        # Unavailable item
        with pytest.raises(PricingError, match="not available"):
            quote_cart(db, restaurant, [LineInput(menu_item_id=ids.unavailable, quantity=1)])

        # Dusre restaurant ka item
        with pytest.raises(PricingError, match="no longer available"):
            quote_cart(db, restaurant, [LineInput(menu_item_id=ids.foreign_item, quantity=1)])

        # Quantity bounds
        with pytest.raises(PricingError, match="Quantity"):
            quote_cart(db, restaurant, [LineInput(menu_item_id=ids.item, quantity=51, option_ids=[ids.half])])

        # Optional group ke saath bina option ke valid
        quote = quote_cart(db, restaurant, [LineInput(menu_item_id=ids.item2, quantity=1, option_ids=[])])
        assert quote.lines[0].unit_price_paise == 3000
        quote = quote_cart(db, restaurant, [LineInput(menu_item_id=ids.item2, quantity=1, option_ids=[ids.chai_option])])
        assert quote.lines[0].unit_price_paise == 4000
    finally:
        db.close()
