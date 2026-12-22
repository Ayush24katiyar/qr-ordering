"""Kya karta hai: Orders (bill snapshot + status timestamps), order items aur per-restaurant per-day order number counter.
Kya nahi karna: total/price client se mat lo; menu edit hone par purane order ka snapshot mat badlo; idempotency key ke bina insert mat karo."""
import uuid
from datetime import date, datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Uuid,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, utcnow, uuid_pk

ORDER_STATUSES = ("placed", "accepted", "preparing", "ready", "served", "closed", "cancelled")
PAYMENT_STATUSES = ("unpaid", "paid")


class Order(Base):
    __tablename__ = "orders"

    id: Mapped[uuid.UUID] = uuid_pk()
    restaurant_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("restaurants.id", ondelete="CASCADE"), nullable=False
    )
    table_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("dining_tables.id", ondelete="RESTRICT"), nullable=False
    )
    guest_session_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("guest_sessions.id", ondelete="RESTRICT"), nullable=False
    )
    order_number: Mapped[str] = mapped_column(String(24), nullable=False)
    guest_name: Mapped[str] = mapped_column(String(60), nullable=False)
    guest_phone: Mapped[str] = mapped_column(String(13), nullable=False)

    status: Mapped[str] = mapped_column(String(16), nullable=False, default="placed")
    payment_status: Mapped[str] = mapped_column(String(10), nullable=False, default="unpaid")
    payment_method: Mapped[str | None] = mapped_column(String(20), nullable=True)

    subtotal_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    offer_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), nullable=True)  # snapshot, FK nahi
    offer_name: Mapped[str | None] = mapped_column(String(80), nullable=True)
    offer_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    offer_discount_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    manual_discount_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    discount_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    taxable_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    tax_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    cgst_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    sgst_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    round_off_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    total_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    tax_inclusive: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    placed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    preparing_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ready_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    served_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cancel_reason: Mapped[str | None] = mapped_column(String(200), nullable=True)

    idempotency_key: Mapped[str] = mapped_column(String(128), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )

    items: Mapped[list["OrderItem"]] = relationship(
        back_populates="order", cascade="all, delete-orphan", order_by="OrderItem.id"
    )

    __table_args__ = (
        UniqueConstraint("restaurant_id", "order_number"),
        UniqueConstraint("restaurant_id", "idempotency_key"),
        CheckConstraint(
            "status IN ('placed', 'accepted', 'preparing', 'ready', 'served', 'closed', 'cancelled')",
            name="status_valid",
        ),
        CheckConstraint("payment_status IN ('unpaid', 'paid')", name="payment_status_valid"),
        CheckConstraint(
            "subtotal_paise >= 0 AND discount_paise >= 0 AND taxable_paise >= 0 AND tax_paise >= 0 "
            "AND total_paise >= 0 AND offer_discount_paise >= 0 AND manual_discount_paise >= 0",
            name="amounts_non_negative",
        ),
        Index("ix_orders_restaurant_id_status", "restaurant_id", "status"),
        Index("ix_orders_restaurant_id_placed_at", "restaurant_id", "placed_at"),
        Index("ix_orders_table_id", "table_id"),
        Index("ix_orders_guest_session_id", "guest_session_id"),
    )


class OrderItem(Base):
    __tablename__ = "order_items"

    id: Mapped[uuid.UUID] = uuid_pk()
    order_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("orders.id", ondelete="CASCADE"), nullable=False
    )
    menu_item_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("menu_items.id", ondelete="SET NULL"), nullable=True
    )
    item_name: Mapped[str] = mapped_column(String(120), nullable=False)
    category_name: Mapped[str] = mapped_column(String(80), nullable=False)
    is_veg: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    unit_price_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)  # options samet, per unit
    qty: Mapped[int] = mapped_column(Integer, nullable=False)
    options: Mapped[list] = mapped_column(JSON, nullable=False, default=list)  # [{name, price_paise}]
    notes: Mapped[str | None] = mapped_column(String(300), nullable=True)
    tax_rate_bp: Mapped[int] = mapped_column(Integer, nullable=False)
    line_gross_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    line_discount_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    line_taxable_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    line_tax_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    line_total_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    is_ready: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    order: Mapped["Order"] = relationship(back_populates="items")

    __table_args__ = (
        CheckConstraint("qty >= 1 AND qty <= 50", name="qty_range"),
        CheckConstraint("line_gross_paise >= 0 AND line_discount_paise >= 0 AND line_total_paise >= 0", name="amounts_non_negative"),
        Index("ix_order_items_order_id", "order_id"),
    )


class OrderCounter(Base):
    __tablename__ = "order_counters"

    restaurant_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("restaurants.id", ondelete="CASCADE"), primary_key=True
    )
    business_date: Mapped[date] = mapped_column(Date, primary_key=True)
    seq: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
