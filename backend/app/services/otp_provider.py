"""Kya karta hai: 6-digit OTP generate karta hai aur configured provider (dev ya Fast2SMS) se bhejta hai.
Kya nahi karna: production me OTP response/log me kabhi mat leak karo; provider error ka raw response (jisme code ho sakta hai) client ko mat bhejo."""
import logging
import secrets

import httpx

from app.core.config import settings
from app.core.security import phone_last10

logger = logging.getLogger("app.otp")

FAST2SMS_URL = "https://www.fast2sms.com/dev/bulkV2"


class OtpProviderError(RuntimeError):
    """SMS provider fail ho gaya; API isse generic 502 me badal deta hai."""


def generate_otp_code() -> str:
    return f"{secrets.randbelow(10**6):06d}"


def send_otp(phone: str, code: str) -> tuple[str, str | None]:
    """Returns (provider_name, dev_code_or_none). dev_code sirf APP_ENV=dev aur provider=dev par milta hai."""
    provider = (settings.otp_provider or "dev").strip().lower()

    if provider == "dev":
        if settings.is_dev:
            # Dev me hi code print hota hai, aur phone masked (sirf last 4 digits).
            logger.warning("DEV OTP for +91******%s: %s", phone[-4:], code)
            return "dev", code
        # Dev provider non-dev env me configured ho to chupchaap kuch nahi bhejta (leak zero).
        return "dev", None

    if provider == "fast2sms":
        api_key = settings.fast2sms_api_key
        if not api_key:
            raise OtpProviderError("FAST2SMS_API_KEY is not configured")
        try:
            response = httpx.post(
                FAST2SMS_URL,
                headers={"authorization": api_key},
                json={
                    "route": "otp",
                    "variables_values": code,
                    "flash": "0",
                    "numbers": phone_last10(phone),
                },
                timeout=10.0,
            )
        except httpx.HTTPError as exc:
            raise OtpProviderError("OTP provider request failed") from exc
        if response.status_code != 200:
            raise OtpProviderError(f"OTP provider returned HTTP {response.status_code}")
        try:
            body = response.json()
        except ValueError as exc:
            raise OtpProviderError("OTP provider returned invalid response") from exc
        if not isinstance(body, dict) or body.get("return") is not True:
            raise OtpProviderError("OTP provider rejected the request")
        return "fast2sms", None

    raise OtpProviderError(f"Unknown OTP provider: {provider}")
