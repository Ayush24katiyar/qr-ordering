"use client";
// Hinglish: admin menu manager — categories add/rename/delete, items list with filters, sold-out toggle,
// archive/restore aur add/edit item modal (MenuItemForm). Saari price/paise conversion form ke andar hoti hai.

import { useCallback, useEffect, useState } from "react";
import MenuItemForm from "@/components/admin/MenuItemForm";
import {
  Button,
  EmptyState,
  Notice,
  PageHeader,
  Spinner,
  Switch,
  VegMark,
  cardCls,
  inputCls,
  labelCls,
} from "@/components/ui";
import { api, errorMessage, isAbortError } from "@/lib/api";
import { formatBp, formatPaise } from "@/lib/money";
import type { AdminCategory, AdminItem, AdminMenu, Id } from "@/lib/types";

export default function AdminMenuPage() {
  const [menu, setMenu] = useState<AdminMenu | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [filterCat, setFilterCat] = useState("all");

  // Add category form
  const [catName, setCatName] = useState("");
  const [catSort, setCatSort] = useState("");

  // Inline category rename
  const [editCatId, setEditCatId] = useState<Id | null>(null);
  const [editCatName, setEditCatName] = useState("");
  const [editCatSort, setEditCatSort] = useState("");

  // Item modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<AdminItem | null>(null);
  const [formDefaultCategory, setFormDefaultCategory] = useState<Id | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api<AdminMenu>("/api/admin/menu");
      setMenu(res);
      setError(null);
    } catch (err) {
      if (isAbortError(err)) return;
      if (silent) setActionError(errorMessage(err));
      else setError(errorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Mount fetch next tick pe (set-state-in-effect lint rule ke liye).
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const addCategory = async () => {
    const name = catName.trim();
    if (!name) {
      setActionError("Category name is required.");
      return;
    }
    let sortOrder: number | undefined;
    if (catSort.trim() !== "") {
      sortOrder = Number(catSort);
      if (!Number.isInteger(sortOrder)) {
        setActionError("Sort order must be a whole number.");
        return;
      }
    }
    setBusyKey("cat-add");
    setActionError(null);
    setNotice(null);
    try {
      await api("/api/admin/categories", {
        method: "POST",
        body: sortOrder === undefined ? { name } : { name, sort_order: sortOrder },
      });
      setCatName("");
      setCatSort("");
      setNotice(`Category "${name}" added.`);
      await load(true);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  };

  const startEditCategory = (category: AdminCategory) => {
    setEditCatId(category.id);
    setEditCatName(category.name);
    setEditCatSort(String(category.sort_order));
    setActionError(null);
  };

  const saveCategory = async (category: AdminCategory) => {
    const name = editCatName.trim();
    if (!name) {
      setActionError("Category name is required.");
      return;
    }
    const sortOrder = Number(editCatSort);
    if (!Number.isInteger(sortOrder)) {
      setActionError("Sort order must be a whole number.");
      return;
    }
    setBusyKey(`cat-edit-${category.id}`);
    setActionError(null);
    try {
      await api(`/api/admin/categories/${category.id}`, {
        method: "PATCH",
        body: { name, sort_order: sortOrder },
      });
      setEditCatId(null);
      setNotice(`Category "${name}" updated.`);
      await load(true);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  };

  const deleteCategory = async (category: AdminCategory) => {
    if (!window.confirm(`Delete category "${category.name}"?`)) return;
    setBusyKey(`cat-del-${category.id}`);
    setActionError(null);
    setNotice(null);
    try {
      await api(`/api/admin/categories/${category.id}`, { method: "DELETE" });
      if (filterCat === String(category.id)) setFilterCat("all");
      setNotice(`Category "${category.name}" deleted.`);
      await load(true);
    } catch (err) {
      // 409 aata hai jab category me items hain — message seedha dikhana hai.
      setActionError(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  };

  const patchItem = async (
    item: AdminItem,
    patch: { is_available?: boolean; is_archived?: boolean },
    key: string,
    message: string,
  ) => {
    setBusyKey(key);
    setActionError(null);
    setNotice(null);
    try {
      const updated = await api<AdminItem>(`/api/admin/menu/items/${item.id}`, { method: "PATCH", body: patch });
      setMenu((prev) =>
        prev
          ? {
              categories: prev.categories.map((category) => ({
                ...category,
                items: category.items.map((existing) =>
                  String(existing.id) === String(updated.id) ? updated : existing,
                ),
              })),
            }
          : prev,
      );
      setNotice(message);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  };

  const openAddItem = (categoryId: Id | null) => {
    setEditingItem(null);
    setFormDefaultCategory(categoryId);
    setFormOpen(true);
  };

  const categories = menu?.categories ?? [];
  const query = search.trim().toLowerCase();
  const visibleCategories = categories
    .filter((category) => filterCat === "all" || String(category.id) === filterCat)
    .map((category) => ({
      ...category,
      items: category.items.filter((item) =>
        !query ? true : `${item.name} ${item.description ?? ""}`.toLowerCase().includes(query),
      ),
    }))
    .filter((category) => !query || category.items.length > 0);
  const visibleItemCount = visibleCategories.reduce((total, category) => total + category.items.length, 0);

  return (
    <div>
      <PageHeader title="Menu" subtitle="Categories, dishes, prices, GST and sold-out status.">
        <Button
          onClick={() => openAddItem(filterCat !== "all" ? filterCat : categories[0]?.id ?? null)}
          disabled={categories.length === 0}
          title={categories.length === 0 ? "Add a category first" : undefined}
        >
          Add item
        </Button>
      </PageHeader>

      {actionError ? (
        <Notice kind="error" className="mb-3" onClose={() => setActionError(null)}>
          {actionError}
        </Notice>
      ) : null}
      {notice ? (
        <Notice kind="success" className="mb-3" onClose={() => setNotice(null)}>
          {notice}
        </Notice>
      ) : null}

      {loading && !menu ? (
        <div className="flex items-center gap-2 py-10 text-sm text-muted">
          <Spinner /> Loading menu...
        </div>
      ) : null}

      {error && !menu ? (
        <div className="space-y-3">
          <Notice kind="error">{error}</Notice>
          <Button onClick={() => void load()}>Retry</Button>
        </div>
      ) : null}

      {menu ? (
        <div className="space-y-5">
          {/* Categories */}
          <section className={`${cardCls} p-4 sm:p-5`} aria-label="Categories">
            <h2 className="font-display text-[18px] font-semibold text-ink">Categories</h2>
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <div className="min-w-[180px] flex-1">
                <label htmlFor="cat-name" className={labelCls}>
                  New category name
                </label>
                <input
                  id="cat-name"
                  type="text"
                  className={inputCls}
                  value={catName}
                  onChange={(event) => setCatName(event.target.value)}
                  placeholder="e.g. Starters"
                  disabled={busyKey !== null}
                />
              </div>
              <div className="w-24">
                <label htmlFor="cat-sort" className={labelCls}>
                  Sort order
                </label>
                <input
                  id="cat-sort"
                  type="number"
                  step={1}
                  className={inputCls}
                  value={catSort}
                  onChange={(event) => setCatSort(event.target.value)}
                  placeholder="Auto"
                  disabled={busyKey !== null}
                />
              </div>
              <Button
                variant="secondary"
                className="min-h-11 sm:min-h-9"
                onClick={() => void addCategory()}
                loading={busyKey === "cat-add"}
                disabled={busyKey !== null}
              >
                Add category
              </Button>
            </div>

            {categories.length === 0 ? (
              <EmptyState className="mt-3">No categories yet. Add one above to start building the menu.</EmptyState>
            ) : (
              <ul className="mt-3 divide-y divide-line overflow-hidden rounded-field border border-line">
                {categories.map((category) => {
                  const editing = editCatId !== null && String(editCatId) === String(category.id);
                  return (
                    <li key={String(category.id)} className="flex flex-wrap items-center gap-2 px-3 py-2.5">
                      {editing ? (
                        <>
                          <input
                            type="text"
                            aria-label={`Rename ${category.name}`}
                            className={`${inputCls} min-w-[160px] flex-1`}
                            value={editCatName}
                            onChange={(event) => setEditCatName(event.target.value)}
                            disabled={busyKey !== null}
                          />
                          <input
                            type="number"
                            step={1}
                            aria-label={`Sort order for ${category.name}`}
                            className={`${inputCls} w-24`}
                            value={editCatSort}
                            onChange={(event) => setEditCatSort(event.target.value)}
                            disabled={busyKey !== null}
                          />
                          <Button
                            size="sm"
                            className="min-h-11 sm:min-h-9"
                            onClick={() => void saveCategory(category)}
                            loading={busyKey === `cat-edit-${category.id}`}
                            disabled={busyKey !== null}
                          >
                            Save
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            className="min-h-11 sm:min-h-9"
                            onClick={() => setEditCatId(null)}
                            disabled={busyKey !== null}
                          >
                            Cancel
                          </Button>
                        </>
                      ) : (
                        <>
                          <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
                            {category.name}
                            <span className="ml-2 font-mono text-[11px] font-normal text-muted">
                              sort {category.sort_order} · {category.items.length}{" "}
                              {category.items.length === 1 ? "item" : "items"}
                            </span>
                          </span>
                          <Button
                            variant="secondary"
                            size="sm"
                            className="min-h-11 sm:min-h-9"
                            onClick={() => startEditCategory(category)}
                          >
                            Rename
                          </Button>
                          <button
                            type="button"
                            onClick={() => void deleteCategory(category)}
                            disabled={busyKey !== null}
                            className="inline-flex min-h-11 items-center gap-2 rounded-field px-3 text-[13px] font-medium text-danger transition-colors hover:bg-danger-soft disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9"
                          >
                            {busyKey === `cat-del-${category.id}` ? <Spinner className="h-4 w-4" /> : null}
                            Delete
                          </button>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Items */}
          <section aria-label="Menu items">
            <div className="mb-3 flex flex-wrap items-end gap-2">
              <div className="min-w-[200px] flex-1">
                <label htmlFor="menu-search" className={labelCls}>
                  Search items
                </label>
                <input
                  id="menu-search"
                  type="search"
                  className={inputCls}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search by name or description"
                />
              </div>
              <div className="w-52">
                <label htmlFor="menu-filter-cat" className={labelCls}>
                  Category
                </label>
                <select
                  id="menu-filter-cat"
                  className={inputCls}
                  value={filterCat}
                  onChange={(event) => setFilterCat(event.target.value)}
                >
                  <option value="all">All categories</option>
                  {categories.map((category) => (
                    <option key={String(category.id)} value={String(category.id)}>
                      {category.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {categories.length === 0 ? (
              <EmptyState>Add a category first, then add items to it.</EmptyState>
            ) : visibleItemCount === 0 ? (
              <EmptyState>
                {query ? `No items match "${search.trim()}".` : "No items in this category yet."}
              </EmptyState>
            ) : (
              <div className="space-y-4">
                {visibleCategories.map((category) => (
                  <div key={String(category.id)} className={`${cardCls} overflow-hidden`}>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3.5 py-2.5">
                      <h3 className="font-display text-[18px] font-semibold text-ink">
                        {category.name}
                        <span className="ml-2 font-mono text-[12px] font-normal text-muted">
                          ({category.items.length})
                        </span>
                      </h3>
                      <button
                        type="button"
                        onClick={() => openAddItem(category.id)}
                        className="inline-flex min-h-11 items-center rounded-full px-3 text-[12.5px] font-medium text-accent transition-colors hover:bg-tint sm:min-h-9"
                      >
                        + Add item
                      </button>
                    </div>
                    {category.items.length === 0 ? (
                      <p className="px-3.5 py-4 text-sm text-muted">No items in this category yet.</p>
                    ) : (
                      <ul className="divide-y divide-line">
                        {category.items.map((item) => (
                          <li key={String(item.id)} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-3">
                            <div className="min-w-[200px] flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <VegMark isVeg={item.is_veg} size="sm" />
                                <span
                                  className={`text-sm font-medium ${
                                    item.is_archived ? "text-muted line-through" : "text-ink"
                                  }`}
                                >
                                  {item.name}
                                </span>
                                {item.is_combo ? (
                                  <span className="rounded-full bg-tint px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-accent">
                                    Combo
                                  </span>
                                ) : null}
                                {item.is_archived ? (
                                  <span className="rounded-full border border-line bg-canvas px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted">
                                    Archived
                                  </span>
                                ) : null}
                                {!item.is_available ? (
                                  <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-danger">
                                    Sold out
                                  </span>
                                ) : null}
                              </div>
                              {item.description ? (
                                <p className="mt-0.5 line-clamp-2 text-xs text-muted">{item.description}</p>
                              ) : null}
                              {item.option_groups.length > 0 ? (
                                <p className="mt-0.5 text-xs text-muted">
                                  {item.option_groups.length} option{" "}
                                  {item.option_groups.length === 1 ? "group" : "groups"}
                                </p>
                              ) : null}
                            </div>

                            <div className="w-24 shrink-0 font-mono text-[13px] font-medium tabular-nums text-ink">
                              {formatPaise(item.price_paise)}
                            </div>
                            <div className="w-32 shrink-0 text-xs text-muted">
                              GST {formatBp(item.effective_tax_rate_bp)}
                              {item.tax_rate_bp != null ? " (override)" : ""}
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <span className="w-16 text-xs font-medium text-muted">
                                {item.is_available ? "Available" : "Sold out"}
                              </span>
                              <Switch
                                checked={item.is_available}
                                onChange={(next) =>
                                  void patchItem(
                                    item,
                                    { is_available: next },
                                    `avail-${item.id}`,
                                    next ? `"${item.name}" is available again.` : `"${item.name}" marked sold out.`,
                                  )
                                }
                                disabled={busyKey !== null}
                                label={`${item.name}: available for ordering`}
                              />
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <Button
                                variant="secondary"
                                size="sm"
                                className="min-h-11 sm:min-h-9"
                                onClick={() => {
                                  setEditingItem(item);
                                  setFormDefaultCategory(null);
                                  setFormOpen(true);
                                }}
                              >
                                Edit
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="min-h-11 sm:min-h-9"
                                onClick={() =>
                                  void patchItem(
                                    item,
                                    { is_archived: !item.is_archived },
                                    `arch-${item.id}`,
                                    item.is_archived
                                      ? `"${item.name}" restored.`
                                      : `"${item.name}" archived.`,
                                  )
                                }
                                loading={busyKey === `arch-${item.id}`}
                                disabled={busyKey !== null}
                              >
                                {item.is_archived ? "Restore" : "Archive"}
                              </Button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : null}

      {formOpen ? (
        <MenuItemForm
          key={editingItem ? `edit-${editingItem.id}` : "new"}
          item={editingItem}
          categories={categories}
          defaultCategoryId={formDefaultCategory}
          onClose={() => {
            setFormOpen(false);
            setEditingItem(null);
          }}
          onSaved={(saved, created) => {
            setFormOpen(false);
            setEditingItem(null);
            setNotice(created ? `"${saved.name}" added to the menu.` : `"${saved.name}" updated.`);
            void load(true);
          }}
        />
      ) : null}
    </div>
  );
}
