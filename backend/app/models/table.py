"""Kya karta hai: Dining table aur uska QR token (guest menu/order isi token se table pe jata hai).
Kya nahi karna: qr_token ko guessable mat banao; rotate ke baad purana token kabhi accept mat karo."""
import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, String, Uuid, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, utcnow, uuid_pk


class DiningTable(Base):
    __tablename__ = "dining_tables"

    id: Mapped[uuid.UUID] = uuid_pk()
    restaurant_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("restaurants.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(60), nullable=False)
    area: Mapped[str | None] = mapped_column(String(60), nullable=True)
    qr_token: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)  # 24+ random chars
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )

    __table_args__ = (
        UniqueConstraint("restaurant_id", "name"),
        Index("ix_dining_tables_restaurant_id", "restaurant_id"),
    )
