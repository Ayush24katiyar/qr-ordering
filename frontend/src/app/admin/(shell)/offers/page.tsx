"use client";
// Hinglish: admin offers list — active toggle aur create/edit modal (OfferForm).
// Discount value flat ke liye paise me aur percent ke liye 1–100 me hoti hai; display yahan format hoti hai.

import { useCallback, useEffect, useState } from "react";
import OfferForm from "@/components/admin/OfferForm";
import {
  Button,
  EmptyState,
  Notice,
  PageHeader,
  Spinner,
  Switch,
  cardCls,
} from "@/components/ui";
import { api, errorMessage, isAbortError } from "@/lib/api";
import { formatActiveDays } from "@/lib/format";
import { formatPaise } from "@/lib/money";
import type { Offer } from "@/lib/types";

function discountSummary(offer: Offer): string {
  if (offer.discount_type === "flat") return `${formatPaise(offer.value)} off`;
  return `${offer.value}% off${offer.max_discount_paise ? ` up to ${formatPaise(offer.max_discount_paise)}` : ""}`;
}

export default function AdminOffersPage() {
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingOffer, setEditingOffer] = useState<Offer | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api<{ offers: Offer[] }>("/api/admin/offers");
      setOffers(res.offers);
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

  const toggleActive = async (offer: Offer, next: boolean) => {
    if (busyId) return;
    setBusyId(String(offer.id));
    setActionError(null);
    setNotice(null);
    try {
      const updated = await api<Offer>(`/api/admin/offers/${offer.id}`, { method: "PATCH", body: { active: next } });
      setOffers((prev) =>
        prev ? prev.map((existing) => (String(existing.id) === String(updated.id) ? updated : existing)) : prev,
      );
      setNotice(`"${offer.name}" ${next ? "activated" : "deactivated"}.`);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const openCreate = () => {
    setEditingOffer(null);
    setFormOpen(true);
  };

  const openEdit = (offer: Offer) => {
    setEditingOffer(offer);
    setFormOpen(true);
  };

  return (
    <div>
      <PageHeader title="Offers" subtitle="Flat or percent discounts with optional code, minimum bill, days and time window.">
        <Button onClick={openCreate}>Create offer</Button>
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

      {loading && !offers ? (
        <div className="flex items-center gap-2 py-10 text-sm text-stone-500">
          <Spinner /> Loading offers...
        </div>
      ) : null}

      {error && !offers ? (
        <div className="space-y-3">
          <Notice kind="error">{error}</Notice>
          <Button onClick={() => void load()}>Retry</Button>
        </div>
      ) : null}

      {offers && offers.length === 0 ? (
        <EmptyState>
          No offers yet. Create a flat or percent discount; leave the code empty to apply it automatically.
        </EmptyState>
      ) : null}

      {offers && offers.length > 0 ? (
        <div className={cardCls}>
          <ul className="divide-y divide-stone-100">
            {offers.map((offer) => (
              <li key={String(offer.id)} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <div className="min-w-[220px] flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-semibold text-stone-900">{offer.name}</span>
                    {offer.code ? (
                      <code className="rounded bg-orange-50 px-1.5 py-0.5 text-xs font-bold text-orange-800">
                        {offer.code}
                      </code>
                    ) : (
                      <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-sky-700">
                        Auto apply
                      </span>
                    )}
                    {!offer.active ? (
                      <span className="rounded bg-stone-200 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-stone-600">
                        Inactive
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-sm text-stone-700">
                    {discountSummary(offer)}
                    {offer.min_order_paise > 0 ? ` · on orders of ${formatPaise(offer.min_order_paise)} or more` : ""}
                  </p>
                  <p className="mt-0.5 text-xs text-stone-500">
                    {formatActiveDays(offer.active_days)}
                    {offer.start_time && offer.end_time ? ` · ${offer.start_time}–${offer.end_time}` : " · All day"}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-stone-500">{offer.active ? "Active" : "Off"}</span>
                    <Switch
                      checked={offer.active}
                      onChange={(next) => void toggleActive(offer, next)}
                      disabled={busyId !== null}
                      label={`${offer.name}: active`}
                    />
                  </div>
                  <Button variant="secondary" size="sm" onClick={() => openEdit(offer)}>
                    Edit
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {formOpen ? (
        <OfferForm
          key={editingOffer ? `edit-${editingOffer.id}` : "new"}
          offer={editingOffer}
          onClose={() => {
            setFormOpen(false);
            setEditingOffer(null);
          }}
          onSaved={(saved, created) => {
            setFormOpen(false);
            setEditingOffer(null);
            setNotice(created ? `Offer "${saved.name}" created.` : `Offer "${saved.name}" updated.`);
            void load(true);
          }}
        />
      ) : null}
    </div>
  );
}
