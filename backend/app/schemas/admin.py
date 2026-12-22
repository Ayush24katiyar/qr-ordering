"""Kya karta hai: Admin routes ke request/response schemas (settings, menu, tables, offers, orders, staff, kitchen devices).
Kya nahi karna: request body se restaurant_id/role/price total trust mat karo; percent offer value 1..100 aur tax bp 0..5000 bounds chhodna mat."""
import re
import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

HHMM_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


def _strip(value):
    return value.strip() if isinstance(value, str) else value


# ---------- settings ----------

class SettingsUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    gstin: str | None = Field(default=None, max_length=15)
    phone: str | None = Field(default=None, max_length=30)
    address: str | None = Field(default=None, max_length=300)
    prices_tax_inclusive: bool | None = None
    default_tax_rate_bp: int | None = Field(default=None, ge=0, le=5000)
    timezone: str | None = Field(default=None, max_length=64)

    _strip_fields = field_validator("name", "gstin", "phone", "address", "timezone", mode="before")(_strip)


# ---------- menu ----------

class CategoryCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    sort_order: int = 0

    _strip_name = field_validator("name", mode="before")(_strip)


class CategoryUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    sort_order: int | None = None

    _strip_name = field_validator("name", mode="before")(_strip)


class CategoryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    sort_order: int


class OptionInput(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    price_delta_paise: int = Field(default=0, ge=0)
    is_available: bool = True

    _strip_name = field_validator("name", mode="before")(_strip)


class OptionGroupInput(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    required: bool = False
    min_select: int = Field(default=0, ge=0)
    max_select: int = Field(default=1, ge=1)
    options: list[OptionInput] = Field(default_factory=list)

    _strip_name = field_validator("name", mode="before")(_strip)

    @model_validator(mode="after")
    def _check_min_max(self):
        effective_min = max(self.min_select, 1) if self.required else self.min_select
        if self.max_select < effective_min:
            raise ValueError("max_select must be >= required minimum selection")
        return self


class ComponentInput(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    quantity: int = Field(default=1, ge=1, le=99)

    _strip_name = field_validator("name", mode="before")(_strip)


class MenuItemCreate(BaseModel):
    category_id: uuid.UUID
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)
    price_paise: int = Field(ge=0)
    tax_rate_bp: int | None = Field(default=None, ge=0, le=5000)
    is_veg: bool = True
    is_combo: bool = False
    is_available: bool = True
    is_archived: bool = False
    image_url: str | None = Field(default=None, max_length=500)
    sort_order: int = 0
    option_groups: list[OptionGroupInput] = Field(default_factory=list)
    components: list[ComponentInput] = Field(default_factory=list)

    _strip_name = field_validator("name", mode="before")(_strip)


class MenuItemUpdate(BaseModel):
    category_id: uuid.UUID | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=2000)
    price_paise: int | None = Field(default=None, ge=0)
    tax_rate_bp: int | None = Field(default=None, ge=0, le=5000)
    is_veg: bool | None = None
    is_combo: bool | None = None
    is_available: bool | None = None
    is_archived: bool | None = None
    image_url: str | None = Field(default=None, max_length=500)
    sort_order: int | None = None
    option_groups: list[OptionGroupInput] | None = None
    components: list[ComponentInput] | None = None

    _strip_name = field_validator("name", mode="before")(_strip)


class AdminOptionOut(BaseModel):
    id: uuid.UUID
    name: str
    price_delta_paise: int
    is_available: bool


class AdminOptionGroupOut(BaseModel):
    id: uuid.UUID
    name: str
    required: bool
    min_select: int
    max_select: int
    options: list[AdminOptionOut]


class AdminComponentOut(BaseModel):
    id: uuid.UUID
    name: str
    quantity: int


class AdminItemOut(BaseModel):
    id: uuid.UUID
    category_id: uuid.UUID
    category_name: str
    name: str
    description: str
    price_paise: int
    tax_rate_bp: int | None
    effective_tax_rate_bp: int
    is_veg: bool
    is_combo: bool
    is_available: bool
    is_archived: bool
    image_url: str | None
    sort_order: int
    option_groups: list[AdminOptionGroupOut]
    components: list[AdminComponentOut]


class AdminMenuCategoryOut(BaseModel):
    id: uuid.UUID
    name: str
    sort_order: int
    items: list[AdminItemOut]


class AdminMenuOut(BaseModel):
    categories: list[AdminMenuCategoryOut]


# ---------- tables ----------

class TableCreate(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    area: str | None = Field(default=None, max_length=60)

    _strip_fields = field_validator("name", "area", mode="before")(_strip)


class TableBulkCreate(BaseModel):
    prefix: str = Field(min_length=1, max_length=20)
    start_number: int = Field(ge=0, le=9999)
    count: int = Field(ge=1, le=50)
    area: str | None = Field(default=None, max_length=60)

    _strip_fields = field_validator("prefix", "area", mode="before")(_strip)


class TableUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=40)
    area: str | None = Field(default=None, max_length=60)
    active: bool | None = None

    _strip_fields = field_validator("name", "area", mode="before")(_strip)


class TableCloseRequest(BaseModel):
    payment_method: str | None = Field(default=None, max_length=20)

    _strip_fields = field_validator("payment_method", mode="before")(_strip)


class TableOut(BaseModel):
    id: uuid.UUID
    name: str
    area: str | None
    qr_token: str
    active: bool
    guest_path: str
    open_orders_count: int = 0


class TableListOut(BaseModel):
    tables: list[TableOut]


class TableCloseOut(BaseModel):
    closed_orders: int


# ---------- offers ----------

class OfferCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    code: str | None = Field(default=None, max_length=32)
    discount_type: Literal["flat", "percent"]
    value: int = Field(ge=1)
    min_order_paise: int = Field(default=0, ge=0)
    max_discount_paise: int | None = Field(default=None, ge=1)
    active: bool = True
    active_days: list[int] = Field(default_factory=list)
    start_time: str | None = Field(default=None, max_length=5)
    end_time: str | None = Field(default=None, max_length=5)

    _strip_fields = field_validator("name", "code", "start_time", "end_time", mode="before")(_strip)

    @field_validator("code")
    @classmethod
    def _upper_code(cls, v):
        return v.upper() if v else None

    @field_validator("start_time", "end_time")
    @classmethod
    def _valid_time(cls, v):
        if v is not None and not HHMM_RE.match(v):
            raise ValueError("Time must be in HH:MM (24-hour) format")
        return v

    @field_validator("active_days")
    @classmethod
    def _valid_days(cls, v):
        return _clean_days(v)

    @model_validator(mode="after")
    def _check_percent(self):
        if self.discount_type == "percent" and self.value > 100:
            raise ValueError("Percent discount value must be between 1 and 100")
        return self


class OfferUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    code: str | None = Field(default=None, max_length=32)
    discount_type: Literal["flat", "percent"] | None = None
    value: int | None = Field(default=None, ge=1)
    min_order_paise: int | None = Field(default=None, ge=0)
    max_discount_paise: int | None = Field(default=None, ge=1)
    active: bool | None = None
    active_days: list[int] | None = None
    start_time: str | None = Field(default=None, max_length=5)
    end_time: str | None = Field(default=None, max_length=5)

    _strip_fields = field_validator("name", "code", "start_time", "end_time", mode="before")(_strip)

    @field_validator("code")
    @classmethod
    def _upper_code(cls, v):
        return v.upper() if v else None

    @field_validator("start_time", "end_time")
    @classmethod
    def _valid_time(cls, v):
        if v is not None and not HHMM_RE.match(v):
            raise ValueError("Time must be in HH:MM (24-hour) format")
        return v

    @field_validator("active_days")
    @classmethod
    def _valid_days(cls, v):
        if v is None:
            return None
        return _clean_days(v)


def _clean_days(days: list[int]) -> list[int]:
    for d in days:
        if not isinstance(d, int) or d < 0 or d > 6:
            raise ValueError("active_days values must be integers 0..6 (0=Mon..6=Sun)")
    return sorted(set(days))


class OfferOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    code: str | None
    discount_type: str
    value: int
    min_order_paise: int
    max_discount_paise: int | None
    active: bool
    active_days: list[int]
    start_time: str | None
    end_time: str | None


class OfferListOut(BaseModel):
    offers: list[OfferOut]


# ---------- orders ----------

class OrderStatusUpdate(BaseModel):
    status: Literal["accepted", "preparing", "ready", "served", "cancelled"]
    reason: str | None = Field(default=None, max_length=200)

    _strip_reason = field_validator("reason", mode="before")(_strip)


class OrderCloseRequest(BaseModel):
    payment_method: str | None = Field(default=None, max_length=20)

    _strip_method = field_validator("payment_method", mode="before")(_strip)


class ManualDiscountRequest(BaseModel):
    discount_paise: int = Field(ge=0)
    reason: str = Field(min_length=1, max_length=200)

    _strip_reason = field_validator("reason", mode="before")(_strip)


class AdminOrderSummaryOut(BaseModel):
    id: uuid.UUID
    order_number: str
    table_id: uuid.UUID
    table_name: str
    guest_name: str
    guest_phone: str
    status: str
    payment_status: str
    total_paise: int
    item_count: int
    placed_at: datetime


class AdminOrderListOut(BaseModel):
    orders: list[AdminOrderSummaryOut]


# ---------- staff ----------

class StaffCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: EmailStr
    password: str = Field(min_length=10, max_length=128)
    role: Literal["owner", "manager"]

    _strip_name = field_validator("name", mode="before")(_strip)


class StaffUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    role: Literal["owner", "manager"] | None = None
    disabled: bool | None = None
    new_password: str | None = Field(default=None, min_length=10, max_length=128)

    _strip_name = field_validator("name", mode="before")(_strip)


class StaffListOut(BaseModel):
    staff: list["StaffUserOut"]


# ---------- kitchen devices ----------

class PairingCodeRequest(BaseModel):
    label: str | None = Field(default=None, max_length=60)

    _strip_label = field_validator("label", mode="before")(_strip)


class PairingCodeOut(BaseModel):
    code: str
    expires_at: datetime


class KitchenDeviceOut(BaseModel):
    id: uuid.UUID
    label: str
    paired_at: datetime
    last_seen_at: datetime
    revoked_at: datetime | None
    active: bool


class KitchenDeviceListOut(BaseModel):
    devices: list[KitchenDeviceOut]


from app.schemas.auth import StaffUserOut  # noqa: E402

StaffListOut.model_rebuild()
