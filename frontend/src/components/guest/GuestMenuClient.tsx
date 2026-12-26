"use client";
// Hinglish: guest menu ka main orchestrator — menu load, localStorage cart, server quote, open orders polling,
// session state aur order place karke tracking view pe switch. Checkout do modes me chalta hai (menu.otp_required se):
// false = OTP-off pilot (name+phone → /api/guest/session/start → order), true = SMS OTP flow (otp/request → verify → order).
// Kya nahi karna: cart ke saath price/tax khud calculate karke order place karna (server quote hi bill hai),
// guestVerified ko bina verify/session/200 ke true karna, ya otp_required field missing hone par OTP off maan lena.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { OrderStatusBadge, VegMark, cx } from "@/components/ui";
import { ApiError, api, errorMessage, isAbortError, isApiError, newIdempotencyKey } from "@/lib/api";
import { formatPaise, formatPaiseShort } from "@/lib/money";
import type {
  GuestCartLine,
  GuestItem,
  GuestMenu,
  GuestOrderDetail,
  GuestQuote,
  GuestSessionInfo,
  GuestSessionStartResponse,
  Id,
  QuoteRequestItem,
} from "@/lib/types";
import CartSheet from "./CartSheet";
import ItemImage from "./ItemImage";
import ItemSheet from "./ItemSheet";
import OrderTrack from "./OrderTrack";
import StatusTracker from "./StatusTracker";

function normalizeOptionIds(ids: Id[]): Id[] {
  // String(ids) backend ko numbers bhejta hai chahe options kisi bhi order me select hue hon.
  return [...ids].sort((a, b) => {
    if (typeof a === "number" && typeof b === "number") return a - b;
    return String(a).localeCompare(String(b));
  });
}

// Backend ek line me max 50 quantity leta hai.
const MAX_LINE_QTY = 50;

function normalizeLine(line: GuestCartLine): GuestCartLine {
  return {
    menu_item_id: line.menu_item_id,
    quantity: Math.max(1, Math.min(MAX_LINE_QTY, Math.floor(line.quantity))),
    option_ids: normalizeOptionIds(line.option_ids),
    notes: line.notes.trim(),
  };
}

function lineIdentity(line: GuestCartLine): string {
  return `${String(line.menu_item_id)}|${line.option_ids.map(String).join(",")}|${line.notes.toLowerCase()}`;
}

function sanitizeCart(raw: unknown): GuestCartLine[] {
  if (!Array.isArray(raw)) return [];
  const lines: GuestCartLine[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const itemId = record.menu_item_id;
    if (typeof itemId !== "number" && typeof itemId !== "string") continue;
    const quantity = record.quantity;
    if (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity < 1) continue;
    const optionIds = Array.isArray(record.option_ids)
      ? record.option_ids.filter((value): value is Id => typeof value === "number" || typeof value === "string")
      : [];
    lines.push(
      normalizeLine({
        menu_item_id: itemId,
        quantity,
        option_ids: optionIds,
        notes: typeof record.notes === "string" ? record.notes : "",
      }),
    );
  }
  return lines;
}

function toQuoteItem(line: GuestCartLine): QuoteRequestItem {
  const item: QuoteRequestItem = {
    menu_item_id: line.menu_item_id,
    quantity: line.quantity,
    option_ids: line.option_ids,
  };
  if (line.notes.trim()) item.notes = line.notes.trim();
  return item;
}

interface MenuErrorState {
  message: string;
  invalid: boolean;
}

export default function GuestMenuClient({ token }: { token: string }) {
  const [menu, setMenu] = useState<GuestMenu | null>(null);
  const [menuLoading, setMenuLoading] = useState(true);
  const [menuError, setMenuError] = useState<MenuErrorState | null>(null);
  const [activeCategory, setActiveCategory] = useState("");

  const [cart, setCart] = useState<GuestCartLine[]>([]);
  const [cartReady, setCartReady] = useState(false);
  const [selectedItem, setSelectedItem] = useState<GuestItem | null>(null);
  const [cartOpen, setCartOpen] = useState(false);

  const [offerInput, setOfferInput] = useState("");
  const [offerCode, setOfferCode] = useState("");
  const [quoteNonce, setQuoteNonce] = useState(0);
  const [quoteResult, setQuoteResult] = useState<{
    sig: string;
    quote: GuestQuote | null;
    error: string | null;
  } | null>(null);

  const [orders, setOrders] = useState<GuestOrderDetail[]>([]);
  const [guestVerified, setGuestVerified] = useState(false);
  const [guest, setGuest] = useState<GuestSessionInfo | null>(null);

  const [trackOrderId, setTrackOrderId] = useState<Id | null>(null);
  const [trackInitial, setTrackInitial] = useState<GuestOrderDetail | null>(null);
  const [justPlaced, setJustPlaced] = useState(false);

  const idemRef = useRef<{ sig: string; key: string } | null>(null);
  const storageKey = `qr_cart_${token}`;

  // ----- menu -----

  // quiet=true: menu already screen pe hai (jaise otp_required flag flip hone par) — full-screen loader/error flash na karo.
  const loadMenu = useCallback(async (quiet = false) => {
    if (!quiet) {
      setMenuLoading(true);
      setMenuError(null);
    }
    try {
      const data = await api<GuestMenu>(`/api/guest/menu/${encodeURIComponent(token)}`);
      setMenu(data);
      setActiveCategory((prev) => prev || (data.categories[0] ? String(data.categories[0].id) : ""));
    } catch (err) {
      if (isAbortError(err)) return;
      if (quiet) return;
      const status = err instanceof ApiError ? err.status : 0;
      const invalid = status === 400 || status === 404;
      setMenuError({
        message: invalid ? "This QR is not active. Please ask restaurant staff." : errorMessage(err),
        invalid,
      });
    } finally {
      if (!quiet) setMenuLoading(false);
    }
  }, [token]);

  useEffect(() => {
    // Mount fetch next tick pe (set-state-in-effect lint rule ke liye).
    const timer = window.setTimeout(() => {
      void loadMenu();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadMenu]);

  // ----- cart persistence (localStorage; tokens kabhi nahi) -----

  useEffect(() => {
    // localStorage sirf client pe hai; hydrate hone ke baad next tick pe cart load karte hain.
    const timer = window.setTimeout(() => {
      let parsed: unknown = null;
      try {
        const raw = window.localStorage.getItem(storageKey);
        parsed = raw ? JSON.parse(raw) : null;
      } catch {
        parsed = null;
      }
      setCart(sanitizeCart(parsed));
      setCartReady(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [storageKey]);

  useEffect(() => {
    if (!cartReady) return;
    try {
      if (cart.length > 0) window.localStorage.setItem(storageKey, JSON.stringify(cart));
      else window.localStorage.removeItem(storageKey);
    } catch {
      // Storage full / private mode: cart sirf is page session tak rahega.
    }
  }, [cart, cartReady, storageKey]);

  // ----- derived menu/cart data -----

  const itemMap = useMemo(() => {
    const map = new Map<string, GuestItem>();
    if (menu) {
      for (const category of menu.categories) {
        for (const item of category.items) map.set(String(item.id), item);
      }
    }
    return map;
  }, [menu]);

  const cartSummary = useMemo(() => {
    let count = 0;
    let subtotal = 0;
    for (const line of cart) {
      count += line.quantity;
      const item = itemMap.get(String(line.menu_item_id));
      if (!item) continue;
      let unit = item.price_paise;
      for (const group of item.option_groups) {
        for (const option of group.options) {
          if (line.option_ids.some((id) => String(id) === String(option.id))) unit += option.price_delta_paise;
        }
      }
      subtotal += unit * line.quantity;
    }
    return { count, subtotal };
  }, [cart, itemMap]);

  const cartSignature = useMemo(
    () =>
      JSON.stringify({
        items: cart.map((line) => [line.menu_item_id, line.quantity, line.option_ids, line.notes]),
        offer: offerCode,
      }),
    [cart, offerCode],
  );

  // Quote result sirf tab "current" maana jata hai jab uska signature current cart se match kare.
  const quote = quoteResult && quoteResult.sig === cartSignature ? quoteResult.quote : null;
  const quoteError = quoteResult && quoteResult.sig === cartSignature ? quoteResult.error : null;
  const quoteLoading = cart.length > 0 && quoteResult?.sig !== cartSignature;

  // Defensive: backend field missing/undefined bheje to OTP on maano — sirf explicit false OTP-off mode kholta hai.
  const otpRequired = menu?.otp_required !== false;

  // ----- server quote (debounced; har cart/offer change pe) -----

  useEffect(() => {
    if (cart.length === 0) return;
    const sig = cartSignature;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const body: { qr_token: string; items: QuoteRequestItem[]; offer_code?: string } = {
          qr_token: token,
          items: cart.map(toQuoteItem),
        };
        if (offerCode) body.offer_code = offerCode;
        const res = await api<GuestQuote>("/api/guest/cart/quote", {
          method: "POST",
          body,
          signal: controller.signal,
        });
        setQuoteResult({ sig, quote: res, error: null });
      } catch (err) {
        if (isAbortError(err)) return;
        // Invalid/expired offer ya sold-out item: cart waise hi rehta hai, error dikhata hai.
        setQuoteResult({ sig, quote: null, error: errorMessage(err) });
      }
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [cart, cartSignature, offerCode, token, quoteNonce]);

  const refreshQuote = useCallback(() => setQuoteNonce((value) => value + 1), []);

  // ----- guest session + open orders -----

  const refreshOrders = useCallback(async () => {
    try {
      const res = await api<{ orders: GuestOrderDetail[] }>("/api/guest/orders");
      setOrders(res.orders);
      setGuestVerified(true);
    } catch (err) {
      // 401 ka matlab sirf itna hai ki guest verified nahi hai — yeh normal hai, error UI nahi.
      if (isApiError(err, 401)) {
        setGuestVerified(false);
        setGuest(null);
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshOrders();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refreshOrders, token]);

  // Menu view pe open orders har 5s refresh hote hain (sirf verified session me).
  useEffect(() => {
    if (!guestVerified || trackOrderId !== null) return;
    const refresh = () => {
      if (document.visibilityState === "visible") void refreshOrders();
    };
    const timer = window.setInterval(refresh, 5000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [guestVerified, trackOrderId, refreshOrders]);

  const handleVerified = useCallback(
    (info: GuestSessionInfo) => {
      setGuest(info);
      setGuestVerified(true);
      void refreshOrders();
    },
    [refreshOrders],
  );

  const handleSessionExpired = useCallback(() => {
    setGuestVerified(false);
    setGuest(null);
  }, []);

  const handleOrderUpdated = useCallback((updated: GuestOrderDetail) => {
    setOrders((prev) => {
      // Cancel/closed order turant "open orders" list se hata do — wapas menu pe aane ka intezaar nahi.
      if (updated.status === "cancelled" || updated.status === "closed") {
        return prev.filter((order) => String(order.id) !== String(updated.id));
      }
      return prev.some((order) => String(order.id) === String(updated.id))
        ? prev.map((order) => (String(order.id) === String(updated.id) ? updated : order))
        : prev;
    });
  }, []);

  // ----- cart ops -----

  const addToCart = useCallback((draft: GuestCartLine) => {
    const line = normalizeLine(draft);
    const identity = lineIdentity(line);
    setCart((prev) => {
      const index = prev.findIndex((existing) => lineIdentity(existing) === identity);
      if (index >= 0) {
        const next = [...prev];
        next[index] = { ...next[index], quantity: Math.min(MAX_LINE_QTY, next[index].quantity + line.quantity) };
        return next;
      }
      return [...prev, line];
    });
    setSelectedItem(null);
  }, []);

  const setLineQuantity = useCallback((index: number, quantity: number) => {
    setCart((prev) =>
      prev.map((line, i) =>
        i === index ? { ...line, quantity: Math.max(1, Math.min(MAX_LINE_QTY, Math.floor(quantity))) } : line,
      ),
    );
  }, []);

  const removeLine = useCallback((index: number) => {
    setCart((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const applyOffer = useCallback(() => {
    const code = offerInput.trim();
    if (!code) return;
    setOfferInput(code);
    setOfferCode(code);
  }, [offerInput]);

  const clearOffer = useCallback(() => {
    setOfferInput("");
    setOfferCode("");
  }, []);

  // ----- place order -----
  // Idempotency key ek checkout attempt ke liye ek baar banta hai aur failure/session retry me bhi wahi rehta hai.
  // OTP-off mode: known session na ho to pehle /api/guest/session/start, phir order; session 401 ho to naya session
  // banake usi key se order ek baar retry hota hai. OTP-on mode: session pehle hi OTP verify se ban chuka hota hai.

  const placeOrder = useCallback(
    async (details: { name: string; phone: string }) => {
      const sig = cartSignature;
      if (!idemRef.current || idemRef.current.sig !== sig) {
        idemRef.current = { sig, key: newIdempotencyKey() };
      }
      const body: {
        items: QuoteRequestItem[];
        offer_code?: string;
        idempotency_key: string;
      } = {
        items: cart.map(toQuoteItem),
        idempotency_key: idemRef.current.key,
      };
      if (offerCode) body.offer_code = offerCode;

      const submitOrder = () => api<GuestOrderDetail>("/api/guest/orders", { method: "POST", body });

      const startSession = async () => {
        const session = await api<GuestSessionStartResponse>("/api/guest/session/start", {
          method: "POST",
          body: { qr_token: token, phone: details.phone, name: details.name },
        });
        setGuest(session.guest);
        setGuestVerified(true);
        return session;
      };

      let order: GuestOrderDetail;
      try {
        if (otpRequired || guestVerified) {
          try {
            order = await submitOrder();
          } catch (err) {
            // OTP-off me purani guest session expire ho sakti hai — tabhi naya session start karke ek retry.
            if (otpRequired || !isApiError(err, 401)) throw err;
            setGuestVerified(false);
            setGuest(null);
            await startSession();
            order = await submitOrder();
          }
        } else {
          await startSession();
          order = await submitOrder();
        }
      } catch (err) {
        if (isApiError(err, 401)) {
          setGuestVerified(false);
          setGuest(null);
        } else if (
          !otpRequired &&
          isApiError(err, 400) &&
          errorMessage(err).toLowerCase().includes("otp verification is required")
        ) {
          // Page khula rehte server pe OTP on ho gaya — menu dobara fetch karo taaki checkout OTP mode me switch ho.
          void loadMenu(true);
        }
        throw err;
      }

      idemRef.current = null;
      setCart([]);
      setCartOpen(false);
      setSelectedItem(null);
      setOfferCode("");
      setOfferInput("");
      setOrders((prev) => [order, ...prev.filter((existing) => String(existing.id) !== String(order.id))]);
      setTrackInitial(order);
      setTrackOrderId(order.id);
      setJustPlaced(true);
      void refreshOrders();
    },
    [cart, cartSignature, guestVerified, loadMenu, offerCode, otpRequired, refreshOrders, token],
  );

  // ----- navigation helpers -----

  const scrollToMenu = useCallback(() => {
    document.getElementById("menu-start")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const openTrack = useCallback((order: GuestOrderDetail) => {
    setCartOpen(false);
    setSelectedItem(null);
    setTrackInitial(order);
    setTrackOrderId(order.id);
    setJustPlaced(false);
  }, []);

  const backToMenu = useCallback(() => {
    setTrackOrderId(null);
    setTrackInitial(null);
    setJustPlaced(false);
    void refreshOrders();
  }, [refreshOrders]);

  // ----- render -----

  return (
    <div className="min-h-dvh bg-canvas">
      <div className="relative mx-auto min-h-dvh w-full max-w-[520px] bg-canvas lg:max-w-[1080px] lg:px-6">
        {trackOrderId !== null && menu ? (
          <OrderTrack
            key={String(trackOrderId)}
            orderId={trackOrderId}
            initial={trackInitial}
            justPlaced={justPlaced}
            otpRequired={otpRequired}
            onBack={backToMenu}
            onOrderUpdated={handleOrderUpdated}
            onSessionExpired={handleSessionExpired}
          />
        ) : menuLoading && !menu ? (
          <div role="status" className="px-4 pt-4">
            <span className="sr-only">Loading menu...</span>
            <div aria-hidden="true">
              <div className="flex h-14 items-center justify-between gap-3 border-b border-line">
                <div className="animate-skeleton h-6 w-40 rounded-field" />
                <div className="animate-skeleton h-7 w-20 rounded-full" />
              </div>
              <div className="mt-4 flex gap-2 overflow-hidden">
                {[0, 1, 2, 3].map((index) => (
                  <div key={index} className="animate-skeleton h-11 w-24 shrink-0 rounded-full" />
                ))}
              </div>
              <div className="mt-4 space-y-3">
                {[0, 1, 2, 3].map((index) => (
                  <div key={index} className="flex items-start gap-3 rounded-card border border-line bg-surface p-3">
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="animate-skeleton h-3 w-14 rounded" />
                      <div className="animate-skeleton h-4 w-2/3 rounded" />
                      <div className="animate-skeleton h-3 w-full rounded" />
                      <div className="animate-skeleton h-4 w-16 rounded" />
                    </div>
                    <div className="animate-skeleton h-20 w-20 shrink-0 rounded-[18px]" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : !menu ? (
          <div className="flex min-h-dvh items-center justify-center px-6 py-10">
            <div className="w-full max-w-sm rounded-sheet border border-line bg-surface p-6 text-center">
              <h1 className="font-display text-[24px] font-semibold leading-tight text-ink">
                {menuError?.invalid ? "This QR is not active" : "Could not load the menu"}
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-muted">
                {menuError?.invalid
                  ? "This QR is not active. Please ask restaurant staff. You can also scan the QR on your table again."
                  : (menuError?.message ?? "Please check your connection and try again.")}
              </p>
              <button
                type="button"
                onClick={() => void loadMenu()}
                disabled={menuLoading}
                className="mt-5 flex h-12 w-full items-center justify-center rounded-field bg-ink px-4 text-sm font-medium text-canvas hover:bg-ink/90 disabled:bg-line disabled:text-muted"
              >
                {menuLoading ? "Retrying..." : "Retry"}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="lg:flex lg:items-start lg:justify-center lg:gap-8">
              <div className="min-w-0 lg:max-w-[680px] lg:flex-1">
                <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-line bg-canvas/85 px-4 backdrop-blur-md">
                  <h1 className="truncate font-display text-[20px] font-semibold leading-tight tracking-[-0.01em] text-ink">
                    {menu.restaurant.name}
                  </h1>
                  <span className="shrink-0 rounded-full border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink">
                    {menu.table.name}
                    {menu.table.area ? ` · ${menu.table.area}` : ""}
                  </span>
                </header>

                {orders.length > 0 ? (
                  <section className="border-b border-line bg-tint/40 px-4 py-3" aria-label="Your open orders">
                    <h2 className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">Your orders</h2>
                    <div className="mt-2 space-y-2">
                      {orders.map((order) => {
                        const count = order.items.reduce((total, item) => total + item.quantity, 0);
                        return (
                          <div key={String(order.id)} className="rounded-card border border-line bg-surface p-3.5">
                            <div className="flex items-center justify-between gap-2">
                              <p className="font-mono text-[13px] font-medium text-ink">#{order.order_number}</p>
                              <OrderStatusBadge status={order.status} />
                            </div>
                            <StatusTracker order={order} compact />
                            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                              <p className="text-xs text-muted">
                                {count} {count === 1 ? "item" : "items"} ·{" "}
                                <span className="text-sm font-semibold tabular-nums text-ink">
                                  {formatPaise(order.total_paise)}
                                </span>
                              </p>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={scrollToMenu}
                                  className="min-h-11 rounded-field px-3 text-[13px] font-medium text-muted hover:bg-canvas hover:text-ink"
                                >
                                  Add more items
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openTrack(order)}
                                  className="min-h-11 rounded-full bg-ink px-4 text-[13px] font-medium text-canvas hover:bg-ink/90"
                                >
                                  Track order
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ) : null}

                {menu.categories.length > 0 ? (
                  <nav
                    id="menu-start"
                    aria-label="Menu categories"
                    className="sticky top-14 z-20 border-b border-line bg-canvas/85 px-4 py-2.5 backdrop-blur-md"
                  >
                    <div className="no-scrollbar flex gap-2 overflow-x-auto">
                      {menu.categories.map((category) => {
                        const selected = activeCategory === String(category.id);
                        return (
                          <button
                            key={String(category.id)}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => {
                              setActiveCategory(String(category.id));
                              document
                                .getElementById(`cat-${category.id}`)
                                ?.scrollIntoView({ behavior: "smooth", block: "start" });
                            }}
                            className={cx(
                              "flex h-11 shrink-0 items-center rounded-full px-4 text-[13px] font-medium transition-colors",
                              selected
                                ? "bg-forest text-white"
                                : "border border-line bg-surface text-ink hover:border-muted/40",
                            )}
                          >
                            {category.name}
                          </button>
                        );
                      })}
                    </div>
                  </nav>
                ) : null}

                <div
                  className={cx(
                    "px-4 pt-4 lg:pb-16",
                    cartSummary.count > 0 && !cartOpen && !selectedItem ? "pb-32" : "pb-10",
                  )}
                >
                  {menu.categories.length === 0 ? (
                    <div className="rounded-card border border-dashed border-line bg-canvas/60 px-4 py-8 text-center text-sm text-muted">
                      The menu is being updated. Please ask restaurant staff.
                    </div>
                  ) : (
                    <div className="space-y-7">
                      {menu.categories.map((category) => (
                        <section
                          key={String(category.id)}
                          id={`cat-${category.id}`}
                          className="scroll-mt-[124px]"
                          aria-label={category.name}
                        >
                          <h2 className="mb-3 font-display text-[22px] font-semibold leading-tight tracking-[-0.01em] text-ink">
                            {category.name}
                          </h2>
                          {category.items.length === 0 ? (
                            <p className="rounded-card border border-dashed border-line bg-canvas/60 px-4 py-8 text-center text-sm text-muted">
                              No items in this section yet.
                            </p>
                          ) : (
                            <div className="space-y-2.5">
                              {category.items.map((item) => (
                                <button
                                  key={String(item.id)}
                                  type="button"
                                  disabled={!item.is_available}
                                  onClick={() => setSelectedItem(item)}
                                  aria-label={`${item.name}, ${formatPaiseShort(item.price_paise)}${item.is_available ? "" : ", sold out"}`}
                                  className={cx(
                                    "flex w-full items-start gap-3 rounded-card border border-line bg-surface p-3 text-left transition-[border-color,transform] active:scale-[0.995]",
                                    item.is_available
                                      ? "hover:border-accent/40"
                                      : "cursor-not-allowed opacity-60",
                                  )}
                                >
                                  <div className="flex min-w-0 flex-1 flex-col">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <VegMark isVeg={item.is_veg} size="sm" />
                                      {item.is_combo ? (
                                        <span className="rounded-full bg-tint px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-accent">
                                          Combo
                                        </span>
                                      ) : null}
                                      {!item.is_available ? (
                                        <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-danger">
                                          Sold out
                                        </span>
                                      ) : null}
                                    </div>
                                    <p className="mt-1.5 text-[15px] font-semibold leading-snug text-ink">
                                      {item.name}
                                    </p>
                                    {item.description ? (
                                      <p className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-muted">
                                        {item.description}
                                      </p>
                                    ) : null}
                                    <div className="mt-2 flex items-center gap-2">
                                      <span className="font-mono text-[13.5px] font-medium tabular-nums text-ink">
                                        {formatPaiseShort(item.price_paise)}
                                      </span>
                                      {item.is_available ? (
                                        <span className="ml-auto inline-flex h-8 items-center rounded-full border border-line bg-canvas px-3 text-[12px] font-medium text-ink">
                                          Add +
                                        </span>
                                      ) : null}
                                    </div>
                                  </div>
                                  <ItemImage
                                    src={item.image_url}
                                    name={item.name}
                                    className="h-20 w-20 rounded-[18px]"
                                  />
                                </button>
                              ))}
                            </div>
                          )}
                        </section>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {cartSummary.count > 0 && !cartOpen && !selectedItem ? (
                <aside className="hidden lg:sticky lg:top-24 lg:block lg:w-[320px] lg:shrink-0">
                  <div className="rounded-card border border-line bg-surface p-5">
                    <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">YOUR ORDER</p>
                    <p className="mt-2 font-display text-[26px] font-semibold leading-none tracking-[-0.01em] tabular-nums text-ink">
                      {formatPaiseShort(cartSummary.subtotal)}
                    </p>
                    <p className="mt-2 text-[13px] tabular-nums text-muted">
                      {cartSummary.count} {cartSummary.count === 1 ? "item" : "items"}
                    </p>
                    <button
                      type="button"
                      onClick={() => setCartOpen(true)}
                      className="mt-4 flex h-12 w-full items-center justify-center rounded-field bg-ink px-4 text-sm font-medium text-canvas hover:bg-ink/90"
                    >
                      View cart →
                    </button>
                  </div>
                </aside>
              ) : null}
            </div>

            {cartSummary.count > 0 && !cartOpen && !selectedItem ? (
              <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 mx-auto w-full max-w-[520px] px-4 pb-[calc(env(safe-area-inset-bottom)+12px)] lg:hidden">
                <button
                  type="button"
                  onClick={() => setCartOpen(true)}
                  className="pointer-events-auto flex min-h-[52px] w-full items-center justify-between gap-3 rounded-full bg-ink px-5 text-canvas shadow-float transition-transform hover:bg-ink/95 active:scale-[0.99]"
                >
                  <span className="text-sm font-medium tabular-nums">
                    {cartSummary.count} {cartSummary.count === 1 ? "item" : "items"} ·{" "}
                    {formatPaiseShort(cartSummary.subtotal)}
                  </span>
                  <span className="text-[13px] font-medium text-canvas/90">View cart →</span>
                </button>
              </div>
            ) : null}

            {selectedItem ? (
              <ItemSheet
                key={String(selectedItem.id)}
                item={selectedItem}
                onClose={() => setSelectedItem(null)}
                onAdd={addToCart}
              />
            ) : null}

            <CartSheet
              open={cartOpen}
              onClose={() => setCartOpen(false)}
              menu={menu}
              token={token}
              cart={cart}
              onSetQuantity={setLineQuantity}
              onRemove={removeLine}
              onBrowse={() => {
                setCartOpen(false);
                scrollToMenu();
              }}
              quote={quote}
              quoteError={quoteError}
              quoteLoading={quoteLoading}
              offerInput={offerInput}
              onOfferInputChange={setOfferInput}
              appliedCode={offerCode}
              onApplyOffer={applyOffer}
              onClearOffer={clearOffer}
              guestVerified={guestVerified}
              guest={guest}
              otpRequired={otpRequired}
              onVerified={handleVerified}
              onSessionExpired={handleSessionExpired}
              onPlaceOrder={placeOrder}
              onRefreshQuote={refreshQuote}
            />
          </>
        )}
      </div>
    </div>
  );
}
