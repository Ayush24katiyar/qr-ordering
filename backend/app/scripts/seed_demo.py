"""Kya karta hai: Demo restaurant (slug demo-cafe) ka idempotent seed — owner/manager, menu, offers, tables T1-T6 aur ek fresh kitchen pairing code.
Kya nahi karna: production DB par mat chalao; ye script demo passwords print karta hai, isliye sirf local/dev ke liye hai."""
import secrets
from datetime import timedelta

from sqlalchemy import select

from app.core.config import settings
from app.core.db import SessionLocal
from app.core.security import hash_kitchen_pairing_code, hash_password
from app.models.base import utcnow
from app.models.kitchen import KitchenPairingCode
from app.models.menu import MenuCategory, MenuItem, MenuItemComponent, MenuOption, MenuOptionGroup
from app.models.offer import Offer
from app.models.restaurant import Restaurant
from app.models.table import DiningTable
from app.models.user import User

SLUG = "demo-cafe"
OWNER_EMAIL = "owner@demo.local"
OWNER_PASSWORD = "Owner@12345"
MANAGER_EMAIL = "manager@demo.local"
MANAGER_PASSWORD = "Manager@12345"


def _add_options(db, item: MenuItem, group_name: str, *, required: bool, min_select: int, max_select: int, options: list[tuple[str, int]]):
    group = MenuOptionGroup(
        item_id=item.id,
        name=group_name,
        required=required,
        min_select=min_select,
        max_select=max_select,
        sort_order=0,
    )
    db.add(group)
    db.flush()
    for idx, (name, delta) in enumerate(options):
        db.add(MenuOption(group_id=group.id, name=name, price_delta_paise=delta, sort_order=idx))


def _add_item(db, restaurant_id, category: MenuCategory, name: str, price_paise: int, **kwargs) -> MenuItem:
    item = MenuItem(restaurant_id=restaurant_id, category_id=category.id, name=name, price_paise=price_paise, **kwargs)
    db.add(item)
    db.flush()
    return item


def _seed_menu(db, restaurant: Restaurant) -> None:
    categories: dict[str, MenuCategory] = {}
    for idx, name in enumerate(["Starters", "Main Course", "Breads", "Beverages", "Combos"]):
        cat = MenuCategory(restaurant_id=restaurant.id, name=name, sort_order=idx)
        db.add(cat)
        db.flush()
        categories[name] = cat

    # Starters
    paneer = _add_item(db, restaurant.id, categories["Starters"], "Paneer Tikka", 18000, description="Char-grilled cottage cheese with spices")
    _add_options(db, paneer, "Portion", required=True, min_select=1, max_select=1, options=[("Half", 0), ("Full", 10000)])
    _add_options(db, paneer, "Add-ons", required=False, min_select=0, max_select=2, options=[("Extra Chutney", 2000), ("Extra Onion", 1500)])

    chicken = _add_item(db, restaurant.id, categories["Starters"], "Chicken Tikka", 26000, description="Tandoori chicken chunks", is_veg=False)
    _add_options(db, chicken, "Portion", required=True, min_select=1, max_select=1, options=[("Half", 0), ("Full", 12000)])

    _add_item(db, restaurant.id, categories["Starters"], "Veg Spring Rolls", 16000, description="Crispy rolls with sweet chilli dip")

    # Main Course
    _add_item(db, restaurant.id, categories["Main Course"], "Dal Makhani", 24000, description="Slow-cooked black lentils")
    _add_item(db, restaurant.id, categories["Main Course"], "Butter Chicken", 32000, description="Creamy tomato chicken curry", is_veg=False)
    _add_item(db, restaurant.id, categories["Main Course"], "Paneer Butter Masala", 28000, description="Cottage cheese in rich makhani gravy")

    # Breads
    naan = _add_item(db, restaurant.id, categories["Breads"], "Butter Naan", 5000, description="Tandoori naan brushed with butter")
    _add_options(db, naan, "Add-ons", required=False, min_select=0, max_select=1, options=[("Extra Butter", 1000)])
    _add_item(db, restaurant.id, categories["Breads"], "Tandoori Roti", 3500, description="Whole wheat tandoori roti")

    # Beverages
    _add_item(db, restaurant.id, categories["Beverages"], "Masala Chai", 3000, description="Kadak masala chai")
    _add_item(db, restaurant.id, categories["Beverages"], "Sweet Lassi", 6000, description="Thick Punjabi lassi")

    # Combo with components + choose-one drink group
    combo = _add_item(db, restaurant.id, categories["Combos"], "Veg Meal Combo", 22000, description="Dal Makhani + 2 Butter Naan + 1 drink", is_combo=True)
    _add_options(db, combo, "Choose a drink", required=True, min_select=1, max_select=1, options=[("Masala Chai", 0), ("Sweet Lassi", 0)])
    for idx, (cname, qty) in enumerate([("Dal Makhani", 1), ("Butter Naan", 2), ("Masala Chai", 1)]):
        db.add(MenuItemComponent(item_id=combo.id, name=cname, quantity=qty, sort_order=idx))


def _seed_offers(db, restaurant: Restaurant) -> None:
    db.add(
        Offer(
            restaurant_id=restaurant.id,
            name="Welcome 10%",
            code="WELCOME10",
            discount_type="percent",
            value=10,
            min_order_paise=30000,
            max_discount_paise=10000,
            active=True,
            active_days=[],
        )
    )
    db.add(
        Offer(
            restaurant_id=restaurant.id,
            name="Flat ₹50 on ₹500+",
            code=None,
            discount_type="flat",
            value=5000,
            min_order_paise=50000,
            active=True,
            active_days=[],
        )
    )


def main() -> int:
    # Demo seed demo passwords print karta hai; production DB par galti se bhi na chale.
    if settings.app_env.lower() not in ("dev", "test"):
        print(
            f"ABORT: seed_demo sirf dev/test environment ke liye hai (APP_ENV={settings.app_env}). "
            "Production me pehla owner `uv run python -m app.scripts.create_owner` se banao."
        )
        return 1
    db = SessionLocal()
    try:
        restaurant = db.execute(select(Restaurant).where(Restaurant.slug == SLUG)).scalar_one_or_none()
        fresh = restaurant is None
        if restaurant is None:
            restaurant = Restaurant(
                name="Demo Cafe",
                slug=SLUG,
                phone="9876543210",
                address="12 MG Road, Bengaluru 560001",
                gstin=None,
                prices_tax_inclusive=True,
                default_tax_rate_bp=500,
                timezone="Asia/Kolkata",
            )
            db.add(restaurant)
            db.flush()

        users_by_email = {
            u.email: u
            for u in db.execute(select(User).where(User.restaurant_id == restaurant.id)).scalars()
        }
        if OWNER_EMAIL not in users_by_email:
            db.add(User(restaurant_id=restaurant.id, name="Demo Owner", email=OWNER_EMAIL, password_hash=hash_password(OWNER_PASSWORD), role="owner"))
        if MANAGER_EMAIL not in users_by_email:
            db.add(User(restaurant_id=restaurant.id, name="Demo Manager", email=MANAGER_EMAIL, password_hash=hash_password(MANAGER_PASSWORD), role="manager"))

        if fresh:
            _seed_menu(db, restaurant)
            _seed_offers(db, restaurant)

        tables = {
            t.name: t
            for t in db.execute(select(DiningTable).where(DiningTable.restaurant_id == restaurant.id)).scalars()
        }
        for i in range(1, 7):
            name = f"T{i}"
            if name not in tables:
                table = DiningTable(
                    restaurant_id=restaurant.id,
                    name=name,
                    area="Ground Floor" if i <= 3 else "First Floor",
                    qr_token=secrets.token_urlsafe(18),
                    active=True,
                )
                db.add(table)
                tables[name] = table
        db.flush()

        pairing_code = f"{secrets.randbelow(10**8):08d}"
        pairing_expires = utcnow() + timedelta(minutes=settings.kitchen_pairing_minutes)
        db.add(
            KitchenPairingCode(
                restaurant_id=restaurant.id,
                code_hash=hash_kitchen_pairing_code(pairing_code),
                expires_at=pairing_expires,
            )
        )
        db.commit()

        base = settings.public_app_url.rstrip("/")
        print("Demo seed ready" + (" (created)" if fresh else " (already existed, menu skipped)"))
        print(f"  Restaurant : {restaurant.name} ({restaurant.slug})")
        print(f"  Owner      : {OWNER_EMAIL} / {OWNER_PASSWORD}")
        print(f"  Manager    : {MANAGER_EMAIL} / {MANAGER_PASSWORD}")
        print("  Tables:")
        for name in sorted(tables, key=lambda n: int(n[1:]) if n[1:].isdigit() else 999):
            table = tables[name]
            print(f"    {table.name:>3} ({table.area}): {base}/t/{table.qr_token}  | QR: /api/public/qr/{table.qr_token}.svg")
        print(f"  Kitchen pairing code: {pairing_code} (valid till {pairing_expires.isoformat()})")
        print(f"  Offers: WELCOME10 (10% up to Rs.100, min Rs.300) aur auto Flat Rs.50 on Rs.500+")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
