# QR Table Ordering — Frontend

Next.js (App Router, `src/` dir, TypeScript strict, Tailwind CSS v4) frontend for the QR table-ordering SaaS.
Core app screens only — no marketing landing page. `/` is the public guest table-number entry ("Order at your table"). Admin login is `/admin/login`.

## Run

```bash
npm install
npm run dev
# or
npm run build && npm run start
```

The browser only calls relative `/api/...` URLs. `next.config.ts` rewrites `/api/:path*` to
`${BACKEND_URL || "http://127.0.0.1:8000"}/api/:path*`, so the backend's HttpOnly session cookie and the
readable CSRF cookie stay same-origin (no CORS needed).

| Env var | Default | Purpose |
| --- | --- | --- |
| `BACKEND_URL` | `http://127.0.0.1:8000` | FastAPI backend origin used by the Next rewrite. Set it before `next build`/`next start` (or `next dev`). |

## Routes

- `/` — guest table-number entry ("Order at your table"); resolves the table number to `/t/[token]` (optional `?restaurant=<slug>`, flag `GUEST_TABLE_ENTRY_ENABLED`)
- Admin: `/admin/login`, `/admin/register`, `/admin` (overview), `/admin/orders`, `/admin/menu`, `/admin/tables`,
  `/admin/offers`, `/admin/reports`, `/admin/staff` (owner), `/admin/kitchen` (owner), `/admin/settings`
- Guest ordering: `/t/[token]` (`token` is the table's `qr_token`)
- Kitchen display: `/kitchen` (pair with the one-time code from Admin → Kitchen devices)
- `/privacy` — short guest privacy notice

## Structure

- `src/lib/`
  - `api.ts` — single fetch wrapper: `credentials: "include"`, per-area `X-CSRF-Token` from `admin_csrf` / `kitchen_csrf` /
    `guest_csrf`, FastAPI error parsing into `ApiError`, `admin:unauthorized` event on admin 401.
  - `types.ts` — API contract types (money is always integer paise, tax rates in basis points).
  - `money.ts` — paise ↔ ₹ helpers and Indian-grouped `Intl.NumberFormat` formatting.
  - `format.ts` — date/time/status label helpers; `sound.ts` — Web Audio beep for new kitchen orders; `print.ts` — table QR print popup.
- `src/components/ui.tsx` — small shared primitives (Button, Modal, Switch, Notice, badges, totals breakdown).
- `src/components/admin/` — `AdminShell`, `AuthShell`, `OrderDetail`, `MenuItemForm`, `OfferForm`.
- `src/components/guest/` — `TableEntryClient`, `GuestMenuClient`, `ItemSheet`, `CartSheet`, `OrderTrack`, `StatusTracker`, `Sheet`, `QtyStepper`, `ItemImage`.
- `src/components/kitchen/` — `KitchenClient`, `KitchenBoard`, `KitchenTicket`, `SoldOutPanel`.
- `src/app/` — routes; admin shell pages live in the `(shell)` route group.

## Notes

- No state library, no icon library, no UI kit: plain `fetch` + small hooks. `<img>` is used for backend-served QR SVGs and
  arbitrary dish photo URLs.
- Guest cart lives in `localStorage` under `qr_cart_<token>`; the guest session itself is the backend's HttpOnly cookie.
  No tokens are stored in `localStorage`.
- Guest checkout follows `otp_required` from `GET /api/guest/menu/{qr_token}`:
  - `false` (OTP-off pilot): the cart collects name + phone only (no OTP UI, no marketing checkbox) and **Place order**
    first calls `POST /api/guest/session/start` when there is no session (or when an order attempt returns 401), then
    places the order. A stale session is retried once with the same idempotency key.
  - `true` (OTP on): the SMS flow runs first (`otp/request` → `otp/verify`), then **Place order**.
  - A missing `otp_required` field is treated as `true`, so OTP is never bypassed by accident.
- Order placement uses one `crypto.randomUUID()` idempotency key per checkout attempt and reuses it on retry
  (including the OTP-off session-start retry).
- The backend caps a single cart line at 50 units and bulk table creation at 50 tables; the forms match those limits.

## Checks

```bash
npm run lint
npm run build
```
