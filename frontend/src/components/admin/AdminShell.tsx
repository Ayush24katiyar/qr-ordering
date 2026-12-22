"use client";
// Hinglish: admin ka auth guard + top bar + nav. /api/auth/me se session check hota hai; 401 pe /admin/login.
// Kya nahi karna: role check ko security mat samjho — yahan sirf nav hide hota hai, asli permission backend
// enforce karta hai. Login/register pages ko is shell ke andar mat daalo (warna redirect loop banega).

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Button, FullPageLoader, Notice } from "@/components/ui";
import { ApiError, api, errorMessage } from "@/lib/api";
import type { MeResponse, Restaurant, StaffUser } from "@/lib/types";

interface AdminContextValue {
  user: StaffUser;
  restaurant: Restaurant;
  refresh: () => Promise<void>;
  setRestaurant: (restaurant: Restaurant) => void;
}

const AdminContext = createContext<AdminContextValue | null>(null);

export function useAdmin(): AdminContextValue {
  const ctx = useContext(AdminContext);
  if (!ctx) throw new Error("useAdmin must be used inside AdminShell");
  return ctx;
}

const NAV_ITEMS: { href: string; label: string; ownerOnly?: boolean }[] = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/orders", label: "Orders" },
  { href: "/admin/menu", label: "Menu" },
  { href: "/admin/tables", label: "Tables & QR" },
  { href: "/admin/offers", label: "Offers" },
  { href: "/admin/reports", label: "Reports" },
  { href: "/admin/staff", label: "Staff", ownerOnly: true },
  { href: "/admin/kitchen", label: "Kitchen devices", ownerOnly: true },
  { href: "/admin/settings", label: "Settings" },
];

function isActivePath(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function AdminShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  const check = useCallback(async () => {
    try {
      const data = await api<MeResponse>("/api/auth/me");
      setMe(data);
      setStatus("ready");
      setLoadError(null);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setMe(null);
        router.replace("/admin/login");
        return;
      }
      if (error instanceof ApiError && error.status === 403) {
        setLoadError("This account cannot access the admin panel.");
      } else {
        setLoadError(errorMessage(error));
      }
      setStatus("error");
    }
  }, [router]);

  useEffect(() => {
    // Mount fetch ko next tick pe chalate hain (react-hooks/set-state-in-effect rule ko satisfy karne ke liye).
    const timer = window.setTimeout(() => {
      void check();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [check]);

  // api() helper admin routes pe 401 aane par yeh event bhejta hai — yahin se login redirect hota hai.
  useEffect(() => {
    const onUnauthorized = () => {
      setMe(null);
      router.replace("/admin/login");
    };
    window.addEventListener("admin:unauthorized", onUnauthorized);
    return () => window.removeEventListener("admin:unauthorized", onUnauthorized);
  }, [router]);

  const setRestaurant = useCallback((restaurant: Restaurant) => {
    setMe((prev) => (prev ? { ...prev, restaurant } : prev));
  }, []);

  const logout = useCallback(async () => {
    setLoggingOut(true);
    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch {
      // Logout API fail ho to bhi login screen pe bhej dete hain.
    }
    router.replace("/admin/login");
  }, [router]);

  const contextValue = useMemo<AdminContextValue | null>(() => {
    if (!me) return null;
    return { user: me.user, restaurant: me.restaurant, refresh: check, setRestaurant };
  }, [me, check, setRestaurant]);

  if (status === "loading" || (status === "ready" && !contextValue)) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-stone-100">
        <FullPageLoader label="Checking your session..." />
      </div>
    );
  }

  if (status === "error" || !me || !contextValue) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-stone-100 px-4">
        <div className="w-full max-w-md space-y-3 rounded-xl border border-stone-200 bg-white p-5">
          <h1 className="text-base font-semibold text-stone-900">Could not load the admin panel</h1>
          <Notice kind="error">{loadError ?? "Something went wrong."}</Notice>
          <div className="flex gap-2">
            <Button
              onClick={() => {
                setStatus("loading");
                void check();
              }}
            >
              Retry
            </Button>
            <Button variant="secondary" onClick={() => router.replace("/admin/login")}>
              Go to login
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const { user, restaurant } = me;
  const navItems = NAV_ITEMS.filter((item) => !item.ownerOnly || user.role === "owner");

  return (
    <AdminContext.Provider value={contextValue}>
      <div className="min-h-dvh bg-stone-100">
        <header className="sticky top-0 z-30 border-b border-stone-200 bg-white">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-stone-900">{restaurant.name}</p>
              <p className="truncate text-xs text-stone-500">
                Admin · {user.name} ({user.role})
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => void logout()} loading={loggingOut}>
                Logout
              </Button>
            </div>
          </div>
          <nav aria-label="Admin sections" className="border-t border-stone-100">
            <div className="no-scrollbar mx-auto flex max-w-7xl gap-1 overflow-x-auto px-2">
              {navItems.map((item) => {
                const active = isActivePath(pathname, item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={`flex h-11 shrink-0 items-center rounded-md px-3 text-sm font-medium transition-colors ${
                      active
                        ? "bg-orange-50 text-orange-700"
                        : "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </div>
          </nav>
        </header>
        <main className="mx-auto max-w-7xl px-4 py-5">{children}</main>
      </div>
    </AdminContext.Provider>
  );
}
