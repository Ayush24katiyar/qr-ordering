"""Kya karta hai: Har unsafe /api request par Origin allowlist check (exempt paths par bhi) aur area-specific double-submit CSRF cookie/header check karta hai (guest/kitchen/admin — apne area ki session cookie ho to hi).
Kya nahi karna: session cookie ko JS-readable mat banao; CSRF check ko sirf frontend par mat chhodo; exempt list me naye route bina soche mat daalo; ek area ki cookie se dusre area ki request block mat karo; Origin check ko exemption ke peeche mat chhupao."""
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

from app.core.config import settings
from app.core.security import COOKIE_NAMES, constant_time_equals

UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}

# In paths par cookie/header CSRF pair check nahi hota (public/exempt), lekin Origin allowlist in par bhi lagti hai.
CSRF_EXEMPT_PATHS = {
    "/api/auth/register-owner",
    "/api/auth/login",
    "/api/auth/login/totp",
    "/api/guest/otp/request",
    "/api/guest/otp/verify",
    "/api/guest/session/start",
    "/api/kitchen/pair",
}


def _csrf_pair_for_path(path: str) -> tuple[str, str] | None:
    """Sirf usi area ka cookie pair check hota hai jis area ki request hai.
    Owner admin me logged ho aur wahi browser guest page use kare, to admin CSRF guest quote/order ko block nahi karta."""
    if path.startswith("/api/guest/"):
        return COOKIE_NAMES["guest"]
    if path.startswith("/api/kitchen/"):
        return COOKIE_NAMES["kitchen"]
    if path.startswith("/api/admin/") or path.startswith("/api/auth/"):
        return COOKIE_NAMES["admin"]
    return None


class CsrfMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        path = request.url.path
        method = request.method.upper()
        if method in UNSAFE_METHODS and path.startswith("/api/"):
            origin = request.headers.get("origin")
            if origin:
                # Origin allowlist sabhi unsafe /api requests par (exempt paths par bhi).
                # Missing Origin = non-browser client (curl/tests), isliye allowed.
                if origin.rstrip("/") not in settings.frontend_origins_list:
                    return JSONResponse({"detail": "Origin not allowed"}, status_code=403)

            if path not in CSRF_EXEMPT_PATHS:
                pair = _csrf_pair_for_path(path)
                if pair is not None:
                    session_name, csrf_name = pair
                    # Sirf tab check jab is area ki session cookie maujood ho (double-submit: header == csrf cookie).
                    if request.cookies.get(session_name):
                        header_token = request.headers.get("x-csrf-token")
                        csrf_cookie = request.cookies.get(csrf_name)
                        if not (
                            header_token
                            and csrf_cookie
                            and constant_time_equals(header_token, csrf_cookie)
                        ):
                            return JSONResponse({"detail": "CSRF check failed"}, status_code=403)

        return await call_next(request)
