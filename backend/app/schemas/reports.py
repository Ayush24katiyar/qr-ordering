"""Kya karta hai: Reports summary response ke schemas (KPIs, daily, hourly, top items, mixes, day-end).
Kya nahi karna: paise ko float me mat badlo; date strings ISO (YYYY-MM-DD) hi rakho."""
from pydantic import BaseModel


class ReportKpis(BaseModel):
    orders: int
    gross_sales_paise: int
    net_sales_paise: int
    tax_paise: int
    discounts_paise: int
    avg_order_value_paise: int


class ReportDaily(BaseModel):
    date: str
    orders: int
    gross_sales_paise: int
    net_sales_paise: int
    tax_paise: int
    discounts_paise: int
    cancelled_orders: int


class ReportHourly(BaseModel):
    hour: int
    orders: int


class ReportTopItem(BaseModel):
    name: str
    qty: int
    revenue_paise: int


class ReportCategoryMix(BaseModel):
    category: str
    qty: int
    revenue_paise: int


class ReportOfferUsage(BaseModel):
    offer_name: str
    orders: int
    discount_paise: int


class ReportTablePerformance(BaseModel):
    table_name: str
    orders: int
    revenue_paise: int


class ReportDayEnd(BaseModel):
    date: str
    orders: int
    gross_sales_paise: int
    net_sales_paise: int
    tax_paise: int
    discounts_paise: int
    cancelled_orders: int
    paid_total_paise: int
    unpaid_total_paise: int


class ReportSummaryOut(BaseModel):
    days: int
    from_date: str
    to_date: str
    kpis: ReportKpis
    daily: list[ReportDaily]
    hourly: list[ReportHourly]
    top_items: list[ReportTopItem]
    zero_sellers: list[str]
    category_mix: list[ReportCategoryMix]
    offer_usage: list[ReportOfferUsage]
    table_performance: list[ReportTablePerformance]
    day_end: ReportDayEnd
