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
    <div className="min-h-dvh bg-stone-950 text-stone-100">
      <header className="sticky top-0 z-30 border-b border-stone-800 bg-stone-950/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
          <div className="min-w-0">
            <h1 className="truncate text-xl font-black tracking-tight text-white">{me.restaurant.name}</h1>
            <p className="truncate text-xs font-semibold text-stone-400">Kitchen · {me.device.label}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cx(
                "flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-bold",
                online && !reconnecting ? "bg-emerald-500/15 text-emerald-300" : "bg-red-500/20 text-red-200",
              )}
            >
              <span
                aria-hidden="true"
                className={cx(
                  "h-2.5 w-2.5 rounded-full",
                  online && !reconnecting ? "bg-emerald-400" : "animate-pulse bg-red-400",
                )}
              />
              <span aria-live="polite">{!online ? "Offline" : reconnecting ? "Reconnecting..." : "Online"}</span>
            </span>
            <button
              type="button"
              onClick={handleSound}
              className={cx(
                "min-h-11 rounded-lg border px-3 text-sm font-black uppercase tracking-wide",
                !soundOn
                  ? "border-stone-600 bg-stone-900 text-stone-300 hover:bg-stone-800"
                  : !audioReady
                    ? "animate-pulse border-amber-300 bg-amber-400 text-black hover:bg-amber-300"
                    : "border-emerald-500/50 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25",
              )}
            >
              {soundLabel}
            </button>
            <button
              type="button"
              onClick={() => setSoldOutOpen(true)}
              className="min-h-11 rounded-lg border border-stone-600 bg-stone-900 px-3 text-sm font-bold text-white hover:bg-stone-800"
            >
              Sold-out menu
            </button>
            <span className="flex min-h-11 min-w-[104px] items-center justify-center rounded-lg bg-stone-900 px-3 font-mono text-lg font-bold tabular-nums text-white">
              {now > 0 ? formatClock(now) : "--:--:--"}
            </span>
          </div>
        </div>
      </header>

      {flash ? (
        <div
          role="alert"
          aria-live="assertive"
          aria-atomic="true"
          className="animate-flash border-b-2 border-amber-300 bg-amber-400 text-black"
        >
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-2.5">
            <p className="text-base font-black uppercase tracking-widest">New order received</p>
            <button
              type="button"
              onClick={acknowledgeAll}
              className="min-h-11 rounded-lg bg-black px-5 text-sm font-black uppercase tracking-wide text-amber-300 hover:bg-stone-800"
            >
              Acknowledge
            </button>
          </div>
        </div>
      ) : null}

      <main className="mx-auto max-w-[1600px] px-4 pb-32 pt-5">
        {!loadedOnce && !loadError ? (
          <div className="flex flex-col items-center justify-center gap-3 py-24 text-center text-stone-400">
            <span
              aria-hidden="true"
              className="h-8 w-8 animate-spin rounded-full border-4 border-stone-700 border-t-amber-400"
            />
            <p className="text-sm font-semibold">Loading kitchen orders...</p>
          </div>
        ) : !loadedOnce && loadError ? (
          <div className="mx-auto max-w-md rounded-2xl border border-red-500/50 bg-red-950/40 p-6 text-center">
            <p className="text-base font-bold text-red-100">Could not load orders</p>
            <p className="mt-1 text-sm text-red-200">{loadError}</p>
            <button
              type="button"
              onClick={() => void refresh()}
              className="mt-4 min-h-12 rounded-xl bg-white px-5 text-base font-black text-black hover:bg-stone-200"
            >
              Retry
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            <section className="xl:col-span-8" aria-label="Incoming and preparing orders">
              <h2 className="mb-3 text-sm font-black uppercase tracking-[0.18em] text-stone-400">
                Incoming / Preparing <span className="text-stone-500">({activeOrders.length})</span>
              </h2>
              {activeOrders.length === 0 ? (
                <div className="rounded-2xl border-2 border-dashed border-stone-800 px-4 py-12 text-center">
                  <p className="text-lg font-bold text-stone-300">No active tickets</p>
                  <p className="mt-1 text-sm text-stone-500">New orders will appear here automatically.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">{activeOrders.map(renderTicket)}</div>
              )}
            </section>

            <section className="xl:col-span-4" aria-label="Ready to serve">
              <h2 className="mb-3 text-sm font-black uppercase tracking-[0.18em] text-emerald-300">
                Ready to serve <span className="text-stone-500">({readyOrders.length})</span>
              </h2>
              {readyOrders.length === 0 ? (
                <div className="rounded-2xl border-2 border-dashed border-stone-800 px-4 py-10 text-center">
                  <p className="text-base font-bold text-stone-300">Nothing waiting at the pass</p>
                  <p className="mt-1 text-sm text-stone-500">
                    Tickets you mark ready show up here until they are served.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4">{readyOrders.map(renderTicket)}</div>
              )}
            </section>
          </div>
        )}
      </main>

      {undoList.length > 0 ? (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t-2 border-stone-700 bg-stone-900/95 px-4 py-3 backdrop-blur">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-bold text-stone-100">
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
                  className="min-h-12 rounded-xl bg-white px-4 text-base font-black uppercase tracking-wide text-black hover:bg-stone-200 disabled:opacity-60"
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
          className="fixed right-4 top-24 z-50 flex max-w-sm items-start gap-3 rounded-xl border border-red-400 bg-red-950 px-4 py-3 text-sm font-semibold text-red-100 shadow-2xl"
        >
          <span className="min-w-0 flex-1">{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Dismiss error"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-lg text-red-200 hover:bg-red-900"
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
