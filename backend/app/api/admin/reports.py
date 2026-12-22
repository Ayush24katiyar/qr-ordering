"""Kya karta hai: Admin reports summary endpoint (KPIs, daily, hourly, top/zero sellers, mixes, day-end).
Kya nahi karna: kitchen device ko reports mat do; days ko 1..90 se bahar mat jane do; dusre restaurant ka data query me mat lao."""
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import StaffContext, get_db, require_roles
from app.schemas.reports import ReportSummaryOut
from app.services.reports import build_summary

router = APIRouter()


@router.get("/reports/summary", response_model=ReportSummaryOut)
def reports_summary(
    days: int = Query(default=7, ge=1, le=90),
    ctx: StaffContext = Depends(require_roles("owner", "manager")),
    db: Session = Depends(get_db),
):
    return build_summary(db, ctx.restaurant, days)
