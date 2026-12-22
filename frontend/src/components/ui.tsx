"use client";
// Hinglish: admin/guest/kitchen sab me use hone wale chhote UI primitives (button, modal, switch, badges, totals).
// Yeh presentational hi hain — inme koi API call, auth ya business logic mat daalo.

import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { ORDER_STATUS_LABEL } from "@/lib/format";
import { formatPaise } from "@/lib/money";
import type { OrderStatus } from "@/lib/types";

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export const inputCls =
  "w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 placeholder:text-stone-400 focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/30 disabled:cursor-not-allowed disabled:bg-stone-100 disabled:text-stone-500";

export const labelCls = "mb-1 block text-sm font-medium text-stone-700";

export const cardCls = "rounded-xl border border-stone-200 bg-white";

// ---------- Spinner ----------

export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={`animate-spin ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.25" strokeWidth="4" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

export function FullPageLoader({ label = "Loading..." }: { label?: string }) {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-stone-500" role="status">
      <Spinner className="h-6 w-6 text-orange-600" />
      <p className="text-sm">{label}</p>
    </div>
  );
}

// ---------- Button ----------

type ButtonVariant = "primary" | "secondary" | "danger" | "success" | "ghost";
type ButtonSize = "sm" | "md" | "lg";

const buttonVariants: Record<ButtonVariant, string> = {
  primary: "bg-orange-600 text-white hover:bg-orange-700 disabled:bg-orange-300",
  secondary:
    "border border-stone-300 bg-white text-stone-800 hover:bg-stone-50 disabled:bg-stone-100 disabled:text-stone-400",
  danger: "bg-red-600 text-white hover:bg-red-700 disabled:bg-red-300",
  success: "bg-emerald-600 text-white hover:bg-emerald-700 disabled:bg-emerald-300",
  ghost: "text-stone-700 hover:bg-stone-100 disabled:text-stone-400",
};

const buttonSizes: Record<ButtonSize, string> = {
  sm: "h-9 px-3 text-sm",
  md: "h-10 px-4 text-sm",
  lg: "h-12 px-5 text-base",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  disabled,
  className,
  children,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={cx(
        "inline-flex shrink-0 items-center justify-center gap-2 rounded-lg font-semibold transition-colors disabled:cursor-not-allowed",
        buttonVariants[variant],
        buttonSizes[size],
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner className="h-4 w-4" /> : null}
      {children}
    </button>
  );
}

// ---------- Copy button ----------

export function CopyButton({
  value,
  label = "Copy",
  copiedLabel = "Copied",
  variant = "secondary",
  size = "sm",
  className,
  disabled,
}: {
  value: string;
  label?: string;
  copiedLabel?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  disabled?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  const copy = async () => {
    let ok = true;
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Purane browser / insecure context ke liye textarea fallback.
      try {
        const area = document.createElement("textarea");
        area.value = value;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        ok = document.execCommand("copy");
        document.body.removeChild(area);
      } catch {
        ok = false;
      }
    }
    setCopied(ok);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={className}
      onClick={() => void copy()}
      disabled={disabled}
    >
      {copied ? copiedLabel : label}
    </Button>
  );
}

// ---------- Notice ----------

type NoticeKind = "error" | "success" | "info" | "warning";

const noticeKinds: Record<NoticeKind, string> = {
  error: "border-red-200 bg-red-50 text-red-800",
  success: "border-emerald-200 bg-emerald-50 text-emerald-800",
  info: "border-sky-200 bg-sky-50 text-sky-800",
  warning: "border-amber-200 bg-amber-50 text-amber-900",
};

export function Notice({
  kind = "info",
  children,
  onClose,
  className,
}: {
  kind?: NoticeKind;
  children: ReactNode;
  onClose?: () => void;
  className?: string;
}) {
  return (
    <div
      role={kind === "error" ? "alert" : "status"}
      className={cx("flex items-start justify-between gap-3 rounded-lg border px-3 py-2 text-sm", noticeKinds[kind], className)}
    >
      <div className="min-w-0 break-words">{children}</div>
      {onClose ? (
        <button
          type="button"
          onClick={onClose}
          aria-label="Dismiss"
          className="-mr-1 -mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-current/70 hover:bg-black/5"
        >
          <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M5 5l10 10M15 5L5 15" strokeLinecap="round" />
          </svg>
        </button>
      ) : null}
    </div>
  );
}

// ---------- Modal ----------

const modalSizes = {
  sm: "sm:max-w-md",
  md: "sm:max-w-lg",
  lg: "sm:max-w-2xl",
  xl: "sm:max-w-4xl",
} as const;

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  size = "md",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: keyof typeof modalSizes;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    panelRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-stone-900/50" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        tabIndex={-1}
        className={cx(
          "relative z-10 flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-xl outline-none sm:rounded-2xl",
          modalSizes[size],
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b border-stone-200 px-4 py-3">
          <h2 className="min-w-0 truncate text-base font-semibold text-stone-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100"
          >
            <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M5 5l10 10M15 5L5 15" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
        {footer ? <div className="border-t border-stone-200 bg-stone-50 px-4 py-3">{footer}</div> : null}
      </div>
    </div>
  );
}

// ---------- Switch ----------

export function Switch({
  checked,
  onChange,
  disabled = false,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition-colors after:absolute after:-inset-2 after:content-[''] disabled:cursor-not-allowed disabled:opacity-50",
        checked ? "bg-emerald-600" : "bg-stone-300",
      )}
    >
      <span
        className={cx(
          "pointer-events-none block h-5 w-5 rounded-full bg-white shadow transition-transform",
          checked ? "translate-x-5" : "translate-x-0",
        )}
      />
    </button>
  );
}

// ---------- Food + status marks ----------

export function VegMark({ isVeg, size = "md" }: { isVeg: boolean; size?: "sm" | "md" }) {
  const box = size === "sm" ? "h-4 w-4 rounded-[3px]" : "h-5 w-5 rounded";
  const dot = size === "sm" ? "h-1.5 w-1.5" : "h-2 w-2";
  return (
    <span
      role="img"
      aria-label={isVeg ? "Vegetarian" : "Non-vegetarian"}
      title={isVeg ? "Veg" : "Non-veg"}
      className={cx(
        "inline-flex shrink-0 items-center justify-center border-2 bg-white",
        isVeg ? "border-emerald-600" : "border-red-600",
        box,
      )}
    >
      <span className={cx("rounded-full", isVeg ? "bg-emerald-600" : "bg-red-600", dot)} />
    </span>
  );
}

const statusStyles: Record<OrderStatus, string> = {
  placed: "bg-amber-100 text-amber-800",
  accepted: "bg-sky-100 text-sky-800",
  preparing: "bg-orange-100 text-orange-800",
  ready: "bg-emerald-100 text-emerald-800",
  served: "bg-indigo-100 text-indigo-800",
  closed: "bg-stone-200 text-stone-700",
  cancelled: "bg-red-100 text-red-700",
};

export function OrderStatusBadge({ status, className }: { status: OrderStatus; className?: string }) {
  return (
    <span
      className={cx(
        "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-semibold",
        statusStyles[status] ?? "bg-stone-100 text-stone-700",
        className,
      )}
    >
      {ORDER_STATUS_LABEL[status] ?? status}
    </span>
  );
}

export function PaymentStatusBadge({ status }: { status: string }) {
  const paid = status === "paid" || status === "settled";
  return (
    <span
      className={cx(
        "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-semibold capitalize",
        paid ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800",
      )}
    >
      {status.replace(/_/g, " ")}
    </span>
  );
}

// ---------- Page helpers ----------

export function PageHeader({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-bold text-stone-900">{title}</h1>
        {subtitle ? <p className="mt-0.5 text-sm text-stone-500">{subtitle}</p> : null}
      </div>
      {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
    </div>
  );
}

export function EmptyState({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx("rounded-xl border border-dashed border-stone-300 bg-stone-50 px-4 py-6 text-center text-sm text-stone-500", className)}>
      {children}
    </div>
  );
}

export function OwnerOnlyNotice({ section }: { section: string }) {
  return (
    <div className="mx-auto max-w-lg rounded-xl border border-stone-200 bg-white p-6 text-center">
      <h1 className="text-lg font-semibold text-stone-900">{section}</h1>
      <p className="mt-2 text-sm text-stone-600">
        Only the restaurant owner can manage this section. Ask the owner to make changes.
      </p>
    </div>
  );
}

// ---------- Bill totals ----------

export interface TotalsLike {
  subtotal_paise: number;
  taxable_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  round_off_paise: number;
  total_paise: number;
}

export function TotalsBreakdown({
  totals,
  discounts,
  totalLabel = "Total",
}: {
  totals: TotalsLike;
  discounts: { label: string; paise: number }[];
  totalLabel?: string;
}) {
  const rowCls = "flex items-baseline justify-between gap-3";
  return (
    <dl className="space-y-1.5 text-sm">
      <div className={rowCls}>
        <dt className="text-stone-600">Item total</dt>
        <dd className="tabular-nums text-stone-900">{formatPaise(totals.subtotal_paise)}</dd>
      </div>
      {discounts
        .filter((d) => d.paise > 0)
        .map((d) => (
          <div key={d.label} className={rowCls}>
            <dt className="min-w-0 break-words text-emerald-700">{d.label}</dt>
            <dd className="shrink-0 tabular-nums text-emerald-700">- {formatPaise(d.paise)}</dd>
          </div>
        ))}
      <div className={rowCls}>
        <dt className="text-stone-600">Taxable value</dt>
        <dd className="tabular-nums text-stone-900">{formatPaise(totals.taxable_paise)}</dd>
      </div>
      <div className={rowCls}>
        <dt className="text-stone-600">CGST</dt>
        <dd className="tabular-nums text-stone-900">{formatPaise(totals.cgst_paise)}</dd>
      </div>
      <div className={rowCls}>
        <dt className="text-stone-600">SGST</dt>
        <dd className="tabular-nums text-stone-900">{formatPaise(totals.sgst_paise)}</dd>
      </div>
      {totals.round_off_paise !== 0 ? (
        <div className={rowCls}>
          <dt className="text-stone-600">Round off</dt>
          <dd className="tabular-nums text-stone-900">
            {totals.round_off_paise > 0 ? "+ " : "- "}
            {formatPaise(Math.abs(totals.round_off_paise))}
          </dd>
        </div>
      ) : null}
      <div className="flex items-baseline justify-between gap-3 border-t border-stone-200 pt-2 text-base font-bold text-stone-900">
        <dt>{totalLabel}</dt>
        <dd className="tabular-nums">{formatPaise(totals.total_paise)}</dd>
      </div>
    </dl>
  );
}
