"use client";
// Hinglish: offer create/edit modal. Flat offer ka value paise me, percent ka value 1–100 me jaata hai.
// Code khali chhodne ka matlab auto-apply offer hai; active_days khali = sab din. Backend best qualifying offer lagata hai.

import { useState } from "react";
import { Button, Modal, Notice, cx, inputCls, labelCls } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { WEEKDAY_LABELS } from "@/lib/format";
import { isValidRupeeInput, paiseToRupeeInput, rupeesToPaise } from "@/lib/money";
import type { DiscountType, Offer, OfferPayload } from "@/lib/types";

const TIME_RE = /^\d{2}:\d{2}$/;

export default function OfferForm({
  offer,
  onClose,
  onSaved,
}: {
  offer: Offer | null;
  onClose: () => void;
  onSaved: (saved: Offer, created: boolean) => void;
}) {
  const [name, setName] = useState(offer?.name ?? "");
  const [code, setCode] = useState(offer?.code ?? "");
  const [discountType, setDiscountType] = useState<DiscountType>(offer?.discount_type ?? "flat");
  const [valueInput, setValueInput] = useState(
    offer ? (offer.discount_type === "flat" ? paiseToRupeeInput(offer.value) : String(offer.value)) : "",
  );
  const [minOrder, setMinOrder] = useState(offer ? paiseToRupeeInput(offer.min_order_paise) : "0");
  const [maxDiscount, setMaxDiscount] = useState(
    offer?.max_discount_paise != null ? paiseToRupeeInput(offer.max_discount_paise) : "",
  );
  const [activeDays, setActiveDays] = useState<number[]>(offer?.active_days ?? []);
  const [startTime, setStartTime] = useState(offer?.start_time ?? "");
  const [endTime, setEndTime] = useState(offer?.end_time ?? "");
  const [active, setActive] = useState(offer?.active ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleDay = (day: number, checked: boolean) => {
    setActiveDays((prev) =>
      checked ? Array.from(new Set([...prev, day])).sort((a, b) => a - b) : prev.filter((d) => d !== day),
    );
  };

  const changeType = (next: DiscountType) => {
    if (next === discountType) return;
    setDiscountType(next);
    setValueInput(""); // flat me ₹, percent me % — purani value confuse karti hai
  };

  const submit = async () => {
    if (saving) return;
    setError(null);

    const cleanName = name.trim();
    if (!cleanName) {
      setError("Offer name is required.");
      return;
    }

    let value: number;
    if (discountType === "flat") {
      if (!isValidRupeeInput(valueInput) || rupeesToPaise(valueInput) <= 0) {
        setError("Enter a valid discount amount in rupees, e.g. 50 or 75.50.");
        return;
      }
      value = rupeesToPaise(valueInput);
    } else {
      if (!/^\d+$/.test(valueInput.trim())) {
        setError("Percent discount must be a whole number between 1 and 100.");
        return;
      }
      value = Number(valueInput.trim());
      if (value < 1 || value > 100) {
        setError("Percent discount must be between 1 and 100.");
        return;
      }
    }

    if (!isValidRupeeInput(minOrder)) {
      setError("Enter a valid minimum order amount in rupees (0 for no minimum).");
      return;
    }

    let maxDiscountPaise: number | null = null;
    if (discountType === "percent" && maxDiscount.trim() !== "") {
      if (!isValidRupeeInput(maxDiscount) || rupeesToPaise(maxDiscount) <= 0) {
        setError("Max discount must be a valid rupee amount, or leave it empty for no cap.");
        return;
      }
      maxDiscountPaise = rupeesToPaise(maxDiscount);
    }

    if ((startTime && !endTime) || (!startTime && endTime)) {
      setError("Set both start and end time, or leave both empty for all day.");
      return;
    }
    if (startTime && endTime) {
      if (!TIME_RE.test(startTime) || !TIME_RE.test(endTime)) {
        setError("Start and end time must be in HH:MM format.");
        return;
      }
    }

    const payload: OfferPayload = {
      name: cleanName,
      code: code.trim() ? code.trim() : null,
      discount_type: discountType,
      value,
      min_order_paise: rupeesToPaise(minOrder),
      max_discount_paise: maxDiscountPaise,
      active,
      active_days: [...activeDays].sort((a, b) => a - b),
      start_time: startTime ? startTime.slice(0, 5) : null,
      end_time: endTime ? endTime.slice(0, 5) : null,
    };

    setSaving(true);
    try {
      const saved = offer
        ? await api<Offer>(`/api/admin/offers/${offer.id}`, { method: "PATCH", body: payload })
        : await api<Offer>("/api/admin/offers", { method: "POST", body: payload });
      onSaved(saved, !offer);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={() => {
        if (!saving) onClose();
      }}
      title={offer ? `Edit offer · ${offer.name}` : "Create offer"}
      size="md"
      footer={
        <div className="space-y-2">
          {error ? <Notice kind="error">{error}</Notice> : null}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button variant="secondary" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={() => void submit()} loading={saving}>
              {offer ? "Save changes" : "Create offer"}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div>
          <label htmlFor="offer-name" className={labelCls}>
            Offer name
          </label>
          <input
            id="offer-name"
            type="text"
            className={inputCls}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. Lunch Special 10%"
            disabled={saving}
          />
        </div>

        <div>
          <label htmlFor="offer-code" className={labelCls}>
            Promo code (optional)
          </label>
          <input
            id="offer-code"
            type="text"
            className={inputCls}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="Leave empty to auto-apply"
            disabled={saving}
          />
          <p className="mt-1 text-xs text-muted">
            With a code, guests must enter it at checkout. Without a code, the offer is applied automatically when
            eligible. The best qualifying offer is used.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <span className={labelCls}>Discount type</span>
            <div className="grid grid-cols-2 gap-1 rounded-field border border-line bg-surface p-1" role="group" aria-label="Discount type">
              {(["flat", "percent"] as DiscountType[]).map((type) => (
                <button
                  key={type}
                  type="button"
                  aria-pressed={discountType === type}
                  onClick={() => changeType(type)}
                  disabled={saving}
                  className={cx(
                    "h-9 rounded-field text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                    discountType === type ? "bg-ink text-canvas" : "text-muted hover:bg-canvas hover:text-ink",
                  )}
                >
                  {type === "flat" ? "Flat ₹" : "Percent %"}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label htmlFor="offer-value" className={labelCls}>
              {discountType === "flat" ? "Discount amount (₹)" : "Discount percent (%)"}
            </label>
            <input
              id="offer-value"
              type="text"
              inputMode={discountType === "flat" ? "decimal" : "numeric"}
              className={inputCls}
              value={valueInput}
              onChange={(event) => setValueInput(event.target.value)}
              placeholder={discountType === "flat" ? "e.g. 100" : "1 to 100"}
              disabled={saving}
            />
          </div>
          <div>
            <label htmlFor="offer-min" className={labelCls}>
              Minimum order (₹)
            </label>
            <input
              id="offer-min"
              type="text"
              inputMode="decimal"
              className={inputCls}
              value={minOrder}
              onChange={(event) => setMinOrder(event.target.value)}
              placeholder="0"
              disabled={saving}
            />
          </div>
          {discountType === "percent" ? (
            <div>
              <label htmlFor="offer-max" className={labelCls}>
                Max discount (₹, optional)
              </label>
              <input
                id="offer-max"
                type="text"
                inputMode="decimal"
                className={inputCls}
                value={maxDiscount}
                onChange={(event) => setMaxDiscount(event.target.value)}
                placeholder="No cap"
                disabled={saving}
              />
            </div>
          ) : null}
        </div>

        <fieldset>
          <legend className={labelCls}>Active days</legend>
          <div className="flex flex-wrap gap-2">
            {WEEKDAY_LABELS.map((label, index) => {
              const checked = activeDays.includes(index);
              return (
                <label
                  key={label}
                  className={cx(
                    "flex min-h-11 cursor-pointer items-center gap-2 rounded-field border px-3 text-sm font-medium select-none sm:min-h-10",
                    checked ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-ink hover:bg-canvas",
                    saving && "cursor-not-allowed opacity-50",
                  )}
                >
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-accent"
                    checked={checked}
                    onChange={(event) => toggleDay(index, event.target.checked)}
                    disabled={saving}
                  />
                  {label}
                </label>
              );
            })}
          </div>
          <p className="mt-1 text-xs text-muted">Leave all unchecked to run the offer every day.</p>
        </fieldset>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="offer-start" className={labelCls}>
              Start time (optional)
            </label>
            <input
              id="offer-start"
              type="time"
              className={inputCls}
              value={startTime}
              onChange={(event) => setStartTime(event.target.value)}
              disabled={saving}
            />
          </div>
          <div>
            <label htmlFor="offer-end" className={labelCls}>
              End time (optional)
            </label>
            <input
              id="offer-end"
              type="time"
              className={inputCls}
              value={endTime}
              onChange={(event) => setEndTime(event.target.value)}
              disabled={saving}
            />
          </div>
        </div>
        <p className="text-xs text-muted">Leave both times empty for all-day offers. Set both to restrict to a window.</p>

        <label
          className={cx(
            "flex min-h-11 items-center gap-2 text-sm font-medium text-ink sm:min-h-10",
            saving && "cursor-not-allowed opacity-50",
          )}
        >
          <input
            type="checkbox"
            className="h-4 w-4 accent-accent"
            checked={active}
            onChange={(event) => setActive(event.target.checked)}
            disabled={saving}
          />
          Offer is active
        </label>
      </div>
    </Modal>
  );
}
