"""Kya karta hai: DB-backed fixed-window rate limiting aur cooldown checks (login, OTP, pair, register); client IP aur lambi bucket keys ko safe banata hai.
Kya nahi karna: X-Forwarded-For ko blindly trust mat karo (sirf TRUST_PROXY_HEADERS=true par rightmost entry); bucket key ko column limit (200) se bada mat bhejo."""
import ipaddress
import math
from datetime import timedelta

from fastapi import HTTPException, Request
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import sha256_hex
from app.models.base import utcnow
from app.models.ops import RateLimitHit

RATE_LIMIT_DETAIL = "Too many requests. Please try again later."
# DB column varchar(200) hai; is se lambi keys ko deterministic hash me badal dete hain.
MAX_BUCKET_KEY_LEN = 180
MAX_IP_LEN = 64


def _normalize_bucket(bucket: str) -> str:
    if len(bucket) <= MAX_BUCKET_KEY_LEN:
        return bucket
    return f"h:{sha256_hex(bucket)}"


def get_client_ip(request: Request) -> str:
    """Default socket IP. TRUST_PROXY_HEADERS=true par hi rightmost X-Forwarded-For entry (jo hamare proxy ne append ki) lo."""
    socket_ip = (request.client.host if request.client and request.client.host else "")[:MAX_IP_LEN] or "unknown"
    if not settings.trust_proxy_headers:
        return socket_ip

    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        # Chain me rightmost entry hamare apne proxy ne add ki hoti hai; left side client-controlled ho sakta hai.
        candidate = forwarded.split(",")[-1].strip()
        if candidate:
            try:
                return str(ipaddress.ip_address(candidate))[:MAX_IP_LEN]
            except ValueError:
                pass  # garbage/oversized XFF -> socket IP par fallback, kabhi 500 nahi
    return socket_ip


def _prune(db: Session, bucket: str, cutoff) -> None:
    # Har bucket apni purani hits lazily saaf karta hai; alag cleanup job ki zaroorat nahi.
    db.execute(delete(RateLimitHit).where(RateLimitHit.bucket == bucket, RateLimitHit.hit_at < cutoff))


def enforce_rate_limit(
    db: Session,
    bucket: str,
    limit: int,
    window_seconds: int,
    detail: str = RATE_LIMIT_DETAIL,
) -> None:
    """Window me limit se zyada hits ho gaye to 429. Warna ek hit record karke commit kar deta hai."""
    bucket = _normalize_bucket(bucket)
    now = utcnow()
    cutoff = now - timedelta(seconds=window_seconds)
    _prune(db, bucket, cutoff)
    count = db.execute(
        select(func.count()).select_from(RateLimitHit).where(RateLimitHit.bucket == bucket, RateLimitHit.hit_at > cutoff)
    ).scalar_one()
    if count >= limit:
        db.commit()  # pruning persist ho jaye
        raise HTTPException(status_code=429, detail=detail)
    db.add(RateLimitHit(bucket=bucket, hit_at=now))
    db.commit()


def cooldown_remaining(db: Session, bucket: str, window_seconds: int) -> int:
    """Cooldown bucket ki last hit se kitne seconds baaki hain (0 = allowed)."""
    bucket = _normalize_bucket(bucket)
    last_hit = db.execute(select(func.max(RateLimitHit.hit_at)).where(RateLimitHit.bucket == bucket)).scalar_one_or_none()
    if last_hit is None:
        return 0
    elapsed = (utcnow() - last_hit).total_seconds()
    return max(0, math.ceil(window_seconds - elapsed))


def record_hit(db: Session, bucket: str) -> None:
    db.add(RateLimitHit(bucket=_normalize_bucket(bucket), hit_at=utcnow()))
    db.commit()
