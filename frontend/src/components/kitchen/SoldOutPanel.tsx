"use client";
// Hinglish: kitchen ka sold-out slide-over — menu items ki availability toggle karta hai (PATCH availability).
// Kitchen role ko prices/reports nahi dikhte, isliye yahan sirf naam + category + Available/Sold out hai.
// Toggle optimistic hai; API fail ho to row wapas palat jati hai aur error upar dikhta hai.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cx } from "@/components/ui";
import { api, errorMessage, isAbortError, isApiError } from "@/lib/api";
import type { Id, KitchenMenuItem } from "@/lib/types";

export default function SoldOutPanel({
  onClose,
  onUnauthorized,
}: {
  onClose: () => void;
  onUnauthorized: () => void;
}) {
  const [items, setItems] = useState<KitchenMenuItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<Record<string, boolean>>({});

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ items: KitchenMenuItem[] }>("/api/kitchen/menu");
      setItems(res.items);
    } catch (err) {
      if (isAbortError(err)) return;
      if (isApiError(err, 401)) {
        onUnauthorized();
        return;
      }
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [onUnauthorized]);

  useEffect(() => {
    // Mount fetch next tick pe (set-state-in-effect lint rule ke liye).
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const toggle = async (item: KitchenMenuItem) => {
    const key = String(item.id);
    if (busy[key]) return;
    const next = !item.is_available;
    setBusy((prev) => ({ ...prev, [key]: true }));
    setActionError(null);
    setItems((prev) =>
      prev ? prev.map((existing) => (String(existing.id) === key ? { ...existing, is_available: next } : existing)) : prev,
    );
    try {
      const res = await api<{ id: Id; is_available: boolean }>(
        `/api/kitchen/menu/items/${item.id}/availability`,
        { method: "PATCH", body: { is_available: next } },
      );
      setItems((prev) =>
        prev
          ? prev.map((existing) =>
              String(existing.id) === key ? { ...existing, is_available: res.is_available } : existing,
            )
          : prev,
      );
    } catch (err) {
      if (isApiError(err, 401)) {
        onUnauthorized();
        return;
      }
      setActionError(errorMessage(err));
      setItems((prev) =>
        prev
          ? prev.map((existing) =>
              String(existing.id) === key ? { ...existing, is_available: item.is_available } : existing,
            )
          : prev,
      );
    } finally {
      setBusy((prev) => {
        const nextBusy = { ...prev };
        delete nextBusy[key];
        return nextBusy;
      });
    }
  };

  const groups = useMemo(() => {
    if (!items) return [];
    const q = query.trim().toLowerCase();
    const filtered = items.filter((item) =>
      !q ? true : `${item.name} ${item.category_name}`.toLowerCase().includes(q),
    );
    const map = new Map<string, KitchenMenuItem[]>();
    for (const item of filtered) {
      const category = item.category_name || "Other";
      const list = map.get(category);
      if (list) list.push(item);
      else map.set(category, [item]);
    }
    return Array.from(map.entries()).map(([category, list]) => ({ category, items: list }));
  }, [items, query]);

  const soldOutCount = items?.filter((item) => !item.is_available).length ?? 0;

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Menu availability">
      <div className="absolute inset-0 bg-night/80" onClick={onClose} aria-hidden="true" />
      <aside className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-night-line bg-night text-night-ink">
        <div className="flex items-center justify-between gap-3 border-b border-night-line px-4 py-3">
          <div className="min-w-0">
            <h2 className="font-display text-[20px] font-semibold text-night-ink">Menu availability</h2>
            <p className="mt-0.5 text-[12px] text-night-muted">
              {items ? `${soldOutCount} sold out · ${items.length} items` : "Tap an item to mark it sold out or available."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sold-out panel"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-2xl text-night-muted hover:bg-night-2 hover:text-night-ink"
          >
            ×
          </button>
        </div>

        <div className="border-b border-night-line px-4 py-3">
          <label htmlFor="soldout-search" className="sr-only">
            Search menu items
          </label>
          <input
            id="soldout-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search items or category"
            className="min-h-11 w-full rounded-field border border-night-line bg-night-2 px-3.5 text-[14px] text-night-ink placeholder:text-night-muted/60 focus:border-ember focus:outline-none focus:ring-2 focus:ring-ember/20"
          />
        </div>

        {actionError ? (
          <div
            role="alert"
            className="border-b border-red-bright/40 bg-red-bright/10 px-4 py-2.5 text-[13px] font-medium text-red-bright"
          >
            {actionError}
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading && !items ? (
            <p className="px-4 py-10 text-center text-[13px] text-night-muted">Loading menu...</p>
          ) : error && !items ? (
            <div className="space-y-3 px-4 py-8 text-center">
              <p className="text-[13px] font-medium text-red-bright">{error}</p>
              <button
                type="button"
                onClick={() => void load()}
                className="min-h-12 rounded-field bg-ember px-5 text-[14px] font-medium text-night hover:bg-ember/90"
              >
                Retry
              </button>
            </div>
          ) : items && items.length === 0 ? (
            <p className="px-4 py-10 text-center text-[13px] text-night-muted">No menu items found.</p>
          ) : groups.length === 0 ? (
            <p className="px-4 py-10 text-center text-[13px] text-night-muted">
              No items match &quot;{query.trim()}&quot;.
            </p>
          ) : (
            groups.map((group) => (
              <section key={group.category}>
                <h3 className="sticky top-0 z-10 border-b border-night-line bg-night px-4 py-2 font-mono text-[10.5px] uppercase tracking-[0.16em] text-night-muted">
                  {group.category}
                </h3>
                <ul>
                  {group.items.map((item) => {
                    const isBusy = Boolean(busy[String(item.id)]);
                    return (
                      <li key={String(item.id)}>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={item.is_available}
                          aria-label={`${item.name}: ${item.is_available ? "available" : "sold out"}`}
                          disabled={isBusy}
                          onClick={() => void toggle(item)}
                          className="flex min-h-16 w-full items-center justify-between gap-3 border-b border-night-line/70 px-4 py-3 text-left hover:bg-night-2/60 disabled:opacity-60"
                        >
                          <span className="min-w-0">
                            <span
                              className={cx(
                                "block truncate text-[14px] font-medium",
                                item.is_available ? "text-night-ink" : "text-night-muted line-through",
                              )}
                            >
                              {item.name}
                            </span>
                            <span className="block text-[12px] text-night-muted">{item.category_name}</span>
                          </span>
                          <span className="flex shrink-0 items-center gap-2">
                            <span
                              className={cx(
                                "text-[11px] font-medium",
                                item.is_available ? "text-night-muted" : "text-red-bright",
                              )}
                            >
                              {isBusy ? "..." : item.is_available ? "Available" : "Sold out"}
                            </span>
                            <span
                              aria-hidden="true"
                              className={cx(
                                "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition-colors",
                                item.is_available ? "bg-mint-bright" : "bg-night-line",
                              )}
                            >
                              <span
                                className={cx(
                                  "h-5 w-5 rounded-full transition-colors",
                                  item.is_available ? "translate-x-5 bg-night" : "translate-x-0 bg-night-ink/70",
                                )}
                              />
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))
          )}
        </div>

        <div className="border-t border-night-line px-4 py-3 text-[11.5px] text-night-muted">
          Sold-out items show as &quot;Sold out&quot; on the guest menu right away.
        </div>
      </aside>
    </div>
  );
}
