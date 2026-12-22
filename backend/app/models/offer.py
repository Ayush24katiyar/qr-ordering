"""Kya karta hai: Offers (flat/percent, min order, cap, days/time window) per restaurant.
Kya nahi karna: discount ko subtotal se zyada mat hone do; offer stacking allowed nahi hai (ek order = ek offer)."""
import uuid
from datetime import datetime

from sqlalchemy import JSON, BigInteger, Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, String, Uuid, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, utcnow, uuid_pk


class Offer(Base):
    __tablename__ = "offers"

    id: Mapped[uuid.UUID] = uuid_pk()
    restaurant_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("restaurants.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    code: Mapped[str | None] = mapped_column(String(32), nullable=True)  # uppercase; NULL = auto offer
    discount_type: Mapped[str] = mapped_column(String(10), nullable=False)  # flat | percent
    value: Mapped[int] = mapped_column(Integer, nullable=False)  # flat: paise, percent: 1..100
    min_order_paise: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    max_discount_paise: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    active_days: Mapped[list] = mapped_column(JSON, nullable=False, default=list)  # 0=Mon..6=Sun; [] = all
    start_time: Mapped[str | None] = mapped_column(String(5), nullable=True)  # HH:MM local
    end_time: Mapped[str | None] = mapped_column(String(5), nullable=True)  # HH:MM; end < start = overnight
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )

    __table_args__ = (
        UniqueConstraint("restaurant_id", "code"),
        CheckConstraint("discount_type IN ('flat', 'percent')", name="discount_type_valid"),
        CheckConstraint(
            "(discount_type = 'flat' AND value >= 1) OR (discount_type = 'percent' AND value >= 1 AND value <= 100)",
            name="value_valid",
        ),
        CheckConstraint("min_order_paise >= 0", name="min_order_non_negative"),
        CheckConstraint("max_discount_paise IS NULL OR max_discount_paise >= 1", name="max_discount_positive"),
        Index("ix_offers_restaurant_id", "restaurant_id"),
    )
