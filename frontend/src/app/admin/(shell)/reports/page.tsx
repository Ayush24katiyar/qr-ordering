"use client";
// Hinglish: reports dashboard — 7/30 din ke KPIs, daily table, 24-hour CSS bars, top items, zero sellers,
// category mix, offer usage, table performance aur day-end summary. Koi chart library nahi hai.
// Har section apna empty state dikhata hai taaki naya restaurant ho to blank boxes na dikhein.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, EmptyState, Notice, PageHeader, Spinner, cardCls, cx } from "@/components/ui";
import { api, errorMessage, isAbortError } from "@/lib/api";
import { formatDateOnly, formatDateShort } from "@/lib/format";
import { formatPaise } from "@/lib/money";
import type { ReportSummary } from "@/lib/types";

function KpiCard({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className={`${cardCls} p-4`}>
      <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">{label}</p>
      <p className="mt-1.5 font-mono text-[20px] font-medium tabular-nums text-ink">{value}</p>
      <p className="mt-0.5 text-xs text-muted">{hint}</p>
    </div>
  );
}

function SectionCard({
  title,
  hint,
  children,
  className,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx(cardCls, "p-4 sm:p-5", className)} aria-label={title}>
      <div className="mb-3">
        <h2 className="font-display text-[18px] font-semibold text-ink">{title}</h2>
        {hint ? <p className="mt-0.5 text-xs text-muted">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

const thCls = "whitespace-nowrap border-b border-line pb-2 pr-4 font-mono text-[10px] uppercase tracking-[0.14em] text-muted last:pr-0";
const tdCls = "whitespace-nowrap border-b border-line/70 py-2.5 pr-4 text-ink last:border-0 last:pr-0";

export default function AdminReportsPage() {
  const [days, setDays] = useState<7 | 30>(7);
  const [summary, setSummary] = useState<ReportSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seqRef = useRef(0);

  const load = useCallback(async (forDays: 7 | 30, silent = false) => {
    const seq = ++seqRef.current;
    if (!silent) setLoading(true);
    try {
      const res = await api<ReportSummary>(`/api/admin/reports/summary?days=${forDays}`);
      if (seq !== seqRef.current) return;
      setSummary(res);
      setError(null);
    } catch (err) {
      if (isAbortError(err)) return;
      if (seq === seqRef.current) setError(errorMessage(err));
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Mount fetch next tick pe (set-state-in-effect lint rule ke liye).
    const timer = window.setTimeout(() => {
      void load(7);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const changeDays = (next: 7 | 30) => {
    if (next === days) return;
    setDays(next);
    setSummary(null);
    setError(null);
    void load(next);
  };

  const kpis = summary?.kpis;
  const daily = summary?.daily ?? [];
  const hourly = summary ? [...summary.hourly].sort((a, b) => a.hour - b.hour) : [];
  const hourlyTotal = hourly.reduce((total, row) => total + row.orders, 0);
  const hourlyMax = Math.max(1, ...hourly.map((row) => row.orders));
  // Backend har date ke liye zero-filled row bhejta hai, isliye "empty" ka matlab hai koi activity nahi.
  const dailyHasActivity = daily.some(
    (row) => row.orders > 0 || row.cancelled_orders > 0 || row.gross_sales_paise > 0,
  );
  const dayEnd = summary?.day_end;

  return (
    <div>
      <PageHeader
        title="Reports"
        subtitle={
          summary
            ? `${formatDateOnly(summary.from_date)} to ${formatDateOnly(summary.to_date)} · ${summary.days} days`
            : "Sales, tax, items and table performance."
        }
      >
        <div className="inline-flex rounded-full border border-line bg-surface p-1" role="group" aria-label="Report period">
          {([7, 30] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={days === value}
              onClick={() => changeDays(value)}
              className={cx(
                "min-h-11 min-w-[84px] rounded-full px-4 text-sm font-medium transition-colors sm:min-h-9",
                days === value ? "bg-ink text-canvas" : "text-muted hover:text-ink",
              )}
            >
              {value} days
            </button>
          ))}
        </div>
        <Button variant="secondary" size="sm" className="min-h-11 sm:min-h-9" onClick={() => void load(days, true)} disabled={loading}>
          Refresh
        </Button>
      </PageHeader>

      {error ? (
        <Notice kind="error" className="mb-4">
          {error}
        </Notice>
      ) : null}

      {loading && !summary ? (
        <div className="flex items-center gap-2 py-10 text-sm text-muted">
          <Spinner /> Loading report...
        </div>
      ) : null}

      {!loading && !summary && error ? (
        <EmptyState>
          Could not load the report.{" "}
          <button type="button" onClick={() => void load(days)} className="font-semibold text-accent underline underline-offset-2">
            Try again
          </button>
        </EmptyState>
      ) : null}

      {summary && kpis && dayEnd ? (
        <div className="space-y-5">
          {/* KPIs */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <KpiCard label="Orders" value={String(kpis.orders)} hint={`Last ${summary.days} days`} />
            <KpiCard label="Gross sales" value={formatPaise(kpis.gross_sales_paise)} hint="Before discounts" />
            <KpiCard label="Net sales" value={formatPaise(kpis.net_sales_paise)} hint="Taxable value after discounts" />
            <KpiCard label="GST" value={formatPaise(kpis.tax_paise)} hint="CGST + SGST" />
            <KpiCard label="Discounts" value={formatPaise(kpis.discounts_paise)} hint="Offers + manual" />
            <KpiCard label="Avg order value" value={formatPaise(kpis.avg_order_value_paise)} hint="Net sales per order" />
          </div>

          {/* Daily */}
          <SectionCard title="Daily sales" hint="Cancelled orders are shown separately and not included in sales.">
            {daily.length === 0 || !dailyHasActivity ? (
              <EmptyState>No sales recorded in this period yet.</EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead>
                    <tr>
                      <th className={thCls}>Date</th>
                      <th className={`${thCls} text-right`}>Orders</th>
                      <th className={`${thCls} text-right`}>Gross sales</th>
                      <th className={`${thCls} text-right`}>Net sales</th>
                      <th className={`${thCls} text-right`}>GST</th>
                      <th className={`${thCls} text-right`}>Discounts</th>
                      <th className={`${thCls} text-right`}>Cancelled</th>
                    </tr>
                  </thead>
                  <tbody>
                    {daily.map((row) => (
                      <tr key={row.date}>
                        <td className={tdCls}>{formatDateShort(row.date)}</td>
                        <td className={`${tdCls} text-right font-mono tabular-nums`}>{row.orders}</td>
                        <td className={`${tdCls} text-right font-mono tabular-nums`}>{formatPaise(row.gross_sales_paise)}</td>
                        <td className={`${tdCls} text-right font-mono tabular-nums`}>{formatPaise(row.net_sales_paise)}</td>
                        <td className={`${tdCls} text-right font-mono tabular-nums`}>{formatPaise(row.tax_paise)}</td>
                        <td className={`${tdCls} text-right font-mono tabular-nums`}>{formatPaise(row.discounts_paise)}</td>
                        <td className={`${tdCls} text-right font-mono tabular-nums`}>{row.cancelled_orders}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            {/* Hourly */}
            <SectionCard title="Orders by hour" hint="24-hour clock, all days in the selected period combined." className="lg:col-span-2">
              {hourly.length === 0 || hourlyTotal === 0 ? (
                <EmptyState>No orders in this period yet.</EmptyState>
              ) : (
                <div className="grid grid-cols-1 gap-x-8 gap-y-1.5 sm:grid-cols-2">
                  {hourly.map((row) => (
                    <div key={row.hour} className="flex items-center gap-2">
                      <span className="w-12 shrink-0 font-mono text-[11px] tabular-nums text-muted">
                        {String(row.hour).padStart(2, "0")}:00
                      </span>
                      <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-canvas">
                        <div
                          className="h-full rounded-full bg-accent"
                          style={{ width: `${Math.round((row.orders / hourlyMax) * 100)}%` }}
                        />
                      </div>
                      <span className="w-8 shrink-0 text-right font-mono text-xs tabular-nums text-ink">
                        {row.orders}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>

            {/* Day end */}
            <SectionCard title="Day-end summary" hint={formatDateOnly(dayEnd.date)}>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-field bg-mint p-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-forest">Paid</p>
                  <p className="mt-1 font-mono text-base font-medium tabular-nums text-forest">
                    {formatPaise(dayEnd.paid_total_paise)}
                  </p>
                </div>
                <div className="rounded-field bg-warn-soft p-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-warn">Unpaid</p>
                  <p className="mt-1 font-mono text-base font-medium tabular-nums text-warn">
                    {formatPaise(dayEnd.unpaid_total_paise)}
                  </p>
                </div>
                <div className="rounded-field bg-canvas p-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">Orders</p>
                  <p className="mt-1 font-mono text-base font-medium tabular-nums text-ink">{dayEnd.orders}</p>
                </div>
                <div className="rounded-field bg-canvas p-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">Cancelled</p>
                  <p className="mt-1 font-mono text-base font-medium tabular-nums text-ink">{dayEnd.cancelled_orders}</p>
                </div>
              </div>
              <dl className="mt-3 space-y-1.5 border-t border-line pt-3 text-sm">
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
            </SectionCard>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Top items */}
            <SectionCard title="Top items" hint="Ranked by quantity sold.">
              {summary.top_items.length === 0 ? (
                <EmptyState>No items sold in this period yet.</EmptyState>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[420px] text-left text-sm">
                    <thead>
                      <tr>
                        <th className={thCls}>Item</th>
                        <th className={`${thCls} text-right`}>Qty</th>
                        <th className={`${thCls} text-right`}>Revenue</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.top_items.map((item, index) => (
                        <tr key={`${item.name}-${index}`}>
                          <td className={tdCls}>{item.name}</td>
                          <td className={`${tdCls} text-right font-mono tabular-nums`}>{item.qty}</td>
                          <td className={`${tdCls} text-right font-mono tabular-nums`}>{formatPaise(item.revenue_paise)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SectionCard>

            {/* Zero sellers */}
            <SectionCard title="Zero sellers" hint="Menu items with no sales in this period. Check before removing them.">
              {summary.zero_sellers.length === 0 ? (
                <EmptyState>No zero sellers. Every menu item sold at least once in this period.</EmptyState>
              ) : (
                <ul className="flex flex-wrap gap-2">
                  {summary.zero_sellers.map((name, index) => (
                    <li key={`${name}-${index}`} className="rounded-full border border-line bg-canvas px-3 py-1 text-sm text-ink">
                      {name}
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Category mix */}
            <SectionCard title="Category mix" hint="Quantity and revenue by menu category.">
              {summary.category_mix.length === 0 ? (
                <EmptyState>No category sales in this period yet.</EmptyState>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[420px] text-left text-sm">
                    <thead>
                      <tr>
                        <th className={thCls}>Category</th>
                        <th className={`${thCls} text-right`}>Qty</th>
                        <th className={`${thCls} text-right`}>Revenue</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.category_mix.map((row, index) => (
                        <tr key={`${row.category}-${index}`}>
                          <td className={tdCls}>{row.category}</td>
                          <td className={`${tdCls} text-right font-mono tabular-nums`}>{row.qty}</td>
                          <td className={`${tdCls} text-right font-mono tabular-nums`}>{formatPaise(row.revenue_paise)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SectionCard>

            {/* Offer usage */}
            <SectionCard title="Offer usage" hint="Orders and discount given per offer.">
              {summary.offer_usage.length === 0 ? (
                <EmptyState>No offers were used in this period.</EmptyState>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[420px] text-left text-sm">
                    <thead>
                      <tr>
                        <th className={thCls}>Offer</th>
                        <th className={`${thCls} text-right`}>Orders</th>
                        <th className={`${thCls} text-right`}>Discount given</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.offer_usage.map((row, index) => (
                        <tr key={`${row.offer_name}-${index}`}>
                          <td className={tdCls}>{row.offer_name}</td>
                          <td className={`${tdCls} text-right font-mono tabular-nums`}>{row.orders}</td>
                          <td className={`${tdCls} text-right font-mono tabular-nums`}>{formatPaise(row.discount_paise)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SectionCard>
          </div>

          {/* Table performance */}
          <SectionCard title="Table performance" hint="Orders and revenue by table.">
            {summary.table_performance.length === 0 ? (
              <EmptyState>No table sales in this period yet.</EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px] text-left text-sm">
                  <thead>
                    <tr>
                      <th className={thCls}>Table</th>
                      <th className={`${thCls} text-right`}>Orders</th>
                      <th className={`${thCls} text-right`}>Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.table_performance.map((row, index) => (
                      <tr key={`${row.table_name}-${index}`}>
                        <td className={tdCls}>{row.table_name}</td>
                        <td className={`${tdCls} text-right font-mono tabular-nums`}>{row.orders}</td>
                        <td className={`${tdCls} text-right font-mono tabular-nums`}>{formatPaise(row.revenue_paise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        </div>
      ) : null}
    </div>
  );
}
