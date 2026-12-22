// Hinglish: yeh /api calls ka single gate hai. Cookies backend set karta hai (HttpOnly session + readable CSRF),
// unsafe methods pe area ke hisaab se CSRF cookie header me jaati hai. Kya nahi karna: localStorage me token
// mat rakho, CSRF cookie ka naam path se bahar guess mat karo, aur admin 401 pe yahin redirect mat karo
// (warna login page pe loop ban jayega — shell event sun ke redirect karta hai).

export class ApiError extends Error {
  status: number;
  detail: unknown;

  constructor(message: string, status: number, detail?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

export interface ApiOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
}

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const prefix = `${name}=`;
  for (const part of document.cookie.split(";")) {
    const entry = part.trim();
    if (!entry.startsWith(prefix)) continue;
    const raw = entry.slice(prefix.length);
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

function csrfCookieFor(path: string): string | null {
  const clean = path.split("?")[0];
  if (clean.startsWith("/api/admin") || clean.startsWith("/api/auth")) return "admin_csrf";
  if (clean.startsWith("/api/kitchen")) return "kitchen_csrf";
  if (clean.startsWith("/api/guest")) return "guest_csrf";
  return null;
}

function extractMessage(payload: unknown, status: number, statusText: string): string {
  if (typeof payload === "string" && payload.trim()) {
    // Proxy/HTML error page kabhi kabhi plain text me aata hai.
    return payload.trim().slice(0, 200);
  }
  if (payload && typeof payload === "object") {
    const detail = (payload as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail.trim()) return detail.trim();
    if (Array.isArray(detail)) {
      const parts = detail
        .map((entry) => {
          if (typeof entry === "string") return entry;
          if (entry && typeof entry === "object") {
            const msg = (entry as { msg?: unknown }).msg;
            if (typeof msg !== "string") return "";
            const loc = (entry as { loc?: unknown }).loc;
            const field =
              Array.isArray(loc) && loc.length > 0 ? String(loc[loc.length - 1]) : "";
            return field && field !== "body" ? `${field}: ${msg}` : msg;
          }
          return "";
        })
        .filter(Boolean);
      if (parts.length > 0) return parts.join("; ");
    }
    const message = (payload as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message.trim();
  }
  return statusText ? `${statusText} (${status})` : `Request failed (${status})`;
}

export function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

export function isApiError(error: unknown, status?: number): error is ApiError {
  return error instanceof ApiError && (status === undefined || error.status === status);
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Please try again.";
}

export async function api<T = unknown>(path: string, options: ApiOptions = {}): Promise<T> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = { Accept: "application/json" };
  const init: RequestInit = {
    method,
    credentials: "include",
    headers,
    signal: options.signal,
    cache: "no-store",
  };

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(options.body);
  }

  if (UNSAFE_METHODS.has(method)) {
    const cookieName = csrfCookieFor(path);
    if (cookieName) {
      const token = readCookie(cookieName);
      if (token) headers["X-CSRF-Token"] = token;
    }
  }

  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new ApiError(
      "Could not reach the server. Check your connection and try again.",
      0,
    );
  }

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (!response.ok) {
    if (
      response.status === 401 &&
      typeof window !== "undefined" &&
      path.startsWith("/api/admin")
    ) {
      window.dispatchEvent(new Event("admin:unauthorized"));
    }
    throw new ApiError(
      extractMessage(payload, response.status, response.statusText),
      response.status,
      payload,
    );
  }

  return payload as T;
}

/**
 * Idempotency key sirf checkout attempt ke liye — secure context na ho to bhi unique key milni chahiye.
 */
export function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `idem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
