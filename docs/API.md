# API Reference

Complete endpoint reference for the FastAPI backend in `backend/app/`. All paths below are exact; group prefix is shown in each heading.

## Base URLs and proxy

- Production frontend: <https://qr-ordering-ayush.vercel.app>
- Production backend direct: <https://qr-ordering-api-2eep.onrender.com> (health at `/api/health`)
- Local dev: `http://127.0.0.1:8000` (backend), `http://localhost:3000` (frontend)

The browser only calls same-origin relative `/api/*` URLs. Next.js rewrites `/api/:path*` to `${BACKEND_URL}/api/:path*`, so session and CSRF cookies stay same-origin. Direct backend calls must send an allowed `Origin` (from `FRONTEND_ORIGINS`) on unsafe requests.

## Conventions

- JSON bodies and responses. Errors are `{"detail": "..."}` with 400/401/403/404/409/422/503 as noted below.
- Money is integer paise; tax rates are basis points (bp). Clients send item ids, quantities, option ids and notes only; totals always come from the server quote/order.
- Tenant (`restaurant_id`) comes from the session, kitchen device or guest session/table, never from the client.
- `201` means created; `204` means no content. `POST /api/guest/orders` returns `201` for a new order and `200` on an idempotency replay (reusing another guest's key returns `409`).
- Auth is by area session cookie (see [Cookies and CSRF](#cookies-and-csrf)). "Admin cookie" means staff session (owner/manager); role notes appear per route.
- Status codes for common failures: `401` missing/invalid/expired session; `403` role/CSRF/Origin failure; `404` not found, inactive table, cross-tenant or disabled feature; `409` conflict; `422` validation.

## Page URL map

| Page | Path |
| --- | --- |
| Guest table-number entry ("Order at your table") | `/` (optional `?restaurant=<slug>`) |
| Guest menu/order for one table | `/t/<qr_token>` |
| Owner/manager login | `/admin/login` (password only while `ADMIN_TOTP_ENABLED=false`) |
| Owner signup | `/admin/register` (enabled for this deployment via `ALLOW_OWNER_SIGNUP=true`; rate-limited; set `false` to disable) |
| Admin shell and pages | `/admin`, `/admin/orders`, `/admin/menu`, `/admin/tables`, `/admin/offers`, `/admin/reports`, `/admin/staff` (owner), `/admin/kitchen` (owner), `/admin/settings` |
| Kitchen screen / pairing | `/kitchen` |
| Guest privacy notice | `/privacy` |

`/` calls `GET /api/guest/resolve-table` and navigates to the returned `guest_path` (`/t/<qr_token>`).

## Misc

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/health` | none | Runs `SELECT 1`; returns `{"status":"ok"}`, or `503` if the DB is unavailable. |

## Auth (`/api/auth`)

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/api/auth/register-owner` | none | `201`. Gated by `ALLOW_OWNER_SIGNUP` (enabled live via `true`; `403` when `false`); rate-limited 5/hour per IP. Anyone can create a restaurant account while enabled. |
| POST | `/api/auth/login` | none | Email + password; sets admin cookies, or returns a TOTP challenge when `ADMIN_TOTP_ENABLED=true`. |
| GET | `/api/auth/totp-qr` | none (challenge token) | TOTP setup QR during a login challenge; `404` when TOTP is disabled. |
| POST | `/api/auth/login/totp` | none | Completes TOTP login; `400` when TOTP is disabled. |
| POST | `/api/auth/logout` | admin cookie | Clears the admin session. |
| GET | `/api/auth/me` | admin cookie | Current staff user + restaurant. |
| POST | `/api/auth/change-password` | admin cookie | Changes password; revokes sessions. |

## Guest and public (`/api/guest`, `/api/public`)

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/guest/resolve-table?table=<name>&restaurant=<slug optional>` | none | Public table lookup gated by `GUEST_TABLE_ENTRY_ENABLED`. See details below. |
| GET | `/api/guest/menu/{qr_token}` | none | Active table only; includes `otp_required` and menu. |
| POST | `/api/guest/cart/quote` | none | Server-priced cart quote. |
| POST | `/api/guest/otp/request` | none | `400` when OTP is disabled; rate-limited. |
| POST | `/api/guest/otp/verify` | none | Verifies code and sets guest cookies. |
| POST | `/api/guest/session/start` | none | Direct table session when OTP is off; `400` when OTP is on; rate-limited. |
| GET | `/api/guest/orders` | guest cookie | Guest's orders for the session. |
| GET | `/api/guest/orders/{order_id}` | guest cookie | `404` for another guest's order. |
| POST | `/api/guest/orders` | guest cookie | Body includes `idempotency_key` (max 128 chars); `201` new / `200` replay; `409` if the key belongs to another guest. |
| POST | `/api/guest/orders/{order_id}/cancel` | guest cookie | Only while order is `placed`; `409` otherwise. |
| GET | `/api/public/qr/{qr_token}.svg` | none | Printable QR SVG for an active table. |

### `GET /api/guest/resolve-table`

- Query: `table` (required, 1–60 chars after trim; case-insensitive match) and optional `restaurant` (1–80 chars, restaurant slug).
- Flag: `GUEST_TABLE_ENTRY_ENABLED` (default `true`). When `false`, returns `404` `"Table number entry is disabled"`.
- Matches active tables only (`active=true`). Returns `404` for unknown/inactive tables and `409` when the name matches multiple tables (`detail` distinguishes multiple restaurants from multiple tables in one restaurant) or repeated across restaurants with `?restaurant` omitted.
- Per-IP rate limit: `guest_resolve_ip_limit` = 300 requests/hour.
- `200` response shape:

```json
{
  "qr_token": "GKbWgb-zCmr2Ml9L9RnvzQlI",
  "guest_path": "/t/GKbWgb-zCmr2Ml9L9RnvzQlI",
  "table": {"id": "…", "name": "T1", "area": "…"},
  "restaurant": {"name": "Demo Cafe", "slug": "demo-cafe"}
}
```

- Security trade-off: while enabled, anyone who knows/guesses an active table name can resolve its QR token and order at that table. Set `GUEST_TABLE_ENTRY_ENABLED=false` for QR/direct-link only.

## Kitchen (`/api/kitchen`)

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/api/kitchen/pair` | none | 8-digit one-time code, rate-limited; sets kitchen cookies. |
| GET | `/api/kitchen/me` | kitchen cookie | Current paired device/restaurant. |
| GET | `/api/kitchen/orders` | kitchen cookie | Active kitchen orders. |
| PATCH | `/api/kitchen/orders/{order_id}/status` | kitchen cookie | Advance order status. |
| PATCH | `/api/kitchen/orders/{order_id}/items/{item_id}` | kitchen cookie | Mark item ready. |
| GET | `/api/kitchen/menu` | kitchen cookie | Menu for availability toggles. |
| PATCH | `/api/kitchen/menu/items/{item_id}/availability` | kitchen cookie | Toggle item availability. |

## Admin (`/api/admin`)

All routes require a staff (admin) cookie and role; owner/manager unless noted. `owner only` routes require the owner role.

### Settings

| Method | Path | Role | Notes |
| --- | --- | --- | --- |
| GET | `/api/admin/settings` | owner/manager | Restaurant settings. |
| PATCH | `/api/admin/settings` | owner only | Update restaurant settings. |

### Menu

| Method | Path | Role | Notes |
| --- | --- | --- | --- |
| GET | `/api/admin/menu` | owner/manager | Categories, items, options/components. |
| POST | `/api/admin/categories` | owner/manager | `201`. |
| PATCH | `/api/admin/categories/{category_id}` | owner/manager | |
| DELETE | `/api/admin/categories/{category_id}` | owner/manager | `204`. |
| POST | `/api/admin/menu/items` | owner/manager | `201`. |
| PATCH | `/api/admin/menu/items/{item_id}` | owner/manager | |

### Tables

| Method | Path | Role | Notes |
| --- | --- | --- | --- |
| GET | `/api/admin/tables` | owner/manager | Tables + QR info. |
| POST | `/api/admin/tables` | owner/manager | `201`. |
| POST | `/api/admin/tables/bulk` | owner/manager | `201`; capped at 50 tables. |
| PATCH | `/api/admin/tables/{table_id}` | owner/manager | |
| POST | `/api/admin/tables/{table_id}/rotate-qr` | owner/manager | New token; revokes guest sessions/pending OTPs. |
| POST | `/api/admin/tables/{table_id}/close` | owner/manager | Blocked `409` while live orders exist. |

### Offers

| Method | Path | Role | Notes |
| --- | --- | --- | --- |
| GET | `/api/admin/offers` | owner/manager | |
| POST | `/api/admin/offers` | owner/manager | `201`. |
| PATCH | `/api/admin/offers/{offer_id}` | owner/manager | |

### Orders

| Method | Path | Role | Notes |
| --- | --- | --- | --- |
| GET | `/api/admin/orders?scope=active\|today\|all` | owner/manager | `scope` defaults to `active`; `all` caps at 100 rows. |
| GET | `/api/admin/orders/{order_id}` | owner/manager | |
| PATCH | `/api/admin/orders/{order_id}/status` | owner/manager | |
| POST | `/api/admin/orders/{order_id}/close` | owner/manager | Close as paid (cash default). |
| POST | `/api/admin/orders/{order_id}/manual-discount` | owner/manager | Recalculates from stored snapshots. |

### Staff (owner only)

| Method | Path | Role | Notes |
| --- | --- | --- | --- |
| GET | `/api/admin/staff` | owner only | |
| POST | `/api/admin/staff` | owner only | `201`. |
| PATCH | `/api/admin/staff/{user_id}` | owner only | |

### Kitchen devices (owner only)

| Method | Path | Role | Notes |
| --- | --- | --- | --- |
| POST | `/api/admin/kitchen/pairing-codes` | owner only | Creates an 8-digit one-time pairing code. |
| GET | `/api/admin/kitchen/devices` | owner only | |
| DELETE | `/api/admin/kitchen/devices/{device_id}` | owner only | `204`; revokes the device. |

### Reports

| Method | Path | Role | Notes |
| --- | --- | --- | --- |
| GET | `/api/admin/reports/summary?days=1..90` | owner/manager | `days` defaults to 7, bounded 1–90. |

## Cookies and CSRF

- `admin_session` (HttpOnly) + readable `admin_csrf` — `/api/admin/*` and `/api/auth/*` (except exempt login/register routes).
- `guest_session` (HttpOnly) + readable `guest_csrf` — `/api/guest/*`.
- `kitchen_session` (HttpOnly) + readable `kitchen_csrf` — `/api/kitchen/*`.

Rules (see `backend/app/core/middleware.py`):

- Unsafe `/api/*` methods (`POST`, `PUT`, `PATCH`, `DELETE`) check `Origin` (when present) against `FRONTEND_ORIGINS`, including exempt paths. A missing `Origin` is treated as a non-browser client.
- For non-exempt paths, when the area's session cookie is present, `X-CSRF-Token` must equal that area's CSRF cookie (double-submit). Session dependencies also compare `sha256(header)` with the session row's CSRF hash.
- CSRF-exempt paths (`CSRF_EXEMPT_PATHS`):
  - `/api/auth/register-owner`
  - `/api/auth/login`
  - `/api/auth/login/totp`
  - `/api/guest/otp/request`
  - `/api/guest/otp/verify`
  - `/api/guest/session/start`
  - `/api/kitchen/pair`

## Feature flags and env notes

- `GUEST_TABLE_ENTRY_ENABLED` — default `true`; enables `/api/guest/resolve-table` and the `/` table-number entry. Live flag is default `true`; set `false` for QR/direct-link only.
- `OTP_ENABLED` — default `false` in production; OTP request/verify are disabled (`400`) and `session/start` is the direct path.
- `ADMIN_TOTP_ENABLED` — default `false` in production; admin login is email + password only; `login/totp` returns `400` and `totp-qr` returns `404`.
- `ALLOW_OWNER_SIGNUP` — enabled for this deployment via `true` (live `/admin/register`); registration is rate-limited to 5 attempts/hour per IP and anyone can create a restaurant account while enabled. Set `false` to disable and create owners with `uv run python -m app.scripts.create_owner`.
- `TRUST_PROXY_HEADERS` — only `true` behind a trusted proxy; affects client-IP rate-limit buckets.
- Other production env: `APP_ENV=production`, `SESSION_COOKIE_SECURE=true`, `FRONTEND_ORIGINS`, `PUBLIC_APP_URL` (Vercel URL), `BACKEND_URL` (Vercel rewrite target = Render URL), `OTP_HASH_PEPPER` (strong secret).
