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
      <div className="flex items-start justify-between gap-3 border-b border-stone-200 px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <VegMark isVeg={item.is_veg} size="sm" />
            {item.is_combo ? (
              <span className="rounded bg-violet-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-violet-700">
                Combo
              </span>
            ) : null}
            {!item.is_available ? (
              <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-red-700">
                Sold out
              </span>
            ) : null}
          </div>
          <h2 className="mt-1 text-lg font-bold leading-snug text-stone-900">{item.name}</h2>
          <p className="mt-0.5 text-base font-bold text-stone-900">{formatPaiseShort(item.price_paise)}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close item details"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-stone-500 hover:bg-stone-100"
        >
          <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M5 5l10 10M15 5L5 15" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {item.image_url ? (
          <ItemImage src={item.image_url} name={item.name} className="h-44 w-full rounded-2xl" textClass="text-4xl" />
        ) : null}

        {item.description ? <p className="text-sm leading-relaxed text-stone-600">{item.description}</p> : null}

        {item.is_combo && item.components.length > 0 ? (
          <div className="rounded-xl bg-stone-50 p-3">
            <p className="text-xs font-bold uppercase tracking-wide text-stone-500">Combo includes</p>
            <ul className="mt-1.5 space-y-0.5 text-sm text-stone-800">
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
              className="overflow-hidden rounded-xl border border-stone-200"
            >
              <div className="flex items-start justify-between gap-2 px-3 pb-2 pt-3">
                <div>
                  <p className="text-sm font-bold text-stone-900">{group.name}</p>
                  <p className="text-xs text-stone-500">{ruleText}</p>
                </div>
                <span
                  className={cx(
                    "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide",
                    group.required ? "bg-orange-100 text-orange-800" : "bg-stone-100 text-stone-600",
                  )}
                >
                  {group.required ? "Required" : "Optional"}
                </span>
              </div>

              <div className="divide-y divide-stone-100 border-t border-stone-100">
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
                        "flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left",
                        disabled ? "cursor-not-allowed opacity-55" : "hover:bg-stone-50",
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cx(
                          "flex h-5 w-5 shrink-0 items-center justify-center border-2 bg-white",
                          rule.max === 1 ? "rounded-full" : "rounded",
                          isSelected ? "border-orange-600" : "border-stone-300",
                        )}
                      >
                        {isSelected ? (
                          <span
                            className={cx(
                              "bg-orange-600",
                              rule.max === 1 ? "h-2.5 w-2.5 rounded-full" : "h-3 w-3 rounded-[2px]",
                            )}
                          />
                        ) : null}
                      </span>
                      <span
                        className={cx(
                          "min-w-0 flex-1 text-sm",
                          isSelected ? "font-semibold text-stone-900" : "text-stone-700",
                          !option.is_available ? "line-through" : "",
                        )}
                      >
                        {option.name}
                      </span>
                      {!option.is_available ? (
                        <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide text-red-600">
                          Sold out
                        </span>
                      ) : option.price_delta_paise > 0 ? (
                        <span className="shrink-0 text-sm font-semibold tabular-nums text-stone-700">
                          + {formatPaiseShort(option.price_delta_paise)}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              {rule.error ? (
                <p className="border-t border-orange-100 bg-orange-50 px-3 py-2 text-xs font-medium text-orange-800">
                  {rule.error}
                </p>
              ) : null}
            </div>
          );
        })}

        <div>
          <label htmlFor="item-notes" className="mb-1 block text-sm font-bold text-stone-900">
            Notes for the kitchen (optional)
          </label>
          <textarea
            id="item-notes"
            rows={2}
            maxLength={200}
            className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 placeholder:text-stone-400 focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/30"
            placeholder="e.g. Less spicy, no onion"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </div>
      </div>

      <div className="border-t border-stone-200 bg-white px-4 pb-[calc(env(safe-area-inset-bottom)+12px)] pt-3">
        <div className="flex items-center gap-3">
          <QtyStepper value={qty} onChange={setQty} max={50} label={`Quantity for ${item.name}`} />
          <button
            type="button"
            onClick={add}
            disabled={!canAdd}
            className="flex h-12 flex-1 items-center justify-center rounded-xl bg-orange-600 px-4 text-sm font-bold text-white transition-colors hover:bg-orange-700 disabled:bg-orange-300"
          >
            {canAdd ? `Add item · ${formatPaiseShort(lineTotal)}` : "Select required options"}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
