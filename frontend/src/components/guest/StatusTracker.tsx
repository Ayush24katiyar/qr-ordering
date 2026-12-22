"use client";
// Hinglish: guest order ka 5-step status timeline (Placed → Accepted → Preparing → Ready → Served).
// Step "done" tab maana jata hai jab uska timestamp ho ya order status usse aage nikal chuka ho.

import { cx } from "@/components/ui";
import type { GuestOrderDetail, OrderStatus } from "@/lib/types";

const STEPS = [
  { key: "placed", label: "Placed" },
  { key: "accepted", label: "Accepted" },
  { key: "preparing", label: "Preparing" },
  { key: "ready", label: "Ready" },
  { key: "served", label: "Served" },
] as const;

const STATUS_RANK: Record<OrderStatus, number> = {
  placed: 0,
  accepted: 1,
  preparing: 2,
  ready: 3,
  served: 4,
  closed: 4,
  cancelled: -1,
};

export default function StatusTracker({
  order,
  compact = false,
}: {
  order: GuestOrderDetail;
  compact?: boolean;
}) {
  const stamps: Record<string, string | null> = {
    placed: order.placed_at,
    accepted: order.accepted_at,
    preparing: order.preparing_at,
    ready: order.ready_at,
    served: order.served_at,
  };
  const isCancelled = order.status === "cancelled";
  const rank = isCancelled ? -1 : STATUS_RANK[order.status] ?? -1;

  const isDone = (key: string, index: number) => Boolean(stamps[key]) || rank >= index;
  const doneCount = STEPS.reduce((count, step, index) => (isDone(step.key, index) ? count + 1 : count), 0);
  const inProgress = !isCancelled && order.status !== "served" && order.status !== "closed";

  return (
    <ol className={cx("flex w-full items-start", compact ? "mt-2.5" : "mt-3")} aria-label="Order progress">
      {STEPS.map((step, index) => {
        const done = isDone(step.key, index);
        const current = inProgress && done && index === doneCount - 1;
        return (
          <li
            key={step.key}
            className="relative flex flex-1 flex-col items-center text-center"
            aria-current={current ? "step" : undefined}
          >
            {index > 0 ? (
              <span
                aria-hidden="true"
                className={cx(
                  "absolute right-1/2 top-[10px] z-0 h-0.5 w-full -translate-y-1/2",
                  done ? "bg-orange-500" : "bg-stone-200",
                )}
              />
            ) : null}
            <span
              className={cx(
                "relative z-10 flex items-center justify-center rounded-full border-2 font-bold",
                compact ? "h-5 w-5 text-[10px]" : "h-6 w-6 text-xs",
                done ? "border-orange-600 bg-orange-600 text-white" : "border-stone-300 bg-white text-stone-400",
                current ? "ring-4 ring-orange-100" : "",
              )}
            >
              {done ? (
                <svg viewBox="0 0 16 16" className={compact ? "h-2.5 w-2.5" : "h-3 w-3"} fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                  <path d="M3.5 8.5l3 3 6-7" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              ) : (
                index + 1
              )}
            </span>
            <span
              className={cx(
                "mt-1 leading-tight",
                compact ? "text-[10px]" : "text-[11px]",
                done ? "font-semibold text-stone-800" : "text-stone-400",
                current ? "text-orange-700" : "",
              )}
            >
              {step.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
