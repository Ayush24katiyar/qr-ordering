"""Kya karta hai: SQLAlchemy engine (Neon-safe pool settings) aur SessionLocal banata hai.
Kya nahi karna: request ke bahar session share mat karo; har request apna SessionLocal use kare."""
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import settings

engine = create_engine(
    settings.database_url,
    pool_pre_ping=True,
    pool_size=5,
    max_overflow=5,
    pool_recycle=300,
)

SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
