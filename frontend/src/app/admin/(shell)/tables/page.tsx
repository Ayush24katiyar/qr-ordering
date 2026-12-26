"use client";
// Hinglish: tables + QR management — single/bulk add, active toggle, QR image/download/print/rotate,
// guest link copy aur close table (payment method ke saath). QR rotate purane printed QR ko invalid kar deta hai.

import { useCallback, useEffect, useRef, useState } from "react";
import { useAdmin } from "@/components/admin/AdminShell";
import {
  Button,
  EmptyState,
  Notice,
  PageHeader,
  Spinner,
  Switch,
  cardCls,
  cx,
  inputCls,
  labelCls,
} from "@/components/ui";
import { api, errorMessage, isAbortError } from "@/lib/api";
import { printTableQr } from "@/lib/print";
import type { PaymentMethod, RestaurantTable } from "@/lib/types";

function TableCard({
  table,
  origin,
  restaurantName,
  onUpdated,
  onReload,
  onNotice,
  onError,
}: {
  table: RestaurantTable;
  origin: string;
  restaurantName: string;
  onUpdated: (table: RestaurantTable) => void;
  onReload: () => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [closeMethod, setCloseMethod] = useState<PaymentMethod>("cash");
  const copyTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  const base = origin || (typeof window !== "undefined" ? window.location.origin : "");
  const qrSrc = `/api/public/qr/${table.qr_token}.svg`;
  const guestUrl = `${base}${table.guest_path}`;
  const openOrdersCount = table.open_orders_count ?? 0;

  const toggleActive = async (next: boolean) => {
    if (busy) return;
    setBusy("active");
    try {
      const updated = await api<RestaurantTable>(`/api/admin/tables/${table.id}`, {
        method: "PATCH",
        body: { active: next },
      });
      onUpdated(updated);
      onNotice(`${table.name} ${next ? "activated" : "deactivated"}.`);
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const rotateQr = async () => {
    if (busy) return;
    if (!window.confirm(`Rotate QR for ${table.name}? The old printed QR will stop working immediately.`)) return;
    setBusy("rotate");
    try {
      const updated = await api<RestaurantTable>(`/api/admin/tables/${table.id}/rotate-qr`, { method: "POST" });
      onUpdated(updated);
      onNotice(`QR rotated for ${table.name}. Download and print the new code.`);
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const closeTable = async () => {
    if (busy) return;
    if (
      !window.confirm(
        `Close ${table.name}? This marks served orders as paid (${closeMethod.toUpperCase()}), closes the table, and ends all guest sessions for this table.`,
      )
    ) {
      return;
    }
    setBusy("close");
    try {
      const res = await api<{ closed_orders: number }>(`/api/admin/tables/${table.id}/close`, {
        method: "POST",
        body: { payment_method: closeMethod },
      });
      onNotice(`${table.name} closed · ${res.closed_orders} ${res.closed_orders === 1 ? "order" : "orders"} settled.`);
      await onReload();
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(guestUrl);
      setCopied(true);
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      onError("Could not copy the link. Copy it manually from the box.");
    }
  };

  const print = () => {
    if (!table.active) {
      onError("Activate this table before printing its QR code.");
      return;
    }
    const ok = printTableQr({
      tableName: table.name,
      area: table.area,
      qrUrl: `${base}${qrSrc}`,
      guestUrl,
      restaurantName,
    });
    if (!ok) onError("Popup was blocked. Allow popups for this site and try Print again.");
  };

  return (
    <article className={cx(cardCls, "flex flex-col overflow-hidden")}>
      <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3.5">
        <div className="min-w-0">
          <h3 className="truncate font-display text-[20px] leading-tight font-semibold text-ink">{table.name}</h3>
          <p className="mt-0.5 text-xs text-muted">{table.area || "No area"}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span
            className={cx(
              "rounded-full px-2.5 py-1 text-[11px] font-medium",
              table.active ? "bg-mint text-forest" : "border border-line bg-canvas text-muted",
            )}
          >
            {table.active ? "Active" : "Inactive"}
          </span>
          <Switch
            checked={table.active}
            onChange={(next) => void toggleActive(next)}
            disabled={busy !== null}
            label={`${table.name}: QR active`}
          />
        </div>
      </div>

      <div className="flex gap-4 px-4 py-3.5">
        <div className="relative shrink-0">
          {/* Inactive table ka QR endpoint 404 deta hai — tab image request hi nahi karte, sirf overlay dikhate hain. */}
          {table.active ? (
            <img
              src={qrSrc}
              alt={`QR code for ${table.name}`}
              className="h-36 w-36 rounded-field border border-line bg-surface"
            />
          ) : (
            <div
              aria-hidden="true"
              className="flex h-36 w-36 items-center justify-center rounded-field border border-dashed border-line bg-canvas px-2 text-center text-xs font-medium text-muted"
            >
              QR hidden while inactive
            </div>
          )}
          {!table.active ? (
            <div className="absolute inset-0 flex items-center justify-center rounded-field bg-canvas/85 text-sm font-semibold uppercase tracking-wide text-muted">
              Inactive
            </div>
          ) : null}
        </div>
        <div className="min-w-0 flex-1">
          <p className="font-mono text-[10.5px] font-medium uppercase tracking-wide text-muted">Open orders</p>
          {openOrdersCount > 0 ? (
            <p className="mt-0.5 inline-flex rounded-full bg-warn-soft px-2.5 py-0.5 font-mono text-xl font-medium tabular-nums text-warn">
              {openOrdersCount}
            </p>
          ) : (
            <p className="mt-0.5 font-mono text-2xl font-medium tabular-nums text-ink">{openOrdersCount}</p>
          )}
          <p className="mt-2 break-all font-mono text-[10.5px] leading-snug text-muted">Token: {table.qr_token}</p>
        </div>
      </div>

      <div className="mt-auto space-y-3 border-t border-line px-4 py-3.5">
        <div>
          <p className={labelCls}>Guest link</p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-field border border-line bg-canvas px-2.5 py-2 font-mono text-[11px] text-muted">
              {guestUrl}
            </code>
            <Button
              variant="secondary"
              size="sm"
              className="min-h-11 sm:min-h-9"
              onClick={() => void copyLink()}
              aria-live="polite"
            >
              {copied ? "Copied" : "Copy"}
            </Button>
            {table.active ? (
              <a
                href={guestUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-field border border-line bg-surface px-3 text-[13px] font-medium text-ink transition-colors hover:bg-canvas sm:min-h-9"
              >
                Open
              </a>
            ) : (
              <button
                type="button"
                disabled
                title="Activate this table to open its guest page."
                className="inline-flex min-h-11 shrink-0 cursor-not-allowed items-center justify-center rounded-field border border-line bg-canvas px-3 text-[13px] font-medium text-muted/70 sm:min-h-9"
              >
                Open
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Inactive table pe QR endpoint 404 deta hai — Download aur Print tab disabled rehte hain. */}
          {table.active ? (
            <a
              href={qrSrc}
              download={`qr-${table.qr_token}.svg`}
              className="inline-flex min-h-11 items-center justify-center rounded-field border border-line bg-surface px-3 text-[13px] font-medium text-ink transition-colors hover:bg-canvas sm:min-h-9"
            >
              Download QR
            </a>
          ) : (
            <button
              type="button"
              disabled
              title="Activate this table to download its QR code."
              className="inline-flex min-h-11 cursor-not-allowed items-center justify-center rounded-field border border-line bg-canvas px-3 text-[13px] font-medium text-muted/70 sm:min-h-9"
            >
              Download QR
            </button>
          )}
          <Button
            variant="secondary"
            size="sm"
            className="min-h-11 sm:min-h-9"
            onClick={print}
            disabled={busy !== null || !table.active}
            title={!table.active ? "Activate this table to print its QR code." : undefined}
          >
            Print
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className="min-h-11 sm:min-h-9"
            onClick={() => void rotateQr()}
            loading={busy === "rotate"}
            disabled={busy !== null}
          >
            Rotate QR
          </Button>
        </div>

        <div className="flex flex-wrap items-end gap-2 rounded-field border border-line bg-canvas p-2.5">
          <div className="w-32">
            <label htmlFor={`close-method-${table.id}`} className={labelCls}>
              Payment method
            </label>
            <select
              id={`close-method-${table.id}`}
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
          <Button
            variant="secondary"
            className="min-h-11 sm:min-h-9"
            onClick={() => void closeTable()}
            loading={busy === "close"}
            disabled={busy !== null}
          >
            Close table
          </Button>
          <p className="w-full text-xs text-muted">
            Marks served orders as paid and clears the table. Fails while active orders are still open.
          </p>
        </div>
      </div>
    </article>
  );
}

export default function AdminTablesPage() {
  const { restaurant } = useAdmin();
  const [tables, setTables] = useState<RestaurantTable[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");

  // Single add
  const [name, setName] = useState("");
  const [area, setArea] = useState("");
  const [adding, setAdding] = useState(false);

  // Bulk add
  const [prefix, setPrefix] = useState("T");
  const [startNumber, setStartNumber] = useState("1");
  const [count, setCount] = useState("4");
  const [bulkArea, setBulkArea] = useState("");
  const [bulkAdding, setBulkAdding] = useState(false);

  useEffect(() => {
    // window.location sirf client pe milta hai; hydration mismatch se bachne ke liye next tick pe set karte hain.
    const timer = window.setTimeout(() => setOrigin(window.location.origin), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api<{ tables: RestaurantTable[] }>("/api/admin/tables");
      setTables(res.tables);
      setError(null);
    } catch (err) {
      if (isAbortError(err)) return;
      if (silent) setActionError(errorMessage(err));
      else setError(errorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Mount fetch next tick pe (set-state-in-effect lint rule ke liye).
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const reload = useCallback(async () => {
    await load(true);
  }, [load]);

  const replaceTable = useCallback((updated: RestaurantTable) => {
    setTables((prev) =>
      prev ? prev.map((table) => (String(table.id) === String(updated.id) ? { ...table, ...updated } : table)) : prev,
    );
  }, []);

  const addTable = async () => {
    const cleanName = name.trim();
    if (!cleanName) {
      setActionError("Table name is required.");
      return;
    }
    setAdding(true);
    setActionError(null);
    setNotice(null);
    try {
      await api<RestaurantTable>("/api/admin/tables", {
        method: "POST",
        body: { name: cleanName, area: area.trim() || undefined },
      });
      setName("");
      setArea("");
      setNotice(`Table "${cleanName}" added.`);
      await load(true);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setAdding(false);
    }
  };

  const bulkAdd = async () => {
    const cleanPrefix = prefix.trim();
    const start = Number(startNumber);
    const howMany = Number(count);
    if (!cleanPrefix) {
      setActionError("Prefix is required for bulk add (e.g. T).");
      return;
    }
    if (!Number.isInteger(start) || start < 0) {
      setActionError("Start number must be a whole number of 0 or more.");
      return;
    }
    if (!Number.isInteger(howMany) || howMany < 1 || howMany > 50) {
      setActionError("Count must be a whole number between 1 and 50.");
      return;
    }
    setBulkAdding(true);
    setActionError(null);
    setNotice(null);
    try {
      const res = await api<{ tables: RestaurantTable[] }>("/api/admin/tables/bulk", {
        method: "POST",
        body: {
          prefix: cleanPrefix,
          start_number: start,
          count: howMany,
          area: bulkArea.trim() || undefined,
        },
      });
      setNotice(`${res.tables.length} ${res.tables.length === 1 ? "table" : "tables"} added.`);
      await load(true);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBulkAdding(false);
    }
  };

  return (
    <div>
      <PageHeader title="Tables & QR" subtitle="Create tables, print QR codes and manage table sessions." />

      {actionError ? (
        <Notice kind="error" className="mb-3" onClose={() => setActionError(null)}>
          {actionError}
        </Notice>
      ) : null}
      {notice ? (
        <Notice kind="success" className="mb-3" onClose={() => setNotice(null)}>
          {notice}
        </Notice>
      ) : null}

      <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className={`${cardCls} p-4 sm:p-5`} aria-label="Add a single table">
          <h2 className="font-display text-[18px] font-semibold text-ink">Add a table</h2>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <div className="min-w-[140px] flex-1">
              <label htmlFor="table-name" className={labelCls}>
                Table name
              </label>
              <input
                id="table-name"
                type="text"
                className={inputCls}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Table 7"
                disabled={adding}
              />
            </div>
            <div className="min-w-[140px] flex-1">
              <label htmlFor="table-area" className={labelCls}>
                Area (optional)
              </label>
              <input
                id="table-area"
                type="text"
                className={inputCls}
                value={area}
                onChange={(event) => setArea(event.target.value)}
                placeholder="e.g. Rooftop"
                disabled={adding}
              />
            </div>
            <Button onClick={() => void addTable()} loading={adding}>
              Add table
            </Button>
          </div>
        </section>

        <section className={`${cardCls} p-4 sm:p-5`} aria-label="Bulk add tables">
          <h2 className="font-display text-[18px] font-semibold text-ink">Bulk add tables</h2>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <div className="w-24">
              <label htmlFor="bulk-prefix" className={labelCls}>
                Prefix
              </label>
              <input
                id="bulk-prefix"
                type="text"
                className={inputCls}
                value={prefix}
                onChange={(event) => setPrefix(event.target.value)}
                placeholder="T"
                disabled={bulkAdding}
              />
            </div>
            <div className="w-24">
              <label htmlFor="bulk-start" className={labelCls}>
                Start no.
              </label>
              <input
                id="bulk-start"
                type="number"
                min={0}
                step={1}
                className={inputCls}
                value={startNumber}
                onChange={(event) => setStartNumber(event.target.value)}
                disabled={bulkAdding}
              />
            </div>
            <div className="w-20">
              <label htmlFor="bulk-count" className={labelCls}>
                Count
              </label>
              <input
                id="bulk-count"
                type="number"
                min={1}
                max={50}
                step={1}
                className={inputCls}
                value={count}
                onChange={(event) => setCount(event.target.value)}
                disabled={bulkAdding}
              />
            </div>
            <div className="min-w-[120px] flex-1">
              <label htmlFor="bulk-area" className={labelCls}>
                Area (optional)
              </label>
              <input
                id="bulk-area"
                type="text"
                className={inputCls}
                value={bulkArea}
                onChange={(event) => setBulkArea(event.target.value)}
                placeholder="e.g. Ground floor"
                disabled={bulkAdding}
              />
            </div>
            <Button variant="secondary" onClick={() => void bulkAdd()} loading={bulkAdding}>
              Add tables
            </Button>
          </div>
          <p className="mt-2 text-xs text-muted">
            Names are generated as Prefix + number, e.g. T1, T2, T3, T4.
          </p>
        </section>
      </div>

      {loading && !tables ? (
        <div className="flex items-center gap-2 py-10 text-sm text-muted">
          <Spinner /> Loading tables...
        </div>
      ) : null}

      {error && !tables ? (
        <div className="space-y-3">
          <Notice kind="error">{error}</Notice>
          <Button onClick={() => void load()}>Retry</Button>
        </div>
      ) : null}

      {tables && tables.length === 0 ? (
        <EmptyState>No tables yet. Add one above, or use bulk add to create a full floor in one go.</EmptyState>
      ) : null}

      {tables && tables.length > 0 ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {tables.map((table) => (
            <TableCard
              key={String(table.id)}
              table={table}
              origin={origin}
              restaurantName={restaurant.name}
              onUpdated={replaceTable}
              onReload={reload}
              onNotice={(message) => {
                setActionError(null);
                setNotice(message);
              }}
              onError={(message) => {
                setNotice(null);
                setActionError(message);
              }}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
