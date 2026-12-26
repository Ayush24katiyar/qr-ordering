"use client";
// Hinglish: guest ka cart + checkout sheet — lines, offer code, server quote ka bill, aur name+phone checkout.
// Do modes (otpRequired prop menu.otp_required se aata hai):
//   - false (OTP-off pilot): sirf name+phone, seedha "Place order"; koi Send OTP/OTP input/resend UI nahi, aur
//     marketing opt-in checkbox bhi nahi (backend OTP-off me isse persist nahi karta — dikhana jhooth hoga).
//   - true (OTP on): Send OTP → verify → Place order, pehle jaisa SMS flow.
// Kya nahi karna: OTP ko localStorage me rakhna, guestVerified ko yahan se khud true karna (parent verify/session
// response ke baad karta hai), ya quote error hone par bina totals ke order place hone dena.

import { useEffect, useMemo, useState } from "react";
import { Spinner, TotalsBreakdown, VegMark, cx } from "@/components/ui";
import { api, errorMessage, isApiError } from "@/lib/api";
import { formatElapsed } from "@/lib/format";
import { cleanPhone, formatPaise, formatPaiseShort, isValidIndianMobile } from "@/lib/money";
import type {
  GuestCartLine,
  GuestItem,
  GuestMenu,
  GuestQuote,
  GuestSessionInfo,
  OtpRequestResponse,
  OptionChoice,
} from "@/lib/types";
import QtyStepper from "./QtyStepper";
import Sheet from "./Sheet";

const guestInputCls =
  "min-h-12 w-full rounded-field border border-line bg-surface px-3.5 py-2.5 text-base text-ink placeholder:text-muted/60 transition-colors focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 disabled:bg-canvas disabled:text-muted";

export interface CartSheetProps {
  open: boolean;
  onClose: () => void;
  menu: GuestMenu;
  token: string;
  cart: GuestCartLine[];
  onSetQuantity: (index: number, quantity: number) => void;
  onRemove: (index: number) => void;
  onBrowse: () => void;
  quote: GuestQuote | null;
  quoteError: string | null;
  quoteLoading: boolean;
  offerInput: string;
  onOfferInputChange: (value: string) => void;
  appliedCode: string;
  onApplyOffer: () => void;
  onClearOffer: () => void;
  guestVerified: boolean;
  guest: GuestSessionInfo | null;
  otpRequired: boolean;
  onVerified: (guest: GuestSessionInfo) => void;
  onSessionExpired: () => void;
  /** OTP-off me parent in details se guest session start karta hai; OTP-on me yeh details ignore hoti hain. */
  onPlaceOrder: (details: { name: string; phone: string }) => Promise<void>;
  onRefreshQuote: () => void;
}

interface LineDisplay {
  item: GuestItem | null;
  options: OptionChoice[];
  unitPrice: number;
}

export default function CartSheet({
  open,
  onClose,
  menu,
  token,
  cart,
  onSetQuantity,
  onRemove,
  onBrowse,
  quote,
  quoteError,
  quoteLoading,
  offerInput,
  onOfferInputChange,
  appliedCode,
  onApplyOffer,
  onClearOffer,
  guestVerified,
  guest,
  otpRequired,
  onVerified,
  onSessionExpired,
  onPlaceOrder,
  onRefreshQuote,
}: CartSheetProps) {
  const itemMap = useMemo(() => {
    const map = new Map<string, GuestItem>();
    for (const category of menu.categories) {
      for (const item of category.items) map.set(String(item.id), item);
    }
    return map;
  }, [menu.categories]);

  // Checkout state sheet band hone par bhi bana rehta hai (CartSheet mount rehta hai).
  const [name, setName] = useState(guest?.name ?? "");
  const [phone, setPhone] = useState("");
  const [optIn, setOptIn] = useState(false);
  const [otpStep, setOtpStep] = useState<"form" | "otp">("form");
  const [otp, setOtp] = useState("");
  const [devCode, setDevCode] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [checkoutNotice, setCheckoutNotice] = useState<string | null>(null);

  // Resend countdown: har second ek timeout.
  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = window.setTimeout(() => setResendIn((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [resendIn]);

  const cartCount = cart.reduce((total, line) => total + line.quantity, 0);

  const displays: LineDisplay[] = cart.map((line) => {
    const item = itemMap.get(String(line.menu_item_id)) ?? null;
    if (!item) return { item: null, options: [], unitPrice: 0 };
    const options: OptionChoice[] = [];
    let unitPrice = item.price_paise;
    for (const group of item.option_groups) {
      for (const option of group.options) {
        if (line.option_ids.some((id) => String(id) === String(option.id))) {
          options.push(option);
          unitPrice += option.price_delta_paise;
        }
      }
    }
    return { item, options, unitPrice };
  });

  const cleanName = name.trim();
  const formValid = cleanName.length > 0 && isValidIndianMobile(phone);
  const canSend = formValid && !sending;
  const quoteOk = Boolean(quote) && !quoteError && !quoteLoading;
  // OTP-on: pehle verify hona chahiye. OTP-off: sirf name+phone valid hone chahiye (session parent start karega).
  const canPlace = (otpRequired ? guestVerified : formValid) && quoteOk && cart.length > 0 && !placing;

  const sendOtp = async (isResend: boolean) => {
    if (sending) return;
    if (!cleanName) {
      setCheckoutError("Please enter your name.");
      return;
    }
    if (!isValidIndianMobile(phone)) {
      setCheckoutError("Enter a valid 10-digit Indian mobile number starting with 6-9.");
      return;
    }
    setSending(true);
    setCheckoutError(null);
    setCheckoutNotice(null);
    try {
      const res = await api<OtpRequestResponse>("/api/guest/otp/request", {
        method: "POST",
        body: { qr_token: token, phone, name: cleanName, marketing_opt_in: optIn },
      });
      setOtpStep("otp");
      setOtp("");
      setDevCode(res.dev_code ?? null);
      setResendIn(res.resend_after_seconds ?? 30);
      if (isResend) setCheckoutNotice("A new OTP has been sent.");
    } catch (err) {
      setCheckoutError(errorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const verifyOtp = async () => {
    if (verifying) return;
    const code = otp.replace(/\D/g, "").slice(0, 6);
    if (code.length !== 6) {
      setCheckoutError("Enter the 6-digit OTP.");
      return;
    }
    setVerifying(true);
    setCheckoutError(null);
    setCheckoutNotice(null);
    try {
      const res = await api<{ guest: GuestSessionInfo }>("/api/guest/otp/verify", {
        method: "POST",
        body: { qr_token: token, phone, code },
      });
      onVerified(res.guest);
      setDevCode(null);
      setResendIn(0);
      setCheckoutNotice("Phone verified. You can place your order now.");
    } catch (err) {
      setCheckoutError(errorMessage(err));
    } finally {
      setVerifying(false);
    }
  };

  const changeNumber = () => {
    setOtpStep("form");
    setOtp("");
    setDevCode(null);
    setResendIn(0);
    setCheckoutError(null);
    setCheckoutNotice(null);
  };

  const place = async () => {
    if (placing) return;
    if (!otpRequired && !formValid) {
      setCheckoutError(
        !cleanName ? "Please enter your name." : "Enter a valid 10-digit Indian mobile number starting with 6-9.",
      );
      return;
    }
    setPlacing(true);
    setCheckoutError(null);
    setCheckoutNotice(null);
    try {
      await onPlaceOrder({ name: cleanName, phone });
    } catch (err) {
      if (otpRequired && isApiError(err, 401)) {
        onSessionExpired();
        setOtpStep("form");
        setOtp("");
        setDevCode(null);
        setResendIn(0);
        setCheckoutError("Your verification has expired. Please send the OTP again to place the order.");
      } else {
        setCheckoutError(errorMessage(err));
        onRefreshQuote(); // price/sold-out/session state badla ho sakta hai — naya quote mangwao
      }
    } finally {
      setPlacing(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Your cart">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 pb-3 pt-1 sm:px-5">
        <div className="min-w-0">
          <h2 className="font-display text-[24px] font-semibold leading-[1.15] tracking-[-0.01em] text-ink">
            Your cart
          </h2>
          {cart.length > 0 ? (
            <p className="mt-0.5 text-xs text-muted">
              {cartCount} {cartCount === 1 ? "item" : "items"} · {menu.table.name}
              {menu.table.area ? ` · ${menu.table.area}` : ""}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close cart"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-canvas hover:text-ink"
        >
          <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M5 5l10 10M15 5L5 15" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      {cart.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center">
          <p className="font-display text-[24px] font-semibold text-ink">Your cart is empty</p>
          <p className="text-sm text-muted">Add something from the menu to get started.</p>
          <button
            type="button"
            onClick={onBrowse}
            className="mt-3 flex h-12 items-center justify-center rounded-card bg-accent px-6 text-sm font-medium text-white hover:bg-accent/90"
          >
            Browse menu
          </button>
        </div>
      ) : (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-5">
            <ul className="divide-y divide-line">
              {cart.map((line, index) => {
                const display = displays[index];
                const item = display.item;
                const unavailable = !item || !item.is_available;
                const key = `${String(line.menu_item_id)}|${line.option_ids.map(String).join(",")}|${line.notes}`;
                return (
                  <li key={key} className="flex items-start gap-3 py-3.5">
                    {item ? (
                      <span className="mt-0.5">
                        <VegMark isVeg={item.is_veg} size="sm" />
                      </span>
                    ) : null}
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-medium text-ink">
                        {item ? item.name : "Item no longer available"}
                      </p>
                      {display.options.length > 0 ? (
                        <p className="mt-0.5 text-xs text-muted">
                          {display.options.map((option) => option.name).join(", ")}
                        </p>
                      ) : null}
                      {line.notes ? (
                        <p className="mt-0.5 text-xs font-medium text-warn">Note: {line.notes}</p>
                      ) : null}
                      {unavailable ? (
                        <p className="mt-1 text-xs font-medium text-danger">
                          {item ? "Sold out right now. Remove it to continue." : "Remove it to continue."}
                        </p>
                      ) : null}
                      <div className="mt-2 flex items-center justify-between gap-3">
                        <QtyStepper
                          value={line.quantity}
                          onChange={(next) => onSetQuantity(index, next)}
                          max={50}
                          label={`Quantity for ${item?.name ?? "item"}`}
                        />
                        <div className="text-right">
                          <p className="font-mono text-[13.5px] font-medium tabular-nums text-ink">
                            {unavailable ? "—" : formatPaiseShort(display.unitPrice * line.quantity)}
                          </p>
                          <button
                            type="button"
                            onClick={() => onRemove(index)}
                            className="mt-1 rounded-field px-2 py-1.5 text-xs font-medium text-danger hover:bg-danger-soft"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>

            {/* Offer code */}
            <div className="mt-3 rounded-card border border-line bg-canvas p-3.5">
              {appliedCode ? (
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink">
                      Offer code: <span className="font-mono">{appliedCode}</span>
                    </p>
                    {quote?.applied_offer ? (
                      <p className="text-xs font-medium text-forest">Applied: {quote.applied_offer.name}</p>
                    ) : quoteLoading ? (
                      <p className="text-xs text-muted">Checking code...</p>
                    ) : quoteError ? null : (
                      <p className="text-xs text-muted">This code did not match any active offer.</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={onClearOffer}
                    className="min-h-11 shrink-0 rounded-field px-3 text-[13px] font-medium text-accent hover:bg-tint"
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <div className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <label
                      htmlFor="offer-code"
                      className="mb-1 block font-mono text-[10px] uppercase tracking-[0.14em] text-muted"
                    >
                      Offer code
                    </label>
                    <input
                      id="offer-code"
                      type="text"
                      autoComplete="off"
                      className="h-11 w-full rounded-field border border-line bg-surface px-3.5 text-sm uppercase text-ink placeholder:normal-case placeholder:text-muted/60 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                      placeholder="Enter code (optional)"
                      value={offerInput}
                      onChange={(event) => onOfferInputChange(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          onApplyOffer();
                        }
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={onApplyOffer}
                    disabled={!offerInput.trim()}
                    className="h-11 shrink-0 rounded-field border border-line bg-surface px-4 text-[13px] font-medium text-ink hover:bg-tint disabled:text-muted/60 disabled:hover:bg-surface"
                  >
                    Apply
                  </button>
                </div>
              )}
            </div>

            {quoteError ? (
              <div
                role="alert"
                className="mt-3 rounded-field border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
              >
                <p className="font-bold">Could not calculate totals</p>
                <p className="mt-0.5">{quoteError}</p>
                {appliedCode ? (
                  <button type="button" onClick={onClearOffer} className="mt-1 text-sm font-bold underline">
                    Clear offer code
                  </button>
                ) : null}
              </div>
            ) : null}

            {quote && !quoteError ? (
              <div className="mt-3 rounded-card border border-line bg-canvas p-4">
                <TotalsBreakdown
                  totals={quote}
                  totalLabel="To pay"
                  discounts={[
                    {
                      label: quote.applied_offer
                        ? `Offer (${quote.applied_offer.name}${quote.applied_offer.code ? ` · ${quote.applied_offer.code}` : ""})`
                        : "Discount",
                      paise: quote.discount_paise,
                    },
                  ]}
                />
                <p className="mt-2.5 text-[11.5px] leading-relaxed text-muted">
                  {quote.prices_tax_inclusive ? "Menu prices include GST." : "GST is added on top of menu prices."}
                  {quoteLoading ? " Updating..." : ""}
                </p>
              </div>
            ) : quoteLoading && !quoteError ? (
              <div className="mt-3 flex items-center gap-2 rounded-card border border-line bg-canvas p-4 text-sm text-muted">
                <Spinner /> Calculating total...
              </div>
            ) : null}

            {/* Checkout */}
            <div className="mt-5 border-t border-dashed border-line pt-4">
              <h3 className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">Checkout</h3>

              {checkoutError ? (
                <div
                  role="alert"
                  className="mt-2 rounded-field border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
                >
                  {checkoutError}
                </div>
              ) : null}
              {checkoutNotice && !checkoutError ? (
                <div role="status" className="mt-2 rounded-field border border-forest/20 bg-mint px-3.5 py-2.5 text-sm text-forest">
                  {checkoutNotice}
                </div>
              ) : null}

              {!otpRequired ? (
                /* OTP-off (pilot): name+phone se seedha order. Marketing checkbox nahi — backend isse persist nahi karta. */
                <div className="mt-2 space-y-3">
                  <p className="rounded-field border border-line bg-canvas px-3.5 py-2.5 text-xs leading-relaxed text-muted">
                    No OTP needed right now. Enter your name and mobile number to place the order.
                  </p>
                  {guestVerified ? (
                    <p className="text-xs text-muted">
                      Already verified on this device{guest?.phone_masked ? ` (${guest.phone_masked})` : ""}. We&apos;ll
                      place the order right away.
                    </p>
                  ) : null}
                  <div>
                    <label htmlFor="guest-name" className="mb-1.5 block text-[13px] font-medium text-ink/80">
                      Your name
                    </label>
                    <input
                      id="guest-name"
                      type="text"
                      autoComplete="name"
                      className={guestInputCls}
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      placeholder="e.g. Asha"
                      disabled={placing}
                    />
                  </div>
                  <div>
                    <label htmlFor="guest-phone" className="mb-1.5 block text-[13px] font-medium text-ink/80">
                      Mobile number
                    </label>
                    <div className="flex items-center overflow-hidden rounded-field border border-line bg-surface focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20">
                      <span className="flex h-12 items-center border-r border-line bg-canvas px-3 text-sm font-medium text-muted">
                        +91
                      </span>
                      <input
                        id="guest-phone"
                        type="tel"
                        inputMode="numeric"
                        autoComplete="tel-national"
                        maxLength={10}
                        className="h-12 min-w-0 flex-1 bg-transparent px-3.5 text-base text-ink placeholder:text-muted/60 focus:outline-none"
                        value={phone}
                        onChange={(event) => setPhone(cleanPhone(event.target.value))}
                        placeholder="10-digit mobile number"
                        disabled={placing}
                      />
                    </div>
                  </div>
                  <p className="text-xs leading-relaxed text-muted">
                    We share your name and mobile number with the restaurant only to prepare and serve this order.{" "}
                    <a
                      href="/privacy"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-accent underline underline-offset-2"
                    >
                      Privacy policy
                    </a>
                  </p>
                  <button
                    type="button"
                    onClick={() => void place()}
                    disabled={!canPlace}
                    className="flex min-h-[52px] w-full items-center justify-center rounded-card bg-accent px-4 text-[15px] font-medium text-white transition-[background-color,transform] hover:bg-accent/90 active:scale-[0.99] disabled:bg-line disabled:text-muted"
                  >
                    {placing ? "Placing order..." : quote ? `Place order · ${formatPaise(quote.total_paise)}` : "Place order"}
                  </button>
                  {!placing && !canPlace ? (
                    <p className="text-center text-xs text-muted">
                      {quoteError
                        ? "Fix the cart issue above to place the order."
                        : quoteLoading || !quote
                          ? "Updating total..."
                          : !formValid
                            ? "Enter your name and 10-digit mobile number (starting with 6-9)."
                            : ""}
                    </p>
                  ) : null}
                </div>
              ) : guestVerified ? (
                <div className="mt-2 space-y-3">
                  <div className="rounded-card border border-forest/20 bg-mint px-3.5 py-3 text-sm text-forest">
                    <p className="font-medium">Phone verified</p>
                    <p className="mt-0.5 text-xs text-forest/80">
                      {guest?.name ? `${guest.name} · ` : ""}
                      {guest?.phone_masked ?? "This device"} — you can place the order directly.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void place()}
                    disabled={!canPlace}
                    className="flex min-h-[52px] w-full items-center justify-center rounded-card bg-accent px-4 text-[15px] font-medium text-white transition-[background-color,transform] hover:bg-accent/90 active:scale-[0.99] disabled:bg-line disabled:text-muted"
                  >
                    {placing ? "Placing order..." : quote ? `Place order · ${formatPaise(quote.total_paise)}` : "Place order"}
                  </button>
                  {!canPlace && !placing ? (
                    <p className="text-center text-xs text-muted">
                      {quoteError
                        ? "Fix the cart issue above to place the order."
                        : quoteLoading || !quote
                          ? "Updating total..."
                          : ""}
                    </p>
                  ) : null}
                </div>
              ) : otpStep === "form" ? (
                <div className="mt-2 space-y-3">
                  <div>
                    <label htmlFor="guest-name" className="mb-1.5 block text-[13px] font-medium text-ink/80">
                      Your name
                    </label>
                    <input
                      id="guest-name"
                      type="text"
                      autoComplete="name"
                      className={guestInputCls}
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      placeholder="e.g. Asha"
                      disabled={sending}
                    />
                  </div>
                  <div>
                    <label htmlFor="guest-phone" className="mb-1.5 block text-[13px] font-medium text-ink/80">
                      Mobile number
                    </label>
                    <div className="flex items-center overflow-hidden rounded-field border border-line bg-surface focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20">
                      <span className="flex h-12 items-center border-r border-line bg-canvas px-3 text-sm font-medium text-muted">
                        +91
                      </span>
                      <input
                        id="guest-phone"
                        type="tel"
                        inputMode="numeric"
                        autoComplete="tel-national"
                        maxLength={10}
                        className="h-12 min-w-0 flex-1 bg-transparent px-3.5 text-base text-ink placeholder:text-muted/60 focus:outline-none"
                        value={phone}
                        onChange={(event) => setPhone(cleanPhone(event.target.value))}
                        placeholder="10-digit mobile number"
                        disabled={sending}
                      />
                    </div>
                  </div>
                  <label className="flex items-start gap-2.5 text-xs leading-relaxed text-muted">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 shrink-0 accent-accent"
                      checked={optIn}
                      onChange={(event) => setOptIn(event.target.checked)}
                      disabled={sending}
                    />
                    <span>Send me occasional offers and updates from the restaurant. Optional.</span>
                  </label>
                  <p className="text-xs leading-relaxed text-muted">
                    We share your name and mobile number with the restaurant only to prepare and serve this order.{" "}
                    <a
                      href="/privacy"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-accent underline underline-offset-2"
                    >
                      Privacy policy
                    </a>
                  </p>
                  <button
                    type="button"
                    onClick={() => void sendOtp(false)}
                    disabled={!canSend}
                    className="flex min-h-[52px] w-full items-center justify-center rounded-card bg-accent px-4 text-[15px] font-medium text-white transition-[background-color,transform] hover:bg-accent/90 active:scale-[0.99] disabled:bg-line disabled:text-muted"
                  >
                    {sending ? "Sending OTP..." : "Send OTP"}
                  </button>
                </div>
              ) : (
                <div className="mt-2 space-y-3">
                  <p className="text-sm text-muted">
                    Enter the 6-digit OTP sent to <span className="font-medium text-ink">+91 {phone}</span>.
                  </p>
                  {devCode ? (
                    <div className="rounded-field border border-warn/25 bg-warn-soft px-3.5 py-2.5 text-sm font-medium text-warn">
                      Dev mode code: <span className="font-mono font-bold">{devCode}</span>
                    </div>
                  ) : null}
                  <div>
                    <label htmlFor="guest-otp" className="mb-1.5 block text-[13px] font-medium text-ink/80">
                      OTP
                    </label>
                    <input
                      id="guest-otp"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="[0-9]*"
                      maxLength={6}
                      className={cx(guestInputCls, "text-center font-mono text-xl tracking-[0.4em]")}
                      value={otp}
                      onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="000000"
                      disabled={verifying}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void verifyOtp()}
                    disabled={otp.length !== 6 || verifying}
                    className="flex min-h-[52px] w-full items-center justify-center rounded-card bg-accent px-4 text-[15px] font-medium text-white transition-[background-color,transform] hover:bg-accent/90 active:scale-[0.99] disabled:bg-line disabled:text-muted"
                  >
                    {verifying ? "Verifying..." : "Verify OTP"}
                  </button>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <button
                      type="button"
                      onClick={changeNumber}
                      disabled={sending || verifying}
                      className="min-h-11 rounded-field px-3 text-[13px] font-medium text-muted underline underline-offset-2 hover:bg-canvas"
                    >
                      Change number
                    </button>
                    {resendIn > 0 ? (
                      <span className="px-2 text-muted" aria-live="polite">
                        Resend OTP in {formatElapsed(resendIn)}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void sendOtp(true)}
                        disabled={sending || verifying}
                        className="min-h-11 rounded-field px-3 text-[13px] font-medium text-accent underline underline-offset-2 hover:bg-tint"
                      >
                        {sending ? "Sending..." : "Resend OTP"}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="border-t border-line bg-canvas px-4 pb-[calc(env(safe-area-inset-bottom)+12px)] pt-3 text-center text-xs text-muted">
            Pay at the counter. No online payment needed.
          </div>
        </>
      )}
    </Sheet>
  );
}
