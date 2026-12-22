# QR Table Ordering

QR table-ordering SaaS for independent Indian restaurants and hotels. A guest scans the table QR, opens the public menu at `/t/[token]`, builds a cart, enters name and phone, and places an order. The kitchen sees it at `/kitchen`. The owner or manager runs menu, tables, offers, staff and reports at `/admin/*`. In v1 the guest pays at the counter.

## Scope

### In v1

- Guest menu per table, cart, server-priced quote, name + phone checkout, order tracking, cancel while still `placed`.
- Kitchen screen: pair a device, see active orders, accept/prepare/ready, mark items ready, toggle item availability.
- Admin: overview, orders (status, manual discount, close as paid), menu, tables + QR, offers, reports, staff, kitchen devices, settings.
- GST-inclusive or GST-exclusive pricing, offers, manual discount, round-off, daily sales rollups.
- Phone OTP flow exists in code but is off by default (`OTP_ENABLED=false`); the pilot runs on name + phone only.

### Deliberately out of v1

- No landing page: `/` redirects to `/admin/login`.
- No online payments: guest pays at the counter; staff close the order as paid.
- No AI, Pandas, inventory, loyalty or multi-branch.
- No public owner signup in production (`ALLOW_OWNER_SIGNUP=false`); first owner is created by CLI.
- OTP is not the default path: SMS needs a paid provider and DLT registration.

## Repo layout

```
.
├── backend/                  FastAPI + SQLAlchemy + Alembic API
├── frontend/                 Next.js 16 App Router UI (guest, kitchen, admin)
├── compose.yml               Local Postgres 16 (container qr-ordering-db, port 55432)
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
- Backend env: `APP_ENV=production`, `SESSION_COOKIE_SECURE=true`, `OTP_ENABLED=false`, `ALLOW_OWNER_SIGNUP=false`, `TRUST_PROXY_HEADERS=true`, and `FRONTEND_ORIGINS` / `PUBLIC_APP_URL` set to the Vercel URL.
- Source lives in the private repo `Ayush24katiyar/qr-ordering-ayush` (`main`). Render's GitHub App could not read that repo, so Render builds from the backend-only public mirror `Ayush24katiyar/qr-ordering-api-deploy` (`main`, `backend/` tree only, no `.env`). If Render is later granted access to the private repo, point the Render service at it and delete the mirror.
- Live owner: `ayush24katiyar@gmail.com` (restaurant `Demo Cafe`, tables T1–T6). Credentials were shared separately; first login requires TOTP setup.
- Sample guest link: https://qr-ordering-ayush.vercel.app/t/GKbWgb-zCmr2Ml9L9RnvzQlI
- Verified live: `/` → 307 `/admin/login`, `/api/health` 200 through the proxy, guest menu with `otp_required=false`, cart quote, `session/start` with Secure cookies, order placed → tracked → cancelled (one cancelled smoke-test order remains in live data), admin login `totp_setup_required`, TOTP setup and table QR SVGs 200.
- Free tier: the Render web service spins down after inactivity, so the first request after idle can take ~30–60 seconds. OTP stays off in production until a paid SMS provider and DLT registration are in place.

### Redeploy

Frontend (Vercel CLI is linked to the project; production `BACKEND_URL` is already set):

```powershell
cd frontend
vercel --prod --yes
```

Git auto-deploy is not connected; `vercel git connect` can be added later.

Backend (commit to private `main`, then update the mirror; Render auto-deploys on push to the mirror's `main`):

```powershell
git subtree split --prefix=backend -b deploy-api
git push --force https://github.com/Ayush24katiyar/qr-ordering-api-deploy.git deploy-api:main
```

Schema migrations on Neon (run from `backend/` against the direct URL): set `APP_ENV=production`, `DATABASE_URL` (pooled `postgresql+psycopg://` URL), `DIRECT_DATABASE_URL` (direct URL), `OTP_HASH_PEPPER`, `SESSION_COOKIE_SECURE=true`, `ALLOW_OWNER_SIGNUP=false`, `OTP_ENABLED=false` and `OTP_PROVIDER=fast2sms` in the environment first, then:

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

In this working copy `backend/.env` already exists and is configured for local Docker + dev (`APP_ENV=dev`, `DATABASE_URL=postgresql+psycopg://qr:qr@localhost:55432/qr_ordering`, `ALLOW_OWNER_SIGNUP=true`, `OTP_ENABLED=false`). `.env.example` is the production template; if you copy it, override those values for local dev. `.env` is gitignored.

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
| `/` | Redirects to `/admin/login` |
| `/admin/login` | Owner/manager email + password + TOTP |
| `/admin` | Admin shell (overview, orders, menu, tables, offers, reports, staff, kitchen devices, settings) |
| `/kitchen` | Kitchen screen; pairs with an 8-digit code |
| `/t/<qr_token>` | Guest menu and ordering for one table |
| `/privacy` | Guest privacy notice |

The guest link is `http://localhost:3000/t/<qr_token>`, listed in Admin → Tables & QR. The QR image encodes `PUBLIC_APP_URL` (default `http://localhost:3000`); set it to the LAN or public URL before printing so phones can open it.

### Demo seed

| Item | Value |
| --- | --- |
| Restaurant | `Demo Cafe` (slug `demo-cafe`), tables T1–T6, sample menu and offers |
| Owner | `owner@demo.local` / `Owner@12345` |
| Manager | `manager@demo.local` / `Manager@12345` |

- First login for owner or manager requires TOTP setup: scan the QR with any authenticator app, or use the manual secret shown, then enter the 6-digit code.
- `seed_demo` prints an 8-digit kitchen pairing code valid for 10 minutes. Admin → Kitchen devices (owner only) can generate another.
- Locked out of 2FA: `uv run python -m app.scripts.reset_2fa owner@demo.local` (clears TOTP, revokes sessions and pending login challenges).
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

- Backend: `41 passed`; `alembic check`: `No new upgrade operations detected.`
- Frontend: build succeeded with 17 routes in the route table (16 static, `/t/[token]` dynamic; `/icon.svg` included); lint reported 0 errors and 2 expected `<img>` warnings for backend-served SVG QR codes (admin login TOTP QR and tables QR).
- Verification history from the build: browser E2E 46 checks, no-OTP 8/8, OTP-on 6/6. These were not re-run for this documentation pass.

## Admin roles and security

- Roles: `owner`, `manager`, and paired kitchen devices. There is no separate admin service; the admin panel is a role-gated UI over `/api/admin/*`.
- Every admin route checks session, role and tenant on the server. Hiding nav items in the UI is convenience, not security.
- Owner and manager can use orders, menu, offers, tables, reports and read settings. Owner-only: settings PATCH, staff management, and kitchen device pairing/revocation.
- Kitchen devices pair with an 8-digit one-time code (10-minute expiry) and hold a revocable device session. They cannot access admin routes.
- QR rotate immediately replaces the table token and revokes guest sessions plus pending OTPs for that table; old printed QR codes stop working. Table close is blocked while live orders exist, marks served unpaid orders paid and closed (cash by default), and ends guest sessions.
- No public owner signup in production. Create the first owner with:

```powershell
uv run python -m app.scripts.create_owner --restaurant "Restaurant Name" --name "Owner Name" --email owner@example.com
```

  The command prompts for the password; it also creates a default `Menu` category.
- Sessions: admin idle 30 minutes and max 12 hours; guest session slides on a 2-hour idle window. Each area has an HttpOnly session cookie plus a readable CSRF cookie; unsafe requests send `X-CSRF-Token`.

## Production notes

- Neon: `DATABASE_URL` uses the pooled `-pooler` host with `sslmode=require`; `DIRECT_DATABASE_URL` uses the direct host for `alembic upgrade head` (falls back to `DATABASE_URL` if unset).
- Backend env: `APP_ENV=production`, `SESSION_COOKIE_SECURE=true`, `FRONTEND_ORIGINS`, `PUBLIC_APP_URL`, strong `OTP_HASH_PEPPER`, `OTP_ENABLED=false` for the pilot, `ALLOW_OWNER_SIGNUP=false`. Startup fails outside `dev`/`test` if dev defaults are left in place.
- `TRUST_PROXY_HEADERS=true` only behind a trusted Nginx that routes `/api/` directly to FastAPI and appends the real client IP as the rightmost `X-Forwarded-For` entry (for example `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`). Never expose FastAPI directly with trust enabled. Without such a proxy, per-IP rate-limit buckets collapse; per-email, per-phone+table and table buckets still apply.
- Frontend: set `BACKEND_URL=http://127.0.0.1:8000`, run `npm run build`, then `npm run start`. Standalone output is optional later.
- Hosting and cost numbers are in `qr-ordering-owner-brief.md` Part B (internal). Do not duplicate that table here. No Cloudflare at launch.

## Limits and known caveats

- With OTP off, anyone who has a table QR can place orders under any name and phone number. Rate limits, staff cancel, table close and QR rotate still limit abuse; enable OTP if that trade-off is not acceptable for a site.
- The Fast2SMS live path is not verified with a real key and DLT account.
- Kitchen audio beep, QR print popup and clipboard copy depend on browser permissions and are not fully verified across browsers and devices.
- No online payments, inventory, loyalty, multi-branch or analytics beyond the built-in reports.
- Backend tests and `alembic check` need the local Postgres container running.

## Architecture

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the folder-by-folder map, feature recipes, security map, money rules, migration workflow and Hinglish working rules.
