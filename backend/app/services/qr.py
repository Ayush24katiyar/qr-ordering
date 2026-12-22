"""Kya karta hai: Table ke guest URL ka SVG QR code (segno) banata hai.
Kya nahi karna: QR me qr_token ke alawa koi secret/restaurant id mat daalo; inactive table ka QR mat banao."""
import io

import segno

from app.core.config import settings


def guest_url(qr_token: str) -> str:
    return f"{settings.public_app_url.rstrip('/')}/t/{qr_token}"


def make_qr_svg(data: str) -> bytes:
    qr = segno.make(data, error="m")
    out = io.BytesIO()
    qr.save(out, kind="svg", scale=6, border=2, xmldecl=True)
    return out.getvalue()


def guest_qr_svg(qr_token: str) -> bytes:
    return make_qr_svg(guest_url(qr_token))
