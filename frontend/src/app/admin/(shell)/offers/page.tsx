"use client";
// Hinglish: admin offers list — active toggle aur create/edit modal (OfferForm).
// Discount value flat ke liye paise me aur percent ke liye 1–100 me hoti hai; display yahan format hoti hai.

import { useCallback, useEffect, useState } from "react";
import OfferForm from "@/components/admin/OfferForm";
import { Button, EmptyState, Notice, PageHeader, Spinner, Switch } from "@/components/ui";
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
        <div className="flex items-center gap-2 py-10 text-sm text-muted">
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
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {offers.map((offer) => (
            <article key={String(offer.id)} className="rounded-card border border-line bg-surface p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <h2 className="font-display text-[20px] font-semibold leading-tight text-ink">{offer.name}</h2>
                  {offer.code ? (
                    <code className="rounded-full border border-line bg-canvas px-2.5 py-1 font-mono text-[12px] text-ink">
                      {offer.code}
                    </code>
                  ) : (
                    <span className="rounded-full border border-line bg-canvas px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
                      Auto apply
                    </span>
                  )}
                </div>
                <span
                  className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.12em] ${
                    offer.active ? "bg-mint text-forest" : "bg-canvas text-muted"
                  }`}
                >
                  {offer.active ? "Active" : "Inactive"}
                </span>
              </div>
              <p className="mt-2 text-sm text-ink">
                {discountSummary(offer)}
                {offer.min_order_paise > 0 ? ` · on orders of ${formatPaise(offer.min_order_paise)} or more` : ""}
              </p>
              <p className="mt-0.5 text-xs text-muted">
                {formatActiveDays(offer.active_days)}
                {offer.start_time && offer.end_time ? ` · ${offer.start_time}–${offer.end_time}` : " · All day"}
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                    {offer.active ? "Active" : "Off"}
                  </span>
                  <Switch
                    checked={offer.active}
                    onChange={(next) => void toggleActive(offer, next)}
                    disabled={busyId !== null}
                    label={`${offer.name}: active`}
                  />
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  className="min-h-11 sm:min-h-9"
                  onClick={() => openEdit(offer)}
                >
                  Edit
                </Button>
              </div>
            </article>
          ))}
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
