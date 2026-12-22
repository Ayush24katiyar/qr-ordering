"""Kya karta hai: Test env vars (app import se pehle) set karta hai, test DB par schema banata hai aur har test se pehle tables truncate karta hai.
Kya nahi karna: dev DB (qr_ordering) par tests mat chalao; env vars ko app import ke baad set mat karo."""
import os

os.environ["DATABASE_URL"] = "postgresql+psycopg://qr:qr@localhost:55432/qr_ordering_test"
os.environ["APP_ENV"] = "dev"
os.environ["OTP_PROVIDER"] = "dev"
os.environ["OTP_ENABLED"] = "true"  # existing OTP-flow tests ke liye enabled; disabled-mode tests monkeypatch karte hain
os.environ["ADMIN_TOTP_ENABLED"] = "true"  # existing TOTP-flow tests secure mode me chalte rahen; off-mode tests monkeypatch karte hain
os.environ["OTP_HASH_PEPPER"] = "test-pepper"
os.environ["SESSION_COOKIE_SECURE"] = "false"
os.environ["ALLOW_OWNER_SIGNUP"] = "true"
os.environ["PUBLIC_APP_URL"] = "http://localhost:3000"
os.environ["FRONTEND_ORIGINS"] = "http://localhost:3000,http://127.0.0.1:3000"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.core.db import engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Base  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def _schema():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    yield
    Base.metadata.drop_all(bind=engine)
    engine.dispose()


@pytest.fixture(autouse=True)
def _clean_tables(_schema):
    table_names = ", ".join(f'"{t.name}"' for t in reversed(Base.metadata.sorted_tables))
    with engine.begin() as conn:
        conn.execute(text(f"TRUNCATE TABLE {table_names} RESTART IDENTITY CASCADE"))
    yield


@pytest.fixture()
def client():
    with TestClient(app) as test_client:
        yield test_client
