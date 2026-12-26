"use client";
// Hinglish: guest order tracking view — 5s polling + visibilitychange/online pe turant refresh, status timeline,
// items, bill aur can_cancel par cancel. Kya nahi karna: 401 ko generic error ki tarah dikhana (wo session
// expiry hai, guest ko dobara OTP verify karna hoga) aur expiry ke baad polls ko chalta rehne dena.

import { useCallback, useEffect, useRef, useState } from "react";
import { Notice, OrderStatusBadge, Spinner, TotalsBreakdown } from "@/components/ui";
import { api, errorMessage, isAbortError, isApiError } from "@/lib/api";
import { formatTime } from "@/lib/format";
import { formatPaise } from "@/lib/money";
import type { GuestOrderDetail, Id } from "@/lib/types";
import StatusTracker from "./StatusTracker";

const TERMINAL_STATUSES = new Set(["closed", "cancelled"]);
const btnPrimaryCls =
  "flex min-h-[52px] w-full items-center justify-center rounded-card bg-accent px-4 text-[15px] font-medium text-white transition-[background-color,transform] hover:bg-accent/90 active:scale-[0.99] disabled:bg-line disabled:text-muted";
const btnSecondaryCls =
  "flex min-h-12 w-full items-center justify-center rounded-card border border-line bg-surface px-4 text-[15px] font-medium text-ink hover:bg-canvas disabled:opacity-60";

function BackIcon() {
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
      <path d="M12 4l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function OrderTrack({
  orderId,
  initial,
  justPlaced,
  otpRequired,
  onBack,
  onOrderUpdated,
  onSessionExpired,
}: {
  orderId: Id;
  initial: GuestOrderDetail | null;
  justPlaced: boolean;
  otpRequired: boolean;
  onBack: () => void;
  onOrderUpdated: (order: GuestOrderDetail) => void;
  onSessionExpired: () => void;
}) {
  const [order, setOrder] = useState<GuestOrderDetail | null>(initial);
  const [loading, setLoading] = useState(!initial);
  const [error, setError] = useState<string | null>(null);
  const [pollError, setPollError] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Callbacks ref me rakhte hain taaki parent ke re-render se polling effect reset na ho.
  const cbRef = useRef({ onOrderUpdated, onSessionExpired });
  useEffect(() => {
    cbRef.current = { onOrderUpdated, onSessionExpired };
  });

  const inFlightRef = useRef(false);
  const hasDataRef = useRef(Boolean(initial));
  const statusRef = useRef<string | null>(initial?.status ?? null);
  const expiredRef = useRef(false);

  const applyOrder = useCallback((next: GuestOrderDetail) => {
    hasDataRef.current = true;
    statusRef.current = next.status;
    setOrder(next);
    setLoading(false);
    cbRef.current.onOrderUpdated(next);
  }, []);

  const load = useCallback(
    async (silent: boolean) => {
      if (inFlightRef.current || expiredRef.current) return;
      inFlightRef.current = true;
      if (!silent) setLoading(true);
      try {
        const res = await api<GuestOrderDetail>(`/api/guest/orders/${orderId}`);
        applyOrder(res);
        setError(null);
        setPollError(false);
      } catch (err) {
        if (isAbortError(err)) return;
        if (isApiError(err, 401)) {
          expiredRef.current = true;
          setSessionExpired(true);
          cbRef.current.onSessionExpired();
        } else if (hasDataRef.current) {
          setPollError(true);
        } else {
          setError(errorMessage(err));
        }
      } finally {
        inFlightRef.current = false;
        if (!silent) setLoading(false);
      }
    },
    [orderId, applyOrder],
  );

  useEffect(() => {
    window.scrollTo(0, 0);
    // Pehla fetch next tick pe (set-state-in-effect lint rule ke liye); baaki refresh external events se hote hain.
    const start = window.setTimeout(() => {
      void load(false);
    }, 0);
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      if (TERMINAL_STATUSES.has(statusRef.current ?? "")) return;
      void load(true);
    };
    const timer = window.setInterval(refresh, 5000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => {
      window.clearTimeout(start);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [load]);

  const cancelOrder = async () => {
    if (busy || !order || !order.can_cancel) return;
    if (!window.confirm("Cancel this order? This cannot be undone.")) return;
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      const res = await api<GuestOrderDetail>(`/api/guest/orders/${orderId}/cancel`, { method: "POST" });
      applyOrder(res);
      setNotice("Your order has been cancelled.");
    } catch (err) {
      if (isApiError(err, 401)) {
        expiredRef.current = true;
        setSessionExpired(true);
        cbRef.current.onSessionExpired();
      } else {
        setActionError(errorMessage(err));
      }
      void load(true);
    } finally {
      setBusy(false);
    }
  };

  const header = (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-canvas/85 px-2 backdrop-blur-md">
      <button
        type="button"
        onClick={onBack}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink hover:bg-surface"
      >
        <BackIcon />
        <span className="sr-only">Menu</span>
      </button>
      <h1 className="truncate font-display text-[20px] font-semibold leading-tight tracking-[-0.01em] text-ink">
        Order status
      </h1>
    </header>
  );

  if (!order) {
    return (
      <div className="flex min-h-dvh flex-col">
        {header}
        <div className="flex flex-1 items-center justify-center px-6 py-10">
          <div className="w-full max-w-sm rounded-sheet border border-line bg-surface p-6 text-center">
            {loading ? (
              <div className="flex flex-col items-center gap-3">
                <Spinner className="h-6 w-6 text-accent" />
                <p className="text-sm text-muted">Loading your order...</p>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-3">
                <p className="font-display text-[22px] font-semibold text-ink">Could not load this order</p>
                <p className="text-sm text-muted">{error ?? "Please try again."}</p>
                <button type="button" onClick={() => void load(false)} className={btnPrimaryCls}>
                  Retry
                </button>
                <button type="button" onClick={onBack} className={btnSecondaryCls}>
                  Back to menu
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const terminal = TERMINAL_STATUSES.has(order.status);
  const cancelAllowed = order.can_cancel && order.status !== "cancelled" && order.status !== "closed";
  const settled = order.status === "closed" || order.payment_status === "paid";

  return (
    <div className="flex min-h-dvh flex-col">
      {header}

      <div className="flex-1 space-y-3 px-4 pb-8 pt-4">
        {justPlaced ? (
          <div role="status" className="rounded-card border border-forest/20 bg-mint px-4 py-3">
            <p className="text-sm font-medium text-forest">Order confirmed</p>
            <p className="mt-0.5 text-sm text-forest/85">
              Order #{order.order_number} has been sent to the kitchen.
            </p>
          </div>
        ) : null}

        <section className="rounded-card border border-line bg-surface p-4 sm:p-5" aria-label="Order progress">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">Order</p>
              <p className="font-display text-[30px] font-semibold leading-[1.05] tracking-[-0.01em] text-ink tabular-nums">
                #{order.order_number}
              </p>
              <p className="mt-1 text-xs text-muted">
                {order.table_name} · Placed {formatTime(order.placed_at)}
              </p>
            </div>
            <OrderStatusBadge status={order.status} />
          </div>

          {order.status !== "cancelled" ? <StatusTracker order={order} /> : null}

          {order.status === "cancelled" ? (
            <div className="mt-3 rounded-field bg-danger-soft px-3.5 py-2.5 text-sm font-medium text-danger">
              This order was cancelled{order.cancelled_at ? ` at ${formatTime(order.cancelled_at)}` : ""}.
            </div>
          ) : !terminal ? (
            <p className="mt-3 text-xs text-muted">
              {pollError ? "Connection issue — retrying automatically..." : "Status updates automatically."}
            </p>
          ) : null}

          {sessionExpired ? (
            <div className="mt-3 rounded-field border border-warn/25 bg-warn-soft px-3.5 py-2.5 text-xs leading-relaxed text-warn">
              Your guest session has expired. Go back to the menu and{" "}
              {otpRequired ? "verify your phone again" : "enter your name and mobile number again"} to order more.
              This page shows the last known status.
            </div>
          ) : null}
        </section>

        <section className="rounded-card border border-line bg-surface p-4 sm:p-5" aria-label="Ordered items">
          <h2 className="font-display text-[18px] font-semibold text-ink">Items</h2>
          <ul className="mt-1.5 divide-y divide-line">
            {order.items.map((item) => (
              <li key={String(item.id)} className="flex items-start justify-between gap-3 py-3 text-sm">
                <div className="min-w-0">
                  <p className="font-medium text-ink">
                    <span className="font-mono tabular-nums text-muted">{item.quantity} ×</span> {item.name}
                    {item.is_ready ? (
                      <span className="ml-2 rounded-full bg-mint px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-forest">
                        Ready
                      </span>
                    ) : null}
                  </p>
                  {item.options.length > 0 ? (
                    <p className="mt-0.5 text-xs text-muted">
                      {item.options.map((option) => option.name).join(", ")}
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

        <section className="rounded-card border border-line bg-surface p-4 sm:p-5" aria-label="Bill">
          <h2 className="mb-1.5 font-display text-[18px] font-semibold text-ink">Bill</h2>
          <TotalsBreakdown
            totals={order}
            totalLabel="Total"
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

        {order.status === "cancelled" ? null : settled ? (
          <div className="rounded-card border border-forest/20 bg-mint px-4 py-3 text-sm text-forest">
            <p className="font-medium">Bill settled</p>
            <p className="mt-0.5 text-xs text-forest/80">
              Payment received{order.closed_at ? ` · closed at ${formatTime(order.closed_at)}` : ""}. Thank you.
            </p>
          </div>
        ) : (
          <div className="rounded-card border border-warn/25 bg-warn-soft px-4 py-3 text-sm text-warn">
            <p className="font-medium">Pay at the counter</p>
            <p className="mt-0.5 text-xs text-warn/85">
              Please pay {formatPaise(order.total_paise)} at the counter. Staff will close your bill.
            </p>
          </div>
        )}

        {actionError ? <Notice kind="error">{actionError}</Notice> : null}
        {notice ? (
          <Notice kind="success" onClose={() => setNotice(null)}>
            {notice}
          </Notice>
        ) : null}

        {cancelAllowed ? (
          <button
            type="button"
            onClick={() => void cancelOrder()}
            disabled={busy}
            className="flex min-h-12 w-full items-center justify-center rounded-card border border-danger/30 bg-surface px-4 text-[15px] font-medium text-danger hover:bg-danger-soft disabled:opacity-60"
          >
            {busy ? "Cancelling..." : "Cancel order"}
          </button>
        ) : null}

        <button
          type="button"
          onClick={onBack}
          className="flex min-h-[52px] w-full items-center justify-center rounded-card bg-ink px-4 text-[15px] font-medium text-canvas transition-transform hover:bg-ink/90 active:scale-[0.99]"
        >
          Add more items
        </button>
      </div>
    </div>
  );
}
