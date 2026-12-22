"use client";
// Hinglish: kitchen ka single ticket card — bada table name, live timer, item lines with per-item ready checkbox
// aur ek bada action button (Start → Mark ready → Served). Pure presentational; API calls board karta hai.
// Kya nahi karna: yahan drag-and-drop ya ek se zyada primary actions add karna.

import { cx } from "@/components/ui";
import { firstName, formatElapsed } from "@/lib/format";
import type { Id, KitchenOrder, KitchenOrderItem, OrderStatus } from "@/lib/types";

export type KitchenAction = "preparing" | "ready" | "served";

export function nextKitchenAction(status: OrderStatus): KitchenAction | null {
  if (status === "placed" || status === "accepted") return "preparing";
  if (status === "preparing") return "ready";
  if (status === "ready") return "served";
  return null;
}

const ACTION_BUTTON: Record<KitchenAction, { label: string; className: string }> = {
  preparing: {
    label: "Start preparing",
    className: "bg-sky-400 text-black hover:bg-sky-300",
  },
  ready: {
    label: "Mark ready",
    className: "bg-emerald-400 text-black hover:bg-emerald-300",
  },
  served: {
    label: "Served",
    className: "bg-white text-black hover:bg-stone-200",
  },
};

export default function KitchenTicket({
  order,
  now,
  isNew,
  actionBusy,
  isItemBusy,
  onAdvance,
  onToggleItem,
  onAcknowledge,
}: {
  order: KitchenOrder;
  now: number;
  isNew: boolean;
  actionBusy: boolean;
  isItemBusy: (itemId: Id) => boolean;
  onAdvance: () => void;
  onToggleItem: (item: KitchenOrderItem) => void;
  onAcknowledge: () => void;
}) {
  const placedMs = new Date(order.placed_at).getTime();
  const seconds = now > 0 && Number.isFinite(placedMs) ? Math.max(0, Math.floor((now - placedMs) / 1000)) : 0;
  const timerCls =
    seconds >= 600
      ? "bg-red-500 text-white"
      : seconds >= 300
        ? "bg-amber-400 text-black"
        : "bg-stone-800 text-stone-100";

  const action = nextKitchenAction(order.status);
  const actionInfo =
    action === "preparing"
      ? order.status === "placed"
        ? { label: "Start", className: "bg-amber-400 text-black hover:bg-amber-300" }
        : ACTION_BUTTON.preparing
      : action
        ? ACTION_BUTTON[action]
        : null;

  const guest = firstName(order.guest_name);

  return (
    <article
      onClick={onAcknowledge}
      className={cx(
        "flex flex-col rounded-2xl border-2 bg-stone-900 p-4",
        isNew ? "border-amber-400 shadow-[0_0_0_4px_rgba(251,191,36,0.25)]" : "border-stone-700",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="break-words text-4xl font-black leading-none tracking-tight text-white sm:text-5xl">
              {order.table_name}
            </h3>
            {isNew ? (
              <span className="animate-pulse rounded bg-amber-400 px-2 py-0.5 text-xs font-black uppercase tracking-wider text-black">
                New
              </span>
            ) : null}
          </div>
          <p className="mt-2 text-base font-bold text-stone-200">
            #{order.order_number}
            {guest ? <span className="font-semibold text-stone-400"> · {guest}</span> : null}
          </p>
        </div>
        <div
          className={cx("shrink-0 rounded-lg px-3 py-1.5 font-mono text-2xl font-black tabular-nums", timerCls)}
          aria-label={`Waiting ${formatElapsed(seconds)}`}
        >
          {now > 0 ? formatElapsed(seconds) : "--:--"}
        </div>
      </div>

      {order.status === "placed" ? (
        <p className="mt-2 text-xs font-black uppercase tracking-widest text-amber-300">New order · not started</p>
      ) : order.status === "accepted" ? (
        <p className="mt-2 text-xs font-black uppercase tracking-widest text-sky-300">Accepted · not started</p>
      ) : null}

      <ul className="mt-3 flex-1 space-y-2 border-t border-stone-800 pt-3">
        {order.items.map((item) => {
          const busy = isItemBusy(item.id);
          return (
            <li key={String(item.id)} className="flex items-start gap-3">
              <button
                type="button"
                role="checkbox"
                aria-checked={item.is_ready}
                aria-label={`${item.name}: mark ready`}
                disabled={busy}
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleItem(item);
                }}
                className={cx(
                  "mt-0.5 flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border-2 transition-colors disabled:opacity-60",
                  item.is_ready
                    ? "border-emerald-300 bg-emerald-400 text-black"
                    : "border-stone-500 bg-stone-800 text-transparent hover:border-stone-300",
                )}
              >
                <svg viewBox="0 0 20 20" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
                  <path d="M4 10.5l4 4 8-9" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              <div className="min-w-0 flex-1">
                <p
                  className={cx(
                    "text-xl font-bold leading-tight",
                    item.is_ready ? "text-stone-400 line-through" : "text-white",
                  )}
                >
                  <span className="tabular-nums">{item.quantity} ×</span> {item.name}
                </p>
                {item.options.length > 0 ? (
                  <p className="mt-0.5 text-base font-black leading-snug text-amber-300">
                    + {item.options.map((option) => option.name).join(", ")}
                  </p>
                ) : null}
                {item.notes ? (
                  <p className="mt-0.5 text-base font-black leading-snug text-amber-100">Note: {item.notes}</p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>

      {action && actionInfo ? (
        <button
          type="button"
          disabled={actionBusy}
          onClick={(event) => {
            event.stopPropagation();
            onAdvance();
          }}
          className={cx(
            "mt-4 flex min-h-16 w-full items-center justify-center rounded-xl px-4 text-xl font-black uppercase tracking-wide transition-colors disabled:cursor-not-allowed disabled:opacity-60",
            actionInfo.className,
          )}
        >
          {actionBusy ? "Saving..." : actionInfo.label}
        </button>
      ) : null}
    </article>
  );
}
