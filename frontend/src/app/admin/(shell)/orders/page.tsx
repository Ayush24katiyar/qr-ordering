"use client";
// Hinglish: admin orders list — Active / Today / All tabs. Active tab har 5 second pe silently refresh hota hai.
// Row click karne pe OrderDetail modal khulta hai; detail actions list ko onChanged se refresh karte hain.

import { useCallback, useEffect, useRef, useState } from "react";
import OrderDetail from "@/components/admin/OrderDetail";
import { EmptyState, Notice, OrderStatusBadge, PageHeader, Spinner, cardCls, cx } from "@/components/ui";
import { api, errorMessage, isAbortError } from "@/lib/api";
import { formatTime } from "@/lib/format";
import { formatPaise } from "@/lib/money";
import type { AdminOrderSummary, Id, OrderScope } from "@/lib/types";

const SCOPES: { key: OrderScope; label: string }[] = [
  { key: "active", label: "Active" },
  { key: "today", label: "Today" },
  { key: "all", label: "All" },
];

export default function AdminOrdersPage() {
  const [scope, setScope] = useState<OrderScope>("active");
  const [orders, setOrders] = useState<AdminOrderSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<Id | null>(null);
  const [tick, setTick] = useState(0);

  // scopeRef URL banane ke liye hai; changeScope ise render se pehle hi update kar deta hai.
  const scopeRef = useRef<OrderScope>("active");
  const reqSeqRef = useRef(0);

  const load = useCallback(async (silent: boolean) => {
    const requestedScope = scopeRef.current;
    const seq = ++reqSeqRef.current;
    if (!silent) setLoading(true);
    try {
      const res = await api<{ orders: AdminOrderSummary[] }>(`/api/admin/orders?scope=${requestedScope}`);
      if (seq !== reqSeqRef.current) return; // purana response naye scope/request ko overwrite na kare
      setOrders(res.orders);
      setError(null);
      setTick((t) => t + 1);
    } catch (err) {
      if (isAbortError(err)) return;
      if (seq === reqSeqRef.current) setError(errorMessage(err));
    } finally {
      if (seq === reqSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Mount fetch next tick pe (set-state-in-effect lint rule ke liye).
    const timer = window.setTimeout(() => {
      void load(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  // Sirf active tab auto-refresh hota hai; tab visible ho tabhi fetch karte hain.
  useEffect(() => {
    if (scope !== "active") return;
    const refresh = () => {
      if (document.visibilityState === "visible") void load(true);
    };
    const id = window.setInterval(refresh, 5000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [scope, load]);

  const changeScope = (next: OrderScope) => {
    if (next === scope) return;
    scopeRef.current = next; // render se pehle set karo, kyunki load() isi ref se URL banata hai
    setScope(next);
    setOrders([]);
    setError(null);
    setLoading(true);
    void load(false);
  };

  return (
    <div>
      <PageHeader title="Orders" subtitle="Live queue, today's orders and full history.">
        {scope === "active" ? (
          <span className="flex items-center gap-1.5 text-xs text-muted">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-forest" aria-hidden="true" />
            Auto-refreshes every 5s
          </span>
        ) : null}
      </PageHeader>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-full border border-line bg-surface p-1" role="group" aria-label="Order scope">
          {SCOPES.map((item) => (
            <button
              key={item.key}
              type="button"
              aria-pressed={scope === item.key}
              onClick={() => changeScope(item.key)}
              className={cx(
                "inline-flex min-h-11 min-w-[84px] items-center justify-center rounded-full px-3.5 py-1.5 text-[12.5px] font-medium transition-colors sm:min-h-9",
                scope === item.key ? "bg-ink text-canvas" : "text-muted hover:text-ink",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void load(true)}
          className="flex min-h-11 items-center gap-2 rounded-field border border-line bg-surface px-3.5 text-sm font-medium text-ink transition-colors hover:bg-canvas sm:min-h-9"
        >
          {loading ? <Spinner className="h-4 w-4" /> : null}
          Refresh
        </button>
      </div>

      {error ? (
        <Notice kind="error" className="mb-3">
          {error}
        </Notice>
      ) : null}

      <div className={`${cardCls} overflow-hidden`}>
        {loading && orders.length === 0 ? (
          <div className="flex items-center gap-2 px-4 py-10 text-sm text-muted">
            <Spinner /> Loading orders...
          </div>
        ) : orders.length === 0 ? (
          <EmptyState className="m-4">
            {scope === "active"
              ? "No active orders right now. New orders will show up here automatically."
              : "No orders found in this view."}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {orders.map((order) => (
              <li key={String(order.id)}>
                <button
                  type="button"
                  onClick={() => setSelectedId(order.id)}
                  className="flex w-full flex-wrap items-center gap-x-4 gap-y-1.5 px-3.5 py-3 text-left transition-colors hover:bg-canvas"
                >
                  <span className="w-24 shrink-0">
                    <span className="block truncate text-sm font-medium text-ink">{order.table_name}</span>
                    <span className="block font-mono text-[11.5px] text-muted">#{order.order_number}</span>
                  </span>
                  <span className="min-w-[8rem] flex-1">
                    <span className="block truncate text-sm text-muted">{order.guest_name || "Guest"}</span>
                    <span className="block truncate text-xs text-muted">
                      {order.guest_phone} · {order.item_count} {order.item_count === 1 ? "item" : "items"}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <OrderStatusBadge status={order.status} />
                    <span className="w-24 text-right font-mono text-[13px] font-medium tabular-nums text-ink">
                      {formatPaise(order.total_paise)}
                    </span>
                    <span className="w-16 text-right text-xs text-muted">{formatTime(order.placed_at)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {selectedId !== null ? (
        <OrderDetail
          key={String(selectedId)}
          orderId={selectedId}
          refreshTick={tick}
          onClose={() => setSelectedId(null)}
          onChanged={() => void load(true)}
        />
      ) : null}
    </div>
  );
}
