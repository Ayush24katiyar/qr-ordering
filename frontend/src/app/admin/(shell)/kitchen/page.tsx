"use client";
// Hinglish: kitchen devices (sirf owner) — pairing code generate karo, code bada dikhao expiry countdown ke saath,
// paired devices list aur revoke. Kitchen screen khud /kitchen pe is code se pair hoti hai.
// Owner-only enforcement backend karta hai; yahan sirf non-owner ke liye fetch rok dete hain.

import { useCallback, useEffect, useState } from "react";
import { useAdmin } from "@/components/admin/AdminShell";
import {
  Button,
  CopyButton,
  EmptyState,
  Notice,
  OwnerOnlyNotice,
  PageHeader,
  Spinner,
  cardCls,
  cx,
} from "@/components/ui";
import { api, errorMessage, isAbortError } from "@/lib/api";
import { formatDateTime, formatElapsed } from "@/lib/format";
import type { KitchenDevice } from "@/lib/types";

export default function AdminKitchenDevicesPage() {
  const { user } = useAdmin();
  if (user.role !== "owner") return <OwnerOnlyNotice section="Kitchen devices" />;
  return <KitchenDevicesManager />;
}

interface PairingCode {
  code: string;
  expires_at: string;
}

function KitchenDevicesManager() {
  const [devices, setDevices] = useState<KitchenDevice[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [generating, setGenerating] = useState(false);
  const [pairing, setPairing] = useState<PairingCode | null>(null);
  const [now, setNow] = useState(0);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api<{ devices: KitchenDevice[] }>("/api/admin/kitchen/devices");
      setDevices(res.devices);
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

  // Countdown ke liye har second clock tick (pehla tick bhi timer callback se hi hota hai).
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, []);

  const remaining = pairing
    ? Math.max(0, Math.floor((new Date(pairing.expires_at).getTime() - now) / 1000))
    : 0;
  const expiringSoon = pairing !== null && remaining > 0 && remaining <= 60;

  const generateCode = async () => {
    if (generating) return;
    setGenerating(true);
    setActionError(null);
    setNotice(null);
    try {
      // Label yahan se nahi jaata — backend pairing-codes par label ignore karta hai; device label /kitchen pairing form me set hota hai.
      const res = await api<{ code: string; expires_at: string }>("/api/admin/kitchen/pairing-codes", {
        method: "POST",
        body: {},
      });
      setPairing({ code: res.code, expires_at: res.expires_at });
      setNow(Date.now());
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setGenerating(false);
    }
  };

  const revoke = async (device: KitchenDevice) => {
    if (revokingId) return;
    if (!window.confirm(`Revoke "${device.label}"? That kitchen screen will be signed out immediately.`)) return;
    setRevokingId(String(device.id));
    setActionError(null);
    setNotice(null);
    try {
      await api(`/api/admin/kitchen/devices/${device.id}`, { method: "DELETE" });
      setNotice(`${device.label} revoked.`);
      await load(true);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setRevokingId(null);
    }
  };

  const groupedCode = pairing ? pairing.code.replace(/(.{4})(?=.)/g, "$1 ") : "";

  return (
    <div>
      <PageHeader title="Kitchen devices" subtitle="Pair kitchen screens with a one-time code. Revoke lost or retired devices." />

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

      <div className="mb-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className={`${cardCls} p-4 sm:p-5`} aria-label="Generate pairing code">
          <h2 className="font-display text-[18px] font-semibold text-ink">Generate pairing code</h2>
          <p className="mt-1 text-xs text-muted">
            On the kitchen device, open{" "}
            <code className="rounded-md border border-line bg-canvas px-1.5 py-0.5 font-mono text-[12px] text-ink">/kitchen</code>, enter this
            code, and choose the device label there. The code is single-use and expires in 10 minutes.
          </p>
          <div className="mt-3">
            <Button onClick={() => void generateCode()} loading={generating}>
              Generate code
            </Button>
          </div>
        </section>

        <section className={`${cardCls} p-4 sm:p-5`} aria-label="Pairing code">
          <h2 className="font-display text-[18px] font-semibold text-ink">Current pairing code</h2>
          {!pairing ? (
            <p className="mt-3 text-sm text-muted">No code generated yet. Generate one and enter it on the kitchen screen.</p>
          ) : remaining <= 0 ? (
            <div className="mt-3">
              <p className="font-mono text-[28px] font-medium tracking-[0.14em] text-muted line-through">{groupedCode}</p>
              <Notice kind="warning" className="mt-2">
                This code has expired. Generate a new code.
              </Notice>
            </div>
          ) : (
            <div className="mt-3">
              <div className="flex flex-wrap items-center gap-3">
                <p className="font-mono text-[28px] font-medium tracking-[0.14em] text-ink" aria-label={`Pairing code ${pairing.code.split("").join(" ")}`}>
                  {groupedCode}
                </p>
                <CopyButton value={pairing.code} label="Copy code" />
              </div>
              <p
                className={cx("mt-2 text-xs font-medium", expiringSoon ? "text-warn" : "text-muted")}
                aria-live="polite"
              >
                Expires in {formatElapsed(remaining)}
              </p>
              <p className="mt-1 text-xs text-muted">
                Enter this code on the kitchen screen at /kitchen. The device label is chosen there.
              </p>
            </div>
          )}
        </section>
      </div>

      <section className={`${cardCls}`} aria-label="Paired kitchen devices">
        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="font-display text-[18px] font-semibold text-ink">Devices</h2>
          <Button variant="secondary" size="sm" className="min-h-11 sm:min-h-9" onClick={() => void load(true)}>
            Refresh
          </Button>
        </div>

        {loading && !devices ? (
          <div className="flex items-center gap-2 px-4 py-8 text-sm text-muted">
            <Spinner /> Loading devices...
          </div>
        ) : error && !devices ? (
          <div className="space-y-3 p-4">
            <Notice kind="error">{error}</Notice>
            <Button onClick={() => void load()}>Retry</Button>
          </div>
        ) : devices && devices.length === 0 ? (
          <EmptyState className="m-4">No kitchen devices paired yet.</EmptyState>
        ) : devices ? (
          <ul className="divide-y divide-line">
            {devices.map((device) => {
              const active = device.active ?? (!device.revoked_at);
              return (
                <li key={String(device.id)} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                  <div className="min-w-[180px] flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-medium text-ink">{device.label}</span>
                      <span
                        className={cx(
                          "rounded-full px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.12em]",
                          active ? "bg-mint text-forest" : "bg-canvas text-muted",
                        )}
                      >
                        {active ? "Active" : "Revoked"}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted">
                      Paired: {formatDateTime(device.paired_at)} · Last seen: {formatDateTime(device.last_seen_at)}
                    </p>
                  </div>
                  {active ? (
                    <button
                      type="button"
                      className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-field px-3 text-[13px] font-medium text-danger transition-colors hover:bg-danger-soft disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9"
                      onClick={() => void revoke(device)}
                      disabled={revokingId !== null}
                    >
                      {revokingId === String(device.id) ? <Spinner className="h-4 w-4" /> : null}
                      Revoke
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
      </section>
    </div>
  );
}
