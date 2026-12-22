"""Kya karta hai: FastAPI app — CORS + CSRF middleware, saare routers, /api/health (DB SELECT 1) aur PricingError -> 400 handler.
Kya nahi karna: CORS me wildcard origins mat lagao; CSRF middleware ko hatana mat; health check me DB touch skip mat karo."""
from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.api import auth, guest, kitchen
from app.api.admin import admin_router
from app.api.deps import get_db
from app.core.config import settings
from app.core.middleware import CsrfMiddleware
from app.services.pricing import PricingError

app = FastAPI(title="QR Table Ordering API", version="0.1.0")

# Starlette me baad me add kiya gaya middleware outermost hota hai, isliye CORS sabse last me add karte hain
# taaki CSRF 403 responses par bhi CORS headers milen.
app.add_middleware(CsrfMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.frontend_origins_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)


@app.exception_handler(PricingError)
async def pricing_error_handler(request: Request, exc: PricingError):
    return JSONResponse(status_code=400, content={"detail": str(exc)})


@app.get("/api/health")
def health(db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
    except SQLAlchemyError:
        return JSONResponse(status_code=503, content={"detail": "Database unavailable"})
    return {"status": "ok"}


app.include_router(auth.router)
app.include_router(guest.router)
app.include_router(guest.public_router)
app.include_router(kitchen.router)
app.include_router(admin_router)
