"use client";
// Hinglish: admin overview — 7 din ke KPIs, aaj ka day-end snapshot aur live active orders ki quick list.
// Yahan koi chart library nahi hai; numbers aur simple lists hi kaafi hain.

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useAdmin } from "@/components/admin/AdminShell";
import {
  Button,
  EmptyState,
  Notice,
  OrderStatusBadge,
  PageHeader,
  Spinner,
} from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { formatDateOnly, formatTime } from "@/lib/format";
import { formatPaise } from "@/lib/money";
import type { AdminOrderSummary, ReportSummary } from "@/lib/types";

function KpiCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-card border border-line bg-surface p-4">
      <p className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted">{label}</p>
      <p className="mt-2 font-mono text-[22px] font-medium leading-none tracking-tight tabular-nums text-ink">{value}</p>
      {hint ? <p className="mt-2 text-[11.5px] text-muted">{hint}</p> : null}
    </div>
  );
}

export default function AdminOverviewPage() {
  const { restaurant, user } = useAdmin();
  const [summary, setSummary] = useState<ReportSummary | null>(null);
  const [activeOrders, setActiveOrders] = useState<AdminOrderSummary[] | null>(null);
  const [activeError, setActiveError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setActiveError(null);
    const [summaryRes, activeRes] = await Promise.allSettled([
      api<ReportSummary>("/api/admin/reports/summary?days=7"),
      api<{ orders: AdminOrderSummary[] }>("/api/admin/orders?scope=active"),
    ]);
    if (summaryRes.status === "fulfilled") {
      setSummary(summaryRes.value);
    } else {
      setError(errorMessage(summaryRes.reason));
    }
    if (activeRes.status === "fulfilled") {
      setActiveOrders(activeRes.value.orders);
    } else {
      setActiveError(errorMessage(activeRes.reason));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    // Mount fetch next tick pe (set-state-in-effect lint rule ke liye).
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const kpis = summary?.kpis;
  const dayEnd = summary?.day_end;

  return (
    <div>
      <PageHeader
        title="Overview"
        subtitle={`${restaurant.name} · Last 7 days${user.role === "owner" ? "" : " · Manager"}`}
      >
        <Button variant="secondary" size="sm" onClick={() => void load()} loading={loading}>
          Refresh
        </Button>
      </PageHeader>

      {error ? (
        <Notice kind="error" className="mb-4">
          {error}
        </Notice>
      ) : null}

      {!summary && loading ? (
        <div className="flex items-center gap-2 py-10 text-sm text-muted">
          <Spinner /> Loading overview...
        </div>
      ) : null}

      {!summary && !loading && error ? (
        <EmptyState>
          Could not load overview.{" "}
          <button type="button" onClick={() => void load()} className="font-medium text-accent underline underline-offset-2">
            Try again
          </button>
        </EmptyState>
      ) : null}

      {summary && kpis && dayEnd ? (
        <div className="space-y-4">
          <section aria-label="Key numbers for the last 7 days">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              <KpiCard label="Gross sales" value={formatPaise(kpis.gross_sales_paise)} hint="Last 7 days" />
              <KpiCard label="Net sales" value={formatPaise(kpis.net_sales_paise)} hint="Before tax" />
              <KpiCard label="GST collected" value={formatPaise(kpis.tax_paise)} hint="CGST + SGST" />
              <KpiCard label="Discounts" value={formatPaise(kpis.discounts_paise)} hint="Offers + manual" />
              <KpiCard label="Orders" value={String(kpis.orders)} hint="Last 7 days" />
              <KpiCard label="Avg order value" value={formatPaise(kpis.avg_order_value_paise)} hint="Per order" />
            </div>
          </section>

          <section className="rounded-card border border-line bg-surface p-4 sm:p-5" aria-label="Today">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-[18px] font-semibold text-ink">Today</h2>
              <span className="text-xs text-muted">{formatDateOnly(dayEnd.date)}</span>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4">
              <div>
                <dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">Paid</dt>
                <dd className="mt-1 font-mono text-[18px] font-medium tabular-nums text-forest">
                  {formatPaise(dayEnd.paid_total_paise)}
                </dd>
              </div>
              <div>
                <dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">Unpaid</dt>
                <dd className="mt-1 font-mono text-[18px] font-medium tabular-nums text-warn">
                  {formatPaise(dayEnd.unpaid_total_paise)}
                </dd>
              </div>
              <div>
                <dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">Orders</dt>
                <dd className="mt-1 font-mono text-[18px] font-medium tabular-nums text-ink">{dayEnd.orders}</dd>
              </div>
              <div>
                <dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">Cancelled</dt>
                <dd className="mt-1 font-mono text-[18px] font-medium tabular-nums text-ink">{dayEnd.cancelled_orders}</dd>
              </div>
            </dl>
            <dl className="mt-4 space-y-1.5 border-t border-line pt-3.5 text-sm" aria-label="Today at a glance">
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Gross sales</dt>
                <dd className="font-mono tabular-nums text-ink">{formatPaise(dayEnd.gross_sales_paise)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Net sales</dt>
                <dd className="font-mono tabular-nums text-ink">{formatPaise(dayEnd.net_sales_paise)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">GST</dt>
                <dd className="font-mono tabular-nums text-ink">{formatPaise(dayEnd.tax_paise)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Discounts</dt>
                <dd className="font-mono tabular-nums text-ink">{formatPaise(dayEnd.discounts_paise)}</dd>
              </div>
            </dl>
          </section>

          <section className="rounded-card border border-line bg-surface p-4 sm:p-5" aria-label="Active orders">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-[18px] font-semibold text-ink">
                Active orders
                {activeOrders ? (
                  <span className="ml-1.5 font-mono text-[13px] font-normal text-muted">({activeOrders.length})</span>
                ) : null}
              </h2>
              <Link href="/admin/orders" className="text-[13px] font-medium text-accent hover:underline underline-offset-2">
                Open Orders
              </Link>
            </div>

            {activeError ? (
              <Notice kind="error" className="mt-3">
                {activeError}
              </Notice>
            ) : activeOrders === null ? (
              <div className="mt-4 flex items-center gap-2 text-sm text-muted">
                <Spinner /> Loading active orders...
              </div>
            ) : activeOrders.length === 0 ? (
              <EmptyState className="mt-3">No active orders right now.</EmptyState>
            ) : (
              <ul className="mt-2 divide-y divide-line">
                {activeOrders.map((order) => (
                  <li key={String(order.id)}>
                    <Link
                      href="/admin/orders"
                      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-field px-2 py-3 transition-colors hover:bg-canvas"
                    >
                      <span className="w-20 shrink-0 truncate text-sm font-medium text-ink">{order.table_name}</span>
                      <span className="shrink-0 font-mono text-[12.5px] text-muted">#{order.order_number}</span>
                      <span className="min-w-0 flex-1 truncate text-sm text-muted">{order.guest_name || "Guest"}</span>
                      <OrderStatusBadge status={order.status} />
                      <span className="w-24 shrink-0 text-right font-mono text-[13px] font-medium tabular-nums text-ink">
                        {formatPaise(order.total_paise)}
                      </span>
                      <span className="w-16 shrink-0 text-right text-xs text-muted">{formatTime(order.placed_at)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}
