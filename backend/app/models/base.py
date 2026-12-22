"""Kya karta hai: SQLAlchemy declarative base, constraint naming conventions aur timezone-aware UTC time helper.
Kya nahi karna: naive datetime (datetime.utcnow) use mat karo; hamesha utcnow() se aware UTC lo."""
import uuid
from datetime import datetime, timezone

from sqlalchemy import MetaData, Uuid
from sqlalchemy.orm import DeclarativeBase, mapped_column

NAMING_CONVENTION = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


def uuid_pk():
    # Har table ka primary key UUID: sequential IDs guess karke dusre tenant ka data access na ho sake.
    return mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
