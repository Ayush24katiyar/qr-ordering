"use client";
// Hinglish: restaurant settings form. Owner hi save kar sakta hai; manager ko read-only dikhta hai.
// Save ke baad AdminShell ka restaurant context update hota hai taaki header ka naam turant badle.

import { useState, type FormEvent } from "react";
import { useAdmin } from "@/components/admin/AdminShell";
import { Button, Notice, PageHeader, Switch, cardCls, inputCls, labelCls } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { formatBp } from "@/lib/money";
import type { Restaurant } from "@/lib/types";

export default function AdminSettingsPage() {
  const { restaurant, user, setRestaurant } = useAdmin();
  const canEdit = user.role === "owner";

  const [name, setName] = useState(restaurant.name);
  const [phone, setPhone] = useState(restaurant.phone ?? "");
  const [address, setAddress] = useState(restaurant.address ?? "");
  const [gstin, setGstin] = useState(restaurant.gstin ?? "");
  const [taxInclusive, setTaxInclusive] = useState(restaurant.prices_tax_inclusive);
  const [taxRate, setTaxRate] = useState(String(restaurant.default_tax_rate_bp));
  const [timezone, setTimezone] = useState(restaurant.timezone || "Asia/Kolkata");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const taxOptions: { value: string; label: string }[] = [
    { value: "500", label: "5% GST (500 bp)" },
    { value: "1800", label: "18% GST (1800 bp)" },
  ];
  if (restaurant.default_tax_rate_bp !== 500 && restaurant.default_tax_rate_bp !== 1800) {
    taxOptions.push({
      value: String(restaurant.default_tax_rate_bp),
      label: `Custom: ${formatBp(restaurant.default_tax_rate_bp)}`,
    });
  }

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canEdit || saving) return;
    const cleanName = name.trim();
    if (!cleanName) {
      setError("Restaurant name is required.");
      return;
    }
    const rate = Number(taxRate);
    if (!Number.isFinite(rate) || rate < 0) {
      setError("Select a valid default GST rate.");
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api<Restaurant>("/api/admin/settings", {
        method: "PATCH",
        body: {
          name: cleanName,
          phone: phone.trim() || null,
          address: address.trim() || null,
          gstin: gstin.trim() || null,
          prices_tax_inclusive: taxInclusive,
          default_tax_rate_bp: rate,
          timezone: timezone.trim() || "Asia/Kolkata",
        },
      });
      setRestaurant(updated);
      setName(updated.name);
      setPhone(updated.phone ?? "");
      setAddress(updated.address ?? "");
      setGstin(updated.gstin ?? "");
      setTaxInclusive(updated.prices_tax_inclusive);
      setTaxRate(String(updated.default_tax_rate_bp));
      setTimezone(updated.timezone || "Asia/Kolkata");
      setNotice("Settings saved.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader title="Settings" subtitle="Restaurant profile, GST and tax display." />

      {!canEdit ? (
        <Notice kind="info" className="mb-4">
          Only the restaurant owner can change these settings. You can view them here.
        </Notice>
      ) : null}
      {error ? (
        <Notice kind="error" className="mb-4">
          {error}
        </Notice>
      ) : null}
      {notice ? (
        <Notice kind="success" className="mb-4" onClose={() => setNotice(null)}>
          {notice}
        </Notice>
      ) : null}

      <form onSubmit={save} className={`${cardCls} max-w-3xl space-y-5 p-4 sm:p-5`} noValidate>
        <section className="space-y-4">
          <h2 className="font-display text-[18px] font-semibold text-ink">Restaurant profile</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="set-name" className={labelCls}>
                Restaurant name
              </label>
              <input
                id="set-name"
                type="text"
                className={inputCls}
                value={name}
                onChange={(event) => setName(event.target.value)}
                disabled={!canEdit || saving}
                required
              />
            </div>
            <div>
              <label htmlFor="set-phone" className={labelCls}>
                Phone
              </label>
              <input
                id="set-phone"
                type="tel"
                className={inputCls}
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                placeholder="e.g. 022 1234 5678"
                disabled={!canEdit || saving}
              />
            </div>
            <div>
              <label htmlFor="set-gstin" className={labelCls}>
                GSTIN
              </label>
              <input
                id="set-gstin"
                type="text"
                className={`${inputCls} uppercase`}
                value={gstin}
                onChange={(event) => setGstin(event.target.value)}
                placeholder="15-character GSTIN"
                maxLength={15}
                disabled={!canEdit || saving}
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="set-address" className={labelCls}>
                Address
              </label>
              <textarea
                id="set-address"
                rows={2}
                className={inputCls}
                value={address}
                onChange={(event) => setAddress(event.target.value)}
                placeholder="Shown to guests on the menu and bill"
                disabled={!canEdit || saving}
              />
            </div>
          </div>
        </section>

        <section className="space-y-4 border-t border-line pt-5">
          <h2 className="font-display text-[18px] font-semibold text-ink">GST and tax display</h2>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-ink">Menu prices include GST</p>
              <p className="mt-0.5 text-xs text-muted">
                On: tax is worked out from the listed price. Off: GST is added on top at checkout.
              </p>
            </div>
            <Switch
              checked={taxInclusive}
              onChange={setTaxInclusive}
              disabled={!canEdit || saving}
              label="Menu prices include GST"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="set-tax" className={labelCls}>
                Default GST rate
              </label>
              <select
                id="set-tax"
                className={inputCls}
                value={taxRate}
                onChange={(event) => setTaxRate(event.target.value)}
                disabled={!canEdit || saving}
              >
                {taxOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-muted">
                Applied to items without their own override. Confirm your rate with your CA.
              </p>
            </div>
            <div>
              <label htmlFor="set-timezone" className={labelCls}>
                Timezone
              </label>
              <input
                id="set-timezone"
                type="text"
                list="tz-options"
                className={inputCls}
                value={timezone}
                onChange={(event) => setTimezone(event.target.value)}
                placeholder="Asia/Kolkata"
                disabled={!canEdit || saving}
              />
              <datalist id="tz-options">
                <option value="Asia/Kolkata" />
              </datalist>
              <p className="mt-1 text-xs text-muted">
                Business day, reports and offer time windows use this timezone.
              </p>
            </div>
          </div>
        </section>

        <section className="border-t border-line pt-5">
          <p className="text-sm text-muted">
            Menu link slug:{" "}
            <code className="rounded-md border border-line bg-canvas px-1.5 py-0.5 font-mono text-[12px] text-ink">
              {restaurant.slug}
            </code>
          </p>
        </section>

        {canEdit ? (
          <div className="flex items-center gap-2 border-t border-line pt-5">
            <Button type="submit" loading={saving}>
              Save settings
            </Button>
          </div>
        ) : null}
      </form>
    </div>
  );
}
