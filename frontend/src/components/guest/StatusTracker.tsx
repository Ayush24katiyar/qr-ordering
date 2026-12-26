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
        const pending = !done && !isCancelled;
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
                  "absolute right-1/2 z-0 h-0.5 w-full -translate-y-1/2",
                  compact ? "top-[10px]" : "top-3",
                  done ? "bg-forest" : "bg-line",
                )}
              />
            ) : null}
            <span
              className={cx(
                "relative z-10 flex items-center justify-center rounded-full border-2 font-medium",
                compact ? "h-5 w-5 text-[10px]" : "h-6 w-6 text-[11px]",
                done
                  ? "border-forest bg-forest text-white"
                  : current
                    ? "border-accent bg-surface text-accent"
                    : !pending
                      ? "border-danger/30 bg-danger-soft text-danger"
                      : "border-line bg-surface text-muted",
                current ? "animate-pulse motion-reduce:animate-none" : "",
              )}
            >
              {done ? (
                <svg
                  viewBox="0 0 16 16"
                  className={compact ? "h-2.5 w-2.5" : "h-3 w-3"}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  aria-hidden="true"
                >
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
                current ? "font-medium text-ink" : done ? "text-ink/70" : !pending ? "text-danger" : "text-muted",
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
