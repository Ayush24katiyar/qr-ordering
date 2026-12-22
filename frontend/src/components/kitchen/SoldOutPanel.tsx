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
      <div className="absolute inset-0 bg-black/70" onClick={onClose} aria-hidden="true" />
      <aside className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-stone-700 bg-stone-900 text-stone-100 shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-stone-700 px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-lg font-black text-white">Menu availability</h2>
            <p className="text-xs font-semibold text-stone-400">
              {items ? `${soldOutCount} sold out · ${items.length} items` : "Tap an item to mark it sold out or available."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sold-out panel"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-stone-600 bg-stone-800 text-2xl font-bold text-white hover:bg-stone-700"
          >
            ×
          </button>
        </div>

        <div className="border-b border-stone-800 px-4 py-3">
          <label htmlFor="soldout-search" className="sr-only">
            Search menu items
          </label>
          <input
            id="soldout-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search items or category"
            className="h-12 w-full rounded-xl border border-stone-600 bg-stone-800 px-3 text-base text-white placeholder:text-stone-500 focus:border-amber-400 focus:outline-none"
          />
        </div>

        {actionError ? (
          <div role="alert" className="border-b border-red-500/40 bg-red-950/60 px-4 py-2.5 text-sm font-semibold text-red-100">
            {actionError}
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading && !items ? (
            <p className="px-4 py-10 text-center text-sm text-stone-400">Loading menu...</p>
          ) : error && !items ? (
            <div className="space-y-3 px-4 py-8 text-center">
              <p className="text-sm font-semibold text-red-200">{error}</p>
              <button
                type="button"
                onClick={() => void load()}
                className="min-h-12 rounded-xl bg-white px-5 text-base font-black text-black hover:bg-stone-200"
              >
                Retry
              </button>
            </div>
          ) : items && items.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-stone-400">No menu items found.</p>
          ) : groups.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-stone-400">
              No items match &quot;{query.trim()}&quot;.
            </p>
          ) : (
            groups.map((group) => (
              <section key={group.category}>
                <h3 className="sticky top-0 z-10 border-b border-stone-800 bg-stone-950 px-4 py-2 text-xs font-black uppercase tracking-widest text-stone-400">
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
                          className="flex min-h-16 w-full items-center justify-between gap-3 border-b border-stone-800 px-4 py-2.5 text-left hover:bg-stone-800/60 disabled:opacity-60"
                        >
                          <span className="min-w-0">
                            <span
                              className={cx(
                                "block truncate text-base font-bold",
                                item.is_available ? "text-white" : "text-stone-400 line-through",
                              )}
                            >
                              {item.name}
                            </span>
                            <span className="block text-xs text-stone-500">{item.category_name}</span>
                          </span>
                          <span
                            className={cx(
                              "shrink-0 rounded-lg px-3 py-2 text-xs font-black uppercase tracking-wide",
                              item.is_available ? "bg-emerald-400 text-black" : "bg-red-500 text-white",
                            )}
                          >
                            {isBusy ? "..." : item.is_available ? "Available" : "Sold out"}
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

        <div className="border-t border-stone-700 px-4 py-3 text-xs text-stone-400">
          Sold-out items show as &quot;Sold out&quot; on the guest menu right away.
        </div>
      </aside>
    </div>
  );
}
