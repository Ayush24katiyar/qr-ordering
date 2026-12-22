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
  cardCls,
} from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { formatDateOnly, formatTime } from "@/lib/format";
import { formatPaise } from "@/lib/money";
import type { AdminOrderSummary, ReportSummary } from "@/lib/types";

function KpiCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className={`${cardCls} p-4`}>
      <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">{label}</p>
      <p className="mt-1.5 text-xl font-bold tabular-nums text-stone-900">{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-stone-500">{hint}</p> : null}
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
        <div className="flex items-center gap-2 py-10 text-sm text-stone-500">
          <Spinner /> Loading overview...
        </div>
      ) : null}

      {!summary && !loading && error ? (
        <EmptyState>
          Could not load overview.{" "}
          <button type="button" onClick={() => void load()} className="font-semibold text-orange-700 underline">
            Try again
          </button>
        </EmptyState>
      ) : null}

      {summary && kpis && dayEnd ? (
        <div className="space-y-6">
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

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
            <section className={`${cardCls} p-4 lg:col-span-2`} aria-label="Today at a glance">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-sm font-bold text-stone-900">Today at a glance</h2>
                <span className="text-xs text-stone-500">{formatDateOnly(dayEnd.date)}</span>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-3">
                <div className="rounded-lg bg-emerald-50 p-3">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-emerald-700">Paid</dt>
                  <dd className="mt-1 text-lg font-bold tabular-nums text-emerald-900">
                    {formatPaise(dayEnd.paid_total_paise)}
                  </dd>
                </div>
                <div className="rounded-lg bg-amber-50 p-3">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-amber-700">Unpaid</dt>
                  <dd className="mt-1 text-lg font-bold tabular-nums text-amber-900">
                    {formatPaise(dayEnd.unpaid_total_paise)}
                  </dd>
                </div>
                <div className="rounded-lg bg-stone-50 p-3">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-stone-500">Orders</dt>
                  <dd className="mt-1 text-lg font-bold tabular-nums text-stone-900">{dayEnd.orders}</dd>
                </div>
                <div className="rounded-lg bg-stone-50 p-3">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-stone-500">Cancelled</dt>
                  <dd className="mt-1 text-lg font-bold tabular-nums text-stone-900">{dayEnd.cancelled_orders}</dd>
                </div>
              </dl>
              <dl className="mt-3 space-y-1.5 border-t border-stone-100 pt-3 text-sm">
                <div className="flex justify-between gap-3">
                  <dt className="text-stone-600">Gross sales</dt>
                  <dd className="tabular-nums text-stone-900">{formatPaise(dayEnd.gross_sales_paise)}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-stone-600">Net sales</dt>
                  <dd className="tabular-nums text-stone-900">{formatPaise(dayEnd.net_sales_paise)}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-stone-600">GST</dt>
                  <dd className="tabular-nums text-stone-900">{formatPaise(dayEnd.tax_paise)}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-stone-600">Discounts</dt>
                  <dd className="tabular-nums text-stone-900">{formatPaise(dayEnd.discounts_paise)}</dd>
                </div>
              </dl>
            </section>

            <section className={`${cardCls} p-4 lg:col-span-3`} aria-label="Active orders">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-stone-900">
                  Active orders
                  {activeOrders ? <span className="ml-1.5 font-normal text-stone-500">({activeOrders.length})</span> : null}
                </h2>
                <Link href="/admin/orders" className="text-sm font-semibold text-orange-700 hover:underline">
                  Open Orders
                </Link>
              </div>

              {activeError ? (
                <Notice kind="error" className="mt-3">
                  {activeError}
                </Notice>
              ) : activeOrders === null ? (
                <div className="mt-4 flex items-center gap-2 text-sm text-stone-500">
                  <Spinner /> Loading active orders...
                </div>
              ) : activeOrders.length === 0 ? (
                <EmptyState className="mt-3">No active orders right now.</EmptyState>
              ) : (
                <ul className="mt-3 divide-y divide-stone-100">
                  {activeOrders.map((order) => (
                    <li key={String(order.id)}>
                      <Link
                        href="/admin/orders"
                        className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-2 py-2.5 hover:bg-stone-50"
                      >
                        <span className="w-20 shrink-0 truncate text-sm font-bold text-stone-900">{order.table_name}</span>
                        <span className="shrink-0 text-sm text-stone-600">#{order.order_number}</span>
                        <span className="min-w-0 flex-1 truncate text-sm text-stone-600">{order.guest_name || "Guest"}</span>
                        <OrderStatusBadge status={order.status} />
                        <span className="w-24 shrink-0 text-right text-sm font-semibold tabular-nums text-stone-900">
                          {formatPaise(order.total_paise)}
                        </span>
                        <span className="w-16 shrink-0 text-right text-xs text-stone-500">{formatTime(order.placed_at)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      ) : null}
    </div>
  );
}
