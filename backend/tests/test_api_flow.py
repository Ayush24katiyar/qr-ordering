"""Kya karta hai: End-to-end API tests (TestClient + test Postgres) — owner signup/login/TOTP, menu, tables, guest quote/OTP/order, kitchen flow, close, reports, tenant isolation, CSRF, rate limits.
Kya nahi karna: dev DB par mat chalao; CSRF header ke bina unsafe admin/guest calls pass hone ki expectation mat rakho."""
import hashlib
import uuid
from datetime import timedelta
from zoneinfo import ZoneInfo

import pyotp
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import OperationalError
from starlette.requests import Request

from app.core.config import Settings, settings
from app.core.db import SessionLocal
from app.core.rate_limit import get_client_ip
from app.core.security import current_totp_step, hash_kitchen_pairing_code, sha256_hex
from app.main import app
from app.models import (
    AdminSession,
    DailySalesRollup,
    DiningTable,
    GuestSession,
    LoginChallenge,
    MenuCategory,
    MenuItem,
    Offer,
    Order,
    OtpRequest,
    RateLimitHit,
    Restaurant,
    User,
)
from app.models.base import utcnow
from app.models.kitchen import KitchenPairingCode
from app.services.orders import refresh_daily_rollup

OWNER_PASSWORD = "Owner@12345"


# ---------- helpers ----------

def wrong_totp_code(secret: str) -> str:
    totp = pyotp.TOTP(secret)
    now = utcnow()
    valid = {totp.at(now + timedelta(seconds=offset)) for offset in (-60, -30, 0, 30, 60)}
    for i in range(1_000_000):
        candidate = f"{i:06d}"
        if candidate not in valid:
            return candidate
    raise AssertionError("unreachable")


def wrong_otp(code: str) -> str:
    return "000000" if code != "000000" else "111111"


def admin_headers(client: TestClient) -> dict:
    return {"X-CSRF-Token": client.cookies.get("admin_csrf")}


def guest_headers(client: TestClient) -> dict:
    return {"X-CSRF-Token": client.cookies.get("guest_csrf")}


def kitchen_headers(client: TestClient) -> dict:
    return {"X-CSRF-Token": client.cookies.get("kitchen_csrf")}


def register_owner(client: TestClient, email: str, *, name: str = "Owner One", password: str = OWNER_PASSWORD, restaurant_name: str = "Test Cafe"):
    r = client.post(
        "/api/auth/register-owner",
        json={"name": name, "email": email, "password": password, "restaurant_name": restaurant_name},
    )
    assert r.status_code == 201, r.text
    return r.json()


def login_full(client: TestClient, email: str, password: str = OWNER_PASSWORD):
    """Fresh user ke liye: login -> totp_setup_required -> TOTP verify -> session cookies."""
    r = client.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["status"] == "totp_setup_required", data
    secret = data["secret"]
    assert data["otpauth_uri"].startswith("otpauth://totp/")
    r = client.post(
        "/api/auth/login/totp",
        json={"challenge_token": data["challenge_token"], "code": pyotp.TOTP(secret).now()},
    )
    assert r.status_code == 200, r.text
    return r.json(), secret


def setup_restaurant(client: TestClient, email: str = "owner@example.com", *, owner_name: str = "Owner One", restaurant_name: str = "Test Cafe", password: str = OWNER_PASSWORD):
    register_owner(client, email, name=owner_name, password=password, restaurant_name=restaurant_name)
    return login_full(client, email, password)


def create_category(client: TestClient, name: str = "Starters", sort_order: int = 1) -> dict:
    r = client.post("/api/admin/categories", json={"name": name, "sort_order": sort_order}, headers=admin_headers(client))
    assert r.status_code == 201, r.text
    return r.json()


def create_item(client: TestClient, payload: dict) -> dict:
    r = client.post("/api/admin/menu/items", json=payload, headers=admin_headers(client))
    assert r.status_code == 201, r.text
    return r.json()


def create_table(client: TestClient, name: str = "T7", area: str = "Ground") -> dict:
    r = client.post("/api/admin/tables", json={"name": name, "area": area}, headers=admin_headers(client))
    assert r.status_code == 201, r.text
    return r.json()


def guest_login(client: TestClient, qr_token: str, phone: str = "9876543210", name: str = "Asha Guest"):
    r = client.post("/api/guest/otp/request", json={"qr_token": qr_token, "phone": phone, "name": name})
    assert r.status_code == 200, r.text
    code = r.json()["dev_code"]
    r = client.post("/api/guest/otp/verify", json={"qr_token": qr_token, "phone": phone, "code": code})
    assert r.status_code == 200, r.text
    return r.json()["guest"], code


def clear_otp_cooldowns() -> None:
    db = SessionLocal()
    try:
        db.execute(delete(RateLimitHit).where(RateLimitHit.bucket.like("otp:cooldown:%")))
        db.commit()
    finally:
        db.close()


def transition(client: TestClient, order_id: str, status: str, reason: str | None = None):
    body = {"status": status}
    if reason is not None:
        body["reason"] = reason
    return client.patch(f"/api/admin/orders/{order_id}/status", json=body, headers=admin_headers(client))


# ---------- tests ----------

def test_full_happy_path(client: TestClient):
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json() == {"status": "ok"}

    # --- register + login + TOTP ---
    register_owner(client, "Owner@example.com", name="Asha Owner", restaurant_name="Spice Hub")
    r = client.post(
        "/api/auth/register-owner",
        json={"name": "Dup", "email": "owner@example.com", "password": OWNER_PASSWORD, "restaurant_name": "Spice Hub"},
    )
    assert r.status_code == 409

    r = client.post("/api/auth/login", json={"email": "owner@example.com", "password": "WrongPassword123"})
    assert r.status_code == 401 and r.json()["detail"] == "Invalid email or password"
    r = client.post("/api/auth/login", json={"email": "nobody@example.com", "password": "WrongPassword123"})
    assert r.status_code == 401 and r.json()["detail"] == "Invalid email or password"

    r = client.post("/api/auth/login", json={"email": "OWNER@example.com", "password": OWNER_PASSWORD})
    assert r.status_code == 200
    data = r.json()
    assert data["status"] == "totp_setup_required"
    secret, challenge = data["secret"], data["challenge_token"]
    assert "secret=" in data["otpauth_uri"]

    r = client.get("/api/auth/totp-qr", params={"challenge": challenge})
    assert r.status_code == 200 and r.headers["content-type"].startswith("image/svg+xml") and b"<svg" in r.content
    assert client.get("/api/auth/totp-qr", params={"challenge": "x" * 40}).status_code == 404

    r = client.post("/api/auth/login/totp", json={"challenge_token": challenge, "code": wrong_totp_code(secret)})
    assert r.status_code == 400

    r = client.post("/api/auth/login/totp", json={"challenge_token": challenge, "code": pyotp.TOTP(secret).now()})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["user"]["email"] == "owner@example.com" and body["user"]["role"] == "owner" and body["user"]["disabled"] is False
    assert body["restaurant"]["name"] == "Spice Hub" and body["restaurant"]["slug"] == "spice-hub"
    assert body["restaurant"]["prices_tax_inclusive"] is True and body["restaurant"]["default_tax_rate_bp"] == 500
    assert body["restaurant"]["timezone"] == "Asia/Kolkata" and body["restaurant"]["gstin"] is None

    set_cookies = r.headers.get_list("set-cookie")
    session_cookie = next(c for c in set_cookies if c.startswith("admin_session="))
    csrf_cookie = next(c for c in set_cookies if c.startswith("admin_csrf="))
    assert "HttpOnly" in session_cookie and "SameSite=lax" in session_cookie and "Path=/" in session_cookie
    assert "HttpOnly" not in csrf_cookie and "SameSite=lax" in csrf_cookie
    assert "Domain=" not in session_cookie
    assert client.cookies.get("admin_session") and client.cookies.get("admin_csrf")

    # challenge single-use
    r = client.post("/api/auth/login/totp", json={"challenge_token": challenge, "code": pyotp.TOTP(secret).now()})
    assert r.status_code == 400

    r = client.get("/api/auth/me")
    assert r.status_code == 200
    me = r.json()
    assert me["user"]["email"] == "owner@example.com" and me["restaurant"]["slug"] == "spice-hub"

    h = admin_headers(client)

    # --- CSRF + origin checks ---
    assert client.post("/api/admin/categories", json={"name": "No CSRF"}).status_code == 403
    assert client.post("/api/admin/categories", json={"name": "Bad CSRF"}, headers={"X-CSRF-Token": "wrong"}).status_code == 403
    assert client.post("/api/admin/categories", json={"name": "Evil"}, headers={**h, "Origin": "http://evil.example"}).status_code == 403

    # --- settings ---
    r = client.patch("/api/admin/settings", json={"name": "Spice Hub Kitchen", "gstin": "29abcde1234f1z5", "address": "MG Road"}, headers=h)
    assert r.status_code == 200 and r.json()["name"] == "Spice Hub Kitchen" and r.json()["gstin"] == "29ABCDE1234F1Z5"
    assert client.patch("/api/admin/settings", json={"default_tax_rate_bp": 6000}, headers=h).status_code == 422
    assert client.patch("/api/admin/settings", json={"timezone": "Mars/Olympus"}, headers=h).status_code == 400
    assert client.get("/api/admin/settings").json()["gstin"] == "29ABCDE1234F1Z5"

    # --- menu ---
    cat = create_category(client, "Starters", 1)
    item = create_item(
        client,
        {
            "category_id": cat["id"],
            "name": "Paneer Tikka",
            "description": "Char-grilled",
            "price_paise": 18000,
            "is_veg": True,
            "option_groups": [
                {"name": "Portion", "required": True, "min_select": 1, "max_select": 1, "options": [{"name": "Half", "price_delta_paise": 0}, {"name": "Full", "price_delta_paise": 10000}]},
                {"name": "Add-ons", "required": False, "min_select": 0, "max_select": 1, "options": [{"name": "Extra Chutney", "price_delta_paise": 2000}]},
            ],
            "components": [{"name": "Paneer", "quantity": 1}],
        },
    )
    assert item["category_name"] == "Starters" and item["category_id"] == cat["id"]
    assert item["effective_tax_rate_bp"] == 500 and item["tax_rate_bp"] is None and item["is_archived"] is False
    assert [g["name"] for g in item["option_groups"]] == ["Portion", "Add-ons"]
    full_option = item["option_groups"][0]["options"][1]
    assert full_option["name"] == "Full" and full_option["price_delta_paise"] == 10000
    assert item["components"][0]["name"] == "Paneer" and item["components"][0]["quantity"] == 1

    chai = create_item(client, {"category_id": cat["id"], "name": "Masala Chai", "price_paise": 3000})
    assert chai["effective_tax_rate_bp"] == 500

    # PATCH: option_groups/components present ho to poora set replace
    r = client.patch(
        f"/api/admin/menu/items/{chai['id']}",
        json={
            "description": "Kadak chai",
            "tax_rate_bp": 500,
            "option_groups": [{"name": "Size", "required": False, "min_select": 0, "max_select": 1, "options": [{"name": "Large", "price_delta_paise": 1000}]}],
            "components": [],
        },
        headers=h,
    )
    assert r.status_code == 200, r.text
    chai_patched = r.json()
    assert chai_patched["description"] == "Kadak chai" and chai_patched["tax_rate_bp"] == 500
    assert [g["name"] for g in chai_patched["option_groups"]] == ["Size"] and chai_patched["components"] == []

    assert client.post("/api/admin/menu/items", json={"category_id": str(uuid.uuid4()), "name": "X", "price_paise": 100}, headers=h).status_code == 400
    r = client.get("/api/admin/menu")
    assert r.status_code == 200
    # registration ne default "Menu" category banayi; usme items nahi hain
    admin_cats = r.json()["categories"]
    assert [c["name"] for c in admin_cats] == ["Menu", "Starters"]
    starters_cat = next(c for c in admin_cats if c["name"] == "Starters")
    assert [i["name"] for i in starters_cat["items"]] == ["Masala Chai", "Paneer Tikka"]

    # category rename + items wali category delete -> 409; khaali default category delete -> 204
    r = client.patch(f"/api/admin/categories/{cat['id']}", json={"name": "Starters & Snacks", "sort_order": 2}, headers=h)
    assert r.status_code == 200 and r.json()["name"] == "Starters & Snacks" and r.json()["sort_order"] == 2
    r = client.patch(f"/api/admin/categories/{cat['id']}", json={"name": "Starters", "sort_order": 1}, headers=h)
    assert r.status_code == 200
    assert client.delete(f"/api/admin/categories/{cat['id']}", headers=h).status_code == 409
    menu_cat = next(c for c in admin_cats if c["name"] == "Menu")
    assert client.delete(f"/api/admin/categories/{menu_cat['id']}", headers=h).status_code == 204
    assert client.delete(f"/api/admin/categories/{menu_cat['id']}", headers=h).status_code == 404

    # --- tables ---
    table = create_table(client, "T7", "Ground Floor")
    assert table["name"] == "T7" and table["active"] is True and len(table["qr_token"]) >= 24
    assert table["guest_path"] == f"/t/{table['qr_token']}" and table["open_orders_count"] == 0
    assert client.post("/api/admin/tables", json={"name": "T7"}, headers=h).status_code == 409

    r = client.post("/api/admin/tables/bulk", json={"prefix": "T", "start_number": 1, "count": 3, "area": "First"}, headers=h)
    assert r.status_code == 201 and [t["name"] for t in r.json()["tables"]] == ["T1", "T2", "T3"]
    assert client.post("/api/admin/tables/bulk", json={"prefix": "T", "start_number": 1, "count": 2}, headers=h).status_code == 409
    assert client.post("/api/admin/tables/bulk", json={"prefix": "T", "start_number": 10, "count": 51}, headers=h).status_code == 422

    # --- offers ---
    r = client.post(
        "/api/admin/offers",
        json={"name": "Welcome 10", "code": "welcome10", "discount_type": "percent", "value": 10, "min_order_paise": 30000, "max_discount_paise": 10000, "active_days": []},
        headers=h,
    )
    assert r.status_code == 201, r.text
    offer = r.json()
    assert offer["code"] == "WELCOME10" and offer["discount_type"] == "percent" and offer["value"] == 10 and offer["active_days"] == []
    assert client.post("/api/admin/offers", json={"name": "Dup", "code": "WELCOME10", "discount_type": "flat", "value": 100}, headers=h).status_code == 409
    assert client.post("/api/admin/offers", json={"name": "Bad", "code": "BADP", "discount_type": "percent", "value": 150}, headers=h).status_code == 422
    assert client.post("/api/admin/offers", json={"name": "BadTime", "code": "BADT", "discount_type": "flat", "value": 100, "start_time": "25:00"}, headers=h).status_code == 422

    # --- guest menu + public QR ---
    qr = table["qr_token"]
    r = client.get(f"/api/guest/menu/{qr}")
    assert r.status_code == 200
    menu = r.json()
    assert menu["restaurant"]["name"] == "Spice Hub Kitchen" and menu["restaurant"]["prices_tax_inclusive"] is True
    assert menu["restaurant"]["default_tax_rate_bp"] == 500
    assert menu["table"] == {"id": table["id"], "name": "T7", "area": "Ground Floor"}
    assert [c["name"] for c in menu["categories"]] == ["Starters"]
    names = [i["name"] for i in menu["categories"][0]["items"]]
    assert names == ["Masala Chai", "Paneer Tikka"]
    paneer_g = next(i for i in menu["categories"][0]["items"] if i["name"] == "Paneer Tikka")
    assert paneer_g["effective_tax_rate_bp"] == 500 and len(paneer_g["option_groups"]) == 2
    chai_g = next(i for i in menu["categories"][0]["items"] if i["name"] == "Masala Chai")
    assert [g["name"] for g in chai_g["option_groups"]] == ["Size"]
    assert client.get("/api/guest/menu/not-a-real-token").status_code == 404

    r = client.get(f"/api/public/qr/{qr}.svg")
    assert r.status_code == 200 and r.headers["content-type"].startswith("image/svg+xml") and b"<svg" in r.content
    assert client.get("/api/public/qr/nope.svg").status_code == 404

    # --- cart quote ---
    quote_body = {"qr_token": qr, "items": [{"menu_item_id": item["id"], "quantity": 2, "option_ids": [full_option["id"]]}]}
    r = client.post("/api/guest/cart/quote", json=quote_body, headers=h)
    assert r.status_code == 200, r.text
    q = r.json()
    # 56000 inclusive 5%: tax = round_half_up(56000*500, 10500) = 2667, taxable = 53333
    assert (q["subtotal_paise"], q["discount_paise"], q["taxable_paise"], q["tax_paise"]) == (56000, 0, 53333, 2667)
    assert (q["cgst_paise"], q["sgst_paise"], q["round_off_paise"], q["total_paise"]) == (1333, 1334, 0, 56000)
    assert q["items"][0]["unit_price_paise"] == 28000 and q["items"][0]["line_gross_paise"] == 56000
    assert q["items"][0]["options"] == [{"name": "Full", "price_paise": 10000}]
    assert q["prices_tax_inclusive"] is True and q["applied_offer"] is None

    r = client.post("/api/guest/cart/quote", json={**quote_body, "offer_code": "welcome10"}, headers=h)
    assert r.status_code == 200, r.text
    q = r.json()
    assert (q["subtotal_paise"], q["discount_paise"], q["taxable_paise"], q["tax_paise"]) == (56000, 5600, 48000, 2400)
    assert (q["cgst_paise"], q["sgst_paise"], q["round_off_paise"], q["total_paise"]) == (1200, 1200, 0, 50400)
    assert q["applied_offer"] == {"id": offer["id"], "name": "Welcome 10", "code": "WELCOME10"}
    line = q["items"][0]
    assert (line["line_discount_paise"], line["line_taxable_paise"], line["line_tax_paise"], line["line_total_paise"]) == (5600, 48000, 2400, 50400)

    r = client.post("/api/guest/cart/quote", json={**quote_body, "offer_code": "NOPE"}, headers=h)
    assert r.status_code == 400 and "offer" in r.json()["detail"].lower()
    assert client.post("/api/guest/cart/quote", json={"qr_token": qr, "items": []}, headers=h).status_code == 400
    assert client.post("/api/guest/cart/quote", json={"qr_token": qr, "items": [{"menu_item_id": item["id"], "quantity": 1}]}, headers=h).status_code == 400
    # anonymous cart quote (koi session cookie nahi) bina CSRF header ke allowed hai
    assert client.post("/api/guest/cart/quote", json={"qr_token": "bad-token", "items": []}, headers=h).status_code == 404

    # --- OTP request + verify ---
    phone = "98765 43210"
    r = client.post("/api/guest/otp/request", json={"qr_token": qr, "phone": phone, "name": "Asha Guest"})
    assert r.status_code == 200, r.text
    otp = r.json()
    assert otp["sent"] is True and otp["resend_after_seconds"] == 30 and len(otp["dev_code"]) == 6 and otp["dev_code"].isdigit()
    r = client.post("/api/guest/otp/request", json={"qr_token": qr, "phone": phone, "name": "Asha Guest"})
    assert r.status_code == 429 and "wait" in r.json()["detail"].lower()
    assert client.post("/api/guest/otp/request", json={"qr_token": qr, "phone": "12345", "name": "X"}).status_code == 400
    assert client.post("/api/guest/otp/request", json={"qr_token": "bad-token", "phone": phone, "name": "X"}).status_code == 404

    r = client.post("/api/guest/otp/verify", json={"qr_token": qr, "phone": phone, "code": wrong_otp(otp["dev_code"])})
    assert r.status_code == 400 and r.json()["detail"] == "Invalid or expired code"
    r = client.post("/api/guest/otp/verify", json={"qr_token": qr, "phone": "+91 98765-43210", "code": otp["dev_code"]})
    assert r.status_code == 200, r.text
    guest = r.json()["guest"]
    assert guest["name"] == "Asha Guest" and guest["phone_masked"] == "+91******3210"
    assert guest["table_id"] == table["id"] and guest["table_name"] == "T7" and guest["expires_at"]
    assert client.cookies.get("guest_session") and client.cookies.get("guest_csrf")

    # --- guest orders ---
    order_items = [{"menu_item_id": item["id"], "quantity": 2, "option_ids": [full_option["id"]], "notes": "Less spicy"}]
    r = client.post("/api/guest/orders", json={"items": order_items, "offer_code": "WELCOME10", "idempotency_key": "idem-1"})
    assert r.status_code == 403  # CSRF header missing

    r = client.post(
        "/api/guest/orders",
        json={"items": order_items, "offer_code": "WELCOME10", "idempotency_key": "idem-1"},
        headers=guest_headers(client),
    )
    assert r.status_code == 201, r.text
    order = r.json()
    order_id = order["id"]
    assert order["order_number"] == "T7-0001" and order["status"] == "placed" and order["payment_status"] == "unpaid" and order["can_cancel"] is True
    assert order["table_id"] == table["id"] and order["table_name"] == "T7" and order["guest_name"] == "Asha Guest"
    assert order["guest_phone_masked"] == "+91******3210"
    assert (order["subtotal_paise"], order["offer_discount_paise"], order["manual_discount_paise"], order["discount_paise"]) == (56000, 5600, 0, 5600)
    assert (order["taxable_paise"], order["tax_paise"], order["cgst_paise"], order["sgst_paise"]) == (48000, 2400, 1200, 1200)
    assert (order["round_off_paise"], order["total_paise"]) == (0, 50400)
    assert order["applied_offer"] == {"name": "Welcome 10", "code": "WELCOME10"}
    oi = order["items"][0]
    assert (oi["name"], oi["quantity"], oi["line_total_paise"], oi["is_ready"], oi["notes"]) == ("Paneer Tikka", 2, 50400, False, "Less spicy")
    assert oi["options"] == [{"name": "Full", "price_paise": 10000}]

    # idempotent duplicate
    r = client.post(
        "/api/guest/orders",
        json={"items": order_items, "offer_code": "WELCOME10", "idempotency_key": "idem-1"},
        headers=guest_headers(client),
    )
    assert r.status_code == 200 and r.json()["id"] == order_id

    # second order -> next number, then guest cancel (only while placed)
    r = client.post(
        "/api/guest/orders",
        json={"items": [{"menu_item_id": chai["id"], "quantity": 1, "option_ids": []}], "idempotency_key": "idem-2"},
        headers=guest_headers(client),
    )
    assert r.status_code == 201, r.text
    order2 = r.json()
    assert order2["order_number"] == "T7-0002" and order2["total_paise"] == 3000 and order2["applied_offer"] is None
    r = client.post(f"/api/guest/orders/{order2['id']}/cancel", headers=guest_headers(client))
    assert r.status_code == 200 and r.json()["status"] == "cancelled" and r.json()["cancelled_at"] and r.json()["can_cancel"] is False
    r = client.post(f"/api/guest/orders/{order2['id']}/cancel", headers=guest_headers(client))
    assert r.status_code == 409

    # guest list excludes cancelled; detail still readable by owner session
    r = client.get("/api/guest/orders")
    assert r.status_code == 200 and [o["id"] for o in r.json()["orders"]] == [order_id]
    assert client.get(f"/api/guest/orders/{order_id}").json()["id"] == order_id
    assert client.get(f"/api/guest/orders/{order2['id']}").json()["status"] == "cancelled"
    assert client.get(f"/api/guest/orders/{uuid.uuid4()}").status_code == 404

    # --- admin order views ---
    r = client.get("/api/admin/orders", headers=h)
    assert r.status_code == 200
    summaries = r.json()["orders"]
    assert [s["id"] for s in summaries] == [order_id]
    assert summaries[0]["order_number"] == "T7-0001" and summaries[0]["table_name"] == "T7"
    assert summaries[0]["guest_phone"] == "+919876543210" and summaries[0]["item_count"] == 2 and summaries[0]["total_paise"] == 50400
    assert len(client.get("/api/admin/orders", params={"scope": "today"}, headers=h).json()["orders"]) == 2
    assert len(client.get("/api/admin/orders", params={"scope": "all"}, headers=h).json()["orders"]) == 2
    assert client.get("/api/admin/orders", params={"scope": "bogus"}, headers=h).status_code == 422

    r = client.get(f"/api/admin/orders/{order_id}", headers=h)
    assert r.status_code == 200
    detail = r.json()
    assert detail["guest_phone"] == "+919876543210" and detail["guest_phone_masked"] == "+91******3210"
    assert detail["manual_discount_paise"] == 0 and detail["payment_method"] is None and detail["cancel_reason"] is None
    assert client.get(f"/api/admin/orders/{uuid.uuid4()}", headers=h).status_code == 404

    # --- kitchen pairing + flow ---
    r = client.post("/api/admin/kitchen/pairing-codes", json={}, headers=h)
    assert r.status_code == 200, r.text
    pairing = r.json()
    code = pairing["code"]
    assert len(code) == 8 and code.isdigit() and pairing["expires_at"]

    with TestClient(app) as kitchen:
        r = kitchen.post("/api/kitchen/pair", json={"code": code, "label": "Grill Station"})
        assert r.status_code == 200, r.text
        kdata = r.json()
        assert kdata["device"]["label"] == "Grill Station" and kdata["restaurant"]["id"] == me["restaurant"]["id"]
        assert kdata["restaurant"]["name"] == "Spice Hub Kitchen"
        device_id = kdata["device"]["id"]

        r = kitchen.post("/api/kitchen/pair", json={"code": code})
        assert r.status_code == 400 and r.json()["detail"] == "Invalid or expired pairing code"

        r = kitchen.get("/api/kitchen/me")
        assert r.status_code == 200 and r.json()["device"] == {"id": device_id, "label": "Grill Station"}

        r = kitchen.get("/api/kitchen/orders")
        assert r.status_code == 200
        ko = r.json()["orders"]
        assert len(ko) == 1 and ko[0]["id"] == order_id and ko[0]["table_name"] == "T7" and ko[0]["guest_name"] == "Asha Guest"
        assert ko[0]["status"] == "placed"
        koi = ko[0]["items"][0]
        assert (koi["name"], koi["quantity"], koi["notes"]) == ("Paneer Tikka", 2, "Less spicy")
        assert koi["options"] == [{"name": "Full", "price_paise": 10000}]
        assert "price_paise" not in koi and "total_paise" not in ko[0]

        kh = kitchen_headers(kitchen)
        # kitchen admin endpoints nahi chala sakta
        assert kitchen.get("/api/admin/orders", headers=kh).status_code == 401
        assert kitchen.post("/api/admin/categories", json={"name": "Hack"}, headers=kh).status_code == 401

        # CSRF on kitchen unsafe call
        assert kitchen.patch(f"/api/kitchen/orders/{order_id}/status", json={"status": "preparing"}).status_code == 403
        r = kitchen.patch(f"/api/kitchen/orders/{order_id}/status", json={"status": "preparing"}, headers=kh)
        assert r.status_code == 200, r.text
        assert r.json()["status"] == "preparing" and r.json()["served_at"] is None

        item_row_id = koi["id"]
        r = kitchen.patch(f"/api/kitchen/orders/{order_id}/items/{item_row_id}", json={"is_ready": True}, headers=kh)
        assert r.status_code == 200 and r.json() == {"id": item_row_id, "is_ready": True}
        assert kitchen.patch(f"/api/kitchen/orders/{order_id}/items/{uuid.uuid4()}", json={"is_ready": True}, headers=kh).status_code == 404

        # kitchen menu + availability
        r = kitchen.get("/api/kitchen/menu")
        assert r.status_code == 200
        kmenu = r.json()["items"]
        assert {i["name"] for i in kmenu} == {"Paneer Tikka", "Masala Chai"}
        assert all(set(i.keys()) == {"id", "name", "category_name", "is_available"} for i in kmenu)

        r = kitchen.patch(f"/api/kitchen/menu/items/{chai['id']}/availability", json={"is_available": False}, headers=kh)
        assert r.status_code == 200 and r.json() == {"id": chai["id"], "is_available": False}
        gmenu = client.get(f"/api/guest/menu/{qr}").json()
        chai_guest = next(i for c in gmenu["categories"] for i in c["items"] if i["name"] == "Masala Chai")
        assert chai_guest["is_available"] is False
        # guest session maujood hai, isliye guest CSRF header (admin header is area me kaam nahi karta)
        assert client.post("/api/guest/cart/quote", json={"qr_token": qr, "items": [{"menu_item_id": chai["id"], "quantity": 1}]}, headers=guest_headers(client)).status_code == 400
        r = kitchen.patch(f"/api/kitchen/menu/items/{chai['id']}/availability", json={"is_available": True}, headers=kh)
        assert r.status_code == 200 and r.json()["is_available"] is True

        # ready -> served
        r = kitchen.patch(f"/api/kitchen/orders/{order_id}/status", json={"status": "ready"}, headers=kh)
        assert r.status_code == 200 and r.json()["status"] == "ready"
        r = kitchen.patch(f"/api/kitchen/orders/{order_id}/status", json={"status": "served"}, headers=kh)
        assert r.status_code == 200 and r.json()["status"] == "served" and r.json()["served_at"] is not None
        assert kitchen.get("/api/kitchen/orders").json()["orders"] == []

    detail = client.get(f"/api/admin/orders/{order_id}", headers=h).json()
    assert detail["status"] == "served"
    assert detail["accepted_at"] and detail["preparing_at"] and detail["ready_at"] and detail["served_at"]
    assert detail["items"][0]["is_ready"] is True

    # --- admin close order ---
    r = client.post(f"/api/admin/orders/{order_id}/close", json={"payment_method": "upi"}, headers=h)
    assert r.status_code == 200, r.text
    closed = r.json()
    assert closed["status"] == "closed" and closed["payment_status"] == "paid" and closed["payment_method"] == "upi" and closed["closed_at"]
    assert client.post(f"/api/admin/orders/{order_id}/close", json={}, headers=h).status_code == 409
    assert client.post(f"/api/admin/orders/{order_id}/close", headers=h).status_code == 409
    assert client.patch(f"/api/admin/orders/{order_id}/status", json={"status": "cancelled"}, headers=h).status_code == 409
    assert client.get("/api/guest/orders").json()["orders"] == []

    # --- reports ---
    r = client.get("/api/admin/reports/summary", params={"days": 7}, headers=h)
    assert r.status_code == 200, r.text
    rep = r.json()
    assert rep["days"] == 7 and len(rep["daily"]) == 7 and len(rep["hourly"]) == 24
    assert rep["daily"][-1]["date"] == rep["to_date"] and rep["from_date"] < rep["to_date"]
    assert rep["kpis"] == {
        "orders": 1,
        "gross_sales_paise": 50400,
        "net_sales_paise": 48000,
        "tax_paise": 2400,
        "discounts_paise": 5600,
        "avg_order_value_paise": 50400,
    }
    assert rep["daily"][-1]["orders"] == 1 and rep["daily"][-1]["gross_sales_paise"] == 50400
    assert rep["daily"][-1]["cancelled_orders"] == 1 and rep["daily"][0]["orders"] == 0
    assert sum(h["orders"] for h in rep["hourly"]) == 1 and [h["hour"] for h in rep["hourly"]] == list(range(24))
    assert rep["top_items"][0] == {"name": "Paneer Tikka", "qty": 2, "revenue_paise": 50400}
    assert "Paneer Tikka" not in rep["zero_sellers"] and "Masala Chai" in rep["zero_sellers"]
    assert rep["category_mix"] == [{"category": "Starters", "qty": 2, "revenue_paise": 50400}]
    assert rep["offer_usage"] == [{"offer_name": "Welcome 10", "orders": 1, "discount_paise": 5600}]
    assert rep["table_performance"] == [{"table_name": "T7", "orders": 1, "revenue_paise": 50400}]
    de = rep["day_end"]
    assert de["date"] == rep["to_date"] and de["orders"] == 1 and de["gross_sales_paise"] == 50400
    assert de["cancelled_orders"] == 1 and de["paid_total_paise"] == 50400 and de["unpaid_total_paise"] == 0
    assert de["tax_paise"] == 2400 and de["net_sales_paise"] == 48000 and de["discounts_paise"] == 5600
    assert client.get("/api/admin/reports/summary", params={"days": 0}, headers=h).status_code == 422
    assert client.get("/api/admin/reports/summary", params={"days": 91}, headers=h).status_code == 422
    rep30 = client.get("/api/admin/reports/summary", params={"days": 30}, headers=h).json()
    assert len(rep30["daily"]) == 30 and rep30["days"] == 30

    # --- logout ---
    r = client.post("/api/auth/logout", headers=h)
    assert r.status_code == 200 and r.json() == {"status": "ok"}
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/admin/orders", headers=h).status_code == 401


def test_guest_cancel_and_table_close(client: TestClient):
    setup_restaurant(client)
    h = admin_headers(client)
    cat = create_category(client, "Mains")
    item = create_item(client, {"category_id": cat["id"], "name": "Thali", "price_paise": 10000})
    table = create_table(client, "T3")
    qr = table["qr_token"]
    guest_login(client, qr)
    gh = guest_headers(client)

    def place(key: str, qty: int):
        r = client.post(
            "/api/guest/orders",
            json={"items": [{"menu_item_id": item["id"], "quantity": qty, "option_ids": []}], "idempotency_key": key},
            headers=gh,
        )
        assert r.status_code == 201, r.text
        return r.json()

    # Order A: guest cancel allowed only while placed
    order_a = place("a", 1)
    assert order_a["order_number"] == "T3-0001"
    r = client.post(f"/api/guest/orders/{order_a['id']}/cancel", headers=gh)
    assert r.status_code == 200 and r.json()["status"] == "cancelled"

    # Order B: accepted ke baad guest cancel 409
    order_b = place("b", 2)
    assert order_b["order_number"] == "T3-0002"
    # invalid staff transitions
    assert transition(client, order_b["id"], "served").status_code == 409
    assert transition(client, order_b["id"], "ready").status_code == 409
    assert transition(client, order_b["id"], "preparing").status_code == 409
    r = transition(client, order_b["id"], "accepted")
    assert r.status_code == 200 and r.json()["status"] == "accepted" and r.json()["accepted_at"]
    r = client.post(f"/api/guest/orders/{order_b['id']}/cancel", headers=gh)
    assert r.status_code == 409
    assert transition(client, order_b["id"], "preparing").status_code == 200
    assert transition(client, order_b["id"], "ready").status_code == 200
    r = transition(client, order_b["id"], "served")
    assert r.status_code == 200 and r.json()["served_at"]
    assert transition(client, order_b["id"], "cancelled").status_code == 409  # served ke baad cancel nahi

    # Order C: placed rehne se table close block hota hai
    order_c = place("c", 1)
    assert order_c["order_number"] == "T3-0003"
    r = client.post(f"/api/admin/tables/{table['id']}/close", json={}, headers=h)
    assert r.status_code == 409

    # staff cancel with reason
    r = transition(client, order_c["id"], "cancelled", reason="Guest left")
    assert r.status_code == 200 and r.json()["status"] == "cancelled" and r.json()["cancel_reason"] == "Guest left"

    # table close pending OTPs ko bhi consume karta hai (OTP_ENABLED=true)
    r = client.post("/api/guest/otp/request", json={"qr_token": qr, "phone": "9876500099", "name": "Pending"})
    assert r.status_code == 200
    pending_otp = r.json()["dev_code"]

    # close order B directly via table close: served unpaid -> paid + closed
    r = client.post(f"/api/admin/tables/{table['id']}/close", json={}, headers=h)
    assert r.status_code == 200 and r.json() == {"closed_orders": 1}
    r = client.post("/api/guest/otp/verify", json={"qr_token": qr, "phone": "9876500099", "code": pending_otp})
    assert r.status_code == 400 and r.json()["detail"] == "Invalid or expired code"
    detail_b = client.get(f"/api/admin/orders/{order_b['id']}", headers=h).json()
    assert detail_b["status"] == "closed" and detail_b["payment_status"] == "paid"
    assert detail_b["payment_method"] == "cash" and detail_b["closed_at"]
    assert client.post(f"/api/admin/orders/{order_b['id']}/close", json={}, headers=h).status_code == 409
    assert client.post(f"/api/admin/orders/{order_b['id']}/manual-discount", json={"discount_paise": 100, "reason": "x"}, headers=h).status_code == 409
    assert client.post(f"/api/admin/orders/{order_c['id']}/manual-discount", json={"discount_paise": 100, "reason": "x"}, headers=h).status_code == 409

    # idempotent close -> 0
    r = client.post(f"/api/admin/tables/{table['id']}/close", json={"payment_method": "upi"}, headers=h)
    assert r.status_code == 200 and r.json() == {"closed_orders": 0}

    # table close ne guest session revoke kar diya
    assert client.get("/api/guest/orders").status_code == 401
    assert client.post(f"/api/guest/orders/{order_a['id']}/cancel", headers=gh).status_code == 401

    # invoice numbers: Thali 20000 inclusive 5% -> tax 952, taxable 19048
    rep = client.get("/api/admin/reports/summary", params={"days": 7}, headers=h).json()
    assert rep["kpis"] == {
        "orders": 1,
        "gross_sales_paise": 20000,
        "net_sales_paise": 19048,
        "tax_paise": 952,
        "discounts_paise": 0,
        "avg_order_value_paise": 20000,
    }
    assert rep["daily"][-1]["orders"] == 1 and rep["daily"][-1]["cancelled_orders"] == 2
    assert rep["day_end"]["paid_total_paise"] == 20000 and rep["day_end"]["unpaid_total_paise"] == 0
    assert rep["day_end"]["cancelled_orders"] == 2

    # table open_orders_count: sab closed/cancelled -> 0
    tables = client.get("/api/admin/tables", headers=h).json()["tables"]
    assert tables[0]["open_orders_count"] == 0


def test_manual_discount_and_auto_offer(client: TestClient):
    setup_restaurant(client)
    h = admin_headers(client)
    cat = create_category(client, "Thalis")
    item = create_item(client, {"category_id": cat["id"], "name": "Veg Thali", "price_paise": 10000})
    table = create_table(client, "T2")
    qr = table["qr_token"]

    def create_offer(body):
        r = client.post("/api/admin/offers", json=body, headers=h)
        assert r.status_code == 201, r.text
        return r.json()

    flat = create_offer({"name": "Flat 5", "discount_type": "flat", "value": 5000, "min_order_paise": 10000})
    create_offer({"name": "Ten Off", "discount_type": "percent", "value": 10})
    create_offer({"name": "Welcome 10", "code": "WELCOME10", "discount_type": "percent", "value": 10, "min_order_paise": 30000})
    assert flat["code"] is None and flat["active"] is True

    # auto-apply: flat 5000 > percent 2000; coded offer ignore
    r = client.post("/api/guest/cart/quote", json={"qr_token": qr, "items": [{"menu_item_id": item["id"], "quantity": 2}]}, headers=h)
    assert r.status_code == 200, r.text
    q = r.json()
    assert q["applied_offer"] == {"id": flat["id"], "name": "Flat 5", "code": None}
    assert (q["subtotal_paise"], q["discount_paise"], q["taxable_paise"], q["tax_paise"], q["total_paise"]) == (20000, 5000, 14286, 714, 15000)
    assert (q["cgst_paise"], q["sgst_paise"], q["round_off_paise"]) == (357, 357, 0)

    guest_login(client, qr)
    gh = guest_headers(client)
    r = client.post(
        "/api/guest/orders",
        json={"items": [{"menu_item_id": item["id"], "quantity": 2}], "idempotency_key": "m1"},
        headers=gh,
    )
    assert r.status_code == 201, r.text
    order = r.json()
    order_id = order["id"]
    assert order["applied_offer"] == {"name": "Flat 5", "code": None}
    assert (order["offer_discount_paise"], order["discount_paise"], order["taxable_paise"], order["tax_paise"], order["total_paise"]) == (5000, 5000, 14286, 714, 15000)

    # manual discount CSRF + validation
    assert client.post(f"/api/admin/orders/{order_id}/manual-discount", json={"discount_paise": 2000, "reason": "Regular"}).status_code == 403
    assert client.post(f"/api/admin/orders/{order_id}/manual-discount", json={"discount_paise": -5, "reason": "x"}, headers=h).status_code == 422
    assert client.post(f"/api/admin/orders/{order_id}/manual-discount", json={"discount_paise": 100, "reason": ""}, headers=h).status_code == 422

    # manual 2000 -> discount 7000, after 13000 @5% inclusive -> tax 619, taxable 12381
    r = client.post(f"/api/admin/orders/{order_id}/manual-discount", json={"discount_paise": 2000, "reason": "Regular customer"}, headers=h)
    assert r.status_code == 200, r.text
    d = r.json()
    assert (d["offer_discount_paise"], d["manual_discount_paise"], d["discount_paise"]) == (5000, 2000, 7000)
    assert (d["taxable_paise"], d["tax_paise"], d["cgst_paise"], d["sgst_paise"]) == (12381, 619, 309, 310)
    assert (d["round_off_paise"], d["total_paise"]) == (0, 13000)
    assert (d["items"][0]["line_total_paise"],) == (13000,)
    line_snapshot = d["items"][0]
    assert line_snapshot["quantity"] == 2 and line_snapshot["unit_price_paise"] == 10000

    # manual discount subtotal se bade ho to cap hota hai (total discount = subtotal)
    r = client.post(f"/api/admin/orders/{order_id}/manual-discount", json={"discount_paise": 999999, "reason": "Too much"}, headers=h)
    assert r.status_code == 200, r.text
    d = r.json()
    assert (d["offer_discount_paise"], d["manual_discount_paise"], d["discount_paise"]) == (5000, 15000, 20000)
    assert (d["taxable_paise"], d["tax_paise"], d["total_paise"], d["round_off_paise"]) == (0, 0, 0, 0)

    # reports me manual discount reflect
    rep = client.get("/api/admin/reports/summary", params={"days": 7}, headers=h).json()
    assert rep["kpis"]["orders"] == 1 and rep["kpis"]["discounts_paise"] == 20000
    assert rep["kpis"]["gross_sales_paise"] == 0 and rep["kpis"]["avg_order_value_paise"] == 0
    assert rep["daily"][-1]["discounts_paise"] == 20000

    # zero discount clears manual discount
    r = client.post(f"/api/admin/orders/{order_id}/manual-discount", json={"discount_paise": 0, "reason": "Remove"}, headers=h)
    assert r.status_code == 200, r.text
    d = r.json()
    assert (d["manual_discount_paise"], d["discount_paise"], d["total_paise"]) == (0, 5000, 15000)

    # placed order cancel ke baad discount 409
    assert client.post(f"/api/guest/orders/{order_id}/cancel", headers=gh).status_code == 200
    assert client.post(f"/api/admin/orders/{order_id}/manual-discount", json={"discount_paise": 100, "reason": "Late"}, headers=h).status_code == 409


def test_otp_limits_expiry_and_login_rate_limit(client: TestClient):
    setup_restaurant(client)
    h = admin_headers(client)
    cat = create_category(client)
    item = create_item(client, {"category_id": cat["id"], "name": "Chai", "price_paise": 3000})
    table = create_table(client, "T4")
    qr = table["qr_token"]

    assert client.post("/api/guest/otp/request", json={"qr_token": "nope", "phone": "9876543210", "name": "A"}).status_code == 404

    r = client.post("/api/guest/otp/request", json={"qr_token": qr, "phone": "9876543210", "name": "A"})
    assert r.status_code == 200
    code1 = r.json()["dev_code"]
    assert client.post("/api/guest/otp/request", json={"qr_token": qr, "phone": "9876543210", "name": "A"}).status_code == 429

    # 5 galat attempts ke baad sahi code bhi reject
    bad = wrong_otp(code1)
    for _ in range(5):
        r = client.post("/api/guest/otp/verify", json={"qr_token": qr, "phone": "9876543210", "code": bad})
        assert r.status_code == 400 and r.json()["detail"] == "Invalid or expired code"
    r = client.post("/api/guest/otp/verify", json={"qr_token": qr, "phone": "9876543210", "code": code1})
    assert r.status_code == 400 and r.json()["detail"] == "Invalid or expired code"

    # naya OTP purane ko invalidate karta hai
    clear_otp_cooldowns()
    r = client.post("/api/guest/otp/request", json={"qr_token": qr, "phone": "9876543210", "name": "A"})
    assert r.status_code == 200
    code2 = r.json()["dev_code"]
    if code2 != code1:
        r = client.post("/api/guest/otp/verify", json={"qr_token": qr, "phone": "9876543210", "code": code1})
        assert r.status_code == 400
    r = client.post("/api/guest/otp/verify", json={"qr_token": qr, "phone": "9876543210", "code": code2})
    assert r.status_code == 200, r.text

    # guest session expiry -> 401 (cookie clear nahi hota, bas reject)
    assert client.get("/api/guest/orders").status_code == 200
    db = SessionLocal()
    try:
        db.execute(update(GuestSession).values(expires_at=utcnow() - timedelta(seconds=5)))
        db.commit()
    finally:
        db.close()
    assert client.get("/api/guest/orders").status_code == 401

    # per-phone OTP limit 5/hour (2 requests already ho chuke; 3 aur allowed, 6th 429)
    for _ in range(3):
        clear_otp_cooldowns()
        r = client.post("/api/guest/otp/request", json={"qr_token": qr, "phone": "9876543210", "name": "A"})
        assert r.status_code == 200, r.text
    clear_otp_cooldowns()
    r = client.post("/api/guest/otp/request", json={"qr_token": qr, "phone": "9876543210", "name": "A"})
    assert r.status_code == 429 and r.json()["detail"] == "Too many requests. Please try again later."

    # login rate limit per email: 10 failures ke baad 429
    for _ in range(10):
        r = client.post("/api/auth/login", json={"email": "ratelimit@example.com", "password": "WrongPassword123"})
        assert r.status_code == 401
    r = client.post("/api/auth/login", json={"email": "ratelimit@example.com", "password": "WrongPassword123"})
    assert r.status_code == 429 and r.json()["detail"] == "Too many requests. Please try again later."

    # admin idle timeout 30m -> 401 aur session revoke
    db = SessionLocal()
    try:
        db.execute(update(AdminSession).values(last_seen_at=utcnow() - timedelta(minutes=31)))
        db.commit()
    finally:
        db.close()
    assert client.get("/api/auth/me").status_code == 401
    db = SessionLocal()
    try:
        session = db.execute(select(AdminSession)).scalar_one()
        assert session.revoked_at is not None
    finally:
        db.close()


def test_qr_rotation_kitchen_pairing_and_transitions(client: TestClient):
    setup_restaurant(client)
    h = admin_headers(client)
    cat = create_category(client)
    item = create_item(client, {"category_id": cat["id"], "name": "Sandwich", "price_paise": 5000})
    table = create_table(client, "T5")
    old_qr = table["qr_token"]
    guest_login(client, old_qr)
    gh = guest_headers(client)

    r = client.post("/api/guest/orders", json={"items": [{"menu_item_id": item["id"], "quantity": 1}], "idempotency_key": "k1"}, headers=gh)
    assert r.status_code == 201, r.text
    order_id = r.json()["id"]

    # --- QR rotate: purana token turant dead ---
    assert client.get(f"/api/guest/menu/{old_qr}").status_code == 200
    r = client.post(f"/api/admin/tables/{table['id']}/rotate-qr", headers=h)
    assert r.status_code == 200
    new_qr = r.json()["qr_token"]
    assert new_qr != old_qr and len(new_qr) >= 24 and r.json()["guest_path"] == f"/t/{new_qr}"
    assert client.get(f"/api/guest/menu/{old_qr}").status_code == 404
    assert client.get(f"/api/public/qr/{old_qr}.svg").status_code == 404
    assert client.get(f"/api/guest/menu/{new_qr}").status_code == 200
    assert client.get(f"/api/public/qr/{new_qr}.svg").status_code == 200
    assert client.post("/api/guest/cart/quote", json={"qr_token": old_qr, "items": [{"menu_item_id": item["id"], "quantity": 1}]}, headers=gh).status_code == 404
    assert client.post("/api/guest/cart/quote", json={"qr_token": new_qr, "items": [{"menu_item_id": item["id"], "quantity": 1}]}, headers=gh).status_code == 200

    # inactive table ka QR/menu 404
    r = client.patch(f"/api/admin/tables/{table['id']}", json={"active": False}, headers=h)
    assert r.status_code == 200 and r.json()["active"] is False
    assert client.get(f"/api/guest/menu/{new_qr}").status_code == 404
    assert client.get(f"/api/public/qr/{new_qr}.svg").status_code == 404
    assert client.post(f"/api/admin/tables/{table['id']}/rotate-qr", headers=h).status_code == 200
    assert client.patch(f"/api/admin/tables/{table['id']}", json={"active": True}, headers=h).status_code == 200

    # --- pairing codes ---
    assert client.post("/api/kitchen/pair", json={"code": "00000000"}).status_code == 400

    r = client.post("/api/admin/kitchen/pairing-codes", json={"label": "Grill"}, headers=h)
    assert r.status_code == 200
    expired_code = r.json()["code"]
    db = SessionLocal()
    try:
        db.execute(update(KitchenPairingCode).where(KitchenPairingCode.code_hash != "").values(expires_at=utcnow() - timedelta(minutes=1)))
        db.commit()
    finally:
        db.close()
    r = client.post("/api/kitchen/pair", json={"code": expired_code})
    assert r.status_code == 400 and r.json()["detail"] == "Invalid or expired pairing code"

    # pair + revoke
    code = client.post("/api/admin/kitchen/pairing-codes", json={}, headers=h).json()["code"]
    with TestClient(app) as kitchen:
        r = kitchen.post("/api/kitchen/pair", json={"code": code})
        assert r.status_code == 200, r.text
        device_id = r.json()["device"]["id"]
        assert r.json()["device"]["label"] == "Kitchen"
        assert kitchen.get("/api/kitchen/me").status_code == 200

        devices = client.get("/api/admin/kitchen/devices", headers=h).json()["devices"]
        assert len(devices) == 1 and devices[0]["id"] == device_id and devices[0]["active"] is True and devices[0]["revoked_at"] is None

        r = client.delete(f"/api/admin/kitchen/devices/{device_id}", headers=h)
        assert r.status_code == 204
        # revoked device turant 401
        assert kitchen.get("/api/kitchen/me").status_code == 401
        assert kitchen.get("/api/kitchen/orders").status_code == 401
        devices = client.get("/api/admin/kitchen/devices", headers=h).json()["devices"]
        assert devices[0]["active"] is False and devices[0]["revoked_at"] is not None
        assert client.delete(f"/api/admin/kitchen/devices/{device_id}", headers=h).status_code == 204
        assert client.delete(f"/api/admin/kitchen/devices/{uuid.uuid4()}", headers=h).status_code == 404

    # --- kitchen state machine ---
    code2 = client.post("/api/admin/kitchen/pairing-codes", headers=h).json()["code"]
    with TestClient(app) as kitchen:
        r = kitchen.post("/api/kitchen/pair", json={"code": code2, "label": "Pass"})
        assert r.status_code == 200, r.text
        kh = kitchen_headers(kitchen)

        # skipping ahead not allowed
        assert kitchen.patch(f"/api/kitchen/orders/{order_id}/status", json={"status": "ready"}, headers=kh).status_code == 409
        assert kitchen.patch(f"/api/kitchen/orders/{order_id}/status", json={"status": "served"}, headers=kh).status_code == 409
        assert kitchen.patch(f"/api/kitchen/orders/{uuid.uuid4()}/status", json={"status": "preparing"}, headers=kh).status_code == 404
        assert kitchen.patch(f"/api/kitchen/orders/{order_id}/status", json={"status": "cancelled"}, headers=kh).status_code == 422

        # placed -> preparing sets accepted_at + preparing_at
        r = kitchen.patch(f"/api/kitchen/orders/{order_id}/status", json={"status": "preparing"}, headers=kh)
        assert r.status_code == 200, r.text
        detail = client.get(f"/api/admin/orders/{order_id}", headers=h).json()
        assert detail["status"] == "preparing" and detail["accepted_at"] and detail["preparing_at"]

        # preparing -> served skip 409; preparing -> ready -> served
        assert kitchen.patch(f"/api/kitchen/orders/{order_id}/status", json={"status": "served"}, headers=kh).status_code == 409
        assert kitchen.patch(f"/api/kitchen/orders/{order_id}/status", json={"status": "ready"}, headers=kh).status_code == 200
        assert kitchen.patch(f"/api/kitchen/orders/{order_id}/status", json={"status": "preparing"}, headers=kh).status_code == 409
        r = kitchen.patch(f"/api/kitchen/orders/{order_id}/status", json={"status": "served"}, headers=kh)
        assert r.status_code == 200 and r.json()["status"] == "served" and r.json()["served_at"] is not None

        # undo: served -> ready within 15s clears served_at
        r = kitchen.patch(f"/api/kitchen/orders/{order_id}/status", json={"status": "ready"}, headers=kh)
        assert r.status_code == 200 and r.json()["status"] == "ready" and r.json()["served_at"] is None
        detail = client.get(f"/api/admin/orders/{order_id}", headers=h).json()
        assert detail["status"] == "ready" and detail["served_at"] is None

        # served -> ready after 15s window is rejected
        r = kitchen.patch(f"/api/kitchen/orders/{order_id}/status", json={"status": "served"}, headers=kh)
        assert r.status_code == 200
        db = SessionLocal()
        try:
            db.execute(update(Order).where(Order.id == uuid.UUID(order_id)).values(served_at=utcnow() - timedelta(seconds=20)))
            db.commit()
        finally:
            db.close()
        r = kitchen.patch(f"/api/kitchen/orders/{order_id}/status", json={"status": "ready"}, headers=kh)
        assert r.status_code == 409 and "Undo window" in r.json()["detail"]
        assert client.get(f"/api/admin/orders/{order_id}", headers=h).json()["status"] == "served"


def test_tenant_isolation_and_roles(client: TestClient):
    # --- Owner A ka poora setup + ek order ---
    me_a, _ = setup_restaurant(client, "owner-a@example.com", restaurant_name="Cafe A")
    h_a = admin_headers(client)
    cat_a = create_category(client, "A Cat")
    item_a = create_item(client, {"category_id": cat_a["id"], "name": "A Item", "price_paise": 12000})
    table_a = create_table(client, "T1")
    offer_a = client.post(
        "/api/admin/offers",
        json={"name": "A Offer", "code": "AOFF", "discount_type": "flat", "value": 1000},
        headers=h_a,
    ).json()
    guest_login(client, table_a["qr_token"], phone="9000000001", name="Guest One")
    r = client.post(
        "/api/guest/orders",
        json={"items": [{"menu_item_id": item_a["id"], "quantity": 1}], "idempotency_key": "a-1"},
        headers=guest_headers(client),
    )
    assert r.status_code == 201, r.text
    order_a = r.json()

    code_a = client.post("/api/admin/kitchen/pairing-codes", headers=h_a).json()["code"]
    with TestClient(app) as kitchen_a:
        r = kitchen_a.post("/api/kitchen/pair", json={"code": code_a, "label": "A Kitchen"})
        assert r.status_code == 200
        device_a = r.json()["device"]["id"]
        kh_a = kitchen_headers(kitchen_a)

        # kitchen device admin endpoints bilkul nahi chala sakta
        assert kitchen_a.get("/api/admin/orders", headers=kh_a).status_code == 401
        assert kitchen_a.get("/api/admin/reports/summary", headers=kh_a).status_code == 401
        assert kitchen_a.post("/api/admin/categories", json={"name": "Hack"}, headers=kh_a).status_code == 401
        assert kitchen_a.patch(f"/api/admin/orders/{order_a['id']}/status", json={"status": "accepted"}, headers=kh_a).status_code == 401

        # --- Owner B (dusra tenant) ---
        with TestClient(app) as client_b:
            me_b, _ = setup_restaurant(client_b, "owner-b@example.com", restaurant_name="Cafe B")
            h_b = admin_headers(client_b)
            assert me_b["restaurant"]["slug"] == "cafe-b"

            # foreign objects -> 404 (403 nahi)
            assert client_b.get(f"/api/admin/orders/{order_a['id']}", headers=h_b).status_code == 404
            assert client_b.patch(f"/api/admin/orders/{order_a['id']}/status", json={"status": "accepted"}, headers=h_b).status_code == 404
            assert client_b.post(f"/api/admin/orders/{order_a['id']}/close", json={}, headers=h_b).status_code == 404
            assert client_b.post(f"/api/admin/orders/{order_a['id']}/manual-discount", json={"discount_paise": 100, "reason": "x"}, headers=h_b).status_code == 404
            assert client_b.patch(f"/api/admin/tables/{table_a['id']}", json={"name": "Hacked"}, headers=h_b).status_code == 404
            assert client_b.post(f"/api/admin/tables/{table_a['id']}/rotate-qr", headers=h_b).status_code == 404
            assert client_b.post(f"/api/admin/tables/{table_a['id']}/close", json={}, headers=h_b).status_code == 404
            assert client_b.patch(f"/api/admin/menu/items/{item_a['id']}", json={"name": "Hacked"}, headers=h_b).status_code == 404
            assert client_b.patch(f"/api/admin/categories/{cat_a['id']}", json={"name": "Hacked"}, headers=h_b).status_code == 404
            assert client_b.delete(f"/api/admin/categories/{cat_a['id']}", headers=h_b).status_code == 404
            assert client_b.patch(f"/api/admin/offers/{offer_a['id']}", json={"active": False}, headers=h_b).status_code == 404
            assert client_b.delete(f"/api/admin/kitchen/devices/{device_a}", headers=h_b).status_code == 404
            assert client_b.patch(f"/api/admin/staff/{me_a['user']['id']}", json={"disabled": True}, headers=h_b).status_code == 404

            # lists sirf apna data dikhate hain
            assert client_b.get("/api/admin/orders", params={"scope": "all"}, headers=h_b).json()["orders"] == []
            assert client_b.get("/api/admin/tables", headers=h_b).json()["tables"] == []
            menu_b = client_b.get("/api/admin/menu", headers=h_b).json()["categories"]
            assert [(c["name"], c["items"]) for c in menu_b] == [("Menu", [])]  # sirf default category, A ka menu nahi
            assert client_b.get("/api/admin/offers", headers=h_b).json()["offers"] == []
            staff_b = client_b.get("/api/admin/staff", headers=h_b).json()["staff"]
            assert [s["email"] for s in staff_b] == ["owner-b@example.com"]
            devices_b = client_b.get("/api/admin/kitchen/devices", headers=h_b).json()["devices"]
            assert devices_b == []
            rep_b = client_b.get("/api/admin/reports/summary", headers=h_b).json()
            assert rep_b["kpis"]["orders"] == 0 and rep_b["top_items"] == [] and rep_b["table_performance"] == []
            assert rep_b["zero_sellers"] == []

            # kitchen A ka device dusre tenant ke order ko touch nahi kar sakta
            assert kitchen_a.patch(f"/api/kitchen/orders/{uuid.uuid4()}/status", json={"status": "preparing"}, headers=kh_a).status_code == 404

        # Owner A ka order abhi bhi placed hai (B ne kuch nahi badla)
        assert client.get(f"/api/admin/orders/{order_a['id']}", headers=h_a).json()["status"] == "placed"

        # kitchen A apne restaurant ka order aage badha sakta hai
        assert kitchen_a.patch(f"/api/kitchen/orders/{order_a['id']}/status", json={"status": "preparing"}, headers=kh_a).status_code == 200

    # --- Guest dusre guest ka order nahi dekh sakta ---
    guest_login(client, table_a["qr_token"], phone="9000000002", name="Guest Two")
    gh2 = guest_headers(client)
    assert client.get(f"/api/guest/orders/{order_a['id']}").status_code == 404
    assert client.post(f"/api/guest/orders/{order_a['id']}/cancel", headers=gh2).status_code == 404
    assert client.get("/api/guest/orders").json()["orders"] == []
    # naye guest ka naya order dusre number se milta hai
    r = client.post(
        "/api/guest/orders",
        json={"items": [{"menu_item_id": item_a["id"], "quantity": 1}], "idempotency_key": "a-2"},
        headers=gh2,
    )
    assert r.status_code == 201 and r.json()["order_number"] == "T1-0002" and r.json()["guest_name"] == "Guest Two"
    # purani idempotency key dusre guest ke liye 409 (order leak nahi)
    r = client.post(
        "/api/guest/orders",
        json={"items": [{"menu_item_id": item_a["id"], "quantity": 1}], "idempotency_key": "a-1"},
        headers=gh2,
    )
    assert r.status_code == 409

    # --- Manager vs owner permissions ---
    r = client.post(
        "/api/admin/staff",
        json={"name": "Mina Manager", "email": "manager@example.com", "password": "Manager@12345", "role": "manager"},
        headers=h_a,
    )
    assert r.status_code == 201, r.text
    manager = r.json()
    assert manager["role"] == "manager" and manager["disabled"] is False and "password" not in manager
    # duplicate email globally unique
    assert client.post(
        "/api/admin/staff",
        json={"name": "Dup", "email": "MANAGER@example.com", "password": "Manager@12345", "role": "manager"},
        headers=h_a,
    ).status_code == 409

    with TestClient(app) as mgr:
        mgr_me, mgr_secret = login_full(mgr, "manager@example.com", "Manager@12345")
        assert mgr_me["user"]["role"] == "manager"
        h_m = admin_headers(mgr)
        # owner-only routes -> 403
        assert mgr.get("/api/admin/staff", headers=h_m).status_code == 403
        assert mgr.post("/api/admin/staff", json={"name": "X", "email": "x@example.com", "password": "Password@123", "role": "manager"}, headers=h_m).status_code == 403
        assert mgr.patch(f"/api/admin/staff/{manager['id']}", json={"disabled": True}, headers=h_m).status_code == 403
        assert mgr.patch("/api/admin/settings", json={"name": "No"}, headers=h_m).status_code == 403
        assert mgr.post("/api/admin/kitchen/pairing-codes", headers=h_m).status_code == 403
        assert mgr.get("/api/admin/kitchen/devices", headers=h_m).status_code == 403
        assert mgr.delete(f"/api/admin/kitchen/devices/{device_a}", headers=h_m).status_code == 403
        # manager allowed routes
        assert mgr.get("/api/admin/settings", headers=h_m).status_code == 200
        assert mgr.get("/api/admin/orders", headers=h_m).status_code == 200
        assert mgr.get(f"/api/admin/orders/{order_a['id']}", headers=h_m).status_code == 200
        assert mgr.get("/api/admin/reports/summary", headers=h_m).status_code == 200
        assert mgr.post("/api/admin/categories", json={"name": "Mgr Cat"}, headers=h_m).status_code == 201
        assert mgr.post("/api/admin/tables", json={"name": "M1"}, headers=h_m).status_code == 201
        assert mgr.post("/api/admin/offers", json={"name": "Mgr Offer", "code": "MGR", "discount_type": "flat", "value": 500}, headers=h_m).status_code == 201

        # owner A last owner ko disable/demote nahi kar sakta
        owner_a_id = me_a["user"]["id"]
        assert client.patch(f"/api/admin/staff/{owner_a_id}", json={"disabled": True}, headers=h_a).status_code == 400
        assert client.patch(f"/api/admin/staff/{owner_a_id}", json={"role": "manager"}, headers=h_a).status_code == 400

        # dusra owner banao -> ab pehla owner disable ho sakta hai
        r = client.post(
            "/api/admin/staff",
            json={"name": "Second Owner", "email": "owner2@example.com", "password": "SecondOwner@123", "role": "owner"},
            headers=h_a,
        )
        assert r.status_code == 201, r.text
        owner2_id = r.json()["id"]
        r = client.patch(f"/api/admin/staff/{owner_a_id}", json={"disabled": True}, headers=h_a)
        assert r.status_code == 200 and r.json()["disabled"] is True
        assert client.get("/api/auth/me").status_code == 401  # disabled user ka session turant dead

        # disabled owner A ka session ab kuch nahi kar sakta
        assert client.get("/api/admin/staff", headers=h_a).status_code == 401

        with TestClient(app) as owner2:
            login_full(owner2, "owner2@example.com", "SecondOwner@123")
            h_2 = admin_headers(owner2)
            # owner2 last active owner hai -> khud ko disable/demote nahi kar sakta
            assert owner2.patch(f"/api/admin/staff/{owner2_id}", json={"disabled": True}, headers=h_2).status_code == 400
            assert owner2.patch(f"/api/admin/staff/{owner2_id}", json={"role": "manager"}, headers=h_2).status_code == 400

            # manager ka password reset -> uske saare sessions revoke
            r = owner2.patch(f"/api/admin/staff/{manager['id']}", json={"new_password": "NewManager@123"}, headers=h_2)
            assert r.status_code == 200, r.text
            assert "password" not in r.json()
            assert mgr.get("/api/auth/me", headers=h_m).status_code == 401
            # purana password fail, naya password password-stage tak pahunchta hai
            r = owner2.post("/api/auth/login", json={"email": "manager@example.com", "password": "Manager@12345"})
            assert r.status_code == 401
            r = owner2.post("/api/auth/login", json={"email": "manager@example.com", "password": "NewManager@123"})
            assert r.status_code == 200 and r.json()["status"] == "totp_required"


def test_change_password_and_2fa_reset(client: TestClient):
    me, secret = setup_restaurant(client)
    h = admin_headers(client)

    r = client.post("/api/auth/change-password", json={"current_password": "WrongPass@123", "new_password": "NewOwner@12345"}, headers=h)
    assert r.status_code == 400
    assert client.post("/api/auth/change-password", json={"current_password": OWNER_PASSWORD, "new_password": "short"}, headers=h).status_code == 422
    assert client.post("/api/auth/change-password", json={"current_password": OWNER_PASSWORD, "new_password": "NewOwner@12345"}).status_code == 403  # CSRF

    r = client.post("/api/auth/change-password", json={"current_password": OWNER_PASSWORD, "new_password": "NewOwner@12345"}, headers=h)
    assert r.status_code == 200 and r.json() == {"status": "ok"}
    assert client.get("/api/auth/me").status_code == 401
    # saare sessions revoke
    db = SessionLocal()
    try:
        sessions = list(db.execute(select(AdminSession)).scalars())
        assert sessions and all(s.revoked_at is not None for s in sessions)
    finally:
        db.close()

    assert client.post("/api/auth/login", json={"email": "owner@example.com", "password": OWNER_PASSWORD}).status_code == 401
    # naye password se login -> TOTP already enabled -> totp_required (secret dobara nahi milta)
    r = client.post("/api/auth/login", json={"email": "owner@example.com", "password": "NewOwner@12345"})
    assert r.status_code == 200
    data = r.json()
    assert data["status"] == "totp_required" and "secret" not in data and "otpauth_uri" not in data

    # 2FA reset script user ka secret clear + sessions revoke karta hai
    from app.scripts import reset_2fa

    import sys

    old_argv = sys.argv
    sys.argv = ["reset_2fa", "owner@example.com"]
    try:
        assert reset_2fa.main() == 0
    finally:
        sys.argv = old_argv
    db = SessionLocal()
    try:
        user = db.execute(select(User)).scalar_one()
        assert user.totp_secret is None and user.totp_enabled_at is None
    finally:
        db.close()

    # reset ke baad next login par naya TOTP setup
    r = client.post("/api/auth/login", json={"email": "owner@example.com", "password": "NewOwner@12345"})
    assert r.status_code == 200 and r.json()["status"] == "totp_setup_required"
    assert r.json()["secret"] != secret
    assert client.get("/api/auth/me").status_code == 401


def test_register_owner_accepts_owner_name_and_name(client: TestClient):
    # Contract body {restaurant_name, owner_name, email, password}
    r = client.post(
        "/api/auth/register-owner",
        json={"restaurant_name": "Owner Alias Cafe", "owner_name": "  Alias Owner  ", "email": "alias1@example.com", "password": OWNER_PASSWORD},
    )
    assert r.status_code == 201 and r.json() == {"status": "created"}, r.text
    r = client.post("/api/auth/login", json={"email": "alias1@example.com", "password": OWNER_PASSWORD})
    assert r.status_code == 200 and r.json()["status"] == "totp_setup_required"
    data = r.json()
    r = client.post("/api/auth/login/totp", json={"challenge_token": data["challenge_token"], "code": pyotp.TOTP(data["secret"]).now()})
    assert r.status_code == 200, r.text
    assert r.json()["user"]["name"] == "Alias Owner"  # trim hokar save hua
    assert r.json()["user"]["role"] == "owner" and r.json()["restaurant"]["name"] == "Owner Alias Cafe"

    # purana `name` field bhi chalta rahe
    with TestClient(app) as c2:
        r = c2.post(
            "/api/auth/register-owner",
            json={"restaurant_name": "Legacy Name Cafe", "name": "Legacy Owner", "email": "alias2@example.com", "password": OWNER_PASSWORD},
        )
        assert r.status_code == 201, r.text
        me, _ = login_full(c2, "alias2@example.com")
        assert me["user"]["name"] == "Legacy Owner" and me["restaurant"]["name"] == "Legacy Name Cafe"

    # validations waise hi hain
    assert client.post(
        "/api/auth/register-owner",
        json={"restaurant_name": "Bad", "owner_name": "   ", "email": "alias3@example.com", "password": OWNER_PASSWORD},
    ).status_code == 422
    assert client.post(
        "/api/auth/register-owner",
        json={"restaurant_name": "Bad", "owner_name": "Valid Name", "email": "not-an-email", "password": OWNER_PASSWORD},
    ).status_code == 422
    assert client.post(
        "/api/auth/register-owner",
        json={"restaurant_name": "Bad", "owner_name": "Valid Name", "email": "alias3@example.com", "password": "short"},
    ).status_code == 422


def test_csrf_isolation_between_admin_and_guest_areas(client: TestClient):
    setup_restaurant(client)
    h = admin_headers(client)
    cat = create_category(client)
    item = create_item(client, {"category_id": cat["id"], "name": "Chai", "price_paise": 3000})
    table = create_table(client, "T6")
    qr = table["qr_token"]
    quote_body = {"qr_token": qr, "items": [{"menu_item_id": item["id"], "quantity": 1}]}

    # 1) Admin cookie hai, guest cookie nahi: guest quote ko admin CSRF nahi chahiye
    assert client.cookies.get("admin_session") and not client.cookies.get("guest_session")
    r = client.post("/api/guest/cart/quote", json=quote_body)
    assert r.status_code == 200 and r.json()["total_paise"] == 3000
    assert client.post("/api/guest/cart/quote", json=quote_body, headers=h).status_code == 200
    # business error 400 aata hai, CSRF 403 nahi
    assert client.post("/api/guest/cart/quote", json={"qr_token": qr, "items": []}).status_code == 400
    # anonymous client (koi cookie nahi) bhi bina CSRF quote kar sakta hai
    with TestClient(app) as anon:
        r = anon.post("/api/guest/cart/quote", json=quote_body)
        assert r.status_code == 200 and r.json()["total_paise"] == 3000
    # admin area ko ab bhi admin CSRF chahiye
    assert client.post("/api/admin/categories", json={"name": "No CSRF"}).status_code == 403

    # 2) Guest cookie aa gaya: guest unsafe calls ko guest CSRF chahiye, admin CSRF se kaam nahi chalega
    guest_login(client, qr)
    assert client.cookies.get("guest_session") and client.cookies.get("admin_session")
    gh = guest_headers(client)
    assert client.post("/api/guest/cart/quote", json=quote_body).status_code == 403
    assert client.post("/api/guest/cart/quote", json=quote_body, headers={"X-CSRF-Token": "wrong"}).status_code == 403
    assert client.post("/api/guest/cart/quote", json=quote_body, headers=h).status_code == 403
    r = client.post("/api/guest/cart/quote", json=quote_body, headers=gh)
    assert r.status_code == 200 and r.json()["total_paise"] == 3000
    # mismatched guest csrf (admin header + guest cookie) orders par bhi 403
    order_body = {"items": quote_body["items"], "idempotency_key": "csrf-iso-1"}
    assert client.post("/api/guest/orders", json=order_body).status_code == 403
    assert client.post("/api/guest/orders", json=order_body, headers=h).status_code == 403
    r = client.post("/api/guest/orders", json=order_body, headers=gh)
    assert r.status_code == 201, r.text

    # admin area ab bhi sirf admin CSRF leta hai
    assert client.post("/api/admin/categories", json={"name": "No CSRF"}).status_code == 403
    assert client.post("/api/admin/categories", json={"name": "Guest CSRF"}, headers=gh).status_code == 403
    assert client.post("/api/admin/categories", json={"name": "Ok"}, headers=h).status_code == 201
    # /api/auth/logout (admin area) bhi admin CSRF maangta hai
    assert client.post("/api/auth/logout", headers=gh).status_code == 403
    assert client.get("/api/auth/me").status_code == 200

    # 3) Sirf guest cookie wale client par admin route CSRF 403 nahi, auth 401 deta hai
    with TestClient(app) as guest_only:
        guest_login(guest_only, qr, phone="9000000002")
        r = guest_only.post("/api/admin/categories", json={"name": "Guest Only"})
        assert r.status_code == 401
        # aur guest CSRF guest page par kaam karta hai
        assert guest_only.post("/api/guest/cart/quote", json=quote_body, headers=guest_headers(guest_only)).status_code == 200


def test_totp_qr_setup_only_and_step_replay_protection(client: TestClient):
    register_owner(client, "totp@example.com")

    # setup pending: QR (secret) allowed
    r = client.post("/api/auth/login", json={"email": "totp@example.com", "password": OWNER_PASSWORD})
    data = r.json()
    assert data["status"] == "totp_setup_required"
    secret, ch1 = data["secret"], data["challenge_token"]
    r = client.get("/api/auth/totp-qr", params={"challenge": ch1})
    assert r.status_code == 200 and b"<svg" in r.content

    code1 = pyotp.TOTP(secret).now()
    r = client.post("/api/auth/login/totp", json={"challenge_token": ch1, "code": code1})
    assert r.status_code == 200, r.text
    assert client.post("/api/auth/logout", headers=admin_headers(client)).status_code == 200

    # TOTP enable hone ke baad: naya login -> totp_required, QR 404
    r = client.post("/api/auth/login", json={"email": "totp@example.com", "password": OWNER_PASSWORD})
    data = r.json()
    assert data["status"] == "totp_required" and "secret" not in data and "otpauth_uri" not in data
    ch2 = data["challenge_token"]
    assert client.get("/api/auth/totp-qr", params={"challenge": ch2}).status_code == 404

    # wahi code (same TOTP step) fresh challenge par reject
    r = client.post("/api/auth/login/totp", json={"challenge_token": ch2, "code": code1})
    assert r.status_code == 400, r.text
    assert r.json()["detail"] in (
        "This code was already used. Please wait for the next code.",
        "Invalid code",
    )

    # step tracking: last accepted step se aage ka step accept hota hai (current code dobara try karo, step -5 karke)
    db = SessionLocal()
    try:
        user = db.execute(select(User).where(User.email == "totp@example.com")).scalar_one()
        assert user.totp_enabled_at is not None and user.totp_last_used_step is not None
        db.execute(update(User).where(User.id == user.id).values(totp_last_used_step=int(user.totp_last_used_step) - 5))
        db.commit()
    finally:
        db.close()
    r = client.post("/api/auth/login/totp", json={"challenge_token": ch2, "code": code1})
    assert r.status_code == 200, r.text
    assert client.get("/api/auth/me").status_code == 200

    # fresh user ka apna code normal chalta hai
    with TestClient(app) as fresh:
        register_owner(fresh, "fresh-totp@example.com")
        me, _ = login_full(fresh, "fresh-totp@example.com")
        assert me["user"]["email"] == "fresh-totp@example.com"


def test_spoofed_xff_cannot_bypass_login_rate_limit(client: TestClient, monkeypatch):
    # IP limit chhota karke test fast rakho; har attempt alag spoofed XFF + alag email,
    # phir bhi IP bucket socket IP ("testclient") par count hona chahiye
    monkeypatch.setattr(settings, "login_ip_limit", 5)
    for i in range(5):
        r = client.post(
            "/api/auth/login",
            json={"email": f"spoof{i}@example.com", "password": "WrongPassword123"},
            headers={"X-Forwarded-For": f"203.0.113.{i + 1}"},
        )
        assert r.status_code == 401, (i, r.status_code, r.text)
    r = client.post(
        "/api/auth/login",
        json={"email": "spoof5@example.com", "password": "WrongPassword123"},
        headers={"X-Forwarded-For": "198.51.100.99"},
    )
    assert r.status_code == 429 and r.json()["detail"] == "Too many requests. Please try again later."


def test_giant_xff_header_does_not_500_and_trust_proxy_uses_rightmost(client: TestClient, monkeypatch):
    giant = "a" * 500
    r = client.post(
        "/api/auth/login",
        json={"email": "giant@example.com", "password": "WrongPassword123"},
        headers={"X-Forwarded-For": giant},
    )
    assert r.status_code == 401  # 500 nahi

    monkeypatch.setattr(settings, "trust_proxy_headers", True)
    r = client.post(
        "/api/auth/login",
        json={"email": "giant@example.com", "password": "WrongPassword123"},
        headers={"X-Forwarded-For": "6.6.6.6, " + giant},
    )
    assert r.status_code == 401

    def make_req(xff=None, host="10.0.0.5"):
        headers = [(b"x-forwarded-for", xff.encode())] if xff is not None else []
        return Request({"type": "http", "method": "POST", "path": "/", "headers": headers, "client": (host, 1234)})

    monkeypatch.setattr(settings, "trust_proxy_headers", False)
    assert get_client_ip(make_req("1.1.1.1, 2.2.2.2")) == "10.0.0.5"  # XFF ignored
    monkeypatch.setattr(settings, "trust_proxy_headers", True)
    assert get_client_ip(make_req("6.6.6.6, 1.1.1.1, 2.2.2.2")) == "2.2.2.2"  # rightmost = proxy-appended
    assert get_client_ip(make_req("6.6.6.6")) == "6.6.6.6"
    assert get_client_ip(make_req("not-an-ip")) == "10.0.0.5"
    assert get_client_ip(make_req("1.1.1.1, garbage")) == "10.0.0.5"
    assert get_client_ip(make_req("a" * 500)) == "10.0.0.5"
    assert get_client_ip(make_req(None)) == "10.0.0.5"
    assert get_client_ip(make_req("1.1.1.1, 2001:db8::1")) == "2001:db8::1"


def test_long_email_bucket_is_hashed_and_rate_limited(client: TestClient):
    long_email = "x" * 60 + "@" + ("a" * 50 + ".") * 3 + "com"
    assert len(long_email) > 200  # "login:email:" ke saath column limit 200 cross karta hai
    for _ in range(10):
        r = client.post("/api/auth/login", json={"email": long_email, "password": "WrongPassword123"})
        assert r.status_code == 401, r.text
    r = client.post("/api/auth/login", json={"email": long_email, "password": "WrongPassword123"})
    assert r.status_code == 429 and r.json()["detail"] == "Too many requests. Please try again later."
    db = SessionLocal()
    try:
        buckets = list(db.execute(select(RateLimitHit.bucket).distinct()).scalars())
        assert any(b.startswith("h:") for b in buckets)
        assert all(len(b) <= 200 for b in buckets)
    finally:
        db.close()


def test_refresh_daily_rollup_locks_row_and_upserts():
    db_a = SessionLocal()
    db_b = SessionLocal()
    try:
        restaurant = Restaurant(name="Lock Cafe", slug="lock-cafe")
        db_a.add(restaurant)
        db_a.flush()
        table = DiningTable(restaurant_id=restaurant.id, name="T1", qr_token="tok-" + uuid.uuid4().hex)
        db_a.add(table)
        db_a.flush()
        now = utcnow()
        guest = GuestSession(
            restaurant_id=restaurant.id,
            table_id=table.id,
            phone="+919876543210",
            name="G",
            token_hash=uuid.uuid4().hex,
            csrf_hash=uuid.uuid4().hex,
            last_seen_at=now,
            expires_at=now + timedelta(hours=2),
        )
        db_a.add(guest)
        db_a.flush()
        db_a.add(
            Order(
                restaurant_id=restaurant.id,
                table_id=table.id,
                guest_session_id=guest.id,
                order_number="T1-0001",
                guest_name="G",
                guest_phone="+919876543210",
                status="placed",
                payment_status="unpaid",
                subtotal_paise=10000,
                taxable_paise=9524,
                tax_paise=476,
                cgst_paise=238,
                sgst_paise=238,
                round_off_paise=0,
                total_paise=10000,
                placed_at=now,
                idempotency_key="lock-1",
            )
        )
        db_a.commit()
        business_date = now.astimezone(ZoneInfo(restaurant.timezone)).date()

        # pehla refresh: row insert (ON CONFLICT DO NOTHING) + recompute, commit
        rollup = refresh_daily_rollup(db_a, restaurant.id, business_date)
        assert int(rollup.orders_count) == 1 and int(rollup.gross_sales_paise) == 10000
        assert int(rollup.net_sales_paise) == 9524 and int(rollup.tax_paise) == 476
        db_a.commit()

        # dusra refresh existing row par FOR UPDATE lock leta hai (abhi commit nahi)
        rollup = refresh_daily_rollup(db_a, restaurant.id, business_date)
        assert int(rollup.orders_count) == 1
        with pytest.raises(OperationalError):
            db_b.execute(
                select(DailySalesRollup)
                .where(
                    DailySalesRollup.restaurant_id == restaurant.id,
                    DailySalesRollup.business_date == business_date,
                )
                .with_for_update(nowait=True)
            )
        db_b.rollback()
        db_a.commit()

        # existing-row path: wahi row update hoti hai, duplicate nahi banti
        rollup2 = refresh_daily_rollup(db_b, restaurant.id, business_date)
        db_b.commit()
        assert int(rollup2.orders_count) == 1 and int(rollup2.gross_sales_paise) == 10000
        rows = list(db_b.execute(select(DailySalesRollup).where(DailySalesRollup.restaurant_id == restaurant.id)).scalars())
        assert len(rows) == 1 and int(rows[0].orders_count) == 1
    finally:
        db_b.close()
        db_a.close()


def test_qr_rotate_revokes_guest_sessions_and_pending_otps(client: TestClient):
    setup_restaurant(client)
    h = admin_headers(client)
    cat = create_category(client)
    item = create_item(client, {"category_id": cat["id"], "name": "Chai", "price_paise": 3000})
    table = create_table(client, "T3")
    old_qr = table["qr_token"]

    guest_login(client, old_qr, phone="9876500001", name="Old Guest")
    gh = guest_headers(client)
    r = client.post(
        "/api/guest/orders",
        json={"items": [{"menu_item_id": item["id"], "quantity": 1}], "idempotency_key": "rot-1"},
        headers=gh,
    )
    assert r.status_code == 201, r.text
    first_order_id = r.json()["id"]

    # dusre phone ka pending OTP (verify se pehle)
    r = client.post("/api/guest/otp/request", json={"qr_token": old_qr, "phone": "9876500002", "name": "Pending Guest"})
    assert r.status_code == 200
    pending_code = r.json()["dev_code"]

    r = client.post(f"/api/admin/tables/{table['id']}/rotate-qr", headers=h)
    assert r.status_code == 200
    new_qr = r.json()["qr_token"]
    assert new_qr != old_qr

    # purana guest session turant dead (401), order/cancel/list kuch nahi
    assert client.get("/api/guest/orders").status_code == 401
    r = client.post(
        "/api/guest/orders",
        json={"items": [{"menu_item_id": item["id"], "quantity": 1}], "idempotency_key": "rot-2"},
        headers=gh,
    )
    assert r.status_code == 401
    assert client.post(f"/api/guest/orders/{first_order_id}/cancel", headers=gh).status_code == 401

    # purana pending OTP verify nahi ho sakta
    r = client.post("/api/guest/otp/verify", json={"qr_token": new_qr, "phone": "9876500002", "code": pending_code})
    assert r.status_code == 400 and r.json()["detail"] == "Invalid or expired code"
    assert client.get(f"/api/guest/menu/{old_qr}").status_code == 404

    # naya QR + naya OTP -> naya session aur order chal jata hai
    clear_otp_cooldowns()
    guest_login(client, new_qr, phone="9876500002", name="Fresh Guest")
    gh2 = guest_headers(client)
    r = client.post(
        "/api/guest/orders",
        json={"items": [{"menu_item_id": item["id"], "quantity": 1}], "idempotency_key": "rot-3"},
        headers=gh2,
    )
    assert r.status_code == 201, r.text
    assert r.json()["order_number"] == "T3-0002"


def test_pairing_code_hmac_and_global_rate_limit(client: TestClient):
    setup_restaurant(client)
    h = admin_headers(client)
    r = client.post("/api/admin/kitchen/pairing-codes", json={}, headers=h)
    assert r.status_code == 200
    code = r.json()["code"]

    db = SessionLocal()
    try:
        row = db.execute(select(KitchenPairingCode)).scalar_one()
        assert row.code_hash != hashlib.sha256(code.encode()).hexdigest()  # plain sha256 nahi
        assert row.code_hash == hash_kitchen_pairing_code(code)
        # global bucket (default 100/15min) bhar do
        now = utcnow()
        db.add_all(
            [RateLimitHit(bucket="kitchen_pair:global", hit_at=now) for _ in range(settings.kitchen_pair_global_limit)]
        )
        db.commit()
    finally:
        db.close()

    r = client.post("/api/kitchen/pair", json={"code": code})
    assert r.status_code == 429 and r.json()["detail"] == "Too many requests. Please try again later."

    db = SessionLocal()
    try:
        row = db.execute(select(KitchenPairingCode)).scalar_one()
        assert row.used_at is None  # rate limit ne code consume nahi kiya
        db.execute(delete(RateLimitHit).where(RateLimitHit.bucket == "kitchen_pair:global"))
        db.commit()
    finally:
        db.close()

    with TestClient(app) as kitchen:
        r = kitchen.post("/api/kitchen/pair", json={"code": code, "label": "HMAC Kitchen"})
        assert r.status_code == 200, r.text
        assert kitchen.get("/api/kitchen/me").status_code == 200


def test_password_change_reset_and_disable_consume_login_challenges(client: TestClient):
    _, owner_secret = setup_restaurant(client, "chal-owner@example.com")
    h = admin_headers(client)

    # 1) admin ne staff password reset kiya -> manager ka pehle ka challenge dead
    r = client.post(
        "/api/admin/staff",
        json={"name": "Mgr", "email": "chal-mgr@example.com", "password": "Manager@12345", "role": "manager"},
        headers=h,
    )
    assert r.status_code == 201
    mgr_id = r.json()["id"]
    with TestClient(app) as mgr:
        _, mgr_secret = login_full(mgr, "chal-mgr@example.com", "Manager@12345")
    with TestClient(app) as mgr2:
        r = mgr2.post("/api/auth/login", json={"email": "chal-mgr@example.com", "password": "Manager@12345"})
        assert r.status_code == 200 and r.json()["status"] == "totp_required"
        mgr_old_challenge = r.json()["challenge_token"]

    r = client.patch(f"/api/admin/staff/{mgr_id}", json={"new_password": "ResetMgr@12345"}, headers=h)
    assert r.status_code == 200, r.text
    r = mgr2.post("/api/auth/login/totp", json={"challenge_token": mgr_old_challenge, "code": pyotp.TOTP(mgr_secret).now()})
    assert r.status_code == 400

    # 2) disable se pehle issue hua challenge bhi dead (aur DB me consumed mark)
    with TestClient(app) as mgr3:
        r = mgr3.post("/api/auth/login", json={"email": "chal-mgr@example.com", "password": "ResetMgr@12345"})
        assert r.status_code == 200 and r.json()["status"] == "totp_required"
        mgr_challenge_before_disable = r.json()["challenge_token"]

    r = client.patch(f"/api/admin/staff/{mgr_id}", json={"disabled": True}, headers=h)
    assert r.status_code == 200 and r.json()["disabled"] is True
    r = mgr3.post(
        "/api/auth/login/totp",
        json={"challenge_token": mgr_challenge_before_disable, "code": pyotp.TOTP(mgr_secret).now()},
    )
    assert r.status_code == 400

    # 3) change-password se pehle issue hua owner ka challenge bhi password badalne ke baad dead
    with TestClient(app) as other:
        r = other.post("/api/auth/login", json={"email": "chal-owner@example.com", "password": OWNER_PASSWORD})
        assert r.status_code == 200 and r.json()["status"] == "totp_required"
        old_challenge = r.json()["challenge_token"]

    r = client.post(
        "/api/auth/change-password",
        json={"current_password": OWNER_PASSWORD, "new_password": "ChangedOwner@123"},
        headers=h,
    )
    assert r.status_code == 200
    r = other.post("/api/auth/login/totp", json={"challenge_token": old_challenge, "code": pyotp.TOTP(owner_secret).now()})
    assert r.status_code == 400 and "challenge" in r.json()["detail"].lower()

    db = SessionLocal()
    try:
        for token in (old_challenge, mgr_old_challenge, mgr_challenge_before_disable):
            row = db.execute(select(LoginChallenge).where(LoginChallenge.token_hash == sha256_hex(token))).scalar_one()
            assert row.consumed_at is not None
    finally:
        db.close()


def test_create_owner_script_and_seed_guard(client: TestClient, monkeypatch):
    from app.core.security import verify_password
    from app.scripts import create_owner, seed_demo

    def fake_passwords(values):
        it = iter(values)
        return lambda prompt="": next(it)

    monkeypatch.setattr("getpass.getpass", fake_passwords(["OwnerPass@123", "OwnerPass@123"]))
    rc = create_owner.main(
        [
            "--restaurant", "Prod Cafe",
            "--name", "Prod Owner",
            "--email", "Prod-Owner@Example.com",
            "--phone", "9876501234",
            "--address", "1 Main Road",
        ]
    )
    assert rc == 0

    db = SessionLocal()
    try:
        restaurant = db.execute(select(Restaurant).where(Restaurant.slug == "prod-cafe")).scalar_one()
        assert restaurant.name == "Prod Cafe" and restaurant.phone == "9876501234"
        owner = db.execute(select(User).where(User.email == "prod-owner@example.com")).scalar_one()
        assert owner.role == "owner" and owner.restaurant_id == restaurant.id and owner.name == "Prod Owner"
        assert verify_password("OwnerPass@123", owner.password_hash)
        cats = list(db.execute(select(MenuCategory).where(MenuCategory.restaurant_id == restaurant.id)).scalars())
        assert [c.name for c in cats] == ["Menu"]
        # koi demo data nahi
        assert db.execute(select(func.count()).select_from(DiningTable)).scalar_one() == 0
        assert db.execute(select(func.count()).select_from(MenuItem)).scalar_one() == 0
        assert db.execute(select(func.count()).select_from(Offer)).scalar_one() == 0
    finally:
        db.close()

    # script se bana owner login kar sakta hai
    r = client.post("/api/auth/login", json={"email": "prod-owner@example.com", "password": "OwnerPass@123"})
    assert r.status_code == 200 and r.json()["status"] == "totp_setup_required"

    # mismatch / short password / duplicate email -> fail, koi naya user nahi
    monkeypatch.setattr("getpass.getpass", fake_passwords(["Password@1234", "Different@123"]))
    assert create_owner.main(["--restaurant", "X Cafe", "--name", "X", "--email", "mismatch@example.com"]) == 1
    monkeypatch.setattr("getpass.getpass", fake_passwords(["short", "short"]))
    assert create_owner.main(["--restaurant", "X Cafe", "--name", "X", "--email", "short@example.com"]) == 1
    monkeypatch.setattr("getpass.getpass", fake_passwords(["AnotherPass@123", "AnotherPass@123"]))
    assert create_owner.main(["--restaurant", "X Cafe", "--name", "X", "--email", "prod-owner@example.com"]) == 1
    db = SessionLocal()
    try:
        assert db.execute(select(func.count()).select_from(User)).scalar_one() == 1
        assert db.execute(select(func.count()).select_from(Restaurant)).scalar_one() == 1
    finally:
        db.close()

    # seed_demo production me abort karta hai
    monkeypatch.setattr(settings, "app_env", "production")
    assert seed_demo.main() == 1
    db = SessionLocal()
    try:
        assert db.execute(select(Restaurant.id).where(Restaurant.slug == "demo-cafe")).first() is None
    finally:
        db.close()


def test_guest_resolve_table(client: TestClient, monkeypatch):
    me_a, _ = setup_restaurant(client, "owner-a@example.com", restaurant_name="Cafe A")
    table_a = create_table(client, "T7", area="Ground")
    table_inactive = create_table(client, "T9", area="Ground")
    r = client.patch(
        f"/api/admin/tables/{table_inactive['id']}", json={"active": False}, headers=admin_headers(client)
    )
    assert r.status_code == 200, r.text

    with TestClient(app) as client_b:
        me_b, _ = setup_restaurant(client_b, "owner-b@example.com", restaurant_name="Cafe B")
        table_b = create_table(client_b, "T7", area="Patio")

    with TestClient(app) as client_c:
        me_c, _ = setup_restaurant(client_c, "owner-c@example.com", restaurant_name="Cafe C")
        create_table(client_c, "D1", area="Ground")
        create_table(client_c, "d1", area="Upper")

    slug_a = me_a["restaurant"]["slug"]
    slug_b = me_b["restaurant"]["slug"]
    slug_c = me_c["restaurant"]["slug"]

    with TestClient(app) as guest:
        # exact match
        r = guest.get("/api/guest/resolve-table", params={"table": "T7", "restaurant": slug_a})
        assert r.status_code == 200, r.text
        assert r.json() == {
            "qr_token": table_a["qr_token"],
            "guest_path": f"/t/{table_a['qr_token']}",
            "table": {"id": table_a["id"], "name": "T7", "area": "Ground"},
            "restaurant": {"name": "Cafe A", "slug": slug_a},
        }

        # case-insensitive + trimmed table/restaurant
        r = guest.get(
            "/api/guest/resolve-table", params={"table": "  t7  ", "restaurant": f"  {slug_b.upper()} "}
        )
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["qr_token"] == table_b["qr_token"]
        assert body["guest_path"] == f"/t/{table_b['qr_token']}"
        assert body["table"] == {"id": table_b["id"], "name": "T7", "area": "Patio"}
        assert body["restaurant"] == {"name": "Cafe B", "slug": slug_b}

        # duplicate name across restaurants: 409 without slug, exact match with slug
        r = guest.get("/api/guest/resolve-table", params={"table": "T7"})
        assert r.status_code == 409
        assert r.json() == {
            "detail": "Multiple restaurants have a table with this name. Open that restaurant's own link."
        }
        r = guest.get("/api/guest/resolve-table", params={"table": "T7", "restaurant": slug_a})
        assert r.status_code == 200 and r.json()["qr_token"] == table_a["qr_token"]
        r = guest.get("/api/guest/resolve-table", params={"table": "T7", "restaurant": "no-such-cafe"})
        assert r.status_code == 404 and r.json() == {"detail": "Table not found"}

        # unknown / inactive / blank
        r = guest.get("/api/guest/resolve-table", params={"table": "T99", "restaurant": slug_a})
        assert r.status_code == 404 and r.json() == {"detail": "Table not found"}
        r = guest.get("/api/guest/resolve-table", params={"table": "T9", "restaurant": slug_a})
        assert r.status_code == 404 and r.json() == {"detail": "Table not found"}
        assert guest.get("/api/guest/resolve-table", params={"table": "   "}).status_code == 422
        assert guest.get("/api/guest/resolve-table", params={"table": "T7", "restaurant": "   "}).status_code == 422
        assert guest.get("/api/guest/resolve-table", params={"table": "T" * 61}).status_code == 422
        assert guest.get("/api/guest/resolve-table", params={"table": "T7", "restaurant": "r" * 81}).status_code == 422
        assert guest.get("/api/guest/resolve-table").status_code == 422

        # same-restaurant case-variant duplicate -> misleading "multiple restaurants" message nahi
        r = guest.get("/api/guest/resolve-table", params={"table": "D1", "restaurant": slug_c})
        assert r.status_code == 409
        assert r.json() == {"detail": "Multiple tables have this name. Ask staff for help."}
        r = guest.get("/api/guest/resolve-table", params={"table": "D1"})
        assert r.status_code == 409
        assert r.json() == {"detail": "Multiple tables have this name. Ask staff for help."}

        # flag off -> 404 before any lookup
        monkeypatch.setattr(settings, "guest_table_entry_enabled", False)
        r = guest.get("/api/guest/resolve-table", params={"table": "T7", "restaurant": slug_a})
        assert r.status_code == 404 and r.json() == {"detail": "Table number entry is disabled"}
        r = guest.get("/api/guest/resolve-table", params={"table": "T99"})
        assert r.status_code == 404 and r.json() == {"detail": "Table number entry is disabled"}


def test_otp_disabled_mode_session_start(client: TestClient, monkeypatch):
    setup_restaurant(client)
    cat = create_category(client)
    item = create_item(client, {"category_id": cat["id"], "name": "Chai", "price_paise": 3000})
    table = create_table(client, "T8")
    qr = table["qr_token"]

    # default (tests me OTP_ENABLED=true): menu otp_required true, session/start se OTP bypass nahi
    menu = client.get(f"/api/guest/menu/{qr}").json()
    assert menu["otp_required"] is True
    r = client.post("/api/guest/session/start", json={"qr_token": qr, "phone": "9876511111", "name": "Bypass"})
    assert r.status_code == 400 and r.json()["detail"] == "OTP verification is required"

    # OTP off
    monkeypatch.setattr(settings, "otp_enabled", False)
    menu = client.get(f"/api/guest/menu/{qr}").json()
    assert menu["otp_required"] is False
    # baaki menu fields waise hi
    assert menu["table"] == {"id": table["id"], "name": "T8", "area": "Ground"}
    assert [i["name"] for c in menu["categories"] for i in c["items"]] == ["Chai"]

    # OTP endpoints disabled: 400, koi OTP row / otp rate-limit hit / provider call nahi
    import app.api.guest as guest_api

    def _boom(*args, **kwargs):
        raise AssertionError("OTP provider should not be called when OTP is disabled")

    monkeypatch.setattr(guest_api, "send_otp", _boom)
    r = client.post("/api/guest/otp/request", json={"qr_token": qr, "phone": "9876511111", "name": "Asha"})
    assert r.status_code == 400 and r.json() == {"detail": "OTP verification is currently disabled"}
    r = client.post("/api/guest/otp/verify", json={"qr_token": qr, "phone": "9876511111", "code": "123456"})
    assert r.status_code == 400 and r.json() == {"detail": "OTP verification is currently disabled"}
    db = SessionLocal()
    try:
        assert db.execute(select(func.count()).select_from(OtpRequest)).scalar_one() == 0
        assert db.execute(select(func.count()).select_from(RateLimitHit).where(RateLimitHit.bucket.like("otp%"))).scalar_one() == 0
    finally:
        db.close()

    # session/start validation
    assert client.post("/api/guest/session/start", json={"qr_token": "nope", "phone": "9876511111", "name": "X"}).status_code == 404
    assert client.post("/api/guest/session/start", json={"qr_token": qr, "phone": "12345", "name": "X"}).status_code == 400
    assert client.post("/api/guest/session/start", json={"qr_token": qr, "phone": "9876511111", "name": "   "}).status_code == 422

    with TestClient(app) as guest:
        # admin cookie wale browser me bhi guest session/start bina admin CSRF ke chalta hai (path exempt)
        r = guest.post(
            "/api/guest/session/start",
            json={"qr_token": qr, "phone": "+91 98765 11111", "name": "  Direct Guest  ", "marketing_opt_in": True},
        )
        assert r.status_code == 200, r.text
        data = r.json()
        assert data["otp_required"] is False
        g = data["guest"]
        assert g["name"] == "Direct Guest" and g["phone_masked"] == "+91******1111"
        assert g["table_id"] == table["id"] and g["table_name"] == "T8" and g["expires_at"]
        assert guest.cookies.get("guest_session") and guest.cookies.get("guest_csrf")
        old_session_cookie = guest.cookies.get("guest_session")
        old_csrf_cookie = guest.cookies.get("guest_csrf")
        # marketing consent session par persist hota hai
        db = SessionLocal()
        try:
            active = db.execute(
                select(GuestSession).where(
                    GuestSession.phone == "+919876511111", GuestSession.revoked_at.is_(None)
                )
            ).scalars().all()
            assert len(active) == 1 and active[0].marketing_opt_in is True
        finally:
            db.close()

        # OTP ke bina order: guest CSRF header chahiye, aur order ban jata hai
        order_body = {"items": [{"menu_item_id": item["id"], "quantity": 1}], "idempotency_key": "no-otp-1"}
        assert guest.post("/api/guest/orders", json=order_body).status_code == 403
        r = guest.post("/api/guest/orders", json=order_body, headers=guest_headers(guest))
        assert r.status_code == 201, r.text
        order = r.json()
        assert order["order_number"] == "T8-0001" and order["guest_name"] == "Direct Guest" and order["total_paise"] == 3000
        assert [o["id"] for o in guest.get("/api/guest/orders").json()["orders"]] == [order["id"]]

        # dobara session/start = naya token, purana session revoke
        r = guest.post(
            "/api/guest/session/start",
            json={"qr_token": qr, "phone": "9876511111", "name": "Direct Guest Again"},
        )
        assert r.status_code == 200, r.text
        new_session_cookie = guest.cookies.get("guest_session")
        assert new_session_cookie and new_session_cookie != old_session_cookie
        assert guest.cookies.get("guest_csrf") != old_csrf_cookie
        # rotation par naya session request ka consent leta hai (flag nahi bheja -> false), purana revoked
        db = SessionLocal()
        try:
            rows = list(
                db.execute(select(GuestSession).where(GuestSession.phone == "+919876511111")).scalars()
            )
            assert len(rows) == 2
            active_rows = [s for s in rows if s.revoked_at is None]
            assert len(active_rows) == 1 and active_rows[0].marketing_opt_in is False
        finally:
            db.close()

        # purana session/token ab valid nahi
        with TestClient(app) as stale:
            stale.cookies.set("guest_session", old_session_cookie)
            stale.cookies.set("guest_csrf", old_csrf_cookie)
            assert stale.get("/api/guest/orders").status_code == 401
            r = stale.post(
                "/api/guest/orders",
                json={"items": [{"menu_item_id": item["id"], "quantity": 1}], "idempotency_key": "no-otp-stale"},
                headers={"X-CSRF-Token": old_csrf_cookie},
            )
            assert r.status_code == 401

        # naya session kaam karta hai; purane session ka order naye session ko nahi dikhta
        assert guest.get("/api/guest/orders").json()["orders"] == []
        assert guest.get(f"/api/guest/orders/{order['id']}").status_code == 404
        r = guest.post(
            "/api/guest/orders",
            json={"items": [{"menu_item_id": item["id"], "quantity": 1}], "idempotency_key": "no-otp-2"},
            headers=guest_headers(guest),
        )
        assert r.status_code == 201 and r.json()["order_number"] == "T8-0002" and r.json()["guest_name"] == "Direct Guest Again"

    # table inactive -> 404
    h = admin_headers(client)
    assert client.patch(f"/api/admin/tables/{table['id']}", json={"active": False}, headers=h).status_code == 200
    r = client.post("/api/guest/session/start", json={"qr_token": qr, "phone": "9876522222", "name": "Late"})
    assert r.status_code == 404


def test_origin_check_applies_to_exempt_paths(client: TestClient, monkeypatch):
    # login (exempt) par galat Origin -> 403, allowlisted Origin -> normal 401
    r = client.post(
        "/api/auth/login",
        json={"email": "x@example.com", "password": "Whatever@123"},
        headers={"Origin": "http://evil.example"},
    )
    assert r.status_code == 403 and r.json()["detail"] == "Origin not allowed"
    r = client.post(
        "/api/auth/login",
        json={"email": "x@example.com", "password": "Whatever@123"},
        headers={"Origin": "http://localhost:3000"},
    )
    assert r.status_code == 401
    r = client.post(
        "/api/auth/login",
        json={"email": "x@example.com", "password": "Whatever@123"},
        headers={"Origin": "http://localhost:3000/"},
    )
    assert r.status_code == 401

    monkeypatch.setattr(settings, "otp_enabled", False)
    body = {"qr_token": "nope", "phone": "9876511111", "name": "X"}
    r = client.post("/api/guest/session/start", json=body, headers={"Origin": "http://evil.example"})
    assert r.status_code == 403 and r.json()["detail"] == "Origin not allowed"
    r = client.post("/api/guest/session/start", json=body, headers={"Origin": "http://127.0.0.1:3000"})
    assert r.status_code == 404  # origin allowed -> route ne table 404 diya
    r = client.post("/api/guest/otp/request", json=body, headers={"Origin": "http://evil.example"})
    assert r.status_code == 403
    r = client.post("/api/guest/otp/request", json=body, headers={"Origin": "http://localhost:3000"})
    assert r.status_code == 400 and r.json()["detail"] == "OTP verification is currently disabled"


def test_guest_marketing_consent_persisted_otp_flow(client: TestClient, monkeypatch):
    setup_restaurant(client)
    table = create_table(client, "T9")
    qr = table["qr_token"]

    # OTP flow: OTP request ka consent verify ke baad naye GuestSession par aata hai
    r = client.post(
        "/api/guest/otp/request",
        json={"qr_token": qr, "phone": "9876533333", "name": "Opt In", "marketing_opt_in": True},
    )
    assert r.status_code == 200, r.text
    r = client.post("/api/guest/otp/verify", json={"qr_token": qr, "phone": "9876533333", "code": r.json()["dev_code"]})
    assert r.status_code == 200, r.text

    clear_otp_cooldowns()
    r = client.post("/api/guest/otp/request", json={"qr_token": qr, "phone": "9876533334", "name": "Opt Out"})
    assert r.status_code == 200, r.text
    r = client.post("/api/guest/otp/verify", json={"qr_token": qr, "phone": "9876533334", "code": r.json()["dev_code"]})
    assert r.status_code == 200, r.text

    db = SessionLocal()
    try:
        opted_in = db.execute(select(GuestSession).where(GuestSession.phone == "+919876533333")).scalars().all()
        assert len(opted_in) == 1 and opted_in[0].marketing_opt_in is True
        default_out = db.execute(select(GuestSession).where(GuestSession.phone == "+919876533334")).scalars().all()
        assert len(default_out) == 1 and default_out[0].marketing_opt_in is False
    finally:
        db.close()

    # OTP-off direct session: request ka flag session par save hota hai, default false
    monkeypatch.setattr(settings, "otp_enabled", False)
    with TestClient(app) as guest:
        assert guest.post("/api/guest/session/start", json={"qr_token": qr, "phone": "9876533335", "name": "Direct Opt In", "marketing_opt_in": True}).status_code == 200
        assert guest.post("/api/guest/session/start", json={"qr_token": qr, "phone": "9876533336", "name": "Direct Default"}).status_code == 200
    db = SessionLocal()
    try:
        direct_in = db.execute(select(GuestSession).where(GuestSession.phone == "+919876533335")).scalars().all()
        assert len(direct_in) == 1 and direct_in[0].marketing_opt_in is True
        direct_default = db.execute(select(GuestSession).where(GuestSession.phone == "+919876533336")).scalars().all()
        assert len(direct_default) == 1 and direct_default[0].marketing_opt_in is False
    finally:
        db.close()


def test_totp_future_window_code_rejected(client: TestClient, monkeypatch):
    import app.api.auth as auth_api

    register_owner(client, "future-totp@example.com")
    r = client.post("/api/auth/login", json={"email": "future-totp@example.com", "password": OWNER_PASSWORD})
    data = r.json()
    assert data["status"] == "totp_setup_required"
    secret, challenge = data["secret"], data["challenge_token"]

    step = current_totp_step()
    future_code = pyotp.TOTP(secret).generate_otp(step + 1)  # agla step (valid_window=1 isse match kar leta)
    # Test ko clock boundary par flaky hone se bachao: auth ka "current step" fix karo
    monkeypatch.setattr(auth_api, "current_totp_step", lambda: step)

    r = client.post("/api/auth/login/totp", json={"challenge_token": challenge, "code": future_code})
    assert r.status_code == 400 and "not valid yet" in r.json()["detail"].lower()
    db = SessionLocal()
    try:
        user = db.execute(select(User).where(User.email == "future-totp@example.com")).scalar_one()
        # future code ne last_used_step aage nahi badhaya, na challenge consume hua
        assert user.totp_last_used_step is None and user.totp_last_used_at is None and user.totp_enabled_at is None
    finally:
        db.close()

    # waqt aage badha (ab S+1 current hai) to wahi code valid hai; tabhi step store hota hai
    monkeypatch.setattr(auth_api, "current_totp_step", lambda: step + 1)
    r = client.post("/api/auth/login/totp", json={"challenge_token": challenge, "code": future_code})
    assert r.status_code == 200, r.text
    db = SessionLocal()
    try:
        user = db.execute(select(User).where(User.email == "future-totp@example.com")).scalar_one()
        assert int(user.totp_last_used_step) == step + 1 and user.totp_enabled_at is not None
    finally:
        db.close()


def test_admin_login_without_totp_when_disabled(client: TestClient, monkeypatch):
    monkeypatch.setattr(settings, "admin_totp_enabled", False)
    register_owner(client, "nototp@example.com", name="No Totp Owner", restaurant_name="No Totp Cafe")

    # galat password par generic 401 waise hi
    r = client.post("/api/auth/login", json={"email": "nototp@example.com", "password": "WrongPassword123"})
    assert r.status_code == 401 and r.json()["detail"] == "Invalid email or password"

    # sahi email+password -> seedha admin session, koi challenge/secret nahi
    r = client.post("/api/auth/login", json={"email": "nototp@example.com", "password": OWNER_PASSWORD})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "ok"
    assert body["user"]["email"] == "nototp@example.com" and body["user"]["role"] == "owner" and body["user"]["disabled"] is False
    assert body["restaurant"]["name"] == "No Totp Cafe" and body["restaurant"]["slug"] == "no-totp-cafe"
    assert "challenge_token" not in body and "secret" not in body and "otpauth_uri" not in body

    set_cookies = r.headers.get_list("set-cookie")
    session_cookie = next(c for c in set_cookies if c.startswith("admin_session="))
    csrf_cookie = next(c for c in set_cookies if c.startswith("admin_csrf="))
    assert "HttpOnly" in session_cookie and "SameSite=lax" in session_cookie and "Path=/" in session_cookie
    assert "HttpOnly" not in csrf_cookie and "SameSite=lax" in csrf_cookie
    assert client.cookies.get("admin_session") and client.cookies.get("admin_csrf")

    # session turant kaam karta hai; admin mutation bhi CSRF header ke saath chalta hai
    r = client.get("/api/auth/me")
    assert r.status_code == 200 and r.json()["user"]["email"] == "nototp@example.com"
    r = client.post("/api/admin/categories", json={"name": "Direct"}, headers=admin_headers(client))
    assert r.status_code == 201

    # DB me koi LoginChallenge nahi bana, TOTP secret bhi nahi
    db = SessionLocal()
    try:
        assert db.execute(select(func.count()).select_from(LoginChallenge)).scalar_one() == 0
        user = db.execute(select(User).where(User.email == "nototp@example.com")).scalar_one()
        assert user.totp_secret is None and user.totp_enabled_at is None
        assert db.execute(select(func.count()).select_from(AdminSession)).scalar_one() == 1
    finally:
        db.close()

    # TOTP endpoints disabled
    r = client.post("/api/auth/login/totp", json={"challenge_token": "x" * 32, "code": "123456"})
    assert r.status_code == 400 and r.json()["detail"] == "TOTP verification is currently disabled"
    r = client.get("/api/auth/totp-qr", params={"challenge": "x" * 32})
    assert r.status_code == 404 and r.json()["detail"] == "TOTP verification is currently disabled"
    db = SessionLocal()
    try:
        # disabled guard rate limit / DB touch se pehle hai
        assert db.execute(select(func.count()).select_from(RateLimitHit).where(RateLimitHit.bucket.like("totp:%"))).scalar_one() == 0
    finally:
        db.close()

    # logout aur dobara login (ab bhi bina TOTP) chalta hai
    assert client.post("/api/auth/logout", headers=admin_headers(client)).status_code == 200
    assert client.get("/api/auth/me").status_code == 401
    r = client.post("/api/auth/login", json={"email": "nototp@example.com", "password": OWNER_PASSWORD})
    assert r.status_code == 200 and r.json()["status"] == "ok" and client.cookies.get("admin_session")
    assert client.get("/api/auth/me").status_code == 200


def test_production_settings_allow_owner_signup():
    prod = Settings(
        app_env="production",
        otp_hash_pepper="a-strong-production-pepper-value",
        session_cookie_secure=True,
        allow_owner_signup=True,
        otp_enabled=False,
    )
    assert prod.allow_owner_signup is True

    # baaki production guards waise hi fail karte hain
    with pytest.raises(ValueError, match="OTP_HASH_PEPPER"):
        Settings(
            app_env="production",
            otp_hash_pepper="short",
            session_cookie_secure=True,
            allow_owner_signup=True,
            otp_enabled=False,
        )
