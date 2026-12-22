"use client";
// Hinglish: owner/manager login — email+password ke baad, agar backend pe TOTP band hai to seedha /admin
// (session+csrf cookies login response ke saath hi set ho jati hain). TOTP on ho to hi 6-digit code step aata hai
// (pehli baar authenticator setup QR + manual secret).
// Kya nahi karna: challenge_token ya password ko localStorage/sessionStorage me mat rakho; yeh sirf is
// component ki state me rehta hai. TOTP wale path me cookies TOTP verify success ke baad hi backend set karta hai.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import AuthShell from "@/components/admin/AuthShell";
import { Button, CopyButton, FullPageLoader, Notice, inputCls, labelCls } from "@/components/ui";
import { ApiError, api, errorMessage } from "@/lib/api";
import type { LoginResponse, MeResponse } from "@/lib/types";

type Step =
  | { kind: "credentials" }
  | { kind: "totp"; challengeToken: string; setup: boolean; secret: string | null };

export default function AdminLoginPage() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const [step, setStep] = useState<Step>({ kind: "credentials" });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Pehle se logged in ho to seedha dashboard.
  useEffect(() => {
    let cancelled = false;
    api<MeResponse>("/api/auth/me")
      .then(() => {
        if (!cancelled) router.replace("/admin");
      })
      .catch(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  const submitCredentials = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      setError("Enter your email and password.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api<LoginResponse>("/api/auth/login", {
        method: "POST",
        body: { email: cleanEmail, password },
      });
      if (res.status === "totp_required" || res.status === "totp_setup_required") {
        setStep({
          kind: "totp",
          challengeToken: res.challenge_token,
          setup: res.status === "totp_setup_required",
          secret: res.secret ?? null,
        });
        setCode("");
      } else if (res.status === "ok" || "user" in res) {
        // TOTP disabled on backend: cookies isi response ke saath set ho chuki hain, seedha dashboard pe jao.
        router.replace("/admin");
      } else {
        // Contract se hat kar kuch aaya to /api/auth/me se confirm karo.
        try {
          await api<MeResponse>("/api/auth/me");
          router.replace("/admin");
        } catch {
          setError("Unexpected login response. Please try again.");
        }
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submitTotp = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || step.kind !== "totp") return;
    if (code.length !== 6) {
      setError("Enter the 6-digit code from your authenticator app.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api<MeResponse>("/api/auth/login/totp", {
        method: "POST",
        body: { challenge_token: step.challengeToken, code },
      });
      router.replace("/admin");
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 400)) {
        setError(`${errorMessage(err)}. Check the code or start over.`);
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const resetToCredentials = () => {
    setStep({ kind: "credentials" });
    setCode("");
    setError(null);
  };

  return (
    <AuthShell
      title={step.kind === "totp" ? "Two-factor verification" : "Restaurant admin login"}
      subtitle={
        step.kind === "totp"
          ? step.setup
            ? "Set up your authenticator app, then enter the 6-digit code it shows."
            : "Enter the 6-digit code from your authenticator app."
          : "Sign in with your owner or manager account."
      }
      footer={
        <>
          New restaurant?{" "}
          <Link href="/admin/register" className="font-semibold text-orange-700 hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      {checking ? (
        <FullPageLoader label="Checking your session..." />
      ) : step.kind === "credentials" ? (
        <form onSubmit={submitCredentials} className="space-y-4" noValidate>
          {error ? <Notice kind="error">{error}</Notice> : null}
          <div>
            <label htmlFor="login-email" className={labelCls}>
              Email
            </label>
            <input
              id="login-email"
              type="email"
              autoComplete="username"
              className={inputCls}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="owner@restaurant.in"
              required
            />
          </div>
          <div>
            <label htmlFor="login-password" className={labelCls}>
              Password
            </label>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              className={inputCls}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </div>
          <Button type="submit" size="lg" className="w-full" loading={busy}>
            Sign in
          </Button>
        </form>
      ) : (
        <div className="space-y-4">
          {error ? <Notice kind="error">{error}</Notice> : null}

          {step.setup ? (
            <div className="space-y-3 rounded-xl border border-stone-200 bg-stone-50 p-4">
              <p className="text-sm font-semibold text-stone-900">1. Scan this QR in your authenticator app</p>
              <div className="flex justify-center">
                {/* QR endpoint challenge token se SVG return karta hai */}
                <img
                  src={`/api/auth/totp-qr?challenge=${encodeURIComponent(step.challengeToken)}`}
                  alt="Authenticator setup QR code"
                  className="h-48 w-48 rounded-lg border border-stone-200 bg-white"
                />
              </div>
              {step.secret ? (
                <div>
                  <p className="text-sm font-semibold text-stone-900">Or enter this key manually</p>
                  <div className="mt-1.5 flex items-center gap-2">
                    <code className="min-w-0 flex-1 break-all rounded-lg border border-stone-300 bg-white px-3 py-2 font-mono text-sm text-stone-900">
                      {step.secret}
                    </code>
                    <CopyButton value={step.secret} />
                  </div>
                </div>
              ) : null}
              <p className="text-sm font-semibold text-stone-900">2. Enter the code shown in the app</p>
            </div>
          ) : null}

          <form onSubmit={submitTotp} className="space-y-4" noValidate>
            <div>
              <label htmlFor="login-totp" className={labelCls}>
                6-digit authenticator code
              </label>
              <input
                id="login-totp"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={6}
                className={`${inputCls} text-center font-mono text-xl tracking-[0.5em]`}
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="000000"
              />
            </div>
            <Button type="submit" size="lg" className="w-full" loading={busy} disabled={code.length !== 6}>
              Verify and sign in
            </Button>
          </form>
          <button
            type="button"
            onClick={resetToCredentials}
            className="w-full rounded-lg py-2 text-sm font-medium text-stone-600 hover:bg-stone-100"
          >
            Start over
          </button>
        </div>
      )}
    </AuthShell>
  );
}
