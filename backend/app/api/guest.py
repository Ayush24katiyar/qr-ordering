"""Kya karta hai: Public guest routes — menu, QR SVG, cart quote, phone OTP (flag se on/off), OTP-off direct session start, guest orders (place/list/detail/cancel).
Kya nahi karna: qr_token/guest session ke alawa restaurant/table/price client se mat lo; dusre guest ka order mat dikhao (404); OTP code response me non-dev env me mat bhejo; OTP_ENABLED=true ho to OTP ke bina session mat do."""
import uuid
from collections import defaultdict
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.api.deps import GuestContext, get_db, get_guest_session
from app.core.config import settings
from app.core.rate_limit import cooldown_remaining, enforce_rate_limit, get_client_ip, record_hit
from app.core.security import (
    constant_time_equals,
    hash_otp,
    mask_phone,
    new_token,
    normalize_indian_phone,
    set_session_cookies,
    sha256_hex,
)
from app.models.base import utcnow
from app.models.guest import GuestSession, OtpRequest
from app.models.menu import MenuCategory, MenuItem, MenuItemComponent, MenuOption, MenuOptionGroup
from app.models.order import Order
from app.models.restaurant import Restaurant
from app.models.table import DiningTable
from app.schemas.guest import (
    CartQuoteOut,
    CartQuoteRequest,
    GuestMenuOut,
    GuestOrderDetailOut,
    GuestOrderListOut,
    GuestResolveTableOut,
    OtpRequestIn,
    OtpRequestOut,
    OtpVerifyIn,
    OtpVerifyOut,
    PlaceOrderRequest,
    SessionStartIn,
    SessionStartOut,
)
from app.services.audit import write_audit
from app.services.orders import create_order, guest_order_detail, refresh_rollup_for_order
from app.services.otp_provider import OtpProviderError, generate_otp_code, send_otp
from app.services.pricing import LineInput, PricingError, quote_cart
from app.services.qr import guest_qr_svg

router = APIRouter(prefix="/api/guest", tags=["guest"])
public_router = APIRouter(prefix="/api/public", tags=["public"])

INVALID_OTP_DETAIL = "Invalid or expired code"
OTP_DISABLED_DETAIL = "OTP verification is currently disabled"
OTP_REQUIRED_DETAIL = "OTP verification is required"


def _active_table(db: Session, qr_token: str) -> tuple[DiningTable, Restaurant]:
    table = db.execute(
        select(DiningTable).where(DiningTable.qr_token == qr_token, DiningTable.active.is_(True))
    ).scalar_one_or_none()
    if table is None:
        raise HTTPException(status_code=404, detail="Table not found")
    restaurant = db.get(Restaurant, table.restaurant_id)
    if restaurant is None:
        raise HTTPException(status_code=404, detail="Table not found")
    return table, restaurant


def _issue_guest_session(
    db: Session,
    restaurant: Restaurant,
    table: DiningTable,
    phone: str,
    name: str,
    *,
    marketing_opt_in: bool = False,
    now,
) -> tuple[GuestSession, str, str]:
    """Same phone+table ke active sessions revoke karke naya token/csrf wala session banata hai.
    OTP verify aur OTP-off session/start dono yahi helper use karte hain taaki rules same rahen;
    marketing consent request/OTP se naye session par copy hota hai (rotation par naya value jeetta hai)."""
    db.execute(
        update(GuestSession)
        .where(
            GuestSession.table_id == table.id,
            GuestSession.phone == phone,
            GuestSession.revoked_at.is_(None),
        )
        .values(revoked_at=now)
    )
    session_token = new_token(32)
    csrf_token = new_token(24)
    session = GuestSession(
        restaurant_id=restaurant.id,
        table_id=table.id,
        phone=phone,
        name=name,
        marketing_opt_in=bool(marketing_opt_in),
        token_hash=sha256_hex(session_token),
        csrf_hash=sha256_hex(csrf_token),
        last_seen_at=now,
        expires_at=now + timedelta(hours=settings.guest_idle_hours),
    )
    db.add(session)
    return session, session_token, csrf_token


def _guest_payload(session: GuestSession, table: DiningTable) -> dict:
    return {
        "name": session.name,
        "phone_masked": mask_phone(session.phone),
        "table_id": table.id,
        "table_name": table.name,
        "expires_at": session.expires_at,
    }


def _line_inputs(items) -> list[LineInput]:
    return [
        LineInput(
            menu_item_id=i.menu_item_id,
            quantity=i.quantity,
            option_ids=list(i.option_ids),
            notes=i.notes,
        )
        for i in items
    ]


# ---------- menu ----------

@router.get("/resolve-table", response_model=GuestResolveTableOut)
def resolve_table(
    request: Request,
    table: str = Query(min_length=1, max_length=60),
    restaurant: str | None = Query(default=None, min_length=1, max_length=80),
    db: Session = Depends(get_db),
):
    if not settings.guest_table_entry_enabled:
        raise HTTPException(status_code=404, detail="Table number entry is disabled")
    ip = get_client_ip(request)
    enforce_rate_limit(db, f"resolve_table:ip:{ip}", settings.guest_resolve_ip_limit, 3600)
    table_name = table.strip()
    if not table_name:
        raise HTTPException(status_code=422, detail="Table number is required")
    slug = restaurant.strip() if restaurant is not None else None
    if slug is not None and not slug:
        raise HTTPException(status_code=422, detail="Restaurant is required")

    query = (
        select(DiningTable, Restaurant)
        .join(Restaurant, DiningTable.restaurant_id == Restaurant.id)
        .where(
            DiningTable.active.is_(True),
            func.lower(DiningTable.name) == table_name.lower(),
        )
    )
    if slug is not None:
        query = query.where(func.lower(Restaurant.slug) == slug.lower())
    matches = list(db.execute(query).all())
    if not matches:
        raise HTTPException(status_code=404, detail="Table not found")
    if len(matches) > 1:
        if len({r.id for _t, r in matches}) > 1:
            raise HTTPException(
                status_code=409,
                detail="Multiple restaurants have a table with this name. Open that restaurant's own link.",
            )
        raise HTTPException(
            status_code=409,
            detail="Multiple tables have this name. Ask staff for help.",
        )
    table_row, restaurant_row = matches[0]
    return {
        "qr_token": table_row.qr_token,
        "guest_path": f"/t/{table_row.qr_token}",
        "table": {"id": table_row.id, "name": table_row.name, "area": table_row.area},
        "restaurant": {"name": restaurant_row.name, "slug": restaurant_row.slug},
    }


@router.get("/menu/{qr_token}", response_model=GuestMenuOut)
def guest_menu(qr_token: str, db: Session = Depends(get_db)):
    table, restaurant = _active_table(db, qr_token)
    default_rate = int(restaurant.default_tax_rate_bp)

    categories = list(
        db.execute(
            select(MenuCategory)
            .where(MenuCategory.restaurant_id == restaurant.id)
            .order_by(MenuCategory.sort_order, MenuCategory.name)
        ).scalars()
    )
    items = list(
        db.execute(
            select(MenuItem)
            .where(MenuItem.restaurant_id == restaurant.id, MenuItem.is_archived.is_(False))
            .order_by(MenuItem.sort_order, MenuItem.name)
        ).scalars()
    )
    item_ids = [i.id for i in items]
    groups = (
        list(
            db.execute(
                select(MenuOptionGroup)
                .where(MenuOptionGroup.item_id.in_(item_ids))
                .order_by(MenuOptionGroup.sort_order, MenuOptionGroup.id)
            ).scalars()
        )
        if item_ids
        else []
    )
    group_ids = [g.id for g in groups]
    options = (
        list(
            db.execute(
                select(MenuOption)
                .where(MenuOption.group_id.in_(group_ids))
                .order_by(MenuOption.sort_order, MenuOption.id)
            ).scalars()
        )
        if group_ids
        else []
    )
    components = (
        list(
            db.execute(
                select(MenuItemComponent)
                .where(MenuItemComponent.item_id.in_(item_ids))
                .order_by(MenuItemComponent.sort_order, MenuItemComponent.id)
            ).scalars()
        )
        if item_ids
        else []
    )

    options_by_group: dict[uuid.UUID, list[MenuOption]] = defaultdict(list)
    for option in options:
        options_by_group[option.group_id].append(option)
    groups_by_item: dict[uuid.UUID, list[MenuOptionGroup]] = defaultdict(list)
    for group in groups:
        groups_by_item[group.item_id].append(group)
    comps_by_item: dict[uuid.UUID, list[MenuItemComponent]] = defaultdict(list)
    for comp in components:
        comps_by_item[comp.item_id].append(comp)

    items_by_category: dict[uuid.UUID, list[dict]] = defaultdict(list)
    for item in items:
        items_by_category[item.category_id].append(
            {
                "id": item.id,
                "name": item.name,
                "description": item.description or "",
                "price_paise": int(item.price_paise),
                "tax_rate_bp": item.tax_rate_bp,
                "effective_tax_rate_bp": int(item.tax_rate_bp) if item.tax_rate_bp is not None else default_rate,
                "is_veg": bool(item.is_veg),
                "is_combo": bool(item.is_combo),
                "is_available": bool(item.is_available),
                "image_url": item.image_url,
                "option_groups": [
                    {
                        "id": g.id,
                        "name": g.name,
                        "required": bool(g.required),
                        "min_select": int(g.min_select),
                        "max_select": int(g.max_select),
                        "options": [
                            {
                                "id": o.id,
                                "name": o.name,
                                "price_delta_paise": int(o.price_delta_paise),
                                "is_available": bool(o.is_available),
                            }
                            for o in options_by_group.get(g.id, [])
                        ],
                    }
                    for g in groups_by_item.get(item.id, [])
                ],
                "components": [
                    {"name": c.name, "quantity": int(c.quantity)} for c in comps_by_item.get(item.id, [])
                ],
            }
        )

    # Sirf wahi categories bhejo jinme koi non-archived item hai (khaali categories UI me shor machati hain).
    out_categories = [
        {
            "id": c.id,
            "name": c.name,
            "sort_order": int(c.sort_order),
            "items": items_by_category.get(c.id, []),
        }
        for c in categories
        if items_by_category.get(c.id)
    ]
    return {
        "restaurant": {
            "name": restaurant.name,
            "prices_tax_inclusive": bool(restaurant.prices_tax_inclusive),
            "default_tax_rate_bp": default_rate,
            "phone": restaurant.phone,
            "address": restaurant.address,
        },
        "table": {"id": table.id, "name": table.name, "area": table.area},
        "categories": out_categories,
        "otp_required": bool(settings.otp_enabled),
    }


@public_router.get("/qr/{qr_token}.svg")
def public_qr(qr_token: str, db: Session = Depends(get_db)):
    table = db.execute(
        select(DiningTable).where(DiningTable.qr_token == qr_token, DiningTable.active.is_(True))
    ).scalar_one_or_none()
    if table is None:
        raise HTTPException(status_code=404, detail="Table not found")
    svg = guest_qr_svg(qr_token)
    return Response(content=svg, media_type="image/svg+xml", headers={"Cache-Control": "no-store"})


# ---------- cart quote ----------

@router.post("/cart/quote", response_model=CartQuoteOut)
def cart_quote(payload: CartQuoteRequest, db: Session = Depends(get_db)):
    _table, restaurant = _active_table(db, payload.qr_token)
    try:
        quote = quote_cart(db, restaurant, _line_inputs(payload.items), payload.offer_code)
    except PricingError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    return {
        "items": [
            {
                "menu_item_id": line.menu_item_id,
                "name": line.name,
                "quantity": line.quantity,
                "unit_price_paise": line.unit_price_paise,
                "line_gross_paise": line.line_gross_paise,
                "line_discount_paise": line.line_discount_paise,
                "line_taxable_paise": line.line_taxable_paise,
                "line_tax_paise": line.line_tax_paise,
                "line_total_paise": line.line_total_paise,
                "options": line.options,
                "notes": line.notes,
            }
            for line in quote.lines
        ],
        "subtotal_paise": quote.subtotal_paise,
        "discount_paise": quote.discount_paise,
        "taxable_paise": quote.taxable_paise,
        "tax_paise": quote.tax_paise,
        "cgst_paise": quote.cgst_paise,
        "sgst_paise": quote.sgst_paise,
        "round_off_paise": quote.round_off_paise,
        "total_paise": quote.total_paise,
        "applied_offer": (
            {
                "id": quote.applied_offer.id,
                "name": quote.applied_offer.name,
                "code": quote.applied_offer.code,
            }
            if quote.applied_offer is not None
            else None
        ),
        "prices_tax_inclusive": quote.prices_tax_inclusive,
    }


# ---------- OTP ----------

@router.post("/otp/request", response_model=OtpRequestOut, response_model_exclude_none=True)
def otp_request(payload: OtpRequestIn, request: Request, db: Session = Depends(get_db)):
    # Flag off = OTP flow poora band: na rate limit hit, na OTP row, na SMS/dev provider call, na dev_code.
    if not settings.otp_enabled:
        raise HTTPException(status_code=400, detail=OTP_DISABLED_DETAIL)
    table, restaurant = _active_table(db, payload.qr_token)
    phone = normalize_indian_phone(payload.phone)
    if phone is None:
        raise HTTPException(status_code=400, detail="Enter a valid 10-digit Indian mobile number")

    ip = get_client_ip(request)
    cooldown_bucket = f"otp:cooldown:{table.id}:{phone}"
    remaining = cooldown_remaining(db, cooldown_bucket, settings.otp_resend_seconds)
    if remaining > 0:
        raise HTTPException(
            status_code=429,
            detail=f"Please wait {remaining} seconds before requesting a new code.",
        )
    enforce_rate_limit(db, f"otp:phone:{phone}", 5, 3600)
    enforce_rate_limit(db, f"otp:ip:{ip}", 20, 3600)

    code = generate_otp_code()
    try:
        provider_name, dev_code = send_otp(phone, code)
    except OtpProviderError:
        # Provider error ka detail (jisme code ho sakta hai) client ko mat bhejo.
        raise HTTPException(status_code=502, detail="Could not send OTP right now. Please try again.")

    now = utcnow()
    # Naya code bhejne se pehle purane unconsumed OTP invalid (sirf latest OTP valid rehta hai).
    db.execute(
        update(OtpRequest)
        .where(
            OtpRequest.table_id == table.id,
            OtpRequest.phone == phone,
            OtpRequest.consumed_at.is_(None),
        )
        .values(consumed_at=now)
    )
    db.add(
        OtpRequest(
            restaurant_id=restaurant.id,
            table_id=table.id,
            phone=phone,
            name=payload.name,
            marketing_opt_in=bool(payload.marketing_opt_in),
            code_hash=hash_otp(phone, code),
            expires_at=now + timedelta(minutes=settings.otp_expiry_minutes),
            provider=provider_name,
        )
    )
    db.commit()
    record_hit(db, cooldown_bucket)

    result: dict = {"sent": True, "resend_after_seconds": settings.otp_resend_seconds}
    if settings.is_dev and provider_name == "dev" and dev_code:
        result["dev_code"] = dev_code
    return result


@router.post("/otp/verify", response_model=OtpVerifyOut)
def otp_verify(
    payload: OtpVerifyIn,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    if not settings.otp_enabled:
        raise HTTPException(status_code=400, detail=OTP_DISABLED_DETAIL)
    table, restaurant = _active_table(db, payload.qr_token)
    phone = normalize_indian_phone(payload.phone)
    if phone is None:
        raise HTTPException(status_code=400, detail="Enter a valid 10-digit Indian mobile number")

    ip = get_client_ip(request)
    enforce_rate_limit(db, f"otp_verify:phone:{phone}", 10, 900)
    enforce_rate_limit(db, f"otp_verify:ip:{ip}", 30, 900)

    now = utcnow()
    otp = db.execute(
        select(OtpRequest)
        .where(
            OtpRequest.table_id == table.id,
            OtpRequest.phone == phone,
            OtpRequest.consumed_at.is_(None),
        )
        .order_by(OtpRequest.created_at.desc(), OtpRequest.id.desc())
        .limit(1)
    ).scalar_one_or_none()
    if otp is None or otp.expires_at <= now or otp.attempts >= settings.otp_max_attempts:
        raise HTTPException(status_code=400, detail=INVALID_OTP_DETAIL)

    candidate = payload.code.strip().replace(" ", "")
    if not constant_time_equals(hash_otp(phone, candidate), otp.code_hash):
        otp.attempts += 1
        db.commit()
        raise HTTPException(status_code=400, detail=INVALID_OTP_DETAIL)

    otp.consumed_at = now
    # Session fixation se bachne ke liye is phone+table ke purane sessions revoke karke naya token dete hain.
    session, session_token, csrf_token = _issue_guest_session(
        db, restaurant, table, phone, otp.name, marketing_opt_in=bool(otp.marketing_opt_in), now=now
    )
    db.commit()
    set_session_cookies(response, "guest", session_token, csrf_token, max_age=None)
    return {"guest": _guest_payload(session, table)}


@router.post("/session/start", response_model=SessionStartOut)
def start_guest_session(
    payload: SessionStartIn,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    """OTP-off pilot: name+phone par seedha table session (koi OTP/SMS nahi). OTP_ENABLED=true ho to 400."""
    if settings.otp_enabled:
        raise HTTPException(status_code=400, detail=OTP_REQUIRED_DETAIL)
    table, restaurant = _active_table(db, payload.qr_token)
    phone = normalize_indian_phone(payload.phone)
    if phone is None:
        raise HTTPException(status_code=400, detail="Enter a valid 10-digit Indian mobile number")

    ip = get_client_ip(request)
    enforce_rate_limit(db, f"guest_start:phone:{table.id}:{phone}", settings.guest_start_phone_limit, 3600)
    enforce_rate_limit(db, f"guest_start:table:{table.id}", settings.guest_start_table_limit, 3600)
    enforce_rate_limit(db, f"guest_start:ip:{ip}", settings.guest_start_ip_limit, 3600)

    now = utcnow()
    session, session_token, csrf_token = _issue_guest_session(
        db,
        restaurant,
        table,
        phone,
        payload.name,
        marketing_opt_in=bool(payload.marketing_opt_in),
        now=now,
    )
    db.commit()
    set_session_cookies(response, "guest", session_token, csrf_token, max_age=None)
    return {"guest": _guest_payload(session, table), "otp_required": False}


# ---------- guest orders ----------

def _guest_order_or_404(db: Session, ctx: GuestContext, order_id: uuid.UUID) -> Order:
    order = db.get(Order, order_id)
    # Tenant + session dono match karein; dusre guest/restaurant ka order 404 (403 nahi, existence leak na ho).
    if (
        order is None
        or order.restaurant_id != ctx.restaurant.id
        or order.guest_session_id != ctx.session.id
    ):
        raise HTTPException(status_code=404, detail="Order not found")
    return order


@router.get("/orders", response_model=GuestOrderListOut)
def list_guest_orders(
    ctx: GuestContext = Depends(get_guest_session),
    db: Session = Depends(get_db),
):
    orders = list(
        db.execute(
            select(Order)
            .where(
                Order.restaurant_id == ctx.restaurant.id,
                Order.guest_session_id == ctx.session.id,
                Order.status.not_in(("closed", "cancelled")),
            )
            .order_by(Order.placed_at.desc(), Order.id.desc())
        ).scalars()
    )
    return {"orders": [guest_order_detail(db, o) for o in orders]}


@router.get("/orders/{order_id}", response_model=GuestOrderDetailOut)
def get_guest_order(
    order_id: uuid.UUID,
    ctx: GuestContext = Depends(get_guest_session),
    db: Session = Depends(get_db),
):
    order = _guest_order_or_404(db, ctx, order_id)
    return guest_order_detail(db, order)


@router.post("/orders", response_model=GuestOrderDetailOut, status_code=201)
def place_order(
    payload: PlaceOrderRequest,
    response: Response,
    ctx: GuestContext = Depends(get_guest_session),
    db: Session = Depends(get_db),
):
    try:
        order, created = create_order(
            db,
            ctx.restaurant,
            ctx.table,
            ctx.session,
            _line_inputs(payload.items),
            payload.offer_code,
            payload.idempotency_key,
        )
    except PricingError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    if not created and order.guest_session_id != ctx.session.id:
        # Idempotency key restaurant-scoped hai; dusre guest ka order is key par wapas mat do.
        raise HTTPException(status_code=409, detail="Idempotency key already used")
    response.status_code = 201 if created else 200
    return guest_order_detail(db, order)


@router.post("/orders/{order_id}/cancel", response_model=GuestOrderDetailOut)
def cancel_guest_order(
    order_id: uuid.UUID,
    ctx: GuestContext = Depends(get_guest_session),
    db: Session = Depends(get_db),
):
    order = _guest_order_or_404(db, ctx, order_id)
    # Guest sirf tab cancel kar sakta hai jab staff ne order accept nahi kiya.
    if order.status != "placed":
        raise HTTPException(status_code=409, detail="Order can no longer be cancelled")

    order.status = "cancelled"
    order.cancelled_at = utcnow()
    order.cancel_reason = "guest"
    write_audit(
        db,
        restaurant_id=ctx.restaurant.id,
        actor_type="guest",
        actor_id=ctx.session.id,
        action="order.cancel",
        entity_type="order",
        entity_id=order.id,
        details={"reason": "guest"},
    )
    refresh_rollup_for_order(db, order, ctx.restaurant.timezone)
    db.commit()
    return guest_order_detail(db, order)
