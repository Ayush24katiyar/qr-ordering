"""Kya karta hai: Production-safe CLI — naya restaurant + owner (role owner) + default "Menu" category banata hai; password getpass se leta hai.
Kya nahi karna: password ko argv/env/log me mat lo; koi demo data (tables/items/offers/demo users) mat banao; ye script public signup ka replacement hai (ALLOW_OWNER_SIGNUP=false).
Usage: uv run python -m app.scripts.create_owner --restaurant "Name" --name "Owner" --email "x@y.com" [--phone ...] [--address ...]"""
import argparse
import getpass
import re
import secrets

from email_validator import EmailNotValidError, validate_email
from sqlalchemy import select

from app.core.db import SessionLocal
from app.core.security import hash_password
from app.models.menu import MenuCategory
from app.models.restaurant import Restaurant
from app.models.user import User
from app.services.audit import write_audit


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return slug[:60] or "restaurant"


def _unique_slug(db, name: str) -> str:
    base = _slugify(name)
    for i in range(8):
        candidate = base if i == 0 else f"{base[:55]}-{secrets.token_hex(3)}"
        if db.execute(select(Restaurant.id).where(Restaurant.slug == candidate)).first() is None:
            return candidate
    raise RuntimeError("Could not create a unique restaurant slug")


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="create_owner",
        description="Create a restaurant and its first owner (production-safe, no demo data).",
    )
    parser.add_argument("--restaurant", required=True, help="Restaurant display name")
    parser.add_argument("--name", required=True, help="Owner display name")
    parser.add_argument("--email", required=True, help="Owner login email")
    parser.add_argument("--phone", default="", help="Restaurant phone (optional)")
    parser.add_argument("--address", default="", help="Restaurant address (optional)")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _build_parser().parse_args(argv)
    restaurant_name = (args.restaurant or "").strip()
    owner_name = (args.name or "").strip()
    if not restaurant_name or len(restaurant_name) > 120:
        print("Error: restaurant name must be 1-120 characters")
        return 1
    if not owner_name or len(owner_name) > 120:
        print("Error: owner name must be 1-120 characters")
        return 1
    try:
        email = validate_email((args.email or "").strip(), check_deliverability=False).normalized.lower()
    except EmailNotValidError as exc:
        print(f"Error: invalid email: {exc}")
        return 1

    password = getpass.getpass("Password (10-128 chars): ")
    confirm = getpass.getpass("Confirm password: ")
    if password != confirm:
        print("Error: passwords do not match")
        return 1
    if not (10 <= len(password) <= 128):
        print("Error: password must be 10-128 characters")
        return 1

    db = SessionLocal()
    try:
        if db.execute(select(User.id).where(User.email == email)).first() is not None:
            print(f"Error: a staff user with email {email} already exists")
            return 1

        slug = _unique_slug(db, restaurant_name)
        restaurant = Restaurant(
            name=restaurant_name,
            slug=slug,
            phone=(args.phone or "").strip()[:30],
            address=(args.address or "").strip()[:300],
        )
        db.add(restaurant)
        db.flush()
        owner = User(
            restaurant_id=restaurant.id,
            name=owner_name,
            email=email,
            password_hash=hash_password(password),
            role="owner",
        )
        db.add(owner)
        db.flush()
        db.add(MenuCategory(restaurant_id=restaurant.id, name="Menu", sort_order=0))
        write_audit(
            db,
            restaurant_id=restaurant.id,
            actor_type="system",
            action="auth.create_owner",
            entity_type="user",
            entity_id=owner.id,
            details={"slug": slug, "email": email},
        )
        db.commit()
        # Password kabhi print mat karo; sirf ids/status.
        print(f"Created restaurant {slug} (id={restaurant.id})")
        print(f"Created owner {email} (id={owner.id}, role=owner)")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
