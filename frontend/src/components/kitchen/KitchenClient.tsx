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
  "min-h-12 w-full rounded-field border border-night-line bg-night px-3.5 text-night-ink placeholder:text-night-muted/60 focus:border-ember focus:outline-none focus:ring-2 focus:ring-ember/20 disabled:opacity-60";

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
    <div className="min-h-dvh bg-night text-night-ink">
      <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-5 py-10">
        <div className="mb-5 text-center">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-ember">Kitchen display</p>
          <h1 className="mt-2 font-display text-[34px] leading-[1.05] font-semibold tracking-[-0.01em] text-night-ink">
            Pair this screen
          </h1>
          <p className="mt-2 text-[13.5px] leading-relaxed text-night-muted">
            Enter the one-time code from the owner panel (Kitchen devices).
          </p>
        </div>

        <div className="rounded-sheet border border-night-line bg-night-2 p-5 sm:p-6">
          {boot === "loading" ? (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <span
                aria-hidden="true"
                className="h-7 w-7 animate-spin rounded-full border-2 border-night-line border-t-ember"
              />
              <p className="text-[13.5px] text-night-muted">Checking this device...</p>
            </div>
          ) : boot === "error" ? (
            <div className="space-y-3 text-center">
              <p className="text-[16px] font-medium text-night-ink">Could not reach the server</p>
              <p className="text-[13.5px] text-night-muted">{bootError}</p>
              <button
                type="button"
                onClick={() => void bootCheck()}
                className="flex min-h-12 w-full items-center justify-center rounded-field bg-ember px-4 text-[15px] font-medium text-night hover:bg-ember/90"
              >
                Retry
              </button>
            </div>
          ) : (
            <form onSubmit={pair} className="space-y-4" noValidate>
              {pairNotice ? (
                <div
                  role="status"
                  className="rounded-field border border-ember/40 bg-ember/10 px-3 py-2.5 text-[13px] font-medium text-ember"
                >
                  {pairNotice}
                </div>
              ) : null}
              {pairError ? (
                <div
                  role="alert"
                  className="rounded-field border border-red-bright/40 bg-red-bright/10 px-3 py-2.5 text-[13px] font-medium text-red-bright"
                >
                  {pairError}
                </div>
              ) : null}
              <div>
                <label htmlFor="pair-code" className="mb-1.5 block text-[12px] font-medium text-night-ink/80">
                  Pairing code
                </label>
                <input
                  id="pair-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  pattern="[0-9]*"
                  maxLength={8}
                  className={`${kitchenInputCls} text-center font-mono text-[22px] tracking-[0.3em]`}
                  placeholder="00000000"
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 8))}
                  disabled={pairing}
                />
              </div>
              <div>
                <label htmlFor="pair-label" className="mb-1.5 block text-[12px] font-medium text-night-ink/80">
                  Device label (optional)
                </label>
                <input
                  id="pair-label"
                  type="text"
                  className={kitchenInputCls}
                  placeholder="e.g. Kitchen Tablet 1"
                  value={label}
                  onChange={(event) => setLabel(event.target.value)}
                  disabled={pairing}
                />
              </div>
              <button
                type="submit"
                disabled={pairing || code.length !== 8}
                className="flex min-h-12 w-full items-center justify-center rounded-field bg-ember px-4 text-[15px] font-medium text-night hover:bg-ember/90 disabled:cursor-not-allowed disabled:bg-night-line disabled:text-night-muted"
              >
                {pairing ? "Pairing..." : "Pair screen"}
              </button>
            </form>
          )}
        </div>

        <p className="mt-4 text-center text-[11.5px] leading-relaxed text-night-muted">
          Codes are single-use and expire in 10 minutes. Ask the owner to generate a new code if this one does not
          work.
        </p>
      </div>
    </div>
  );
}
