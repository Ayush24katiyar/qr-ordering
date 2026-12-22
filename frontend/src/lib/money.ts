// Hinglish: paise <-> rupee display/input helpers. Server hamesha integer paise bhejta/leta hai;
// rounding sirf yahan UI boundary pe hoti hai. Float ko API payload me kabhi direct mat bhejo.

const inrFull = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const inrShort = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/** 123456 -> "₹1,234.56" (Indian grouping). */
export function formatPaise(paise: number | null | undefined): string {
  return inrFull.format((paise ?? 0) / 100);
}

/** Price pills / approx totals ke liye: poore rupee pe ".00" nahi dikhata. */
export function formatPaiseShort(paise: number | null | undefined): string {
  return inrShort.format((paise ?? 0) / 100);
}

/** Form input valid rupee amount hai? (0, 249, 249.5, 249.50 allowed; negative text allowed nahi). */
export function isValidRupeeInput(raw: string): boolean {
  const value = raw.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return false;
  return Number.isFinite(Number(value));
}

/** Rupee string/number -> integer paise. Invalid input pe NaN deta hai (caller pehle validate kare). */
export function rupeesToPaise(raw: string | number): number {
  const n = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isFinite(n)) return Number.NaN;
  return Math.round(n * 100);
}

/** 12050 -> "120.5", 12000 -> "120" — edit forms me prefill ke liye. */
export function paiseToRupeeInput(paise: number | null | undefined): string {
  const value = (paise ?? 0) / 100;
  return value
    .toFixed(2)
    .replace(/\.00$/, "")
    .replace(/(\.\d)0$/, "$1");
}

/** 500 -> "5%", 250 -> "2.5%". */
export function formatBp(bp: number | null | undefined): string {
  const pct = (bp ?? 0) / 100;
  return `${Number.isInteger(pct) ? pct : pct.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}%`;
}

/** Non-digits hata ke 10-digit phone. */
export function cleanPhone(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, 10);
}

/** Indian mobile: 10 digits, pehla digit 6-9 (backend bhi yahi rule lagata hai). */
const INDIAN_MOBILE_RE = /^[6-9]\d{9}$/;

export function isValidIndianMobile(raw: string): boolean {
  return INDIAN_MOBILE_RE.test(raw);
}
