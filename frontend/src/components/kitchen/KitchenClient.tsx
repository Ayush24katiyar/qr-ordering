"use client";
// Hinglish: kitchen screen ka entry gate — /api/kitchen/me se paired device check karta hai; 401 pe pairing card
// (8-digit code + optional label). Pair success pe cookies backend set karta hai, phir KitchenBoard khulta hai.
// Kya nahi karna: pairing code ya device token localStorage me mat rakho; HttpOnly session cookie hi identity hai.

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, errorMessage, isApiError } from "@/lib/api";
import type { KitchenMe } from "@/lib/types";
import KitchenBoard from "./KitchenBoard";

type BootState = "loading" | "pair" | "board" | "error";

const kitchenInputCls =
  "w-full rounded-xl border border-stone-600 bg-stone-950 px-3 text-white placeholder:text-stone-600 focus:border-amber-400 focus:outline-none disabled:opacity-60";

export default function KitchenClient() {
  const [boot, setBoot] = useState<BootState>("loading");
  const [me, setMe] = useState<KitchenMe | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [pairNotice, setPairNotice] = useState<string | null>(null);

  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  const [pairing, setPairing] = useState(false);
  const [pairError, setPairError] = useState<string | null>(null);

  const bootCheck = useCallback(async () => {
    setBoot("loading");
    setBootError(null);
    try {
      const data = await api<KitchenMe>("/api/kitchen/me");
      setMe(data);
      setBoot("board");
    } catch (err) {
      if (isApiError(err, 401)) {
        setMe(null);
        setBoot("pair");
        return;
      }
      setBootError(errorMessage(err));
      setBoot("error");
    }
  }, []);

  useEffect(() => {
    // Mount check next tick pe (set-state-in-effect lint rule ke liye).
    const timer = window.setTimeout(() => {
      void bootCheck();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [bootCheck]);

  const pair = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pairing) return;
    const cleanCode = code.replace(/\D/g, "");
    if (cleanCode.length !== 8) {
      setPairError("Enter the 8-digit code shown on the admin Kitchen devices page.");
      return;
    }
    setPairing(true);
    setPairError(null);
    try {
      const res = await api<KitchenMe>("/api/kitchen/pair", {
        method: "POST",
        body: { code: cleanCode, label: label.trim() || undefined },
      });
      setMe({ device: res.device, restaurant: res.restaurant });
      setCode("");
      setLabel("");
      setPairNotice(null);
      setBoot("board");
    } catch (err) {
      setPairError(errorMessage(err));
    } finally {
      setPairing(false);
    }
  };

  // Stable callback: KitchenBoard ise ref me rakhta hai aur SoldOutPanel ki dependency hai.
  const handleUnpaired = useCallback((message: string) => {
    setMe(null);
    setPairError(null);
    setPairNotice(message);
    setBoot("pair");
  }, []);

  if (boot === "board" && me) {
    return <KitchenBoard me={me} onUnpaired={handleUnpaired} />;
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-stone-950 px-4 py-10 text-stone-100">
      <div className="w-full max-w-md">
        <div className="mb-5 text-center">
          <p className="text-xs font-black uppercase tracking-[0.25em] text-amber-400">Kitchen display</p>
          <h1 className="mt-1 text-3xl font-black tracking-tight text-white">Pair this screen</h1>
          <p className="mt-2 text-sm text-stone-400">
            Enter the one-time code from the owner panel (Kitchen devices).
          </p>
        </div>

        <div className="rounded-2xl border border-stone-700 bg-stone-900 p-5 sm:p-6">
          {boot === "loading" ? (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <span
                aria-hidden="true"
                className="h-7 w-7 animate-spin rounded-full border-4 border-stone-700 border-t-amber-400"
              />
              <p className="text-sm text-stone-400">Checking this device...</p>
            </div>
          ) : boot === "error" ? (
            <div className="space-y-3 text-center">
              <p className="text-base font-bold text-red-200">Could not reach the server</p>
              <p className="text-sm text-stone-400">{bootError}</p>
              <button
                type="button"
                onClick={() => void bootCheck()}
                className="min-h-12 w-full rounded-xl bg-white px-4 text-base font-black text-black hover:bg-stone-200"
              >
                Retry
              </button>
            </div>
          ) : (
            <form onSubmit={pair} className="space-y-4" noValidate>
              {pairNotice ? (
                <div
                  role="status"
                  className="rounded-xl border border-amber-400/50 bg-amber-400/10 px-3 py-2.5 text-sm font-semibold text-amber-200"
                >
                  {pairNotice}
                </div>
              ) : null}
              {pairError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-red-400/50 bg-red-500/10 px-3 py-2.5 text-sm font-semibold text-red-200"
                >
                  {pairError}
                </div>
              ) : null}
              <div>
                <label htmlFor="pair-code" className="mb-1 block text-sm font-bold text-stone-300">
                  Pairing code
                </label>
                <input
                  id="pair-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  pattern="[0-9]*"
                  maxLength={8}
                  className={`${kitchenInputCls} h-14 text-center font-mono text-2xl font-black tracking-[0.4em]`}
                  placeholder="00000000"
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 8))}
                  disabled={pairing}
                />
              </div>
              <div>
                <label htmlFor="pair-label" className="mb-1 block text-sm font-bold text-stone-300">
                  Device label (optional)
                </label>
                <input
                  id="pair-label"
                  type="text"
                  className={`${kitchenInputCls} h-12 text-base`}
                  placeholder="e.g. Kitchen Tablet 1"
                  value={label}
                  onChange={(event) => setLabel(event.target.value)}
                  disabled={pairing}
                />
              </div>
              <button
                type="submit"
                disabled={pairing || code.length !== 8}
                className="flex min-h-14 w-full items-center justify-center rounded-xl bg-amber-400 px-4 text-lg font-black uppercase tracking-wide text-black hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {pairing ? "Pairing..." : "Pair screen"}
              </button>
            </form>
          )}
        </div>

        <p className="mt-4 text-center text-xs text-stone-500">
          Codes are single-use and expire in 10 minutes. Ask the owner to generate a new code if this one does not
          work.
        </p>
      </div>
    </div>
  );
}
