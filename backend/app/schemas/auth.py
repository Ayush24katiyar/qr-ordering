"""Kya karta hai: Auth routes ke request/response schemas (register, login, TOTP, staff user, restaurant).
Kya nahi karna: password ko response schema me kabhi mat lo; role/restaurant_id client se mat lo."""
import uuid

from pydantic import AliasChoices, BaseModel, ConfigDict, EmailStr, Field, field_validator


def _strip(value):
    return value.strip() if isinstance(value, str) else value


class RegisterOwnerRequest(BaseModel):
    # Contract body {restaurant_name, owner_name, email, password} bhejta hai; purana `name` bhi chalta rahe.
    name: str = Field(
        validation_alias=AliasChoices("owner_name", "name"), min_length=1, max_length=120
    )
    email: EmailStr
    password: str = Field(min_length=10, max_length=128)
    restaurant_name: str = Field(min_length=1, max_length=120)
    phone: str = Field(default="", max_length=30)
    address: str = Field(default="", max_length=300)

    _strip_fields = field_validator("name", "restaurant_name", "phone", "address", mode="before")(_strip)


class LoginRequest(BaseModel):
    # Login par strict EmailStr nahi: demo/local emails (jaise owner@demo.local) bhi login kar sakein.
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=1, max_length=256)


class TotpLoginRequest(BaseModel):
    challenge_token: str = Field(min_length=10, max_length=256)
    code: str = Field(min_length=1, max_length=12)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=10, max_length=128)


class StaffUserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    email: str
    role: str
    disabled: bool


class RestaurantOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    slug: str
    gstin: str | None
    phone: str
    address: str
    prices_tax_inclusive: bool
    default_tax_rate_bp: int
    timezone: str


class MeResponse(BaseModel):
    user: StaffUserOut
    restaurant: RestaurantOut
