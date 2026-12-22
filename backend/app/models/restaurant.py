"""Kya karta hai: Restaurant (tenant) model — GST, tax defaults, timezone.
Kya nahi karna: kisi dusre restaurant ka data isi tenant ke scope me mat lao."""
import uuid
from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, utcnow, uuid_pk


class Restaurant(Base):
    __tablename__ = "restaurants"

    id: Mapped[uuid.UUID] = uuid_pk()
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    slug: Mapped[str] = mapped_column(String(80), nullable=False, unique=True)
    gstin: Mapped[str | None] = mapped_column(String(15), nullable=True)
    phone: Mapped[str] = mapped_column(String(30), nullable=False, default="")
    address: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    prices_tax_inclusive: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    default_tax_rate_bp: Mapped[int] = mapped_column(Integer, nullable=False, default=500)
    timezone: Mapped[str] = mapped_column(String(64), nullable=False, default="Asia/Kolkata")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)

    __table_args__ = (
        CheckConstraint("default_tax_rate_bp >= 0 AND default_tax_rate_bp <= 5000", name="tax_rate_range"),
    )
