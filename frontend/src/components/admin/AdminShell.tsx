"use client";
// Hinglish: admin ka auth guard + sidebar/top bar + mobile tabs. /api/auth/me se session check hota hai; 401 pe /admin/login.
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
import { Button, FullPageLoader, Modal, Notice } from "@/components/ui";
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

type NavIconName =
  | "home"
  | "orders"
  | "menu"
  | "tables"
  | "offers"
  | "reports"
  | "staff"
  | "kitchen"
  | "settings"
  | "more";

const NAV_ITEMS: { href: string; label: string; icon: NavIconName; ownerOnly?: boolean }[] = [
  { href: "/admin", label: "Overview", icon: "home" },
  { href: "/admin/orders", label: "Orders", icon: "orders" },
  { href: "/admin/menu", label: "Menu", icon: "menu" },
  { href: "/admin/tables", label: "Tables & QR", icon: "tables" },
  { href: "/admin/offers", label: "Offers", icon: "offers" },
  { href: "/admin/reports", label: "Reports", icon: "reports" },
  { href: "/admin/staff", label: "Staff", icon: "staff", ownerOnly: true },
  { href: "/admin/kitchen", label: "Kitchen devices", icon: "kitchen", ownerOnly: true },
  { href: "/admin/settings", label: "Settings", icon: "settings" },
];

// Mobile bottom bar mein sirf 4 primary destinations; baaki "More" sheet mein.
const PRIMARY_HREFS = ["/admin", "/admin/orders", "/admin/menu", "/admin/tables"];
const PRIMARY_TAB_LABELS: Record<string, string> = {
  "/admin": "Home",
  "/admin/orders": "Orders",
  "/admin/menu": "Menu",
  "/admin/tables": "Tables",
};

function isActivePath(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}

// Chhote inline icons — koi icon library nahi.
function NavIcon({ name, className }: { name: NavIconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {name === "home" ? (
        <>
          <path d="M3 10.5 12 3l9 7.5" />
          <path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5" />
        </>
      ) : null}
      {name === "orders" ? (
        <>
          <path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z" />
          <path d="M9 8h6M9 12h6" />
        </>
      ) : null}
      {name === "menu" ? (
        <>
          <path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5Z" />
          <path d="M4 19a2 2 0 0 1 2-2h13" />
          <path d="M9 8h6" />
        </>
      ) : null}
      {name === "tables" ? (
        <>
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </>
      ) : null}
      {name === "offers" ? (
        <>
          <path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z" />
          <circle cx="7.5" cy="7.5" r="1.25" />
        </>
      ) : null}
      {name === "reports" ? (
        <>
          <path d="M4 20h16" />
          <path d="M7 20v-6M12 20V9M17 20V4" />
        </>
      ) : null}
      {name === "staff" ? (
        <>
          <circle cx="9" cy="8" r="3" />
          <path d="M3 20a6 6 0 0 1 12 0" />
          <path d="M16 5.5a3 3 0 0 1 0 5.5" />
          <path d="M18 14.5a5 5 0 0 1 3 5.5" />
        </>
      ) : null}
      {name === "kitchen" ? (
        <>
          <rect x="3" y="4" width="18" height="12" rx="2" />
          <path d="M8 20h8M12 16v4" />
        </>
      ) : null}
      {name === "settings" ? (
        <>
          <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
          <circle cx="15" cy="7" r="2" />
          <circle cx="9" cy="17" r="2" />
        </>
      ) : null}
      {name === "more" ? (
        <>
          <circle cx="5" cy="12" r="1.25" />
          <circle cx="12" cy="12" r="1.25" />
          <circle cx="19" cy="12" r="1.25" />
        </>
      ) : null}
    </svg>
  );
}

export default function AdminShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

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
      <div className="flex min-h-dvh items-center justify-center bg-canvas">
        <FullPageLoader label="Checking your session..." />
      </div>
    );
  }

  if (status === "error" || !me || !contextValue) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas px-4">
        <div className="w-full max-w-md space-y-3 rounded-card border border-line bg-surface p-5">
          <h1 className="font-display text-[20px] font-semibold text-ink">Could not load the admin panel</h1>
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
  // Primary 4 tabs bottom bar mein; baaki sab "More" sheet mein.
  const primaryItems = PRIMARY_HREFS.map((href) => navItems.find((item) => item.href === href)).filter(
    (item): item is (typeof NAV_ITEMS)[number] => Boolean(item),
  );
  const secondaryItems = navItems.filter((item) => !PRIMARY_HREFS.includes(item.href));
  const moreActive = secondaryItems.some((item) => isActivePath(pathname, item.href));

  return (
    <AdminContext.Provider value={contextValue}>
      <div className="min-h-dvh bg-canvas text-ink">
        {/* Desktop sidebar */}
        <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-40 lg:flex lg:w-[232px] lg:flex-col lg:border-r lg:border-line lg:bg-surface">
          <div className="px-5 pb-5 pt-6">
            <div
              aria-hidden="true"
              className="flex h-8 w-8 items-center justify-center rounded-field bg-forest font-display text-base font-semibold text-canvas"
            >
              Q
            </div>
            <p className="mt-3 truncate font-display text-[20px] font-semibold leading-tight tracking-[-0.01em] text-ink">
              {restaurant.name}
            </p>
            <p className="mt-0.5 truncate text-xs text-muted">
              Admin · {user.name} ({user.role})
            </p>
          </div>
          <nav aria-label="Admin sections" className="flex-1 space-y-0.5 overflow-y-auto px-3 py-1">
            {navItems.map((item) => {
              const active = isActivePath(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`relative flex h-11 items-center gap-2.5 rounded-field px-3 text-[13.5px] font-medium transition-colors ${
                    active ? "bg-tint text-ink" : "text-muted hover:bg-canvas hover:text-ink"
                  }`}
                >
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-accent"
                    />
                  ) : null}
                  <NavIcon name={item.icon} className={`h-[18px] w-[18px] shrink-0 ${active ? "text-accent" : "text-muted"}`} />
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </nav>
          <div className="border-t border-line p-3">
            <p className="mb-2 truncate text-xs text-muted">
              {user.name} · {user.role}
            </p>
            <Button variant="secondary" size="sm" className="w-full" onClick={() => void logout()} loading={loggingOut}>
              Logout
            </Button>
          </div>
        </aside>

        <div className="lg:pl-[232px]">
          {/* Mobile top bar */}
          <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-line bg-canvas/90 px-4 backdrop-blur-md lg:hidden">
            <p className="truncate font-display text-[18px] font-semibold leading-tight tracking-[-0.01em] text-ink">
              {restaurant.name}
            </p>
            <Button variant="secondary" size="sm" onClick={() => void logout()} loading={loggingOut}>
              Logout
            </Button>
          </header>
          <main className="mx-auto w-full max-w-[1200px] px-4 pb-28 pt-5 lg:px-8 lg:pb-12 lg:pt-8">{children}</main>
        </div>

        {/* Mobile bottom tab bar */}
        <nav
          aria-label="Admin sections mobile"
          className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-canvas/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
        >
          <div className="grid h-[58px] grid-cols-5">
            {primaryItems.map((item) => {
              const active = isActivePath(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex flex-col items-center justify-center gap-1 text-[10.5px] font-medium transition-colors ${
                    active ? "text-accent" : "text-muted"
                  }`}
                >
                  <NavIcon name={item.icon} className="h-5 w-5" />
                  <span>{PRIMARY_TAB_LABELS[item.href] ?? item.label}</span>
                </Link>
              );
            })}
            <button
              type="button"
              onClick={() => setMoreOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={moreOpen}
              className={`flex flex-col items-center justify-center gap-1 text-[10.5px] font-medium transition-colors ${
                moreActive || moreOpen ? "text-accent" : "text-muted"
              }`}
            >
              <NavIcon name="more" className="h-5 w-5" />
              <span>More</span>
            </button>
          </div>
        </nav>

        <Modal open={moreOpen} onClose={() => setMoreOpen(false)} title="More" size="sm">
          <div className="space-y-0.5">
            {secondaryItems.map((item) => {
              const active = isActivePath(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMoreOpen(false)}
                  className={`flex min-h-12 items-center gap-3 rounded-field px-3 text-sm font-medium ${
                    active ? "bg-tint text-ink" : "text-ink hover:bg-canvas"
                  }`}
                >
                  <NavIcon name={item.icon} className={`h-5 w-5 shrink-0 ${active ? "text-accent" : "text-muted"}`} />
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </div>
          <div className="mt-2 border-t border-line pt-3">
            <p className="truncate text-xs text-muted">
              {user.name} · {user.role}
            </p>
            <Button
              variant="secondary"
              size="sm"
              className="mt-2 w-full"
              onClick={() => {
                setMoreOpen(false);
                void logout();
              }}
              loading={loggingOut}
            >
              Logout
            </Button>
          </div>
        </Modal>
      </div>
    </AdminContext.Provider>
  );
}
