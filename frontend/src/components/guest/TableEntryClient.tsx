"use client";
// Hinglish: root public guest entry — table number ko /api/guest/resolve-table se guest_path me resolve karta hai.
// Kya nahi karna: table number ya resolve response ko localStorage/sessionStorage me mat rakho; sirf state me rakho.

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button, Notice, inputCls, labelCls } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import type { ResolveTableResponse } from "@/lib/types";

export default function TableEntryClient() {
  const router = useRouter();
  const [tableNumber, setTableNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const clean = tableNumber.trim();
    if (!clean) {
      setError("Enter your table number.");
      return;
    }
    const restaurant = new URLSearchParams(window.location.search).get("restaurant")?.trim() ?? "";
    const path = `/api/guest/resolve-table?table=${encodeURIComponent(clean)}${
      restaurant ? `&restaurant=${encodeURIComponent(restaurant)}` : ""
    }`;
    setBusy(true);
    setError(null);
    let navigated = false;
    try {
      const res = await api<ResolveTableResponse>(path);
      router.push(res.guest_path);
      navigated = true;
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      if (!navigated) setBusy(false);
    }
  };

  return (
    <main className="flex min-h-dvh items-center justify-center bg-stone-100 px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-5 text-center">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-orange-700">QR Table Ordering</p>
          <h1 className="mt-1 text-2xl font-bold text-stone-900">Order at your table</h1>
          <p className="mt-1 text-sm text-stone-500">Enter your table number to open the menu.</p>
        </div>

        <form
          onSubmit={submit}
          noValidate
          className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm sm:p-6"
        >
          {error ? <Notice kind="error">{error}</Notice> : null}
          <div>
            <label htmlFor="guest-table-number" className={labelCls}>
              Table number
            </label>
            <input
              id="guest-table-number"
              type="text"
              autoComplete="off"
              autoFocus
              className={inputCls}
              value={tableNumber}
              onChange={(event) => {
                setTableNumber(event.target.value);
                setError(null);
              }}
              placeholder="e.g. T1"
              disabled={busy}
            />
          </div>
          <Button type="submit" size="lg" className="w-full" loading={busy}>
            Start ordering
          </Button>
        </form>
      </div>
    </main>
  );
}
