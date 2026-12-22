"""Kya karta hai: Saare models ko ek jagah import karta hai taaki metadata/alembic ko sab tables mil jayen."""
from app.models.base import Base, utcnow
from app.models.guest import GuestSession, OtpRequest
from app.models.kitchen import KitchenDevice, KitchenPairingCode
from app.models.menu import MenuCategory, MenuItem, MenuItemComponent, MenuOption, MenuOptionGroup
from app.models.offer import Offer
from app.models.ops import AuditLog, DailySalesRollup, RateLimitHit
from app.models.order import ORDER_STATUSES, PAYMENT_STATUSES, Order, OrderCounter, OrderItem
from app.models.restaurant import Restaurant
from app.models.table import DiningTable
from app.models.user import AdminSession, LoginChallenge, User

__all__ = [
    "Base",
    "utcnow",
    "Restaurant",
    "User",
    "AdminSession",
    "LoginChallenge",
    "DiningTable",
    "MenuCategory",
    "MenuItem",
    "MenuOptionGroup",
    "MenuOption",
    "MenuItemComponent",
    "Offer",
    "OtpRequest",
    "GuestSession",
    "Order",
    "OrderItem",
    "OrderCounter",
    "ORDER_STATUSES",
    "PAYMENT_STATUSES",
    "KitchenPairingCode",
    "KitchenDevice",
    "AuditLog",
    "RateLimitHit",
    "DailySalesRollup",
]
