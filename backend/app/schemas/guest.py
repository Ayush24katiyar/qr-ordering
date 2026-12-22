"""Kya karta hai: Public guest routes ke request/response schemas (menu, cart quote, OTP, guest orders).
Kya nahi karna: guest request me price/total/restaurant_id accept mat karo; response me poora phone number mat bhejo (masked hi)."""
import uuid
from datetime import datetime

from pydantic import BaseModel, Field, field_validator


def _strip(value):
    return value.strip() if isinstance(value, str) else value


# ---------- requests ----------

class CartItemIn(BaseModel):
    menu_item_id: uuid.UUID
    quantity: int = Field(ge=1, le=50)
    option_ids: list[uuid.UUID] = Field(default_factory=list)
    notes: str | None = Field(default=None, max_length=300)


class CartQuoteRequest(BaseModel):
    qr_token: str = Field(min_length=1, max_length=100)
    items: list[CartItemIn] = Field(default_factory=list)
    offer_code: str | None = Field(default=None, max_length=32)


class OtpRequestIn(BaseModel):
    qr_token: str = Field(min_length=1, max_length=100)
    phone: str = Field(min_length=1, max_length=24)
    name: str = Field(min_length=1, max_length=60)
    marketing_opt_in: bool = False

    _strip_name = field_validator("name", mode="before")(_strip)


class OtpVerifyIn(BaseModel):
    qr_token: str = Field(min_length=1, max_length=100)
    phone: str = Field(min_length=1, max_length=24)
    code: str = Field(min_length=1, max_length=12)


class PlaceOrderRequest(BaseModel):
    items: list[CartItemIn] = Field(default_factory=list)
    offer_code: str | None = Field(default=None, max_length=32)
    idempotency_key: str = Field(min_length=1, max_length=128)


class SessionStartIn(BaseModel):
    qr_token: str = Field(min_length=1, max_length=100)
    phone: str = Field(min_length=1, max_length=24)
    name: str = Field(min_length=1, max_length=60)
    marketing_opt_in: bool = False

    _strip_name = field_validator("name", mode="before")(_strip)


# ---------- responses: menu ----------

class GuestMenuOptionOut(BaseModel):
    id: uuid.UUID
    name: str
    price_delta_paise: int
    is_available: bool


class GuestMenuOptionGroupOut(BaseModel):
    id: uuid.UUID
    name: str
    required: bool
    min_select: int
    max_select: int
    options: list[GuestMenuOptionOut]


class GuestMenuComponentOut(BaseModel):
    name: str
    quantity: int


class GuestItemOut(BaseModel):
    id: uuid.UUID
    name: str
    description: str
    price_paise: int
    tax_rate_bp: int | None
    effective_tax_rate_bp: int
    is_veg: bool
    is_combo: bool
    is_available: bool
    image_url: str | None
    option_groups: list[GuestMenuOptionGroupOut]
    components: list[GuestMenuComponentOut]


class GuestCategoryOut(BaseModel):
    id: uuid.UUID
    name: str
    sort_order: int
    items: list[GuestItemOut]


class GuestMenuTableOut(BaseModel):
    id: uuid.UUID
    name: str
    area: str | None


class GuestMenuRestaurantOut(BaseModel):
    name: str
    prices_tax_inclusive: bool
    default_tax_rate_bp: int
    phone: str
    address: str


class GuestMenuOut(BaseModel):
    restaurant: GuestMenuRestaurantOut
    table: GuestMenuTableOut
    categories: list[GuestCategoryOut]
    otp_required: bool  # frontend ko batata hai ki order se pehle OTP lena hai ya sirf name+phone


class GuestResolveRestaurantOut(BaseModel):
    name: str
    slug: str


class GuestResolveTableOut(BaseModel):
    qr_token: str
    guest_path: str  # "/t/<qr_token>"
    table: GuestMenuTableOut
    restaurant: GuestResolveRestaurantOut


# ---------- responses: quote ----------

class QuoteLineOptionOut(BaseModel):
    name: str
    price_paise: int


class QuoteLineOut(BaseModel):
    menu_item_id: uuid.UUID
    name: str
    quantity: int
    unit_price_paise: int
    line_gross_paise: int
    line_discount_paise: int
    line_taxable_paise: int
    line_tax_paise: int
    line_total_paise: int
    options: list[QuoteLineOptionOut]
    notes: str | None


class AppliedOfferOut(BaseModel):
    id: uuid.UUID | None = None
    name: str | None = None
    code: str | None = None


class CartQuoteOut(BaseModel):
    items: list[QuoteLineOut]
    subtotal_paise: int
    discount_paise: int
    taxable_paise: int
    tax_paise: int
    cgst_paise: int
    sgst_paise: int
    round_off_paise: int
    total_paise: int
    applied_offer: AppliedOfferOut | None
    prices_tax_inclusive: bool


# ---------- responses: OTP ----------

class OtpRequestOut(BaseModel):
    sent: bool = True
    resend_after_seconds: int
    dev_code: str | None = None


class OtpVerifyGuestOut(BaseModel):
    name: str
    phone_masked: str
    table_id: uuid.UUID
    table_name: str
    expires_at: datetime


class OtpVerifyOut(BaseModel):
    guest: OtpVerifyGuestOut


class SessionStartOut(BaseModel):
    guest: OtpVerifyGuestOut
    otp_required: bool = False


# ---------- responses: orders ----------

class GuestOrderItemOut(BaseModel):
    id: uuid.UUID
    name: str
    quantity: int
    unit_price_paise: int
    line_total_paise: int
    options: list[QuoteLineOptionOut]
    notes: str | None
    is_ready: bool


class GuestOrderAppliedOfferOut(BaseModel):
    name: str | None
    code: str | None


class GuestOrderDetailOut(BaseModel):
    id: uuid.UUID
    order_number: str
    table_id: uuid.UUID
    table_name: str
    status: str
    payment_status: str
    guest_name: str
    guest_phone_masked: str
    items: list[GuestOrderItemOut]
    subtotal_paise: int
    offer_discount_paise: int
    manual_discount_paise: int
    discount_paise: int
    taxable_paise: int
    tax_paise: int
    cgst_paise: int
    sgst_paise: int
    round_off_paise: int
    total_paise: int
    applied_offer: GuestOrderAppliedOfferOut | None
    placed_at: datetime
    accepted_at: datetime | None
    preparing_at: datetime | None
    ready_at: datetime | None
    served_at: datetime | None
    closed_at: datetime | None
    cancelled_at: datetime | None
    can_cancel: bool


class GuestOrderListOut(BaseModel):
    orders: list[GuestOrderDetailOut]


class AdminOrderDetailOut(GuestOrderDetailOut):
    guest_phone: str
    payment_method: str | None
    cancel_reason: str | None
