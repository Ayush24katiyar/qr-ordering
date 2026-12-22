"use client";
// Hinglish: naya restaurant + owner account banane ka form. Password kam se kam 10 characters.
// Success ke baad login page pe bhej dete hain (yahan koi auto-login nahi hota).

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import AuthShell from "@/components/admin/AuthShell";
import { Button, Notice, inputCls, labelCls } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function AdminRegisterPage() {
  const router = useRouter();
  const [restaurantName, setRestaurantName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const cleanRestaurant = restaurantName.trim();
    const cleanOwner = ownerName.trim();
    const cleanEmail = email.trim();
    if (!cleanRestaurant) return setError("Restaurant name is required.");
    if (!cleanOwner) return setError("Owner name is required.");
    if (!EMAIL_RE.test(cleanEmail)) return setError("Enter a valid email address.");
    if (password.length < 10) return setError("Password must be at least 10 characters.");

    setBusy(true);
    setError(null);
    try {
      await api<{ status: string }>("/api/auth/register-owner", {
        method: "POST",
        body: {
          restaurant_name: cleanRestaurant,
          owner_name: cleanOwner,
          email: cleanEmail,
          password,
        },
      });
      setDone(true);
      timerRef.current = window.setTimeout(() => router.replace("/admin/login"), 1800);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Create restaurant account"
      subtitle="Set up the owner login for your restaurant."
      footer={
        <>
          Already registered?{" "}
          <Link href="/admin/login" className="font-semibold text-orange-700 hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      {done ? (
        <div className="space-y-3 text-center">
          <Notice kind="success">Restaurant account created. Redirecting to sign in...</Notice>
          <Link href="/admin/login" className="inline-block text-sm font-semibold text-orange-700 hover:underline">
            Go to sign in now
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          {error ? <Notice kind="error">{error}</Notice> : null}
          <div>
            <label htmlFor="reg-restaurant" className={labelCls}>
              Restaurant name
            </label>
            <input
              id="reg-restaurant"
              type="text"
              autoComplete="organization"
              className={inputCls}
              value={restaurantName}
              onChange={(event) => setRestaurantName(event.target.value)}
              placeholder="e.g. Spice Route Kitchen"
              required
            />
          </div>
          <div>
            <label htmlFor="reg-owner" className={labelCls}>
              Owner name
            </label>
            <input
              id="reg-owner"
              type="text"
              autoComplete="name"
              className={inputCls}
              value={ownerName}
              onChange={(event) => setOwnerName(event.target.value)}
              placeholder="Your full name"
              required
            />
          </div>
          <div>
            <label htmlFor="reg-email" className={labelCls}>
              Email
            </label>
            <input
              id="reg-email"
              type="email"
              autoComplete="email"
              className={inputCls}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="owner@restaurant.in"
              required
            />
          </div>
          <div>
            <label htmlFor="reg-password" className={labelCls}>
              Password
            </label>
            <input
              id="reg-password"
              type="password"
              autoComplete="new-password"
              className={inputCls}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="At least 10 characters"
              minLength={10}
              required
            />
            <p className="mt-1 text-xs text-stone-500">Use at least 10 characters.</p>
          </div>
          <Button type="submit" size="lg" className="w-full" loading={busy}>
            Create account
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
