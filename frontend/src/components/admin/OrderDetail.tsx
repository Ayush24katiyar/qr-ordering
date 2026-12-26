"use client";
// Hinglish: admin order detail modal — items, bill, timestamps aur status/cancel/close/discount actions.
// Har action ke baad detail + list dono refresh hote hain. State transitions backend hi decide karta hai;
// yahan sirf contract ke allowed next steps ke buttons dikhte hain, isliye API error aaye to dikhana mat bhoolo.

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Button,
  Modal,
  Notice,
  OrderStatusBadge,
  PaymentStatusBadge,
  Spinner,
  TotalsBreakdown,
  inputCls,
  labelCls,
} from "@/components/ui";
import { api, errorMessage, isAbortError } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { formatPaise, isValidRupeeInput, rupeesToPaise } from "@/lib/money";
import type { AdminOrderDetail, Id, OrderStatus, PaymentMethod } from "@/lib/types";

const NEXT_STEP: Partial<Record<OrderStatus, { status: "accepted" | "preparing" | "ready" | "served"; label: string }>> = {
  placed: { status: "accepted", label: "Accept order" },
  accepted: { status: "preparing", label: "Start preparing" },
  preparing: { status: "ready", label: "Mark ready" },
  ready: { status: "served", label: "Mark served" },
};

const CANCELLABLE: OrderStatus[] = ["placed", "accepted", "preparing", "ready"];

export default function OrderDetail({
  orderId,
  refreshTick,
  onClose,
  onChanged,
}: {
  orderId: Id;
  refreshTick: number;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [order, setOrder] = useState<AdminOrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [closeMethod, setCloseMethod] = useState<PaymentMethod>("cash");
  const [discountAmount, setDiscountAmount] = useState("");
  const [discountReason, setDiscountReason] = useState("");

  const inFlightRef = useRef(false);
  const hasDataRef = useRef(false);
  // React state `busy` sirf buttons disable karta hai (agli render tak purana rehta hai);
  // double-submit rokne ke liye synchronous ref guard.
  const busyRef = useRef(false);

  const load = useCallback(
    async (silent: boolean) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      if (!silent) setLoading(true);
      try {
        const res = await api<AdminOrderDetail>(`/api/admin/orders/${orderId}`);
        hasDataRef.current = true;
        setOrder(res);
        setLoadError(null);
      } catch (error) {
        if (isAbortError(error)) return;
        if (!hasDataRef.current) setLoadError(errorMessage(error));
      } finally {
        inFlightRef.current = false;
        if (!silent) setLoading(false);
      }
    },
    [orderId],
  );

  useEffect(() => {
    // Mount fetch next tick pe (set-state-in-effect lint rule ke liye).
    const timer = window.setTimeout(() => {
      void load(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  // List ke auto-refresh ke saath detail bhi sync rehti hai.
  useEffect(() => {
    if (refreshTick <= 0) return;
    const timer = window.setTimeout(() => {
      void load(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refreshTick, load]);

  const runAction = async (key: string, fn: () => Promise<AdminOrderDetail>): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(key);
    setActionError(null);
    setNotice(null);
    try {
      const updated = await fn();
      hasDataRef.current = true;
      setOrder(updated);
      onChanged();
      return true;
    } catch (error) {
      if (isAbortError(error)) return false;
      setActionError(errorMessage(error));
      onChanged();
      return false;
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const setStatus = (status: "accepted" | "preparing" | "ready" | "served") =>
    runAction(`status-${status}`, () =>
      api<AdminOrderDetail>(`/api/admin/orders/${orderId}/status`, { method: "PATCH", body: { status } }),
    );

  const confirmCancel = async () => {
    const ok = await runAction("cancel", () =>
      api<AdminOrderDetail>(`/api/admin/orders/${orderId}/status`, {
        method: "PATCH",
        body: { status: "cancelled", reason: cancelReason.trim() || undefined },
      }),
    );
    if (ok) {
      setCancelOpen(false);
      setCancelReason("");
      setNotice("Order cancelled.");
    }
  };

  const closeOrder = async () => {
    const ok = await runAction("close", () =>
      api<AdminOrderDetail>(`/api/admin/orders/${orderId}/close`, {
        method: "POST",
        body: { payment_method: closeMethod },
      }),
    );
    if (ok) setNotice("Order closed and payment recorded.");
  };

  const applyDiscount = async () => {
    if (!isValidRupeeInput(discountAmount)) {
      setActionError("Enter a valid discount amount in rupees (e.g. 50 or 50.50).");
      return;
    }
    const reason = discountReason.trim();
    if (!reason) {
      setActionError("Reason is required for a manual discount.");
      return;
    }
    const ok = await runAction("discount", () =>
      api<AdminOrderDetail>(`/api/admin/orders/${orderId}/manual-discount`, {
        method: "POST",
        body: { discount_paise: rupeesToPaise(discountAmount), reason },
      }),
    );
    if (ok) {
      setDiscountAmount("");
      setDiscountReason("");
      setNotice("Manual discount updated.");
    }
  };

  const nextStep = order ? NEXT_STEP[order.status] : undefined;
  const canCancel = order ? CANCELLABLE.includes(order.status) : false;
  const canDiscount = order ? order.status !== "closed" && order.status !== "cancelled" : false;

  const timestamps: [string, string | null][] = order
    ? [
        ["Placed", order.placed_at],
        ["Accepted", order.accepted_at],
        ["Preparing", order.preparing_at],
        ["Ready", order.ready_at],
        ["Served", order.served_at],
        ["Closed", order.closed_at],
        ["Cancelled", order.cancelled_at],
      ]
    : [];

  return (
    <Modal open onClose={onClose} title={order ? `Order #${order.order_number}` : "Order details"} size="xl">
      {loading && !order ? (
        <div className="flex items-center gap-2 py-8 text-sm text-muted">
          <Spinner /> Loading order...
        </div>
      ) : !order ? (
        <div className="space-y-3">
          <Notice kind="error">{loadError ?? "Order could not be loaded."}</Notice>
          <div className="flex gap-2">
            <Button onClick={() => void load(false)}>Retry</Button>
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 rounded-card border border-line bg-canvas p-3.5">
            <div className="min-w-0">
              <p className="font-display text-[24px] leading-tight font-semibold tracking-[-0.01em] text-ink">{order.table_name}</p>
              <p className="mt-0.5 text-sm text-muted">
                {order.guest_name || "Guest"} · {order.guest_phone || order.guest_phone_masked}
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-muted">Placed {formatDateTime(order.placed_at)}</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <OrderStatusBadge status={order.status} />
              <PaymentStatusBadge status={order.payment_status} />
              {order.payment_method ? (
                <span className="rounded-full border border-line bg-surface px-2.5 py-1 font-mono text-[10.5px] font-medium uppercase text-muted">
                  {order.payment_method}
                </span>
              ) : null}
            </div>
          </div>

          {actionError ? <Notice kind="error">{actionError}</Notice> : null}
          {notice ? (
            <Notice kind="success" onClose={() => setNotice(null)}>
              {notice}
            </Notice>
          ) : null}
          {order.status === "cancelled" && order.cancel_reason ? (
            <Notice kind="warning">Cancellation reason: {order.cancel_reason}</Notice>
          ) : null}

          {nextStep ? (
            <div className="flex flex-wrap items-center gap-2 rounded-card border border-line bg-surface p-3">
              <Button
                size="lg"
                onClick={() => void setStatus(nextStep.status)}
                loading={busy === `status-${nextStep.status}`}
                disabled={busy !== null}
              >
                {nextStep.label}
              </Button>
              {canCancel ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setCancelOpen((open) => !open);
                    setActionError(null);
                  }}
                  disabled={busy !== null}
                >
                  Cancel order
                </Button>
              ) : null}
            </div>
          ) : null}

          {canCancel && cancelOpen ? (
            <div className="space-y-2 rounded-card border border-danger/25 bg-danger-soft p-3.5">
              <label htmlFor="cancel-reason" className={labelCls}>
                Cancellation reason (optional)
              </label>
              <input
                id="cancel-reason"
                type="text"
                className={inputCls}
                value={cancelReason}
                onChange={(event) => setCancelReason(event.target.value)}
                placeholder="e.g. Item unavailable, guest changed mind"
              />
              <div className="flex flex-wrap gap-2">
                <Button variant="danger" onClick={() => void confirmCancel()} loading={busy === "cancel"} disabled={busy !== null}>
                  Confirm cancel
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setCancelOpen(false);
                    setCancelReason("");
                  }}
                  disabled={busy !== null}
                >
                  Keep order
                </Button>
              </div>
            </div>
          ) : null}

          {order.status === "served" ? (
            <div className="rounded-card border border-forest/20 bg-mint p-3.5">
              <p className="text-sm font-semibold text-forest">Collect payment and close the bill</p>
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <div className="w-36">
                  <label htmlFor="close-method" className={labelCls}>
                    Payment method
                  </label>
                  <select
                    id="close-method"
                    className={inputCls}
                    value={closeMethod}
                    onChange={(event) => setCloseMethod(event.target.value as PaymentMethod)}
                    disabled={busy !== null}
                  >
                    <option value="cash">Cash</option>
                    <option value="upi">UPI</option>
                    <option value="card">Card</option>
                  </select>
                </div>
                <Button variant="success" onClick={() => void closeOrder()} loading={busy === "close"} disabled={busy !== null}>
                  Close order · {formatPaise(order.total_paise)}
                </Button>
              </div>
            </div>
          ) : null}

          {canDiscount ? (
            <div className="rounded-card border border-line p-3.5">
              <p className="font-display text-[18px] font-semibold text-ink">Manual discount</p>
              {order.manual_discount_paise > 0 ? (
                <p className="mt-0.5 font-mono text-[11.5px] text-muted">
                  Current manual discount: {formatPaise(order.manual_discount_paise)}
                </p>
              ) : null}
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <div className="w-36">
                  <label htmlFor="discount-amount" className={labelCls}>
                    Amount (₹)
                  </label>
                  <input
                    id="discount-amount"
                    type="text"
                    inputMode="decimal"
                    className={inputCls}
                    value={discountAmount}
                    onChange={(event) => setDiscountAmount(event.target.value)}
                    placeholder="e.g. 100"
                    disabled={busy !== null}
                  />
                </div>
                <div className="min-w-[200px] flex-1">
                  <label htmlFor="discount-reason" className={labelCls}>
                    Reason
                  </label>
                  <input
                    id="discount-reason"
                    type="text"
                    className={inputCls}
                    value={discountReason}
                    onChange={(event) => setDiscountReason(event.target.value)}
                    placeholder="e.g. Service delay"
                    disabled={busy !== null}
                  />
                </div>
                <Button variant="secondary" onClick={() => void applyDiscount()} loading={busy === "discount"} disabled={busy !== null}>
                  Apply discount
                </Button>
              </div>
            </div>
          ) : null}

          <section aria-label="Order items">
            <h3 className="mb-2 font-display text-[18px] font-semibold text-ink">Items</h3>
            <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
              {order.items.map((item) => (
                <li key={String(item.id)} className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium text-ink">
                      <span className="font-mono tabular-nums text-muted">{item.quantity} ×</span> {item.name}
                      {item.is_ready ? (
                        <span className="ml-2 rounded-full bg-mint px-2 py-0.5 text-[10px] font-semibold uppercase text-forest">
                          Ready
                        </span>
                      ) : null}
                    </p>
                    {item.options.length > 0 ? (
                      <p className="mt-0.5 text-xs text-muted">
                        {item.options.map((opt) => opt.name).join(", ")}
                      </p>
                    ) : null}
                    {item.notes ? <p className="mt-0.5 text-xs font-medium text-warn">Note: {item.notes}</p> : null}
                  </div>
                  <span className="shrink-0 font-mono text-[13px] font-medium tabular-nums text-ink">
                    {formatPaise(item.line_total_paise)}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <section className="rounded-card border border-line bg-canvas p-3.5" aria-label="Bill">
              <h3 className="mb-2 font-display text-[18px] font-semibold text-ink">Bill</h3>
              <TotalsBreakdown
                totals={order}
                discounts={[
                  {
                    label: order.applied_offer
                      ? `Offer (${order.applied_offer.name}${order.applied_offer.code ? ` · ${order.applied_offer.code}` : ""})`
                      : "Offer discount",
                    paise: order.offer_discount_paise,
                  },
                  { label: "Manual discount", paise: order.manual_discount_paise },
                ]}
              />
            </section>

            <section className="rounded-card border border-line p-3.5" aria-label="Timestamps">
              <h3 className="mb-2 font-display text-[18px] font-semibold text-ink">Timeline</h3>
              <dl className="space-y-1.5 text-sm">
                {timestamps
                  .filter(([, value]) => Boolean(value))
                  .map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-3">
                      <dt className="text-muted">{label}</dt>
                      <dd className="font-mono text-[12px] tabular-nums text-ink">{formatDateTime(value)}</dd>
                    </div>
                  ))}
              </dl>
            </section>
          </div>

          {loadError ? (
            <Notice kind="warning">Could not refresh this order: {loadError}</Notice>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
