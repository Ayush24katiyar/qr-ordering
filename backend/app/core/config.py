"""Kya karta hai: Saari app settings env vars / .env se load karta hai (DB URL, cookies, OTP provider, CORS).
Kya nahi karna: secrets code me hardcode mat karo; production me DATABASE_URL, OTP_HASH_PEPPER aur FAST2SMS_API_KEY env se hi aane chahiye."""
from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEV_PEPPER = "dev-otp-pepper-local-only"
DEV_DATABASE_URL = "postgresql+psycopg://qr:qr@localhost:55432/qr_ordering"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_env: str = "dev"
    database_url: str = DEV_DATABASE_URL
    # Neon: app pooled (-pooler) URL use kare; migrations ke liye direct URL (optional, warna DATABASE_URL hi).
    direct_database_url: str | None = None
    frontend_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    public_app_url: str = "http://localhost:3000"
    allow_owner_signup: bool = False  # public self-signup default band; local .env me true
    session_cookie_secure: bool = False
    otp_provider: str = "dev"
    otp_hash_pepper: str = DEV_PEPPER
    fast2sms_api_key: str | None = None
    # false = guest name+phone par direct table session (koi SMS/DLT kharcha nahi); true = purana OTP flow.
    otp_enabled: bool = False
    # false = admin login email+password only (current pilot); true = purana TOTP setup/verify step.
    admin_totp_enabled: bool = False
    # true = guest table number daal kar us table ke QR link par pahunch sakta hai (pilot/testing convenience);
    # false = sirf QR ya direct link.
    guest_table_entry_enabled: bool = True
    # True sirf tab jab app apne Nginx/load balancer ke peeche ho; direct exposed ho to false (XFF spoof ho sakta hai).
    trust_proxy_headers: bool = False

    # Session/OTP ke fixed rules; inko env se casual override nahi karna.
    admin_idle_minutes: int = 30
    admin_absolute_hours: int = 12
    guest_idle_hours: int = 2
    login_challenge_minutes: int = 5
    otp_expiry_minutes: int = 5
    otp_max_attempts: int = 5
    otp_resend_seconds: int = 30
    kitchen_pairing_minutes: int = 10

    # Rate limits (window seconds code me fixed hai). IP buckets assume karte hain ki production me Nginx/trusted proxy
    # ke peeche TRUST_PROXY_HEADERS=true hai (warna sab browser requests proxy/socket IP share kar sakte hain);
    # isliye per-email, per-phone+table aur challenge buckets bhi alag se lagte hain.
    login_ip_limit: int = 100  # / 900s
    totp_ip_limit: int = 100  # / 900s
    guest_start_ip_limit: int = 300  # / 3600s
    guest_start_table_limit: int = 120  # / 3600s
    guest_start_phone_limit: int = 10  # / 3600s
    guest_resolve_ip_limit: int = 300  # / 3600s (public table-name lookup)
    kitchen_pair_ip_limit: int = 30  # / 900s
    kitchen_pair_global_limit: int = 100  # / 900s

    @property
    def migration_database_url(self) -> str:
        # Alembic ke liye direct (non-pooled) connection; Neon pooled URL par DDL/migrations reliable nahi hote.
        return self.direct_database_url or self.database_url

    @property
    def frontend_origins_list(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.frontend_origins.split(",") if o.strip()]

    @property
    def is_dev(self) -> bool:
        return self.app_env.lower() == "dev"

    @model_validator(mode="after")
    def _production_guard(self) -> "Settings":
        # Production me dev defaults ke saath chalna unsafe hai, isliye startup par hi fail kar do.
        if not self.is_dev and self.app_env.lower() != "test":
            if self.otp_hash_pepper == DEV_PEPPER or len(self.otp_hash_pepper) < 16:
                raise ValueError("OTP_HASH_PEPPER must be set to a strong secret outside dev")
            if not self.session_cookie_secure:
                raise ValueError("SESSION_COOKIE_SECURE must be true outside dev")
            if self.otp_enabled and self.otp_provider == "dev":
                raise ValueError("OTP_PROVIDER=dev is not allowed outside dev when OTP_ENABLED=true")
            if self.allow_owner_signup:
                raise ValueError(
                    "ALLOW_OWNER_SIGNUP must be false outside dev; pehla owner app.scripts.create_owner se banao"
                )
        return self


settings = Settings()
