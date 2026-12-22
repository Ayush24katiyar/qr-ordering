"""Kya karta hai: Saare admin routers ko ek parent router me jodta hai (/api/admin prefix).
Kya nahi karna: yahan auth bypass karne wala koi route mat jodo; har module apne routes par role dependency lagata hai."""
from fastapi import APIRouter

from app.api.admin import kitchen_devices, menu, offers, orders, reports, settings, staff, tables

admin_router = APIRouter(prefix="/api/admin")
admin_router.include_router(settings.router)
admin_router.include_router(menu.router)
admin_router.include_router(tables.router)
admin_router.include_router(offers.router)
admin_router.include_router(orders.router)
admin_router.include_router(staff.router)
admin_router.include_router(kitchen_devices.router)
admin_router.include_router(reports.router)
