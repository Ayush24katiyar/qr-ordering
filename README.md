# QR Table Ordering

QR table-ordering SaaS for independent Indian restaurants and hotels. A guest scans the table QR, opens the public menu at `/t/[token]` (or enters the table number at `/`), builds a cart, enters name and phone, and places an order. The kitchen sees it at `/kitchen`. The owner or manager runs menu, tables, offers, staff and reports at `/admin/*`. In v1 the guest pays at the counter.

## Scope

### In v1

- Guest menu per table, cart, server-priced quote, name + phone checkout, order tracking, cancel while still `placed`.
- Guest table-number entry at `/`: the guest enters a table number (e.g. `T1`) to open that table's menu; `/api/guest/resolve-table` resolves active tables only (optional `?restaurant=<slug>` for multi-restaurant setups).
- Kitchen screen: pair a device, see active orders, accept/prepare/ready, mark items ready, toggle item availability.
- Admin: overview, orders (status, manual discount, close as paid), menu, tables + QR, offers, reports, staff, kitchen devices, settings.
- GST-inclusive or GST-exclusive pricing, offers, manual discount, round-off, daily sales rollups.
- Phone OTP flow exists in code but is off by default (`OTP_ENABLED=false`); the pilot runs on name + phone only.
- Admin login is email + password only while `ADMIN_TOTP_ENABLED=false` (current default); the TOTP setup/verify code stays in place and returns when `ADMIN_TOTP_ENABLED=true`.

### Deliberately out of v1

- No landing/marketing page: `/` is the public guest table-number entry ("Order at your table") that resolves an active table number to `/t/<qr_token>`; admin login is `/admin/login`. Set `GUEST_TABLE_ENTRY_ENABLED=false` for QR/direct-link only.
- No online payments: guest pays at the counter; staff close the order as paid.
- No AI, Pandas, inventory, loyalty or multi-branch.
- Public owner signup is enabled for this deployment via `ALLOW_OWNER_SIGNUP=true` (live `/admin/register`); registration is rate-limited to 5 attempts/hour per IP and anyone can create a restaurant account while enabled. Set `false` to disable (then create owners with `uv run python -m app.scripts.create_owner`).
- OTP is not the default path: SMS needs a paid provider and DLT registration.

## Repo layout

```
.
├── backend/                  FastAPI + SQLAlchemy + Alembic API
├── frontend/                 Next.js 16 App Router UI (guest, kitchen, admin)
├── compose.yml               Local Postgres 16 (container qr-ordering-db, port 55432)
├── docs/API.md               Endpoint reference: all routes, auth, cookies/CSRF, flags
├── docs/ARCHITECTURE.md      Maintainer guide: folder map, rules, security, money math
├── qr-ordering-owner-brief.md  Business/cost research note (separate, not developer docs)
└── .gitignore
```

## Live deployment

| Part | Where | URL / notes |
| --- | --- | --- |
| Frontend | Vercel project `qr-ordering-ayush` (Next.js) | https://qr-ordering-ayush.vercel.app |
| Backend | Render web service `qr-ordering-api` (free plan, Singapore) | https://qr-ordering-api-2eep.onrender.com, health at `/api/health` |
| Database | Neon Postgres via Vercel Marketplace (`qr-ordering-db`, free plan, Singapore) | connected to the Vercel project; backend holds pooled `DATABASE_URL` and direct `DIRECT_DATABASE_URL` |

- Vercel production env sets `BACKEND_URL` to the Render URL, so the Next `/api/*` rewrite proxies to FastAPI.
- Backend env: `APP_ENV=production`, `SESSION_COOKIE_SECURE=true`, `OTP_ENABLED=false`, `ADMIN_TOTP_ENABLED=false` (pilot; set `true` to require TOTP for admin login), `ALLOW_OWNER_SIGNUP=true` (public owner signup enabled; set `false` to disable and use `create_owner`), `GUEST_TABLE_ENTRY_ENABLED=true` (default; set `false` for QR/direct-link only), `TRUST_PROXY_HEADERS=true`, and `FRONTEND_ORIGINS` / `PUBLIC_APP_URL` set to the Vercel URL.
- Source lives in the single public repo `https://github.com/Ayush24katiyar/qr-ordering` (`main`). Render builds directly from it: branch `main`, root directory `backend` (build `pip install uv && uv sync --frozen --no-dev`; start `uv run --no-sync uvicorn app.main:app --host 0.0.0.0 --port $PORT`; health check `/api/health`).
- Live owner: `ayush24katiyar@gmail.com` (restaurant `Demo Cafe`, tables T1–T6). Credentials were shared separately. With `ADMIN_TOTP_ENABLED=false` (current default) login is email + password only; set the env var to `true` to restore the TOTP setup/verification step.
- Live links: guest table-number entry https://qr-ordering-ayush.vercel.app/ (enter `T1` → `/t/GKbWgb-zCmr2Ml9L9RnvzQlI`), direct table T1 https://qr-ordering-ayush.vercel.app/t/GKbWgb-zCmr2Ml9L9RnvzQlI, admin login https://qr-ordering-ayush.vercel.app/admin/login, kitchen https://qr-ordering-ayush.vercel.app/kitchen.
- Verified live (latest deploy): `/` 200 (guest table-number entry, no admin redirect), `/admin/login` 200, `/kitchen` 200; `GET /api/guest/resolve-table?table=T1` 200 → `/t/GKbWgb-zCmr2Ml9L9RnvzQlI`, unknown table 404; browser flow `/` → `T1` → Demo Cafe T1 menu; `/api/health` 200 through the proxy; guest menu with `otp_required=false`, cart quote, `session/start` with Secure cookies, order placed → tracked → cancelled (one cancelled smoke-test order remains in live data); admin password login 200 `status:"ok"` + `/api/auth/me` 200 + logout 200; table QR SVGs 200. The TOTP setup/verification path was also exercised earlier with `ADMIN_TOTP_ENABLED=true`.
- Free tier: the Render web service spins down after inactivity, so the first request after idle can take ~30–60 seconds. OTP stays off in production until a paid SMS provider and DLT registration are in place. The public table lookup is rate-limited to 300 requests/hour per IP.

### Redeploy

Frontend (Vercel CLI is linked to the project; production `BACKEND_URL` is already set):

```powershell
cd frontend
vercel --prod --yes
```

Git auto-deploy is not connected; `vercel git connect` can be added later.

Backend (commit and push to the public repo's `main`; Render builds from `backend/` and auto-deploys on push to `main`, or trigger a deploy manually):

```powershell
git push origin main
render deploys create srv-dcl43o61egvs73cg8mdg --confirm --wait
```

The Render CLI must be linked/authenticated first (`render whoami`).

Schema migrations on Neon (run from `backend/` against the direct URL): set `APP_ENV=production`, `DATABASE_URL` (pooled `postgresql+psycopg://` URL), `DIRECT_DATABASE_URL` (direct URL), `OTP_HASH_PEPPER`, `SESSION_COOKIE_SECURE=true`, `ALLOW_OWNER_SIGNUP=true`, `OTP_ENABLED=false`, `ADMIN_TOTP_ENABLED=false`, `GUEST_TABLE_ENTRY_ENABLED=true` and `OTP_PROVIDER=fast2sms` in the environment first, then:

```powershell
uv run alembic upgrade head
```

Never commit or paste real secrets in docs.

## Quick start (Windows PowerShell)

Run commands from the repo root unless a step says otherwise.

### Prereqs

- Python 3.13 and `uv`
- Node 20+ (built on Node 24) and `npm`
- Docker Desktop, or a Neon Postgres database

### 1. Start Postgres

```powershell
docker compose up -d
```

This starts `qr-ordering-db` (`postgres:16-alpine`) on `localhost:55432` with user/password `qr` and database `qr_ordering`.

If a manually created container named `qr-ordering-db` already exists, remove it first (`docker rm -f qr-ordering-db`) or change the container name/port in `compose.yml`.

### 2. Backend setup

```powershell
cd backend
Copy-Item .env.example .env   # only if .env is missing
uv sync
uv run alembic upgrade head
uv run python -m app.scripts.seed_demo
```

In this working copy `backend/.env` already exists and is configured for local Docker + dev (`APP_ENV=dev`, `DATABASE_URL=postgresql+psycopg://qr:qr@localhost:55432/qr_ordering`, `ALLOW_OWNER_SIGNUP=true`, `OTP_ENABLED=false`, `ADMIN_TOTP_ENABLED=false`). `.env.example` is the production template; if you copy it, override those values for local dev. `.env` is gitignored.

### 3. Run the API

```powershell
uv run fastapi dev
```

`fastapi dev` reads `[tool.fastapi] entrypoint = "app.main:app"` from `pyproject.toml` and binds `127.0.0.1:8000`. `uv run fastapi dev app/main.py` also works.

### 4. Run the frontend (new terminal)

```powershell
cd frontend
npm install
npm run dev
```

Open <http://localhost:3000>. Production check: `npm run build` then `npm run start`.

The browser only calls relative `/api/*`; Next rewrites proxy to `BACKEND_URL` (default `http://127.0.0.1:8000`), so cookies stay same-origin and CORS is not needed in normal use.

### URLs

| URL | What it is |
| --- | --- |
| `/` | Public guest table-number entry ("Order at your table"); resolves to `/t/<qr_token>`; optional `?restaurant=<slug>` |
| `/t/<qr_token>` | Guest menu and ordering for one table (QR code target) |
| `/admin/login` | Owner/manager email + password (TOTP step only when `ADMIN_TOTP_ENABLED=true`) |
| `/admin` | Admin shell (overview, orders, menu, tables, offers, reports, staff, kitchen devices, settings) |
| `/admin/register` | Owner signup form; enabled in production via `ALLOW_OWNER_SIGNUP=true` (rate-limited; set `false` to disable) |
| `/kitchen` | Kitchen screen; pairs with an 8-digit code |
| `/privacy` | Guest privacy notice |

`docs/API.md` lists every `/api/*` endpoint, auth/cookie rule and flag.

Live URL map:

| Page | Live URL |
| --- | --- |
| Guest table-number entry | https://qr-ordering-ayush.vercel.app/ |
| Direct table T1 | https://qr-ordering-ayush.vercel.app/t/GKbWgb-zCmr2Ml9L9RnvzQlI |
| Admin login (and `/admin` shell) | https://qr-ordering-ayush.vercel.app/admin/login |
| Kitchen | https://qr-ordering-ayush.vercel.app/kitchen |

The table QR link is `http://localhost:3000/t/<qr_token>`, listed in Admin → Tables & QR, which also shows an **Open** link per active table. The QR image encodes `PUBLIC_APP_URL` (default `http://localhost:3000`); set it to the LAN or public URL before printing so phones can open it.

### Demo seed

| Item | Value |
| --- | --- |
| Restaurant | `Demo Cafe` (slug `demo-cafe`), tables T1–T6, sample menu and offers |
| Owner | `owner@demo.local` / `Owner@12345` |
| Manager | `manager@demo.local` / `Manager@12345` |

- With the default `ADMIN_TOTP_ENABLED=false`, owner/manager login is email + password only. Set `ADMIN_TOTP_ENABLED=true` to restore TOTP: first login then shows a QR with any authenticator app (or the manual secret) and asks for the 6-digit code.
- `seed_demo` prints an 8-digit kitchen pairing code valid for 10 minutes. Admin → Kitchen devices (owner only) can generate another.
- Locked out of 2FA (only matters when `ADMIN_TOTP_ENABLED=true`): `uv run python -m app.scripts.reset_2fa owner@demo.local` (clears TOTP, revokes sessions and pending login challenges; next login sets TOTP up again).
- `seed_demo` is idempotent, refuses to run outside `dev`/`test`, and a fresh seed has T1–T6 and no orders.

## OTP switch

Current default is `OTP_ENABLED=false`:

- Guest enters name + phone; the UI calls `POST /api/guest/session/start` and gets a table session. No SMS, no DLT, no per-order message cost.
- The guest UI reads `otp_required` from the menu response; a missing flag is treated as OTP-required, not as a bypass.

To enable OTP later:

1. Get a Fast2SMS API key and complete DLT registration (costs and steps are in `qr-ordering-owner-brief.md`).
2. Set `OTP_ENABLED=true`, `OTP_PROVIDER=fast2sms`, `FAST2SMS_API_KEY=<key>`, and a strong `OTP_HASH_PEPPER` (already required outside dev; it also keys kitchen pairing code HMAC).
3. Restart the backend. The guest UI switches automatically from the menu's `otp_required` flag.

The existing OTP flow is a 6-digit code with 5-minute expiry, 5 attempts, 30-second resend cooldown, and rate limits. The Fast2SMS adapter uses `httpx` and is not live-tested without a real key.

## Admin TOTP switch

Current default is `ADMIN_TOTP_ENABLED=false`:

- Owner/manager login is email + password only. `POST /api/auth/login` returns `{status: "ok", user, restaurant}` and sets the `admin_session` (HttpOnly) + `admin_csrf` cookies directly; no TOTP secret or login challenge is created.
- While disabled, `POST /api/auth/login/totp` returns 400 and `GET /api/auth/totp-qr` returns 404.
- Trade-off: a stolen or reused password alone is enough to enter the admin panel. Keep strong unique passwords, `SESSION_COOKIE_SECURE=true`, and the existing login rate limits.

To enable TOTP later:

1. Set `ADMIN_TOTP_ENABLED=true` and restart the backend. No schema change or migration is needed.
2. Users without a saved TOTP secret go through setup on next login (`totp_setup_required` → QR/secret → 6-digit code → session). Users who already set up TOTP get `totp_required`. The QR is served only during first-time setup.
3. Recommended before wider production use. Lost authenticator: `uv run python -m app.scripts.reset_2fa <email>` still clears TOTP and forces fresh setup.

## Testing and checks

Create the test database once after `docker compose up -d` (tests use `qr_ordering_test`, never the dev DB):

```powershell
docker exec qr-ordering-db psql -U qr -d postgres -c "CREATE DATABASE qr_ordering_test"
```

Backend:

```powershell
cd backend
uv run pytest -q
uv run alembic check
```

Frontend:

```powershell
cd frontend
npm run lint
npm run build
```

Verified on this working copy:

- Backend: `43 passed`; `alembic check`: `No new upgrade operations detected.`
- Frontend: build succeeded with 17 routes in the route table (16 static, `/t/[token]` dynamic; `/` static prerendered as the guest table entry; `/icon.svg` included); lint reported 0 errors and 2 expected `<img>` warnings for backend-served SVG QR codes (TOTP setup QR when `ADMIN_TOTP_ENABLED=true`, and tables QR).
- Verification history from earlier builds: browser E2E 46 checks, no-OTP 8/8, OTP-on 6/6. This docs-only pass did not change code or re-run those browser checks.

## Admin roles and security

- Roles: `owner`, `manager`, and paired kitchen devices. There is no separate admin service; the admin panel is a role-gated UI over `/api/admin/*`.
- Every admin route checks session, role and tenant on the server. Hiding nav items in the UI is convenience, not security.
- Owner and manager can use orders, menu, offers, tables, reports and read settings. Owner-only: settings PATCH, staff management, and kitchen device pairing/revocation.
- Kitchen devices pair with an 8-digit one-time code (10-minute expiry) and hold a revocable device session. They cannot access admin routes.
- QR rotate immediately replaces the table token and revokes guest sessions plus pending OTPs for that table; old printed QR codes stop working. Table close is blocked while live orders exist, marks served unpaid orders paid and closed (cash by default), and ends guest sessions.
- Public owner signup is enabled for this deployment via `ALLOW_OWNER_SIGNUP=true` (live `/admin/register`). Registration is rate-limited to 5 attempts/hour per IP; while enabled, anyone can create a restaurant account. Set `ALLOW_OWNER_SIGNUP=false` to disable; then create owners with:

```powershell
uv run python -m app.scripts.create_owner --restaurant "Restaurant Name" --name "Owner Name" --email owner@example.com
```

  The command prompts for the password; it also creates a default `Menu` category.
- Sessions: admin idle 30 minutes and max 12 hours; guest session slides on a 2-hour idle window. Each area has an HttpOnly session cookie plus a readable CSRF cookie; unsafe requests send `X-CSRF-Token`.
- Admin login: email + password (Argon2id) with rate limits. TOTP is currently OFF by default (`ADMIN_TOTP_ENABLED=false`), so owner/manager login is password-only; set `ADMIN_TOTP_ENABLED=true` to restore the 6-digit authenticator step (first-login setup QR/secret, step-replay protection) — recommended before wider production use. With TOTP off, a stolen password alone is enough to sign in.

## Production notes

- Neon: `DATABASE_URL` uses the pooled `-pooler` host with `sslmode=require`; `DIRECT_DATABASE_URL` uses the direct host for `alembic upgrade head` (falls back to `DATABASE_URL` if unset).
- Backend env: `APP_ENV=production`, `SESSION_COOKIE_SECURE=true`, `FRONTEND_ORIGINS`, `PUBLIC_APP_URL`, strong `OTP_HASH_PEPPER`, `OTP_ENABLED=false` for the pilot, `ADMIN_TOTP_ENABLED=false` for the pilot (set `true` before wider production use), `ALLOW_OWNER_SIGNUP=true` (public owner signup enabled; set `false` to disable and use `create_owner`), `GUEST_TABLE_ENTRY_ENABLED=true` (default; set `false` for QR/direct-link only). Startup fails outside `dev`/`test` if dev defaults are left in place.
- `TRUST_PROXY_HEADERS=true` only behind a trusted Nginx that routes `/api/` directly to FastAPI and appends the real client IP as the rightmost `X-Forwarded-For` entry (for example `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`). Never expose FastAPI directly with trust enabled. Without such a proxy, per-IP rate-limit buckets collapse; per-email, per-phone+table and table buckets still apply.
- Frontend: set `BACKEND_URL=http://127.0.0.1:8000`, run `npm run build`, then `npm run start`. Standalone output is optional later.
- Hosting and cost numbers are in `qr-ordering-owner-brief.md` Part B (internal). Do not duplicate that table here. No Cloudflare at launch.

## Limits and known caveats

- With OTP off, anyone who has a table QR (or knows/guesses an active table name when guest table entry is on) can place orders under any name and phone number. Rate limits, staff cancel, table close and QR rotate still limit abuse; enable OTP if that trade-off is not acceptable for a site.
- Guest table-number entry (`GUEST_TABLE_ENTRY_ENABLED=true` by default at `/`): anyone who knows or guesses an active table name can resolve its QR token via `/` or `GET /api/guest/resolve-table` and order at that table. Lookups are rate-limited (300/hour per IP), match active tables only (case-insensitive, trimmed name), return 404 for unknown/inactive tables and 409 for duplicate table names (across restaurants or within one restaurant), and accept an optional `?restaurant=<slug>`. Set `GUEST_TABLE_ENTRY_ENABLED=false` for QR/direct-link only.
- With `ADMIN_TOTP_ENABLED=false` (default), admin accounts are protected by password only (plus rate limits, idle/absolute session expiry and CSRF). Set `ADMIN_TOTP_ENABLED=true` to require the authenticator code again; recommended before wider production use.
- The Fast2SMS live path is not verified with a real key and DLT account.
- Kitchen audio beep, QR print popup and clipboard copy depend on browser permissions and are not fully verified across browsers and devices.
- No online payments, inventory, loyalty, multi-branch or analytics beyond the built-in reports.
- Backend tests and `alembic check` need the local Postgres container running.

## Architecture

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the folder-by-folder map, feature recipes, security map, money rules, migration workflow and Hinglish working rules. See [docs/API.md](docs/API.md) for the complete endpoint, auth and cookie/CSRF reference.
