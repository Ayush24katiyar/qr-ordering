"""Kya karta hai: Kitchen device routes ke request/response schemas (pair, orders, status, item ready, availability).
Kya nahi karna: kitchen response me prices/taxes/reports mat bhejo; device restaurant_id request se mat lo."""
import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator


def _strip(value):
    return value.strip() if isinstance(value, str) else value


class KitchenPairRequest(BaseModel):
    code: str = Field(min_length=1, max_length=16)
    label: str | None = Field(default=None, max_length=60)

    _strip_fields = field_validator("code", "label", mode="before")(_strip)


class KitchenDeviceInfo(BaseModel):
    id: uuid.UUID
    label: str


class KitchenRestaurantInfo(BaseModel):
    id: uuid.UUID
    name: str


class KitchenMeOut(BaseModel):
    device: KitchenDeviceInfo
    restaurant: KitchenRestaurantInfo


class KitchenOptionOut(BaseModel):
    name: str
    price_paise: int


class KitchenOrderItemOut(BaseModel):
    id: uuid.UUID
    name: str
    quantity: int
    options: list[KitchenOptionOut]
    notes: str | None
    is_ready: bool


class KitchenOrderOut(BaseModel):
    id: uuid.UUID
    order_number: str
    table_name: str
    guest_name: str
    status: str
    placed_at: datetime
    accepted_at: datetime | None
    preparing_at: datetime | None
    ready_at: datetime | None
    served_at: datetime | None
    items: list[KitchenOrderItemOut]


class KitchenOrderListOut(BaseModel):
    orders: list[KitchenOrderOut]


class KitchenStatusUpdate(BaseModel):
    status: Literal["preparing", "ready", "served"]


class KitchenStatusOut(BaseModel):
    id: uuid.UUID
    status: str
    served_at: datetime | None


class KitchenItemReadyUpdate(BaseModel):
    is_ready: bool


class KitchenItemReadyOut(BaseModel):
    id: uuid.UUID
    is_ready: bool


class KitchenMenuItemOut(BaseModel):
    id: uuid.UUID
    name: str
    category_name: str
    is_available: bool


class KitchenMenuOut(BaseModel):
    items: list[KitchenMenuItemOut]


class KitchenAvailabilityUpdate(BaseModel):
    is_available: bool


class KitchenAvailabilityOut(BaseModel):
    id: uuid.UUID
    is_available: bool
