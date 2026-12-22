"""Kya karta hai: Password hashing (Argon2id), opaque tokens, cookie set/clear, TOTP, phone normalize/mask aur OTP HMAC helpers.
Kya nahi karna: tokens/OTP/phone ko log mat karo; CSRF token ko HttpOnly cookie me mat bhejo; khud ka crypto invent mat karo."""
import hashlib
import hmac
import re
import secrets
import time
from datetime import datetime, timedelta

import pyotp
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from fastapi import Response
from pyotp.exceptions import OTPVerificationError

from app.core.config import settings
from app.models.base import utcnow

_hasher = PasswordHasher()  # Argon2id default params

COOKIE_NAMES = {
    "admin": ("admin_session", "admin_csrf"),
    "guest": ("guest_session", "guest_csrf"),
    "kitchen": ("kitchen_session", "kitchen_csrf"),
}

TOTP_ISSUER = "QR Ordering"


# ---------- passwords ----------

def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    if not password_hash:
        return False
    try:
        return _hasher.verify(password_hash, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def needs_rehash(password_hash: str) -> bool:
    try:
        return _hasher.check_needs_rehash(password_hash)
    except InvalidHashError:
        return False


# ---------- tokens / hashes ----------

def new_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def sha256_hex(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def constant_time_equals(a: str | None, b: str | None) -> bool:
    if a is None or b is None:
        return False
    return hmac.compare_digest(a, b)


def hash_otp(phone: str, code: str) -> str:
    # Keyed hash: bina OTP_HASH_PEPPER ke DB dump se OTP recover nahi ho sakta.
    msg = f"{phone}:{code}".encode("utf-8")
    return hmac.new(settings.otp_hash_pepper.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def hash_kitchen_pairing_code(code: str) -> str:
    # Domain-separated HMAC: 8-digit code ka offline hash crack bina server pepper ke possible nahi.
    msg = f"kitchen_pair:{code}".encode("utf-8")
    return hmac.new(settings.otp_hash_pepper.encode("utf-8"), msg, hashlib.sha256).hexdigest()


# ---------- cookies ----------

def _set_cookie(response: Response, key: str, value: str, *, httponly: bool, max_age: int | None) -> None:
    response.set_cookie(
        key=key,
        value=value,
        httponly=httponly,
        samesite="lax",
        secure=settings.session_cookie_secure,
        path="/",
        max_age=max_age,
    )


def set_session_cookies(response: Response, kind: str, token: str, csrf_token: str, *, max_age: int | None) -> None:
    """kind: admin|guest|kitchen. Session cookie HttpOnly, CSRF cookie JS-readable."""
    session_name, csrf_name = COOKIE_NAMES[kind]
    _set_cookie(response, session_name, token, httponly=True, max_age=max_age)
    _set_cookie(response, csrf_name, csrf_token, httponly=False, max_age=max_age)


def clear_session_cookies(response: Response, kind: str) -> None:
    session_name, csrf_name = COOKIE_NAMES[kind]
    response.delete_cookie(session_name, path="/", samesite="lax", secure=settings.session_cookie_secure, httponly=True)
    response.delete_cookie(csrf_name, path="/", samesite="lax", secure=settings.session_cookie_secure, httponly=False)


# ---------- TOTP ----------

def generate_totp_secret() -> str:
    return pyotp.random_base32()


def totp_otpauth_uri(secret: str, email: str) -> str:
    return pyotp.TOTP(secret).provisioning_uri(name=email, issuer_name=TOTP_ISSUER)


def current_totp_step(for_time: float | None = None) -> int:
    """Abhi ka TOTP timecode (30s step). Future step se compare karke early-window lockout roka jata hai."""
    return int(time.time() if for_time is None else for_time) // 30


def verify_totp_step(secret: str, code: str) -> int | None:
    """Sahi code ka matched TOTP timecode (step) return karta hai, warna None.
    Step store karke same/purane step ka code dobara accept hone se roka jata hai (replay protection)."""
    code = (code or "").strip().replace(" ", "")
    if not re.fullmatch(r"\d{6}", code):
        return None
    try:
        return int(pyotp.TOTP(secret).verify_and_get_timecode(code, valid_window=1))
    except (OTPVerificationError, ValueError):
        return None


# ---------- Indian phone helpers ----------

def normalize_indian_phone(raw: str | None) -> str | None:
    """'98765 43210', '+91 98765-43210', '919876543210' -> '+919876543210'. Invalid -> None."""
    if not raw:
        return None
    digits = re.sub(r"\D", "", raw)
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if len(digits) == 10 and digits[0] in "6789":
        return f"+91{digits}"
    return None


def phone_last10(phone: str) -> str:
    return re.sub(r"\D", "", phone)[-10:]


def mask_phone(phone: str | None) -> str:
    """+919876543210 -> +91******3210 (sirf last 4 dikhte hain)."""
    if not phone:
        return ""
    last4 = phone[-4:]
    return f"+91******{last4}"


# ---------- expiry helpers ----------

def now_plus(*, minutes: int = 0, hours: int = 0, seconds: int = 0) -> datetime:
    return utcnow() + timedelta(minutes=minutes, hours=hours, seconds=seconds)
