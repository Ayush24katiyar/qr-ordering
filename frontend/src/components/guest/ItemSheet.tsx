"use client";
// Hinglish: guest ka item picker bottom sheet — options (radio/checkbox), notes, quantity aur line price.
// Required/min/max option rules yahin enforce hote hain (backend phir bhi apna check karta hai).
// Kya nahi karna: unavailable option select hone dena, ya required group adhoora chhod ke Add allow karna.

import { useMemo, useState } from "react";
import { VegMark, cx } from "@/components/ui";
import { formatPaiseShort } from "@/lib/money";
import type { GuestCartLine, GuestItem, Id, OptionChoice, OptionGroup } from "@/lib/types";
import ItemImage from "./ItemImage";
import QtyStepper from "./QtyStepper";
import Sheet from "./Sheet";

interface GroupRule {
  min: number;
  max: number;
  count: number;
  error: string | null;
}

function collectOptionIds(groups: OptionGroup[], selected: Record<string, Id[]>): Id[] {
  const ids: Id[] = [];
  for (const group of groups) {
    const chosen = selected[String(group.id)] ?? [];
    for (const option of group.options) {
      if (chosen.some((id) => String(id) === String(option.id))) ids.push(option.id);
    }
  }
  return ids;
}

export default function ItemSheet({
  item,
  onClose,
  onAdd,
}: {
  item: GuestItem;
  onClose: () => void;
  onAdd: (line: GuestCartLine) => void;
}) {
  const [selected, setSelected] = useState<Record<string, Id[]>>({});
  const [qty, setQty] = useState(1);
  const [notes, setNotes] = useState("");

  const rules: GroupRule[] = useMemo(
    () =>
      item.option_groups.map((group) => {
        const count = (selected[String(group.id)] ?? []).length;
        const min = group.required ? Math.max(1, group.min_select) : Math.max(0, group.min_select);
        const max = Math.max(1, group.max_select);
        const error =
          count < min
            ? `Choose at least ${min} from "${group.name}"`
            : count > max
              ? `Choose at most ${max} from "${group.name}"`
              : null;
        return { min, max, count, error };
      }),
    [item.option_groups, selected],
  );

  const unitPrice = useMemo(() => {
    let total = item.price_paise;
    for (const group of item.option_groups) {
      const chosen = selected[String(group.id)] ?? [];
      for (const option of group.options) {
        if (chosen.some((id) => String(id) === String(option.id))) total += option.price_delta_paise;
      }
    }
    return total;
  }, [item, selected]);

  const canAdd = item.is_available && rules.every((rule) => rule.error === null);
  const lineTotal = unitPrice * qty;

  const toggle = (group: OptionGroup, option: OptionChoice, rule: GroupRule) => {
    if (!option.is_available) return;
    const key = String(group.id);
    setSelected((prev) => {
      const current = prev[key] ?? [];
      const has = current.some((id) => String(id) === String(option.id));
      if (rule.max === 1) {
        if (has) {
          // Required single-choice ko deselect nahi kar sakte; optional me tap karke hata sakte hain.
          return rule.min >= 1 ? prev : { ...prev, [key]: [] };
        }
        return { ...prev, [key]: [option.id] };
      }
      if (has) return { ...prev, [key]: current.filter((id) => String(id) !== String(option.id)) };
      if (rule.count >= rule.max) return prev;
      return { ...prev, [key]: [...current, option.id] };
    });
  };

  const add = () => {
    if (!canAdd) return;
    onAdd({
      menu_item_id: item.id,
      quantity: qty,
      option_ids: collectOptionIds(item.option_groups, selected),
      notes: notes.trim(),
    });
  };

  return (
    <Sheet open onClose={onClose} title={item.name}>
      <div className="flex items-start justify-between gap-3 px-4 pb-3 pt-1 sm:px-5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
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
          <h2 className="mt-1.5 font-display text-[24px] font-semibold leading-[1.15] tracking-[-0.01em] text-ink">
            {item.name}
          </h2>
          <p className="mt-1 font-mono text-[14px] font-medium tabular-nums text-ink">
            {formatPaiseShort(item.price_paise)}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close item details"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-canvas hover:text-ink"
        >
          <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M5 5l10 10M15 5L5 15" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
        {item.image_url ? (
          <ItemImage src={item.image_url} name={item.name} className="h-48 w-full rounded-[18px]" textClass="text-4xl" />
        ) : null}

        {item.description ? <p className="text-[13.5px] leading-relaxed text-muted">{item.description}</p> : null}

        {item.is_combo && item.components.length > 0 ? (
          <div className="rounded-card border border-line bg-canvas p-3.5">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">Combo includes</p>
            <ul className="mt-1.5 space-y-0.5 text-sm text-ink">
              {item.components.map((component) => (
                <li key={component.name}>
                  {component.quantity} × {component.name}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {item.option_groups.map((group, groupIndex) => {
          const rule = rules[groupIndex];
          const chosen = selected[String(group.id)] ?? [];
          const ruleText =
            rule.min === rule.max
              ? `Choose ${rule.min}`
              : rule.min > 0
                ? `Choose ${rule.min}–${rule.max}`
                : rule.max === 1
                  ? "Optional, choose 1"
                  : `Optional, choose up to ${rule.max}`;

          return (
            <div
              key={String(group.id)}
              role="group"
              aria-label={group.name}
              className="overflow-hidden rounded-card border border-line bg-surface"
            >
              <div className="flex items-start justify-between gap-2 px-3.5 pb-2.5 pt-3.5">
                <div>
                  <p className="text-sm font-semibold text-ink">{group.name}</p>
                  <p className="mt-0.5 text-xs text-muted">{ruleText}</p>
                </div>
                <span
                  className={cx(
                    "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide",
                    group.required ? "bg-tint text-accent" : "bg-canvas text-muted",
                  )}
                >
                  {group.required ? "Required" : "Optional"}
                </span>
              </div>

              <div className="divide-y divide-line border-t border-line">
                {group.options.map((option) => {
                  const isSelected = chosen.some((id) => String(id) === String(option.id));
                  const disabled = !option.is_available || (!isSelected && rule.max > 1 && rule.count >= rule.max);
                  return (
                    <button
                      key={String(option.id)}
                      type="button"
                      role={rule.max === 1 ? "radio" : "checkbox"}
                      aria-checked={isSelected}
                      aria-disabled={disabled}
                      onClick={() => {
                        if (!disabled) toggle(group, option, rule);
                      }}
                      className={cx(
                        "flex min-h-12 w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors",
                        disabled ? "cursor-not-allowed opacity-55" : "hover:bg-canvas",
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cx(
                          "flex h-5 w-5 shrink-0 items-center justify-center border-2 bg-surface",
                          rule.max === 1 ? "rounded-full" : "rounded-[5px]",
                          isSelected ? "border-accent" : "border-line",
                        )}
                      >
                        {isSelected ? (
                          <span
                            className={cx(
                              "bg-accent",
                              rule.max === 1 ? "h-2.5 w-2.5 rounded-full" : "h-3 w-3 rounded-[2px]",
                            )}
                          />
                        ) : null}
                      </span>
                      <span
                        className={cx(
                          "min-w-0 flex-1 text-sm",
                          isSelected ? "font-medium text-ink" : "text-ink/85",
                          !option.is_available ? "line-through text-muted" : "",
                        )}
                      >
                        {option.name}
                      </span>
                      {!option.is_available ? (
                        <span className="shrink-0 text-[10px] font-medium uppercase tracking-wide text-danger">
                          Sold out
                        </span>
                      ) : option.price_delta_paise > 0 ? (
                        <span className="shrink-0 font-mono text-[13px] font-medium tabular-nums text-muted">
                          + {formatPaiseShort(option.price_delta_paise)}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              {rule.error ? (
                <p className="border-t border-line bg-danger-soft px-3.5 py-2 text-xs font-medium text-danger">
                  {rule.error}
                </p>
              ) : null}
            </div>
          );
        })}

        <div>
          <label htmlFor="item-notes" className="mb-1.5 block text-[13px] font-medium text-ink/80">
            Notes for the kitchen (optional)
          </label>
          <textarea
            id="item-notes"
            rows={2}
            maxLength={200}
            className="w-full rounded-field border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-muted/60 transition-colors focus:border-accent focus:bg-surface focus:outline-none focus:ring-2 focus:ring-accent/20"
            placeholder="e.g. Less spicy, no onion"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </div>
      </div>

      <div className="border-t border-line bg-surface px-4 pb-[calc(env(safe-area-inset-bottom)+12px)] pt-3 sm:px-5">
        <div className="flex items-center gap-3">
          <QtyStepper value={qty} onChange={setQty} max={50} label={`Quantity for ${item.name}`} />
          <button
            type="button"
            onClick={add}
            disabled={!canAdd}
            className="flex h-[52px] min-w-0 flex-1 items-center justify-center rounded-card bg-accent px-4 text-[15px] font-medium text-white transition-[background-color,transform] hover:bg-accent/90 active:scale-[0.99] disabled:bg-line disabled:text-muted"
          >
            {canAdd ? `Add item · ${formatPaiseShort(lineTotal)}` : "Select required options"}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
