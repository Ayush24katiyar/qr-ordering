# Architecture

Maintainer guide for this repo. Hinglish + English, same style as the code comments. Padhne ke baad tumhe pata hona chahiye ki code kahan jaata hai, kahan nahi jaata, aur security/money rules kya hain.

## Principles

- **Boring monolith.** Ek FastAPI app, ek Next.js app, ek Postgres. Naya service tab banao jab actually zarurat ho, pehle nahi.
- **Modular by business area.** Auth, guest, kitchen, admin, menu, orders, offers, reports, tables. Folder aur router business area se match karte hain.
- **Thin routes, services for logic.** Route request parse karta hai, auth/tenant dependency leta hai, service call karta hai, response deta hai. Pricing, order creation, rollups, reports services me rehte hain.
- **Server-side money math.** Bill hamesha server quote/order se aata hai. Client sirf item ids, quantities, option ids aur notes bhejta hai.
- **Tenant from session.** `restaurant_id` hamesha staff session, kitchen device ya guest session/table se aata hai. Client se kabhi nahi.
- **Paise are integers.** Sab amount integer paise me; tax basis points (bp) me (500 = 5%).
- **Comments explain why.** Docstrings me short "Kya karta hai / Kya nahi karna" rakho. Obvious line-by-line comments mat likho.
- **Fail closed.** Missing `otp_required`, missing session, expired challenge, revoked device, wrong role: sab deny.

## Kya nahi karna (hard rules)

- No microservices, no second admin API, no Kubernetes.
- No landing/marketing page; `/` is the guest table-number entry (`TableEntryClient`, `GUEST_TABLE_ENTRY_ENABLED`), not an admin redirect. Admin login lives at `/admin/login`.
- Client ke bheje price, total, discount, role ya `restaurant_id` par kabhi bharosa mat karo.
- Secrets, tokens, OTP codes, passwords ya poore phone numbers code/logs/audit details me mat likho.
- Tokens, challenge tokens ya passwords `localStorage`/`sessionStorage` me mat rakho. Guest cart hi localStorage me jaata hai.
- Pricing, GST ya discount ka maths frontend me copy-paste mat karo; `/api/guest/cart/quote` hi source hai.
- Production DB me manual SQL edits mat karo; har schema change Alembic migration se aaye.
- Old applied migration ko edit mat karo; naya migration banao.
- Existing CSRF middleware, rate limits, role dependencies ya tenant filters ko bypass mat karo.

## Backend map (`backend/app/`)

### `core/`

- Kya karta hai: settings (`config.py`), SQLAlchemy engine/session (`db.py`), Argon2id/TOTP/token/cookie/OTP HMAC helpers (`security.py`), CSRF + Origin middleware (`middleware.py`), DB-backed rate limiting (`rate_limit.py`).
- Kab yahan code daalo: naya env setting, shared crypto/cookie helper, cross-cutting request guard.
- Kya nahi karna: pricing/orders business rules yahan mat daalo; secrets hardcode mat karo; middleware/rate-limit checks hatao mat.

### `models/`

- Kya karta hai: SQLAlchemy 2 declarative tables, constraints aur naming conventions. Files: `restaurant`, `user`, `menu`, `offer`, `table`, `guest`, `kitchen`, `order`, `ops`, `base`.
- Kab yahan code daalo: naya table/column/constraint chahiye. `models/__init__.py` me naya model import karo taaki Alembic ko mile.
- Kya nahi karna: money float me mat rakho; naive datetime (`datetime.utcnow`) mat use karo; model methods me business logic mat bharo.

### `schemas/`

- Kya karta hai: Pydantic v2 request/response contracts. `admin.py`, `auth.py`, `guest.py`, `kitchen.py`, `reports.py`.
- Kab yahan code daalo: naya endpoint field/response shape. Bounds (tax bp 0..5000, percent 1..100) yahin lagao.
- Kya nahi karna: request me `restaurant_id`, `role`, price/total accept mat karo; password ya full phone response me mat bhejo.

### `services/`

- Kya karta hai: reusable business logic. `pricing.py` (single source of truth), `orders.py` (order numbering, idempotent creation, rollups, detail builders), `reports.py`, `otp_provider.py` (dev/Fast2SMS adapter), `qr.py` (segno SVG), `audit.py`, `accounts.py` (session revoke, challenge consume).
- Kab yahan code daalo: logic jo ek se zyada route use kare, ya jo money/state change kare.
- Kya nahi karna: HTTP request/response objects service me mat ghusao; pricing rules ko route ya frontend me duplicate mat karo.

### `api/`

- Kya karta hai: thin FastAPI routers. `auth.py` (`/api/auth`), `guest.py` (`/api/guest` + public `/api/public`, including `resolve-table` table-number lookup), `kitchen.py` (`/api/kitchen`), `deps.py` (DB, staff/guest/kitchen auth, `require_roles`, per-session CSRF), `admin/` (`/api/admin/*`).
- `api/admin/*`: `menu.py`, `tables.py`, `offers.py`, `orders.py`, `reports.py`, `settings.py`, `staff.py`, `kitchen_devices.py`; `__init__.py` sabko `/api/admin` parent router me jodta hai.
- Kab yahan code daalo: naya endpoint. Har admin route par `require_roles(...)` aur `ctx.restaurant.id` scope lagao; mutation par `write_audit` aur commit.
- Kya nahi karna: role check skip mat karo; doosre tenant ka object milne par 403 nahi, 404 do; route me SQL-heavy logic ya pricing mat likho.

### `scripts/`

- Kya karta hai: CLI operations. `create_owner.py` (production-safe restaurant + owner + default Menu category, password `getpass` se), `seed_demo.py` (dev/test demo data + pairing code; production me abort), `reset_2fa.py` (TOTP clear + sessions/challenges revoke; `ADMIN_TOTP_ENABLED=true` hone par locked-out user ke liye).
- Kab yahan code daalo: admin CLI task, one-off backfill, local/demo setup.
- Kya nahi karna: `seed_demo` production me mat chalao; password ko argv/env/log me mat lo; script me naya business rule copy mat karo.

### `alembic/`

- Kya karta hai: migrations. `env.py` `settings.migration_database_url` use karta hai: `DIRECT_DATABASE_URL` agar set hai, warna `DATABASE_URL`.
- Kab yahan code daalo: model change ke baad autogenerate migration.
- Kya nahi karna: old migration edit mat karo; generated migration ko review kiye bina commit mat karo.

### `tests/`

- Kya karta hai: pytest suite (`test_pricing.py`, `test_api_flow.py`). `conftest.py` app import se pehle test env set karta hai, `qr_ordering_test` par schema banata hai aur har test se pehle tables truncate karta hai.
- Kab yahan code daalo: har bug fix aur feature ke saath test.
- Kya nahi karna: dev DB `qr_ordering` par tests mat chalao; env vars app import ke baad set mat karo.

### Key files

| File | Responsibility |
| --- | --- |
| `services/pricing.py` | Item/option validation, offers, discount allocation, GST inclusive/exclusive, round-off, manual discount recalc |
| `api/deps.py` | Staff/guest/kitchen contexts, `require_roles`, idle/expiry checks, session-row CSRF hash check |
| `core/middleware.py` | Origin allowlist on unsafe `/api/*` requests, per-area double-submit CSRF cookie/header check, exempt paths |
| `core/rate_limit.py` | Fixed-window DB rate limits, cooldown helper, client IP (socket or rightmost XFF when trusted) |
| `services/orders.py` | Daily order numbering, idempotent order creation, locked daily rollup refresh, detail builders |
| `services/otp_provider.py` | 6-digit OTP generation, dev logging (dev only), Fast2SMS HTTP adapter |
| `services/qr.py` | Guest URL from `PUBLIC_APP_URL` + segno SVG QR |
| `scripts/create_owner.py` | Owner + restaurant setup from CLI (alternative when `ALLOW_OWNER_SIGNUP=false`) |
| `scripts/seed_demo.py` | Local demo restaurant, users, menu, offers, tables T1–T6, fresh pairing code |
| `scripts/reset_2fa.py` | TOTP reset + revoke sessions/challenges for one staff email (used when `ADMIN_TOTP_ENABLED=true`) |

## Frontend map (`frontend/src/`)

### `app/`

- Kya karta hai: Next.js 16 App Router routes. `/` is the public guest table-number entry wrapping `TableEntryClient` (resolves table number via `/api/guest/resolve-table` to `/t/<token>`); `/t/[token]` is a thin client wrapper around `GuestMenuClient`; `/kitchen` wraps `KitchenClient`; `/privacy` is the guest notice; `/admin/login` and `/admin/register` sit outside the shell; `/admin/(shell)/*` uses `AdminShell` and contains `page` (overview), `orders`, `menu`, `tables`, `offers`, `reports`, `staff`, `kitchen`, `settings`.
- Kab yahan code daalo: naya route/page. Page ko thin rakho; data fetching aur interactions client components me.
- Kya nahi karna: landing page mat banao; login/register ko `(shell)` ke andar mat daalo (redirect loop); server-side guest menu fetch mat add karo (QR scan par static shell fast khule).

### `components/guest/`

- Kya karta hai: `TableEntryClient` (guest table-number entry at `/`; calls `/api/guest/resolve-table` and navigates to `guest_path`), `GuestMenuClient` (menu load, cart, server quote, checkout modes, order polling, tracking switch), `CartSheet`, `ItemSheet`, `OrderTrack`, `StatusTracker`, `QtyStepper`, `Sheet`, `ItemImage`.
- Kab yahan code daalo: guest menu/cart/checkout/tracking UI change.
- Kya nahi karna: bill khud calculate mat karo; `guestVerified` bina verified session/200 ke true mat karo; `otp_required` missing ho to OTP-off mat maano; localStorage me sirf cart (`qr_cart_<token>`) rakho, tokens kabhi nahi; polling cleanup (interval + listeners) bhoolna mat.

### `components/admin/`

- Kya karta hai: `AdminShell` (auth guard via `/api/auth/me`, top bar, nav, owner-only items), `AuthShell`, `MenuItemForm`, `OfferForm`, `OrderDetail`.
- Kab yahan code daalo: admin forms/modals/shell changes.
- Kya nahi karna: UI role hiding ko security mat samjho; admin 401 redirect `api.ts` me mat karo (shell sunta hai, warna login loop).

### `components/kitchen/`

- Kya karta hai: `KitchenClient` (pairing gate + `/api/kitchen/me`), `KitchenBoard` (active orders polling, updates), `KitchenTicket`, `SoldOutPanel`.
- Kab yahan code daalo: kitchen screen behavior/UI.
- Kya nahi karna: pairing code ya device token localStorage me mat rakho; kitchen UI me prices/totals mat dikhao.

### `components/ui.tsx`

- Kya karta hai: shared primitives (Button, Notice, Modal, Switch, badges, TotalsBreakdown, PageHeader, etc.).
- Kab yahan code daalo: ek se zyada screens ka generic UI element.
- Kya nahi karna: feature-specific API calls yahan mat daalo.

### `lib/`

- `api.ts`: single fetch gate; `/api/*` relative calls, `credentials: "include"`, area ke hisaab se `X-CSRF-Token` header (`admin_csrf`, `kitchen_csrf`, `guest_csrf`), `ApiError` parsing. Kya nahi: tokens localStorage me; CSRF header ka area galat.
- `types.ts`: backend contract ke TS types. Naya field pehle backend contract me add karo.
- `money.ts`: paise <-> rupee display/input helpers. Rounding sirf UI boundary par.
- `format.ts`: date/time/status labels.
- `sound.ts`: Web Audio kitchen beep; `AudioContext` user gesture ke baad hi unlock hota hai.
- `print.ts`: QR print popup; table name/area HTML escape karke daalo.
- Kya nahi karna: pricing/GST maths duplicate mat karo; formatted strings ko server ko wapas parse karke mat bhejo; `localStorage` me token/challenge mat rakho.

## Naya feature kahan add karein

### Menu field

1. Model column in `models/menu.py` (+ migration).
2. Schemas in `schemas/admin.py` (and guest schema if exposed).
3. Admin serializer/route in `api/admin/menu.py`; guest serializer in `api/guest.py` menu response.
4. If it affects the bill, update `services/pricing.py` only; add tests in `tests/test_pricing.py`.
5. Backend test in `tests/test_api_flow.py`; TS type in `lib/types.ts`; form/UI in `components/admin/MenuItemForm.tsx` and guest component.

### Admin page

1. Backend route in `api/admin/<area>.py` (or a new module included in `api/admin/__init__.py`). Use `require_roles(...)`, scope every query by `ctx.restaurant.id`, and call `write_audit` for mutations.
2. Frontend page under `app/admin/(shell)/<name>/page.tsx`; add nav entry in `components/admin/AdminShell.tsx` (`ownerOnly` if needed).
3. Types in `lib/types.ts`; API checks in `tests/test_api_flow.py`.

### Guest flow change

1. Route in `api/guest.py` with `GuestContext` where a session is needed.
2. Quote/order logic in `services/pricing.py` or `services/orders.py`; snapshot new fields on `Order`/`OrderItem` if the bill or kitchen needs them.
3. Pricing tests in `tests/test_pricing.py`, flow test in `tests/test_api_flow.py`.
4. UI in `components/guest/GuestMenuClient.tsx` / `CartSheet.tsx`. Client never sends totals.

### Background job

v1 me Celery/Redis mat lao. One-off ya periodic kaam ke liye `app/scripts/` me management script banao aur cron/scheduler se chalao. Daily rollups request path me refresh hote hain; rate-limit pruning lazy hai.

## Security map

- **Admin access:** email + password (Argon2id). With `ADMIN_TOTP_ENABLED=false` (current default) `POST /api/auth/login` returns `{status:"ok", user, restaurant}` and issues the `admin_session` HttpOnly cookie + readable `admin_csrf` directly; no TOTP secret or `LoginChallenge` is created, and `/api/auth/login/totp` (400) and `/api/auth/totp-qr` (404) stay disabled. With `ADMIN_TOTP_ENABLED=true` a short-lived login challenge -> TOTP step (first login setup QR + manual secret; later logins `totp_required`) is required before the session is issued. Session row stores token hash and CSRF hash. Idle 30 minutes, absolute 12 hours. Password change/reset/disable consumes open challenges and revokes sessions. Trade-off: flag off = password-only admin access (plus rate limits, session expiry and CSRF); `true` is recommended before wider production use.
- **Kitchen pairing:** owner generates 8-digit one-time code (10-minute expiry, HMAC-hashed with `OTP_HASH_PEPPER`); `/api/kitchen/pair` exchanges it for a device session (`kitchen_session`/`kitchen_csrf`). Owner can revoke devices; revoked devices get 401.
- **Guest session:** OTP-off `session/start` needs name + valid Indian phone + active table; OTP-on uses `/otp/request` + `/otp/verify`. Session cookies (`guest_session`/`guest_csrf`) are sliding 2 hours; inactive table or revoked session fails.
- **Guest table-number entry:** `GET /api/guest/resolve-table?table=<name>&restaurant=<slug optional>` is public (GET, no session), gated by `GUEST_TABLE_ENTRY_ENABLED` (default `true`); `false` returns 404. It trims/case-folds the table name, matches active tables only, returns `{qr_token, guest_path, table:{id,name,area}, restaurant:{name,slug}}`, 404 for unknown/inactive, and 409 for duplicate names (across restaurants or within one restaurant). Per-IP limit `guest_resolve_ip_limit` (300/hour). Trade-off: when enabled, knowing/guessing an active table name reveals its QR token and allows ordering at that table; set the flag `false` for QR/direct-link only.
- **CSRF:** unsafe `/api/*` requests check Origin against `FRONTEND_ORIGINS` (when Origin is present) and double-submit `X-CSRF-Token` == area CSRF cookie; session dependencies also compare `sha256(header)` with the session row's `csrf_hash`. Exempt paths: register-owner, login, login/totp, otp request/verify, session start, kitchen pair. Each area only checks its own cookie pair.
- **Rate limits and proxy trust:** DB fixed-window buckets on login (IP + email), TOTP, registration, OTP request/verify, guest session start (IP, table, phone+table), guest table lookup (IP, 300/hour), kitchen pairing (IP + global). Client IP is the socket IP unless `TRUST_PROXY_HEADERS=true`, then the rightmost `X-Forwarded-For` entry (appended by our trusted proxy).
- **TOTP replay (when `ADMIN_TOTP_ENABLED=true`):** verification accepts a small window, rejects steps ahead of the current step, stores the used time step in `totp_last_used_step`, and rejects any step `<=` the stored one (including future-window reuse). `reset_2fa` clears the step too.
- **QR rotate:** new random token replaces the old one and revokes the table's guest sessions + pending OTPs in one transaction; old printed QR dies immediately.
- **Table close:** blocked with 409 while `placed`/`accepted`/`preparing`/`ready` orders exist; served unpaid orders become paid + closed (cash default); guest sessions and pending OTPs for the table are revoked/consumed.
- **Tenant scoping:** staff/guest/kitchen dependencies resolve restaurant from session/device; object lookups include `restaurant_id` (or guest/table ownership) and return 404 on mismatch.
- **Audit log:** `write_audit` adds a row in the same transaction as the mutation; details carry field names/ids, never secrets or full phone numbers.
- **Idempotency:** order creation is keyed by `(restaurant_id, idempotency_key)`; replay returns the existing order, and reusing another guest's key returns 409.

## Data and money rules

- Money is integer paise everywhere; tax rates are basis points. `prices_tax_inclusive` is per restaurant; item `tax_rate_bp` overrides the restaurant default.
- Offers: one offer per order. Coded offers apply only when the guest enters the code; otherwise the best qualifying code-less offer auto-applies. Discount never exceeds subtotal.
- Discount allocation: proportional to each line's gross, integer floor per line, remainder distributed by largest fractional remainder (tie by line index).
- Inclusive GST: `tax = round_half_up(after_discount * rate, 10000 + rate)`, `taxable = after_discount - tax`, line total = `after_discount`.
- Exclusive GST: `tax = round_half_up(after_discount * rate, 10000)`, `taxable = after_discount`, line total = `after_discount + tax`.
- Bill total is rounded half-up to the nearest rupee; `round_off_paise = total - (taxable + tax)`. CGST = `tax // 2`, SGST = remainder.
- Manual discount recalculates from stored order snapshots: the fixed offer discount stays, manual discount is capped so total discount never exceeds subtotal.
- Snapshots on `Order`: guest name/phone, offer name/code, tax mode, all totals and status timestamps. On `OrderItem`: item/category name, unit price, options, notes, tax rate, line gross/discount/taxable/tax/total. Menu edits never rewrite old orders.
- Daily rollups: one row per restaurant per local business date. Refresh ensures the row, locks it with `FOR UPDATE`, then reads that day's orders; cancelled orders are counted separately and excluded from sales.
- Order numbers: `{table_code}-{seq:04d}` per restaurant per local day; the counter row is locked `FOR UPDATE`, with one retry when two first orders race to create it.

## Migrations

```powershell
cd backend
uv run alembic revision --autogenerate -m "short description"
# review the generated file: server defaults/backfill for existing rows, constraints, indexes
uv run alembic upgrade head
uv run alembic check
uv run pytest -q
```

- Never edit an old migration. Add a new one.
- `DIRECT_DATABASE_URL` (Neon direct host) is used for migrations when set; the app itself uses the pooled `DATABASE_URL`.
- `alembic check` must report no new upgrade operations before you finish.

## Research references

- uv projects: <https://docs.astral.sh/uv/guides/projects/>
- FastAPI CLI: <https://fastapi.tiangolo.com/fastapi-cli/>
- SQLAlchemy 2 ORM declarative tables: <https://docs.sqlalchemy.org/en/21/orm/declarative_tables.html>
- Alembic autogenerate: <https://alembic.sqlalchemy.org/en/latest/autogenerate.html>
- Neon connection pooling: <https://neon.com/docs/connect/connection-pooling>
- psycopg3 prepare: <https://www.psycopg.org/psycopg3/docs/advanced/prepare.html>
- Next.js rewrites: <https://nextjs.org/docs/app/api-reference/config/next-config-js/rewrites>
- Next.js 16 upgrade: <https://nextjs.org/docs/app/guides/upgrading/version-16>
- OWASP password storage: <https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html>
- OWASP CSRF prevention: <https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html>
- PyOTP: <https://pyauth.github.io/pyotp/>
- pydantic-settings: <https://docs.pydantic.dev/latest/concepts/pydantic_settings/>
