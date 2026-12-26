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
    className: "bg-ember text-night hover:bg-ember/90",
  },
  ready: {
    label: "Mark ready",
    className: "bg-mint-bright text-night hover:bg-mint-bright/90",
  },
  served: {
    label: "Served",
    className: "border border-night-line bg-night text-night-ink hover:bg-night-line",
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
      ? "bg-red-bright text-night"
      : seconds >= 300
        ? "bg-ember text-night"
        : "border border-night-line bg-night text-night-ink";

  const action = nextKitchenAction(order.status);
  const actionInfo =
    action === "preparing"
      ? order.status === "placed"
        ? { label: "Start", className: "bg-ember text-night hover:bg-ember/90" }
        : ACTION_BUTTON.preparing
      : action
        ? ACTION_BUTTON[action]
        : null;

  const guest = firstName(order.guest_name);

  return (
    <article
      onClick={onAcknowledge}
      className={cx(
        "relative flex flex-col overflow-hidden rounded-card border bg-night-2 p-4 pl-5 transition-colors",
        isNew ? "border-ember ring-2 ring-ember/20" : "border-night-line",
      )}
    >
      <span
        aria-hidden="true"
        className={cx(
          "absolute inset-y-0 left-0 w-1",
          order.status === "ready" ? "bg-mint-bright" : isNew || order.status === "preparing" ? "bg-ember" : "bg-night-line",
        )}
      />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="break-words font-display text-[36px] font-semibold leading-none tracking-[-0.01em] text-night-ink sm:text-[40px]">
              {order.table_name}
            </h3>
            {isNew ? (
              <span className="rounded-full bg-ember px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-night">
                New
              </span>
            ) : null}
          </div>
          <p className="mt-2 font-mono text-[12.5px] text-night-muted">
            #{order.order_number}
            {guest ? <span className="text-night-muted/80"> · {guest}</span> : null}
          </p>
        </div>
        <div
          className={cx("shrink-0 rounded-field px-3 py-1.5 font-mono text-[18px] font-medium tabular-nums", timerCls)}
          aria-label={`Waiting ${formatElapsed(seconds)}`}
        >
          {now > 0 ? formatElapsed(seconds) : "--:--"}
        </div>
      </div>

      {order.status === "placed" ? (
        <p className="mt-2 font-mono text-[10.5px] uppercase tracking-[0.16em] text-ember">New order · not started</p>
      ) : order.status === "accepted" ? (
        <p className="mt-2 font-mono text-[10.5px] uppercase tracking-[0.16em] text-night-muted">
          Accepted · not started
        </p>
      ) : null}

      <ul className="mt-3 flex-1 space-y-3 border-t border-night-line pt-3">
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
                  "mt-0.5 flex h-12 w-12 shrink-0 items-center justify-center rounded-field border-2 transition-colors disabled:opacity-60",
                  item.is_ready
                    ? "border-mint-bright bg-mint-bright text-night"
                    : "border-night-line bg-night text-transparent hover:border-night-muted",
                )}
              >
                <svg viewBox="0 0 20 20" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
                  <path d="M4 10.5l4 4 8-9" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              <div className="min-w-0 flex-1">
                <p
                  className={cx(
                    "text-[20px] font-medium leading-tight",
                    item.is_ready ? "text-night-muted line-through" : "text-night-ink",
                  )}
                >
                  <span className="tabular-nums">{item.quantity} ×</span> {item.name}
                </p>
                {item.options.length > 0 ? (
                  <p className="mt-0.5 text-[15px] font-medium leading-snug text-ember">
                    + {item.options.map((option) => option.name).join(", ")}
                  </p>
                ) : null}
                {item.notes ? (
                  <p className="mt-0.5 text-[15px] font-medium leading-snug text-night-ink/85">Note: {item.notes}</p>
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
            "mt-4 flex min-h-16 w-full items-center justify-center rounded-field px-4 text-[17px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60",
            actionInfo.className,
          )}
        >
          {actionBusy ? "Saving..." : actionInfo.label}
        </button>
      ) : null}
    </article>
  );
}
