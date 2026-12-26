"use client";
// Hinglish: root public guest entry — table number ko /api/guest/resolve-table se guest_path me resolve karta hai.
// Kya nahi karna: table number ya resolve response ko localStorage/sessionStorage me mat rakho; sirf state me rakho.

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button, Notice, labelCls } from "@/components/ui";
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
    <main className="min-h-dvh bg-canvas">
      <div className="mx-auto grid min-h-dvh w-full max-w-[1040px] items-center gap-8 px-5 py-10 lg:grid-cols-[5fr_7fr] lg:gap-16 lg:px-8">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-accent">SCAN · ORDER · PAY AT COUNTER</p>
          <h1 className="mt-3 font-display text-[40px] font-semibold leading-[1.02] tracking-[-0.02em] text-ink sm:text-[48px] lg:text-[56px]">
            What are we{" "}
            <span className="relative inline-block">
              eating?
              <svg
                aria-hidden="true"
                viewBox="0 0 140 12"
                preserveAspectRatio="none"
                className="absolute -bottom-2 left-0 h-3 w-full text-accent"
                fill="none"
              >
                <path
                  d="M3 8.5C28 3.5 62 2.5 92 5.5c17 1.7 32 3.2 45 2.5"
                  stroke="currentColor"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
              </svg>
            </span>
          </h1>
          <p className="mt-5 text-[15px] leading-relaxed text-muted">Enter your table number to open the menu.</p>
        </div>

        <div>
          <form onSubmit={submit} noValidate className="rounded-sheet border border-line bg-surface p-6 sm:p-8">
            <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted">TABLE ORDER</p>
            <div className="mt-5 space-y-4">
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
                  className="h-16 w-full rounded-card border border-line bg-canvas px-4 font-display text-[26px] font-medium tracking-[-0.01em] text-ink placeholder:text-muted/50 focus:border-accent focus:bg-surface focus:outline-none focus:ring-2 focus:ring-accent/20 disabled:opacity-60"
                  value={tableNumber}
                  onChange={(event) => {
                    setTableNumber(event.target.value);
                    setError(null);
                  }}
                  placeholder="e.g. T1"
                  disabled={busy}
                />
              </div>
              <Button
                type="submit"
                size="lg"
                className="h-[52px]! w-full rounded-card! bg-accent! text-[15px]! font-medium text-white! hover:bg-accent/90!"
                loading={busy}
              >
                Open menu →
              </Button>
            </div>
          </form>
          <p className="mt-4 text-center text-[13px] text-muted sm:text-left">
            Ask staff if you don&apos;t see your table number.
          </p>
        </div>

        <p className="text-center font-mono text-[11px] uppercase tracking-[0.14em] text-muted lg:col-span-2">
          Pay at counter · No app needed
        </p>
      </div>
    </main>
  );
}
