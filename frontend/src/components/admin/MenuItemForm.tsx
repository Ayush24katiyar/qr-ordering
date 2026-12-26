"use client";
// Hinglish: menu item ka create/edit modal. Price aur option delta form me ₹ me type hote hain,
// API payload me integer paise jaate hain. Edit me option_groups/components hamesha replace hote hain
// (server ka rule), isliye PATCH me dono bhejna zaroori hai. Kya nahi karna: string category id ya
// float paise payload me bhejna; is_combo false ho to components bhejne ki zarurat nahi (empty array).

import { useState } from "react";
import { Button, Modal, Notice, inputCls, labelCls } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { formatBp, isValidRupeeInput, paiseToRupeeInput, rupeesToPaise } from "@/lib/money";
import type {
  AdminCategory,
  AdminItem,
  ComponentPayload,
  Id,
  MenuItemPayload,
  OptionGroupPayload,
} from "@/lib/types";

interface OptionRow {
  key: string;
  name: string;
  priceRupees: string;
  is_available: boolean;
}

interface GroupRow {
  key: string;
  name: string;
  required: boolean;
  minSelect: string;
  maxSelect: string;
  options: OptionRow[];
}

interface ComponentRow {
  key: string;
  name: string;
  quantity: string;
}

function newKey(): string {
  return Math.random().toString(36).slice(2, 10);
}

// HTML select ki value hamesha string hoti hai; numeric id ko number bana ke bhejo, UUID ko string hi rehne do.
function idFromInput(raw: string): Id {
  const trimmed = raw.trim();
  if (/^-?\d+$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

function emptyOption(): OptionRow {
  return { key: newKey(), name: "", priceRupees: "0", is_available: true };
}

const TAX_OPTIONS: { value: string; label: string }[] = [
  { value: "default", label: "Use restaurant default" },
  { value: "500", label: "5% GST (500 bp)" },
  { value: "1800", label: "18% GST (1800 bp)" },
];

export default function MenuItemForm({
  item,
  categories,
  defaultCategoryId,
  onClose,
  onSaved,
}: {
  item: AdminItem | null;
  categories: AdminCategory[];
  defaultCategoryId: Id | null;
  onClose: () => void;
  onSaved: (saved: AdminItem, created: boolean) => void;
}) {
  const initialCategory = item
    ? String(item.category_id)
    : defaultCategoryId !== null
      ? String(defaultCategoryId)
      : categories[0]
        ? String(categories[0].id)
        : "";

  const [categoryId, setCategoryId] = useState(initialCategory);
  const [name, setName] = useState(item?.name ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [price, setPrice] = useState(item ? paiseToRupeeInput(item.price_paise) : "");
  const [taxMode, setTaxMode] = useState(item?.tax_rate_bp != null ? String(item.tax_rate_bp) : "default");
  const [isVeg, setIsVeg] = useState(item?.is_veg ?? true);
  const [isCombo, setIsCombo] = useState(item?.is_combo ?? false);
  const [isAvailable, setIsAvailable] = useState(item?.is_available ?? true);
  const [isArchived, setIsArchived] = useState(item?.is_archived ?? false);
  const [imageUrl, setImageUrl] = useState(item?.image_url ?? "");
  const [sortOrder, setSortOrder] = useState(item ? String(item.sort_order) : "0");
  const [groups, setGroups] = useState<GroupRow[]>(() =>
    (item?.option_groups ?? []).map((group) => ({
      key: newKey(),
      name: group.name,
      required: group.required,
      minSelect: String(group.min_select),
      maxSelect: String(group.max_select),
      options: group.options.map((option) => ({
        key: newKey(),
        name: option.name,
        priceRupees: paiseToRupeeInput(option.price_delta_paise),
        is_available: option.is_available,
      })),
    })),
  );
  const [components, setComponents] = useState<ComponentRow[]>(() =>
    (item?.components ?? []).map((component) => ({
      key: newKey(),
      name: component.name,
      quantity: String(component.quantity),
    })),
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const taxOptions = [...TAX_OPTIONS];
  if (item?.tax_rate_bp != null && item.tax_rate_bp !== 500 && item.tax_rate_bp !== 1800) {
    taxOptions.push({ value: String(item.tax_rate_bp), label: `Custom: ${formatBp(item.tax_rate_bp)}` });
  }

  // ----- option group handlers -----

  const addGroup = () => {
    setGroups((prev) => [
      ...prev,
      {
        key: newKey(),
        name: "",
        required: false,
        minSelect: "0",
        maxSelect: "1",
        options: [emptyOption()],
      },
    ]);
  };

  const updateGroup = (key: string, patch: Partial<GroupRow>) => {
    setGroups((prev) => prev.map((group) => (group.key === key ? { ...group, ...patch } : group)));
  };

  const removeGroup = (key: string) => {
    setGroups((prev) => prev.filter((group) => group.key !== key));
  };

  const addOption = (groupKey: string) => {
    setGroups((prev) =>
      prev.map((group) =>
        group.key === groupKey ? { ...group, options: [...group.options, emptyOption()] } : group,
      ),
    );
  };

  const updateOption = (groupKey: string, optionKey: string, patch: Partial<OptionRow>) => {
    setGroups((prev) =>
      prev.map((group) =>
        group.key === groupKey
          ? {
              ...group,
              options: group.options.map((option) =>
                option.key === optionKey ? { ...option, ...patch } : option,
              ),
            }
          : group,
      ),
    );
  };

  const removeOption = (groupKey: string, optionKey: string) => {
    setGroups((prev) =>
      prev.map((group) =>
        group.key === groupKey
          ? { ...group, options: group.options.filter((option) => option.key !== optionKey) }
          : group,
      ),
    );
  };

  // ----- combo component handlers -----

  const addComponent = () => {
    setComponents((prev) => [...prev, { key: newKey(), name: "", quantity: "1" }]);
  };

  const updateComponent = (key: string, patch: Partial<ComponentRow>) => {
    setComponents((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  };

  const removeComponent = (key: string) => {
    setComponents((prev) => prev.filter((row) => row.key !== key));
  };

  // ----- submit -----

  const submit = async () => {
    if (saving) return;
    setError(null);

    const categoryValue = idFromInput(categoryId);
    if (!categoryId || categoryValue === "") {
      setError("Select a category.");
      return;
    }
    const cleanName = name.trim();
    if (!cleanName) {
      setError("Item name is required.");
      return;
    }
    if (!isValidRupeeInput(price)) {
      setError("Enter a valid price in rupees, e.g. 249 or 249.50.");
      return;
    }
    const sortNumber = sortOrder.trim() === "" ? 0 : Number(sortOrder);
    if (!Number.isInteger(sortNumber)) {
      setError("Sort order must be a whole number.");
      return;
    }

    const groupPayloads: OptionGroupPayload[] = [];
    for (const [groupIndex, group] of groups.entries()) {
      const groupName = group.name.trim();
      const label = groupName || `Option group ${groupIndex + 1}`;
      if (!groupName) {
        setError(`Option group ${groupIndex + 1}: name is required.`);
        return;
      }
      if (group.options.length === 0) {
        setError(`Option group "${label}": add at least one option.`);
        return;
      }
      const minSelect = Number(group.minSelect === "" ? "0" : group.minSelect);
      const rawMax = Number(group.maxSelect === "" ? "1" : group.maxSelect);
      if (!Number.isInteger(minSelect) || minSelect < 0) {
        setError(`Option group "${label}": min select must be a whole number of 0 or more.`);
        return;
      }
      if (!Number.isInteger(rawMax) || rawMax < 1) {
        setError(`Option group "${label}": max select must be a whole number of at least 1.`);
        return;
      }
      const maxSelect = Math.min(rawMax, group.options.length);
      if (minSelect > maxSelect) {
        setError(
          `Option group "${label}": min select (${minSelect}) cannot be more than max select (${maxSelect}) or the number of options.`,
        );
        return;
      }
      if (group.required && minSelect < 1) {
        setError(`Option group "${label}": required groups need min select of at least 1 (or uncheck Required).`);
        return;
      }
      const optionPayloads: OptionGroupPayload["options"] = [];
      for (const [optionIndex, option] of group.options.entries()) {
        const optionName = option.name.trim();
        if (!optionName) {
          setError(`Option group "${label}": option ${optionIndex + 1} needs a name.`);
          return;
        }
        if (!isValidRupeeInput(option.priceRupees)) {
          setError(`Option "${optionName}": enter a valid extra price in rupees (0 if free).`);
          return;
        }
        optionPayloads.push({
          name: optionName,
          price_delta_paise: rupeesToPaise(option.priceRupees),
          is_available: option.is_available,
        });
      }
      groupPayloads.push({
        name: groupName,
        required: group.required,
        min_select: minSelect,
        max_select: maxSelect,
        options: optionPayloads,
      });
    }

    const componentPayloads: ComponentPayload[] = [];
    if (isCombo) {
      for (const [index, component] of components.entries()) {
        const componentName = component.name.trim();
        if (!componentName) {
          setError(`Combo component ${index + 1}: name is required.`);
          return;
        }
        const qty = Number(component.quantity);
        if (!Number.isInteger(qty) || qty < 1) {
          setError(`Combo component "${componentName}": quantity must be a whole number of 1 or more.`);
          return;
        }
        componentPayloads.push({ name: componentName, quantity: qty });
      }
    }

    const payload: MenuItemPayload = {
      category_id: categoryValue,
      name: cleanName,
      description: description.trim(),
      price_paise: rupeesToPaise(price),
      tax_rate_bp: taxMode === "default" ? null : Number(taxMode),
      is_veg: isVeg,
      is_combo: isCombo,
      is_available: isAvailable,
      is_archived: isArchived,
      image_url: imageUrl.trim() ? imageUrl.trim() : null,
      sort_order: sortNumber,
      option_groups: groupPayloads,
      components: componentPayloads,
    };

    setSaving(true);
    try {
      const saved = item
        ? await api<AdminItem>(`/api/admin/menu/items/${item.id}`, { method: "PATCH", body: payload })
        : await api<AdminItem>("/api/admin/menu/items", { method: "POST", body: payload });
      onSaved(saved, !item);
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
      title={item ? `Edit item · ${item.name}` : "Add menu item"}
      size="lg"
      footer={
        <div className="space-y-2">
          {error ? <Notice kind="error">{error}</Notice> : null}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button variant="secondary" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={() => void submit()} loading={saving} disabled={categories.length === 0}>
              {item ? "Save changes" : "Create item"}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        {categories.length === 0 ? (
          <Notice kind="warning">Create a category first, then add items to it.</Notice>
        ) : null}

        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="mi-category" className={labelCls}>
              Category
            </label>
            <select
              id="mi-category"
              className={inputCls}
              value={categoryId}
              onChange={(event) => setCategoryId(event.target.value)}
              disabled={saving}
            >
              {categories.map((category) => (
                <option key={String(category.id)} value={String(category.id)}>
                  {category.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="mi-name" className={labelCls}>
              Item name
            </label>
            <input
              id="mi-name"
              type="text"
              className={inputCls}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Paneer Tikka"
              disabled={saving}
            />
          </div>
          <div>
            <label htmlFor="mi-price" className={labelCls}>
              Price (₹)
            </label>
            <input
              id="mi-price"
              type="text"
              inputMode="decimal"
              className={inputCls}
              value={price}
              onChange={(event) => setPrice(event.target.value)}
              placeholder="e.g. 249"
              disabled={saving}
            />
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <label className="flex min-h-11 items-center gap-2 text-sm font-medium text-ink">
              <input
                type="checkbox"
                className="h-4 w-4 accent-accent"
                checked={isVeg}
                onChange={(event) => setIsVeg(event.target.checked)}
                disabled={saving}
              />
              Vegetarian
            </label>
            <label className="flex min-h-11 items-center gap-2 text-sm font-medium text-ink">
              <input
                type="checkbox"
                className="h-4 w-4 accent-accent"
                checked={isAvailable}
                onChange={(event) => setIsAvailable(event.target.checked)}
                disabled={saving}
              />
              Available
            </label>
          </div>
        </section>

        <details className="group" open={Boolean(item)}>
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-field border border-line bg-canvas px-3.5 text-[13px] font-medium text-ink [&::-webkit-details-marker]:hidden">
            <span>More options · description, tax, image, combos &amp; options</span>
            <svg
              viewBox="0 0 24 24"
              className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden="true"
            >
              <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </summary>

          <div className="mt-3 space-y-5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="mi-description" className={labelCls}>
                  Description
                </label>
                <textarea
                  id="mi-description"
                  rows={2}
                  className={inputCls}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Short description shown on the guest menu"
                  disabled={saving}
                />
              </div>
              <div>
                <label htmlFor="mi-tax" className={labelCls}>
                  GST rate
                </label>
                <select
                  id="mi-tax"
                  className={inputCls}
                  value={taxMode}
                  onChange={(event) => setTaxMode(event.target.value)}
                  disabled={saving}
                >
                  {taxOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                {item ? (
                  <p className="mt-1 text-xs text-muted">Effective rate: {formatBp(item.effective_tax_rate_bp)}</p>
                ) : null}
              </div>
              <div>
                <label htmlFor="mi-image" className={labelCls}>
                  Image URL (optional)
                </label>
                <input
                  id="mi-image"
                  type="text"
                  inputMode="url"
                  className={inputCls}
                  value={imageUrl}
                  onChange={(event) => setImageUrl(event.target.value)}
                  placeholder="https://..."
                  disabled={saving}
                />
              </div>
              <div>
                <label htmlFor="mi-sort" className={labelCls}>
                  Sort order
                </label>
                <input
                  id="mi-sort"
                  type="number"
                  step={1}
                  className={inputCls}
                  value={sortOrder}
                  onChange={(event) => setSortOrder(event.target.value)}
                  disabled={saving}
                />
              </div>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                <label className="flex min-h-11 items-center gap-2 text-sm font-medium text-ink">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-accent"
                    checked={isCombo}
                    onChange={(event) => setIsCombo(event.target.checked)}
                    disabled={saving}
                  />
                  Combo item
                </label>
                <label className="flex min-h-11 items-center gap-2 text-sm font-medium text-ink">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-accent"
                    checked={isArchived}
                    onChange={(event) => setIsArchived(event.target.checked)}
                    disabled={saving}
                  />
                  Archived
                </label>
              </div>
            </div>

            {isCombo ? (
              <section aria-label="Combo components">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="font-display text-[18px] font-semibold text-ink">Combo components</h3>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="min-h-11 sm:min-h-9"
                    onClick={addComponent}
                    disabled={saving}
                  >
                    Add component
                  </Button>
                </div>
                {components.length === 0 ? (
                  <p className="text-sm text-muted">
                    Add what the combo includes, e.g. 1 × Fries, 1 × Cold Drink.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {components.map((component, index) => (
                      <div key={component.key} className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          aria-label={`Component ${index + 1} name`}
                          className={`${inputCls} min-w-[180px] flex-1`}
                          value={component.name}
                          onChange={(event) => updateComponent(component.key, { name: event.target.value })}
                          placeholder="Component name, e.g. French Fries"
                          disabled={saving}
                        />
                        <input
                          type="number"
                          min={1}
                          step={1}
                          aria-label={`Component ${index + 1} quantity`}
                          className={`${inputCls} w-24`}
                          value={component.quantity}
                          onChange={(event) => updateComponent(component.key, { quantity: event.target.value })}
                          disabled={saving}
                        />
                        <button
                          type="button"
                          onClick={() => removeComponent(component.key)}
                          aria-label={`Remove component ${index + 1}`}
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-field text-lg text-danger transition-colors hover:bg-danger-soft disabled:opacity-50"
                          disabled={saving}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            ) : null}

            <section aria-label="Option groups">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="font-display text-[18px] font-semibold text-ink">Option groups</h3>
                <Button
                  variant="secondary"
                  size="sm"
                  className="min-h-11 sm:min-h-9"
                  onClick={addGroup}
                  disabled={saving}
                >
                  Add option group
                </Button>
              </div>
              {groups.length === 0 ? (
                <p className="text-sm text-muted">
                  No option groups. Add one for choices like portion size, add-ons or spice level.
                </p>
              ) : (
                <div className="space-y-3">
                  {groups.map((group, groupIndex) => {
                    const groupTitle = group.name.trim() || `Option group ${groupIndex + 1}`;
                    return (
                      <div key={group.key} className="rounded-card border border-line bg-canvas p-3">
                        <div className="flex flex-wrap items-end gap-2">
                          <div className="min-w-[180px] flex-1">
                            <label htmlFor={`grp-name-${group.key}`} className={labelCls}>
                              Group name
                            </label>
                            <input
                              id={`grp-name-${group.key}`}
                              type="text"
                              className={inputCls}
                              value={group.name}
                              onChange={(event) => updateGroup(group.key, { name: event.target.value })}
                              placeholder="e.g. Choose a drink"
                              disabled={saving}
                            />
                          </div>
                          <div className="w-20">
                            <label htmlFor={`grp-min-${group.key}`} className={labelCls}>
                              Min
                            </label>
                            <input
                              id={`grp-min-${group.key}`}
                              type="number"
                              min={0}
                              step={1}
                              className={inputCls}
                              value={group.minSelect}
                              onChange={(event) => updateGroup(group.key, { minSelect: event.target.value })}
                              disabled={saving}
                            />
                          </div>
                          <div className="w-20">
                            <label htmlFor={`grp-max-${group.key}`} className={labelCls}>
                              Max
                            </label>
                            <input
                              id={`grp-max-${group.key}`}
                              type="number"
                              min={1}
                              step={1}
                              className={inputCls}
                              value={group.maxSelect}
                              onChange={(event) => updateGroup(group.key, { maxSelect: event.target.value })}
                              disabled={saving}
                            />
                          </div>
                          <label className="flex min-h-11 items-center gap-2 text-sm font-medium text-ink">
                            <input
                              type="checkbox"
                              className="h-4 w-4 accent-accent"
                              checked={group.required}
                              onChange={(event) => {
                                const required = event.target.checked;
                                // Required group ka min 0 nahi ho sakta — auto 1 kar do.
                                updateGroup(
                                  group.key,
                                  required
                                    ? { required, minSelect: Number(group.minSelect || "0") < 1 ? "1" : group.minSelect }
                                    : { required },
                                );
                              }}
                              disabled={saving}
                            />
                            Required
                          </label>
                          <button
                            type="button"
                            onClick={() => removeGroup(group.key)}
                            disabled={saving}
                            className="inline-flex min-h-11 items-center rounded-field px-3 text-[13px] font-medium text-danger transition-colors hover:bg-danger-soft disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9"
                          >
                            Remove group
                          </button>
                        </div>

                        <div className="mt-3 space-y-2">
                          {group.options.map((option, optionIndex) => (
                            <div key={option.key} className="flex flex-wrap items-center gap-2">
                              <input
                                type="text"
                                aria-label={`${groupTitle}: option ${optionIndex + 1} name`}
                                className={`${inputCls} min-w-[150px] flex-1`}
                                value={option.name}
                                onChange={(event) => updateOption(group.key, option.key, { name: event.target.value })}
                                placeholder="Option name"
                                disabled={saving}
                              />
                              <div className="w-28">
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  aria-label={`${groupTitle}: option ${optionIndex + 1} extra price in rupees`}
                                  className={inputCls}
                                  value={option.priceRupees}
                                  onChange={(event) =>
                                    updateOption(group.key, option.key, { priceRupees: event.target.value })
                                  }
                                  placeholder="Extra ₹"
                                  disabled={saving}
                                />
                              </div>
                              <label className="flex min-h-11 items-center gap-1.5 text-sm text-ink">
                                <input
                                  type="checkbox"
                                  className="h-4 w-4 accent-accent"
                                  checked={option.is_available}
                                  onChange={(event) =>
                                    updateOption(group.key, option.key, { is_available: event.target.checked })
                                  }
                                  disabled={saving}
                                />
                                Available
                              </label>
                              <button
                                type="button"
                                onClick={() => removeOption(group.key, option.key)}
                                aria-label={`Remove option ${optionIndex + 1} from ${groupTitle}`}
                                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-field text-lg text-danger transition-colors hover:bg-danger-soft disabled:opacity-50"
                                disabled={saving}
                              >
                                ×
                              </button>
                            </div>
                          ))}
                          <Button
                            variant="secondary"
                            size="sm"
                            className="min-h-11 sm:min-h-9"
                            onClick={() => addOption(group.key)}
                            disabled={saving}
                          >
                            Add option
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </details>
      </div>
    </Modal>
  );
}
