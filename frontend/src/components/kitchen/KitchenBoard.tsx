"use client";
// Hinglish: kitchen board — dark high-contrast screen, oldest ticket first, 5s polling (overlap guard ke saath),
// naye order pe beep + flash jab tak acknowledge na ho, per-item ready toggle aur 5s undo tray "Served" ke liye.
// Kya nahi karna: polling requests overlap hone dena, unmount ke baad setState karna, ya AudioContext bina
// user gesture ke chalane ki koshish karna (browser block karta hai — isliye "Enable sound" button hai).

import { useCallback, useEffect, useRef, useState } from "react";
import { cx } from "@/components/ui";
import { api, errorMessage, isAbortError, isApiError } from "@/lib/api";
import { formatClock } from "@/lib/format";
import { playNewOrderBeep, unlockAudio } from "@/lib/sound";
import type { Id, KitchenMe, KitchenOrder, KitchenOrderItem } from "@/lib/types";
import KitchenTicket, { nextKitchenAction, type KitchenAction } from "./KitchenTicket";
import SoldOutPanel from "./SoldOutPanel";

const UNPAIR_MESSAGE = "This kitchen device was signed out. Ask the owner for a new pairing code.";
const UNDO_WINDOW_MS = 5000;

export default function KitchenBoard({
  me,
  onUnpaired,
}: {
  me: KitchenMe;
  onUnpaired: (message: string) => void;
}) {
  const [orders, setOrders] = useState<KitchenOrder[]>([]);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [online, setOnline] = useState(true);
  const [now, setNow] = useState(0);
  const [newIds, setNewIds] = useState<Set<string>>(() => new Set());
  const [flash, setFlash] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const [audioReady, setAudioReady] = useState(false);
  const [undoList, setUndoList] = useState<KitchenOrder[]>([]);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [itemBusy, setItemBusy] = useState<Record<string, boolean>>({});
  const [actionError, setActionError] = useState<string | null>(null);
  const [soldOutOpen, setSoldOutOpen] = useState(false);

  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);
  const againRef = useRef(false);
  const seenIdsRef = useRef<Set<string> | null>(null);
  const hasDataRef = useRef(false);
  const newIdsRef = useRef<Set<string>>(new Set());
  const soundOnRef = useRef(true);
  const audioReadyRef = useRef(false);
  const onUnpairedRef = useRef(onUnpaired);
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  const busyRef = useRef<Set<string>>(new Set());
  const itemBusyRef = useRef<Set<string>>(new Set());
  const undoTimersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    soundOnRef.current = soundOn;
  }, [soundOn]);
  useEffect(() => {
    audioReadyRef.current = audioReady;
  }, [audioReady]);
  useEffect(() => {
    onUnpairedRef.current = onUnpaired;
  }, [onUnpaired]);

  // ----- fetch + poll (overlap guard: ek waqt me ek hi request; beech me aayi request queue hoti hai) -----

  const refresh = useCallback(async (): Promise<void> => {
    if (inFlightRef.current) {
      againRef.current = true;
      return;
    }
    inFlightRef.current = true;
    try {
      const res = await api<{ orders: KitchenOrder[] }>("/api/kitchen/orders");
      if (!mountedRef.current) return;
      const sorted = [...res.orders].sort(
        (a, b) => new Date(a.placed_at).getTime() - new Date(b.placed_at).getTime(),
      );

      const seen = seenIdsRef.current;
      if (seen) {
        const fresh = sorted.filter((order) => !seen.has(String(order.id)));
        for (const order of sorted) seen.add(String(order.id));
        if (fresh.length > 0) {
          const nextNew = new Set(newIdsRef.current);
          for (const order of fresh) nextNew.add(String(order.id));
          newIdsRef.current = nextNew;
          setNewIds(nextNew);
          setFlash(true);
          if (soundOnRef.current && audioReadyRef.current) playNewOrderBeep();
        }
      } else {
        // Pehla successful load: purane tickets "new" nahi maane jate.
        seenIdsRef.current = new Set(sorted.map((order) => String(order.id)));
      }

      hasDataRef.current = true;
      setOrders(sorted);
      setLoadedOnce(true);
      setLoadError(null);
      setReconnecting(false);
    } catch (err) {
      if (isAbortError(err) || !mountedRef.current) return;
      if (isApiError(err, 401)) {
        onUnpairedRef.current(UNPAIR_MESSAGE);
        return;
      }
      if (!hasDataRef.current) setLoadError(errorMessage(err));
      else setReconnecting(true);
    } finally {
      inFlightRef.current = false;
      if (againRef.current && mountedRef.current) {
        againRef.current = false;
        void refreshRef.current();
      }
    }
  }, []);

  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  useEffect(() => {
    mountedRef.current = true;
    const undoTimers = undoTimersRef.current;

    // Pehla clock tick + fetch next tick pe (set-state-in-effect lint rule ke liye);
    // uske baad clock/poll external timers se chalte hain.
    const start = window.setTimeout(() => {
      setNow(Date.now());
      setOnline(navigator.onLine);
      void refresh();
    }, 0);
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine) void refresh();
    }, 5000);
    const onVisible = () => {
      if (document.visibilityState === "visible" && navigator.onLine) void refresh();
    };
    const onOnline = () => {
      setOnline(true);
      void refresh();
    };
    const onOffline = () => setOnline(false);

    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    return () => {
      mountedRef.current = false;
      window.clearTimeout(start);
      window.clearInterval(clock);
      window.clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      for (const timer of undoTimers.values()) window.clearTimeout(timer);
      undoTimers.clear();
    };
  }, [refresh]);

  // Error toast 6 second baad khud chala jata hai.
  useEffect(() => {
    if (!actionError) return;
    const timer = window.setTimeout(() => setActionError(null), 6000);
    return () => window.clearTimeout(timer);
  }, [actionError]);

  // ----- new-order acknowledge -----

  const clearNew = (key: string) => {
    if (!newIdsRef.current.has(key)) return;
    const next = new Set(newIdsRef.current);
    next.delete(key);
    newIdsRef.current = next;
    setNewIds(next);
    if (next.size === 0) setFlash(false);
  };

  const acknowledgeOne = (id: Id) => {
    clearNew(String(id));
  };

  const acknowledgeAll = () => {
    newIdsRef.current = new Set();
    setNewIds(new Set());
    setFlash(false);
  };

  // ----- undo tray (5 second) -----

  const removeUndo = (key: string) => {
    const timer = undoTimersRef.current.get(key);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      undoTimersRef.current.delete(key);
    }
    setUndoList((prev) => prev.filter((order) => String(order.id) !== key));
  };

  const pushUndo = (order: KitchenOrder) => {
    const key = String(order.id);
    const existing = undoTimersRef.current.get(key);
    if (existing !== undefined) window.clearTimeout(existing);
    setUndoList((prev) => [...prev.filter((entry) => String(entry.id) !== key), order]);
    const timer = window.setTimeout(() => {
      undoTimersRef.current.delete(key);
      setUndoList((prev) => prev.filter((entry) => String(entry.id) !== key));
    }, UNDO_WINDOW_MS);
    undoTimersRef.current.set(key, timer);
  };

  // ----- actions -----

  const changeStatus = async (order: KitchenOrder, status: KitchenAction) => {
    const key = String(order.id);
    if (busyRef.current.has(key)) return;
    busyRef.current.add(key);
    setBusy((prev) => ({ ...prev, [key]: true }));
    setActionError(null);
    clearNew(key);
    try {
      await api(`/api/kitchen/orders/${order.id}/status`, { method: "PATCH", body: { status } });
      if (status === "served") {
        setOrders((prev) => prev.filter((entry) => String(entry.id) !== key));
        pushUndo(order);
      } else {
        setOrders((prev) => prev.map((entry) => (String(entry.id) === key ? { ...entry, status } : entry)));
      }
      await refresh();
    } catch (err) {
      if (isApiError(err, 401)) {
        onUnpairedRef.current(UNPAIR_MESSAGE);
        return;
      }
      setActionError(errorMessage(err));
      await refresh();
    } finally {
      busyRef.current.delete(key);
      setBusy((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const undoUndo = async (order: KitchenOrder) => {
    const key = String(order.id);
    if (busyRef.current.has(key)) return;
    busyRef.current.add(key);
    setBusy((prev) => ({ ...prev, [key]: true }));
    setActionError(null);
    try {
      await api(`/api/kitchen/orders/${order.id}/status`, { method: "PATCH", body: { status: "ready" } });
      removeUndo(key);
      // Wapas Ready section me turant dikhao; refresh backend se sync karega.
      const restored: KitchenOrder = { ...order, status: "ready" };
      setOrders((prev) => {
        if (prev.some((entry) => String(entry.id) === key)) return prev;
        return [...prev, restored].sort(
          (a, b) => new Date(a.placed_at).getTime() - new Date(b.placed_at).getTime(),
        );
      });
      await refresh();
    } catch (err) {
      if (isApiError(err, 401)) {
        onUnpairedRef.current(UNPAIR_MESSAGE);
        return;
      }
      setActionError(errorMessage(err));
      removeUndo(key);
      await refresh();
    } finally {
      busyRef.current.delete(key);
      setBusy((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const toggleItemReady = async (order: KitchenOrder, item: KitchenOrderItem) => {
    const key = `${order.id}:${item.id}`;
    if (itemBusyRef.current.has(key)) return;
    itemBusyRef.current.add(key);
    setItemBusy((prev) => ({ ...prev, [key]: true }));
    setActionError(null);
    const nextReady = !item.is_ready;
    setOrders((prev) =>
      prev.map((entry) =>
        String(entry.id) === String(order.id)
          ? {
              ...entry,
              items: entry.items.map((line) =>
                String(line.id) === String(item.id) ? { ...line, is_ready: nextReady } : line,
              ),
            }
          : entry,
      ),
    );
    try {
      await api(`/api/kitchen/orders/${order.id}/items/${item.id}`, {
        method: "PATCH",
        body: { is_ready: nextReady },
      });
      await refresh();
    } catch (err) {
      if (isApiError(err, 401)) {
        onUnpairedRef.current(UNPAIR_MESSAGE);
        return;
      }
      setActionError(errorMessage(err));
      await refresh();
    } finally {
      itemBusyRef.current.delete(key);
      setItemBusy((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  // ----- sound -----

  const handleSound = () => {
    if (!soundOn) {
      unlockAudio();
      audioReadyRef.current = true;
      setAudioReady(true);
      soundOnRef.current = true;
      setSoundOn(true);
      return;
    }
    if (!audioReady) {
      // Pehla click AudioContext unlock karta hai; uske baad hi beep baj sakti hai.
      unlockAudio();
      audioReadyRef.current = true;
      setAudioReady(true);
      return;
    }
    soundOnRef.current = false;
    setSoundOn(false);
  };

  const soundLabel = !soundOn ? "Sound off" : audioReady ? "Sound on" : "Enable sound";

  // SoldOutPanel ki load() dependency stable rakhne ke liye useCallback.
  const handlePanelUnauthorized = useCallback(() => {
    setSoldOutOpen(false);
    onUnpaired(UNPAIR_MESSAGE);
  }, [onUnpaired]);

  // ----- render -----

  const activeOrders = orders.filter(
    (order) => order.status === "placed" || order.status === "accepted" || order.status === "preparing",
  );
  const readyOrders = orders.filter((order) => order.status === "ready");
  const newOrders = activeOrders.filter((order) => order.status === "placed" || order.status === "accepted");
  const cookingOrders = activeOrders.filter((order) => order.status === "preparing");

  const renderTicket = (order: KitchenOrder) => (
    <KitchenTicket
      key={String(order.id)}
      order={order}
      now={now}
      isNew={newIds.has(String(order.id))}
      actionBusy={Boolean(busy[String(order.id)])}
      isItemBusy={(itemId) => Boolean(itemBusy[`${order.id}:${itemId}`])}
      onAdvance={() => {
        const action = nextKitchenAction(order.status);
        if (action) void changeStatus(order, action);
      }}
      onToggleItem={(item) => void toggleItemReady(order, item)}
      onAcknowledge={() => acknowledgeOne(order.id)}
    />
  );

  return (
    <div className="min-h-dvh bg-night text-night-ink">
      <header className="sticky top-0 z-30 border-b border-night-line bg-night/95 backdrop-blur">
        <div className="mx-auto flex min-h-16 max-w-[1600px] flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-1.5 sm:px-4">
          <div className="min-w-0">
            <h1 className="truncate font-display text-[20px] font-semibold leading-tight tracking-[-0.01em] text-night-ink">
              {me.restaurant.name}
            </h1>
            <p className="truncate font-mono text-[11px] uppercase tracking-[0.14em] text-night-muted">
              Kitchen · {me.device.label}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cx(
                "flex min-h-11 items-center gap-2 rounded-full border border-night-line bg-night-2 px-3 text-[12.5px] font-medium",
                online && !reconnecting ? "text-night-ink" : "text-red-bright",
              )}
            >
              <span
                aria-hidden="true"
                className={cx(
                  "h-2.5 w-2.5 rounded-full",
                  online && !reconnecting ? "bg-mint-bright" : "animate-pulse bg-red-bright",
                )}
              />
              <span aria-live="polite">{!online ? "Offline" : reconnecting ? "Reconnecting..." : "Online"}</span>
            </span>
            <button
              type="button"
              onClick={handleSound}
              className={cx(
                "min-h-11 rounded-field border px-3.5 text-[12.5px] font-medium transition-colors",
                !soundOn
                  ? "border-night-line bg-night-2 text-night-muted hover:text-night-ink"
                  : !audioReady
                    ? "animate-flash border-ember/60 bg-ember text-night"
                    : "border-mint-bright/40 bg-mint-bright/10 text-mint-bright",
              )}
            >
              {soundLabel}
            </button>
            <button
              type="button"
              onClick={() => setSoldOutOpen(true)}
              className="min-h-11 rounded-field border border-night-line bg-night-2 px-3.5 text-[12.5px] font-medium text-night-ink hover:bg-night-line"
            >
              Sold-out menu
            </button>
            <span className="flex min-h-11 min-w-[104px] items-center justify-center rounded-field border border-night-line bg-night-2 px-3 font-mono text-[16px] font-medium tabular-nums text-night-ink">
              {now > 0 ? formatClock(now) : "--:--:--"}
            </span>
          </div>
        </div>
      </header>

      {flash ? (
        <div role="alert" aria-live="assertive" aria-atomic="true" className="border-b border-ember/40 bg-night-2">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-2.5">
            <p className="flex items-center gap-2 font-mono text-[13px] font-medium uppercase tracking-[0.16em] text-ember">
              <span aria-hidden="true" className="animate-flash h-2.5 w-2.5 rounded-full bg-ember" />
              New order received
            </p>
            <button
              type="button"
              onClick={acknowledgeAll}
              className="min-h-11 rounded-field bg-ember px-4 text-[13px] font-medium text-night hover:bg-ember/90"
            >
              Acknowledge
            </button>
          </div>
        </div>
      ) : null}

      <main className="mx-auto max-w-[1600px] px-3 pb-32 pt-4 sm:px-4 sm:pt-5">
        {!loadedOnce && !loadError ? (
          <div className="flex flex-col items-center justify-center gap-3 py-24 text-center text-[13px] text-night-muted">
            <span
              aria-hidden="true"
              className="h-8 w-8 animate-spin rounded-full border-2 border-night-line border-t-ember"
            />
            <p className="text-[13px] text-night-muted">Loading kitchen orders...</p>
          </div>
        ) : !loadedOnce && loadError ? (
          <div className="mx-auto max-w-md rounded-card border border-red-bright/40 bg-night-2 p-6 text-center">
            <p className="text-[16px] font-medium text-night-ink">Could not load orders</p>
            <p className="mt-1 text-[13px] text-night-muted">{loadError}</p>
            <button
              type="button"
              onClick={() => void refresh()}
              className="mt-4 min-h-12 rounded-card bg-ember px-5 text-[14px] font-medium text-night hover:bg-ember/90"
            >
              Retry
            </button>
          </div>
        ) : (
          <div>
            <section aria-label="Incoming and preparing orders">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <section
                  className="rounded-sheet border border-night-line bg-night-2/40 p-3 sm:p-4"
                  aria-label="New orders"
                >
                  <div className="mb-3 flex items-center justify-between gap-2 px-1">
                    <h2 className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.16em] text-night-muted">
                      <span
                        aria-hidden="true"
                        className={cx(
                          "h-2 w-2 rounded-full",
                          newOrders.length > 0 ? "bg-ember" : "bg-night-line",
                        )}
                      />
                      New
                    </h2>
                    <span className="rounded-full bg-night px-2 py-0.5 text-[11px] text-night-ink">
                      {newOrders.length}
                    </span>
                  </div>
                  {newOrders.length === 0 ? (
                    <div className="rounded-card border border-dashed border-night-line px-4 py-10 text-center">
                      <p className="text-[14px] font-medium text-night-ink/80">No new orders</p>
                      <p className="mt-1 text-[12.5px] text-night-muted">New orders will appear here automatically.</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3">{newOrders.map(renderTicket)}</div>
                  )}
                </section>

                <section
                  className="rounded-sheet border border-night-line bg-night-2/40 p-3 sm:p-4"
                  aria-label="Cooking"
                >
                  <div className="mb-3 flex items-center justify-between gap-2 px-1">
                    <h2 className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.16em] text-night-muted">
                      <span aria-hidden="true" className="h-2 w-2 rounded-full bg-mint-bright/80" />
                      Cooking
                    </h2>
                    <span className="rounded-full bg-night px-2 py-0.5 text-[11px] text-night-ink">
                      {cookingOrders.length}
                    </span>
                  </div>
                  {cookingOrders.length === 0 ? (
                    <div className="rounded-card border border-dashed border-night-line px-4 py-10 text-center">
                      <p className="text-[14px] font-medium text-night-ink/80">Nothing on the stove</p>
                      <p className="mt-1 text-[12.5px] text-night-muted">Tickets you start show up here.</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3">{cookingOrders.map(renderTicket)}</div>
                  )}
                </section>
              </div>
            </section>

            <section className="mt-5" aria-label="Ready to serve">
              <div className="mb-3 flex items-center justify-between gap-2 px-1">
                <h2 className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.16em] text-night-muted">
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-mint-bright" />
                  Ready to serve
                </h2>
                <span className="rounded-full bg-night px-2 py-0.5 text-[11px] text-night-ink">
                  {readyOrders.length}
                </span>
              </div>
              {readyOrders.length === 0 ? (
                <div className="rounded-card border border-dashed border-night-line px-4 py-10 text-center">
                  <p className="text-[14px] font-medium text-night-ink/80">Nothing waiting at the pass</p>
                  <p className="mt-1 text-[12.5px] text-night-muted">
                    Tickets you mark ready show up here until they are served.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                  {readyOrders.map(renderTicket)}
                </div>
              )}
            </section>
          </div>
        )}
      </main>

      {undoList.length > 0 ? (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-night-line bg-night-2/95 px-4 py-3 backdrop-blur">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3">
            <p className="text-[13px] font-medium text-night-ink">
              {undoList.length === 1
                ? `#${undoList[0].order_number} (${undoList[0].table_name}) marked served.`
                : `${undoList.length} orders marked served.`}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {undoList.map((order) => (
                <button
                  key={String(order.id)}
                  type="button"
                  onClick={() => void undoUndo(order)}
                  disabled={Boolean(busy[String(order.id)])}
                  className="min-h-12 rounded-field border border-night-line bg-night px-4 text-[14px] font-medium text-night-ink hover:bg-night-line disabled:opacity-60"
                >
                  Undo #{order.order_number}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {actionError ? (
        <div
          role="alert"
          className="fixed right-4 top-24 z-50 flex max-w-sm items-start gap-3 rounded-card border border-red-bright/50 bg-night-2 px-4 py-3 text-[13px] font-medium text-night-ink shadow-float"
        >
          <span className="min-w-0 flex-1">{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Dismiss error"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-field text-lg text-night-muted hover:bg-night-line hover:text-night-ink"
          >
            ×
          </button>
        </div>
      ) : null}

      {soldOutOpen ? (
        <SoldOutPanel onClose={() => setSoldOutOpen(false)} onUnauthorized={handlePanelUnauthorized} />
      ) : null}
    </div>
  );
}
