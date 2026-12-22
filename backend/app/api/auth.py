"""Kya karta hai: Owner signup, email+password login (ADMIN_TOTP_ENABLED=false par seedha session), TOTP setup/verify (flag true par), logout, me aur change-password routes.
Kya nahi karna: login par ye mat batao ki email exist karta hai ya nahi; TOTP secret/OTP log mat karo; TOTP enabled ho to TOTP verify ke bina session cookie mat do."""
import re
import secrets

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import StaffContext, get_db, get_staff
from app.core.config import settings
from app.core.rate_limit import enforce_rate_limit, get_client_ip
from app.core.security import (
    clear_session_cookies,
    current_totp_step,
    generate_totp_secret,
    hash_password,
    needs_rehash,
    new_token,
    now_plus,
    set_session_cookies,
    sha256_hex,
    totp_otpauth_uri,
    verify_password,
    verify_totp_step,
)
from app.models.base import utcnow
from app.models.menu import MenuCategory
from app.models.restaurant import Restaurant
from app.models.user import AdminSession, LoginChallenge, User
from app.schemas.auth import (
    ChangePasswordRequest,
    LoginRequest,
    MeResponse,
    RegisterOwnerRequest,
    RestaurantOut,
    StaffUserOut,
    TotpLoginRequest,
)
from app.services.accounts import consume_open_login_challenges, revoke_user_sessions
from app.services.audit import write_audit
from app.services.qr import make_qr_svg

router = APIRouter(prefix="/api/auth", tags=["auth"])

GENERIC_LOGIN_ERROR = "Invalid email or password"
MAX_TOTP_ATTEMPTS = 5

_dummy_hash: str | None = None


def _burn_password_check(password: str) -> None:
    # Unknown email par bhi Argon2 verify chalao taaki response time se email enumeration na ho.
    global _dummy_hash
    if _dummy_hash is None:
        _dummy_hash = hash_password("timing-equalizer-not-a-real-password")
    verify_password(password, _dummy_hash)


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return slug[:60] or "restaurant"


def _unique_slug(db: Session, name: str) -> str:
    base = _slugify(name)
    for _ in range(8):
        candidate = base if _ == 0 else f"{base[:55]}-{secrets.token_hex(3)}"
        if db.execute(select(Restaurant.id).where(Restaurant.slug == candidate)).first() is None:
            return candidate
    raise HTTPException(status_code=500, detail="Could not create a unique restaurant slug")


def _find_challenge(db: Session, token: str) -> LoginChallenge | None:
    row = db.execute(
        select(LoginChallenge).where(LoginChallenge.token_hash == sha256_hex(token))
    ).scalar_one_or_none()
    if (
        row is None
        or row.consumed_at is not None
        or row.expires_at <= utcnow()
        or row.attempts >= MAX_TOTP_ATTEMPTS
    ):
        return None
    return row


@router.post("/register-owner", status_code=201)
def register_owner(payload: RegisterOwnerRequest, request: Request, db: Session = Depends(get_db)):
    if not settings.allow_owner_signup:
        raise HTTPException(status_code=403, detail="Owner signup is disabled")
    enforce_rate_limit(db, f"register:ip:{get_client_ip(request)}", 5, 3600)

    email = str(payload.email).strip().lower()
    if db.execute(select(User.id).where(User.email == email)).first() is not None:
        raise HTTPException(status_code=409, detail="Email already registered")

    slug = _unique_slug(db, payload.restaurant_name)
    restaurant = Restaurant(
        name=payload.restaurant_name,
        slug=slug,
        phone=payload.phone,
        address=payload.address,
    )
    db.add(restaurant)
    db.flush()
    owner = User(
        restaurant_id=restaurant.id,
        name=payload.name,
        email=email,
        password_hash=hash_password(payload.password),
        role="owner",
    )
    db.add(owner)
    db.flush()
    db.add(MenuCategory(restaurant_id=restaurant.id, name="Menu", sort_order=0))
    write_audit(
        db,
        restaurant_id=restaurant.id,
        actor_type="staff",
        actor_id=owner.id,
        action="auth.register_owner",
        entity_type="restaurant",
        entity_id=restaurant.id,
        details={"slug": slug},
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Email already registered")
    return {"status": "created"}


@router.post("/login")
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    ip = get_client_ip(request)
    email = str(payload.email).strip().lower()
    enforce_rate_limit(db, f"login:ip:{ip}", settings.login_ip_limit, 900)
    enforce_rate_limit(db, f"login:email:{email}", 10, 900)

    user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
    if user is None:
        _burn_password_check(payload.password)
        raise HTTPException(status_code=401, detail=GENERIC_LOGIN_ERROR)
    password_ok = verify_password(payload.password, user.password_hash)
    if not password_ok or user.disabled:
        raise HTTPException(status_code=401, detail=GENERIC_LOGIN_ERROR)
    if needs_rehash(user.password_hash):
        user.password_hash = hash_password(payload.password)

    restaurant = db.get(Restaurant, user.restaurant_id)

    if not settings.admin_totp_enabled:
        # TOTP flag off (pilot): email+password ke baad seedha admin session. Koi TOTP secret ya LoginChallenge nahi banta.
        now = utcnow()
        session_token = new_token(32)
        csrf_token = new_token(24)
        db.add(
            AdminSession(
                user_id=user.id,
                token_hash=sha256_hex(session_token),
                csrf_hash=sha256_hex(csrf_token),
                expires_at=now_plus(hours=settings.admin_absolute_hours),
                last_seen_at=now,
                ip=ip[:64],
                user_agent=(request.headers.get("user-agent") or "")[:300] or None,
            )
        )
        db.commit()
        set_session_cookies(
            response, "admin", session_token, csrf_token, max_age=settings.admin_absolute_hours * 3600
        )
        return {
            "status": "ok",
            "user": StaffUserOut.model_validate(user),
            "restaurant": RestaurantOut.model_validate(restaurant),
        }

    # TOTP secret pehli baar login par banta hai; challenge 5 min me expire hota hai.
    if user.totp_enabled_at is None and not user.totp_secret:
        user.totp_secret = generate_totp_secret()

    challenge_token = new_token(32)
    db.add(
        LoginChallenge(
            user_id=user.id,
            token_hash=sha256_hex(challenge_token),
            expires_at=now_plus(minutes=settings.login_challenge_minutes),
        )
    )
    otpauth_uri = totp_otpauth_uri(user.totp_secret, user.email)
    db.commit()

    if user.totp_enabled_at is None:
        return {
            "status": "totp_setup_required",
            "challenge_token": challenge_token,
            "otpauth_uri": otpauth_uri,
            "secret": user.totp_secret,
        }
    return {"status": "totp_required", "challenge_token": challenge_token}


@router.get("/totp-qr")
def totp_qr(challenge: str = Query(min_length=10, max_length=256), db: Session = Depends(get_db)):
    if not settings.admin_totp_enabled:
        raise HTTPException(status_code=404, detail="TOTP verification is currently disabled")
    challenge_row = _find_challenge(db, challenge)
    if challenge_row is None:
        raise HTTPException(status_code=404, detail="Invalid or expired challenge")
    user = db.get(User, challenge_row.user_id)
    if user is None or user.disabled or not user.totp_secret:
        raise HTTPException(status_code=404, detail="Invalid or expired challenge")
    # QR me secret hota hai: sirf pehli baar setup (totp_enabled_at NULL) ke liye dikhao, enabled user ke liye kabhi nahi.
    if user.totp_enabled_at is not None:
        raise HTTPException(status_code=404, detail="Invalid or expired challenge")
    svg = make_qr_svg(totp_otpauth_uri(user.totp_secret, user.email))
    return Response(content=svg, media_type="image/svg+xml", headers={"Cache-Control": "no-store"})


@router.post("/login/totp")
def login_totp(
    payload: TotpLoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    if not settings.admin_totp_enabled:
        raise HTTPException(status_code=400, detail="TOTP verification is currently disabled")
    ip = get_client_ip(request)
    enforce_rate_limit(db, f"totp:ip:{ip}", settings.totp_ip_limit, 900)

    challenge_row = _find_challenge(db, payload.challenge_token)
    if challenge_row is None:
        raise HTTPException(status_code=400, detail="Invalid or expired challenge. Please log in again.")
    user = db.get(User, challenge_row.user_id)
    if user is None or user.disabled or not user.totp_secret:
        raise HTTPException(status_code=400, detail="Invalid or expired challenge. Please log in again.")

    now = utcnow()
    step = verify_totp_step(user.totp_secret, payload.code)
    if step is None:
        challenge_row.attempts += 1
        db.commit()
        raise HTTPException(status_code=400, detail="Invalid code")

    # valid_window=1 agla step (S+1) bhi match kar leta hai; use pehle accept karne se asli S+1 code baad me lock ho jata.
    # Isliye future step reject karo (aur last_used_step aage mat badhao), sirf current ya purana step accept hota hai.
    if step > current_totp_step():
        raise HTTPException(
            status_code=400, detail="Code is not valid yet. Check your device clock."
        )

    # Replay protection step-based hai (valid_window=1 se code ~90s tak valid reh sakta hai):
    # jo step pehle accept ho chuka hai ya usse purana hai, wo dobara accept nahi hoga.
    if user.totp_last_used_step is not None and step <= int(user.totp_last_used_step):
        raise HTTPException(
            status_code=400, detail="This code was already used. Please wait for the next code."
        )
    user.totp_last_used_step = step
    user.totp_last_used_at = now
    if user.totp_enabled_at is None:
        user.totp_enabled_at = now
    challenge_row.consumed_at = now

    session_token = new_token(32)
    csrf_token = new_token(24)
    db.add(
        AdminSession(
            user_id=user.id,
            token_hash=sha256_hex(session_token),
            csrf_hash=sha256_hex(csrf_token),
            expires_at=now_plus(hours=settings.admin_absolute_hours),
            last_seen_at=now,
            ip=ip[:64],
            user_agent=(request.headers.get("user-agent") or "")[:300] or None,
        )
    )
    restaurant = db.get(Restaurant, user.restaurant_id)
    db.commit()

    set_session_cookies(
        response, "admin", session_token, csrf_token, max_age=settings.admin_absolute_hours * 3600
    )
    return {
        "user": StaffUserOut.model_validate(user),
        "restaurant": RestaurantOut.model_validate(restaurant),
    }


@router.post("/logout")
def logout(
    response: Response,
    ctx: StaffContext = Depends(get_staff),
    db: Session = Depends(get_db),
):
    if ctx.session.revoked_at is None:
        ctx.session.revoked_at = utcnow()
        db.commit()
    clear_session_cookies(response, "admin")
    return {"status": "ok"}


@router.get("/me", response_model=MeResponse)
def me(ctx: StaffContext = Depends(get_staff)):
    return {
        "user": StaffUserOut.model_validate(ctx.user),
        "restaurant": RestaurantOut.model_validate(ctx.restaurant),
    }


@router.post("/change-password")
def change_password(
    payload: ChangePasswordRequest,
    response: Response,
    ctx: StaffContext = Depends(get_staff),
    db: Session = Depends(get_db),
):
    if not verify_password(payload.current_password, ctx.user.password_hash):
        raise HTTPException(status_code=400, detail="Current password is incorrect")
    now = utcnow()
    ctx.user.password_hash = hash_password(payload.new_password)
    # Password badalne par user ke saare sessions revoke (dusre devices bhi logout) aur
    # password-step ke pehle issue hue pending 2FA challenges bhi consume (warna wo reset ke baad bhi chalte).
    revoke_user_sessions(db, ctx.user.id, now)
    consume_open_login_challenges(db, ctx.user.id, now)
    db.commit()
    clear_session_cookies(response, "admin")
    return {"status": "ok"}
