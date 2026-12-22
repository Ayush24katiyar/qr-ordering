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
  "flex min-h-12 w-full items-center justify-center rounded-xl bg-orange-600 px-4 text-base font-bold text-white hover:bg-orange-700 disabled:bg-orange-300";
const btnSecondaryCls =
  "flex min-h-12 w-full items-center justify-center rounded-xl border border-stone-300 bg-white px-4 text-base font-bold text-stone-800 hover:bg-stone-50 disabled:opacity-60";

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
    <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-stone-200 bg-white/95 px-4 py-2.5 backdrop-blur">
      <button
        type="button"
        onClick={onBack}
        className="-ml-2 flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm font-bold text-orange-700 hover:bg-orange-50"
      >
        <BackIcon />
        Menu
      </button>
      <h1 className="text-sm font-bold text-stone-900">Order status</h1>
      <span className="w-12" aria-hidden="true" />
    </header>
  );

  if (!order) {
    return (
      <div className="flex min-h-dvh flex-col">
        {header}
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          {loading ? (
            <>
              <Spinner className="h-6 w-6 text-orange-600" />
              <p className="text-sm text-stone-500">Loading your order...</p>
            </>
          ) : (
            <>
              <p className="text-base font-bold text-stone-900">Could not load this order</p>
              <p className="text-sm text-stone-500">{error ?? "Please try again."}</p>
              <button type="button" onClick={() => void load(false)} className={btnPrimaryCls}>
                Retry
              </button>
              <button type="button" onClick={onBack} className={btnSecondaryCls}>
                Back to menu
              </button>
            </>
          )}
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
          <div role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
            <p className="text-sm font-bold text-emerald-900">Order confirmed</p>
            <p className="mt-0.5 text-sm text-emerald-800">
              Order #{order.order_number} has been sent to the kitchen.
            </p>
          </div>
        ) : null}

        <section className="rounded-2xl border border-stone-200 bg-white p-4" aria-label="Order progress">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">Order</p>
              <p className="text-2xl font-bold leading-tight text-stone-900">#{order.order_number}</p>
              <p className="mt-1 text-xs text-stone-500">
                {order.table_name} · Placed {formatTime(order.placed_at)}
              </p>
            </div>
            <OrderStatusBadge status={order.status} />
          </div>

          {order.status !== "cancelled" ? <StatusTracker order={order} /> : null}

          {order.status === "cancelled" ? (
            <div className="mt-3 rounded-xl bg-red-50 px-3 py-2.5 text-sm font-semibold text-red-800">
              This order was cancelled{order.cancelled_at ? ` at ${formatTime(order.cancelled_at)}` : ""}.
            </div>
          ) : !terminal ? (
            <p className="mt-3 text-xs text-stone-500">
              {pollError ? "Connection issue — retrying automatically..." : "Status updates automatically."}
            </p>
          ) : null}

          {sessionExpired ? (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
              Your guest session has expired. Go back to the menu and{" "}
              {otpRequired ? "verify your phone again" : "enter your name and mobile number again"} to order more.
              This page shows the last known status.
            </div>
          ) : null}
        </section>

        <section className="rounded-2xl border border-stone-200 bg-white p-4" aria-label="Ordered items">
          <h2 className="text-sm font-bold text-stone-900">Items</h2>
          <ul className="mt-1 divide-y divide-stone-100">
            {order.items.map((item) => (
              <li key={String(item.id)} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="font-semibold text-stone-900">
                    <span className="tabular-nums">{item.quantity} ×</span> {item.name}
                    {item.is_ready ? (
                      <span className="ml-2 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-800">
                        Ready
                      </span>
                    ) : null}
                  </p>
                  {item.options.length > 0 ? (
                    <p className="mt-0.5 text-xs text-stone-500">
                      {item.options.map((option) => option.name).join(", ")}
                    </p>
                  ) : null}
                  {item.notes ? <p className="mt-0.5 text-xs font-medium text-amber-800">Note: {item.notes}</p> : null}
                </div>
                <span className="shrink-0 font-semibold tabular-nums text-stone-900">
                  {formatPaise(item.line_total_paise)}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-2xl border border-stone-200 bg-white p-4" aria-label="Bill">
          <h2 className="mb-2 text-sm font-bold text-stone-900">Bill</h2>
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
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            <p className="font-bold">Bill settled</p>
            <p className="mt-0.5 text-xs">
              Payment received{order.closed_at ? ` · closed at ${formatTime(order.closed_at)}` : ""}. Thank you.
            </p>
          </div>
        ) : (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <p className="font-bold">Pay at the counter</p>
            <p className="mt-0.5 text-xs">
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
            className="flex min-h-12 w-full items-center justify-center rounded-xl border border-red-300 bg-white px-4 text-base font-bold text-red-700 hover:bg-red-50 disabled:opacity-60"
          >
            {busy ? "Cancelling..." : "Cancel order"}
          </button>
        ) : null}

        <button type="button" onClick={onBack} className={btnPrimaryCls}>
          Add more items
        </button>
      </div>
    </div>
  );
}
