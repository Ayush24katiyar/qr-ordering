# QR Table Ordering for Restaurants & Hotels — Owner Brief

Research checked: 21 December 2026 · India · Prices and tax rules change; re-check before you buy or build.

> How to use this note: Part A is written for explaining the product to restaurant owners. Part B is internal — costs, margins and pricing. Do not share Part B with restaurants.

## The 30-second version
- No app. Guest scans table QR, menu opens, adds items. Name + phone + OTP only at first order. Order appears on kitchen screen.
- Panel: menu, prices, sold-out, photos, QR tables, offers/combos, GST, staff roles, reports. Kitchen: stripped-down screen.
- Guests pay at counter in v1. No online payment, wallet, loyalty, inventory, AI or custom report builder.
- One web app + one managed database + one paid server. No microservices, Kubernetes, separate admin app or Cloudflare at launch.
- Owner buys: faster table service, one kitchen queue, fewer missed items, what sells and when.

## Part A — What we will build (owner-facing)

### 1. Guest experience: scan → order in six steps
1. **Scan → menu opens.** No download or sign-up. Header: "Table 7 · Restaurant name"; QR identifies table.
2. **Browse.** Categories, search, veg/non-veg, optional egg/Jain, bestsellers, photos, sold-out state. Sticky cart: count and total.
3. **Choose item.** Bottom sheet: photo, price, options/add-ons, notes, quantity stepper.
4. **Review cart.** Editable lines, discount, GST, final total. No surprise charges.
5. **Place order.** Name + phone → 6-digit OTP, not at scan. Returning guests skip it: one verification per guest device + table session. Session ends after about 2 hours idle or staff closing the table.
6. **Confirmation.** Placed → Accepted → Preparing → Ready → Served. "Add more" appends to same bill. Pay at counter; staff close table.

**Five UX rules**
- Never gate browsing behind login; verify at first order.
- Keep price, veg/non-veg mark and Add visible without a tap.
- Thumb-first: 44px+ targets, sticky cart, three taps max to add.
- Show OTP resend timer, sold-out badge, order status, image fallback.
- Test budget Android on 4G; compress photos; skeleton loaders.

**Look and feel:** proven mobile UI kit. One accent colour, 15–17px body, 16–24px padding, optional 72–96px square thumbnails, 150–200ms fades. No popups, carousels, fake timers or app-download banners. Copy: category chips with counts, price pills, veg marks, icon photo fallbacks, text-only menus. [6]

**Day-one edge cases**

| Situation | V1 behaviour |
|---|---|
| Two people, one table | Separate orders. No shared cart or split bill. |
| Guest changes table | Staff move the ticket/table. |
| QR used remotely | QR selects table only; OTP at order; per-table/phone limits; kitchen may reject; rotate QR. |
| Item sells out after ordering | Kitchen flags it; staff edit/cancel line; tell guest. |
| Dead phone / no OTP | Staff add order; paper/waiter fallback. |
| Refresh or re-scan | Reattach to same bill; no duplicate table. |

Defer: loyalty, wallets, split bill, shared cart, tips, reviews, gamification, AI chat, multi-language.

### 2. Owner panel and kitchen screen
Owner must be able to add a dish, change a price or mark something sold out, or every change becomes a support call. Panel and kitchen view are permission levels of one app.

| Role | What they can do |
|---|---|
| Owner | Everything: menu, offers/taxes, orders, reports, staff, devices, settings. |
| Manager | Menu, offers, orders, reports, close table. |
| Kitchen | Order screen only; may mark sold out; no prices, taxes or reports. |

**Owner panel — v1 checklist**
- Menu: inline edits; add, duplicate, archive; photo, category, price, veg/non-veg, egg/Jain, variants/add-ons; "Sold out"; "Preview as guest". [1][2]
- Tables/QR: table/area; random token; download/print; rotate/disable.
- Orders: live queue, history, cancel/void with manager PIN + audit, mark paid, close table.
- Staff/devices: invite manager, pair kitchen device, revoke lost device.
- Reports (section 4); offers/combos and taxes (section 3).

**Kitchen screen — easy beats clever**
- Web page on wall tablet/laptop, not a native app. Pair once with short-lived owner-panel code; owner can revoke later.
- One screen, oldest first. Main area: active tickets; "Ready to serve" strip: finished tickets until "Served". No drag-and-drop or five-column board.
- Ticket: huge table number, guest first name, order number, timer, lines like "2× Paneer Tikka" with add-ons/notes in bold.
- "Start" → "Mark ready" → "Served" clears it. Per-item checkboxes inside. Undo for 5 seconds; "Recently cleared / Recall" tray.
- New orders chime and flash until acknowledged. Timer turns amber, then red. Refresh every 5–8 seconds or use server-sent events; no WebSockets at launch.
- Online/offline indicator; on reconnect fetch missed; staff/paper fallback.
- Avoid: drag-and-drop, many statuses, permanent single-tap bump, unreliable sound, unclear item-vs-ticket actions. [4]
- Often missed: kitchen marks items sold out; guest cancels only before acceptance; changed orders flash and sound; no double-complete; optional printed KOT.

### 3. Combos, offers and taxes — simple rules that will not break bills
- **Combo:** fixed-price bundle, set components, optional "choose one" group (e.g., drink); same GST rate inside; no BOGO, "buy 2 get 1" or rule builder.
- **Offers:** flat ₹ or % off; optional minimum bill, cap, promo code, days/time window. One per order, no stacking. Manager manual discount with PIN.
- **Bill order:** item total → discount (reduces taxable value) → GST → round-off once → grand total. Money as integer paise. [9]
- Server recomputes from item IDs and quantities. Snapshot item name, price, tax, discount and offer so menu edits never change old bills.
- **Tax setup:** per-outlet default rate + item override; inclusive or exclusive. Tax-inclusive: tax = price × rate/(100 + rate). Intra-state: CGST = SGST = half the rate (5% = 2.5% + 2.5%; 18% = 9% + 9%). IGST only for inter-state supply.
- **Rates:** standalone restaurants generally charge 5% GST without input tax credit. Inside a "specified premises" hotel (a room above ₹7,500/day was supplied in the relevant period), generally 18% with ITC. The GST Council clarified a standalone restaurant cannot self-declare as a specified premises for 18% with ITC. Confirm each outlet's rate and ITC choice with a CA; never hardcode one rate. [8]
- **Service charge:** off by default; if insisted, optional, disclosed and removable. Simplest v1: do not add it. [9]
- **IDs:** internal UUIDs + human order number per restaurant per day (e.g., T7-0042). Store GSTIN. Invoice numbering/HSN/SAC belongs in billing, not the menu.
- Not POS or GST filing. With an existing POS, this is an ordering layer; integrate later.

### 4. Analytics without AI or Pandas
Show KPI cards (today/7/30 days): net sales, orders, average order value, discounts, GST. Also daily sales/orders, hourly orders, top 10 items by quantity and revenue, bottom/zero sellers (with caution), category mix, offer usage, table/area performance, day-end summary (tax, discounts, cancellations, payments). [5]

Capture from day one: timestamps (placed, accepted, preparing, ready, served, closed, cancelled); line-item, offer, channel, table, area snapshots; guest phone and consent.

PostgreSQL aggregates + daily rollups updated on order close (plus rebuild job); 60-second cache. 100 orders/day ≈ 36,500/year — trivial for Postgres. No analytics warehouse.

Skip item profitability (needs recipe/inventory cost), forecasting, lifetime value, custom reports, staff leaderboards, live dashboards.

### 5. Phone OTP: reliable, compliant, cheap
- **Start:** Fast2SMS. ₹0.25/SMS, minimum recharge ₹100, free DLT help, automatic SMS ↔ WhatsApp fallback (WhatsApp messages billed at WhatsApp rates). [10][11]
- **Runner-up:** 2Factor — ₹0.165–0.25 per delivered OTP, charged only if delivered within 15 seconds, with free fallback; it lists a rate range and you sign in to see your exact price. [12] MSG91 is mature but starts with a 5,000-OTP pack. Twilio is $0.0832/segment and not the cheapest choice for India. [12]
- **DLT mandatory:** register once as the SaaS principal entity; approved header/sender ID and a template with the restaurant name as a variable. Use transactional/service-implicit, not promotional. For v1, one SaaS entity/header can serve all restaurants; each restaurant does not need its own registration. Confirm the entity/header/template model with your SMS provider. Portal fee ₹5,900/year including GST; approval can take days. [10][11]
- **OTP rules:** 6 digits; one numeric input, `autocomplete="one-time-code"`, auto-submit; Android WebOTP readable; resend after 30 seconds with a NEW OTP; 5-minute expiry; 5 attempts max; 15-minute cooldown; "Change number" and "Send on WhatsApp". Store only a keyed hash; never log OTPs; generic responses; rate-limit number, IP, device; daily SMS spend cap. [7][13]
- Start with Fast2SMS; run 100 real OTPs on Jio, Airtel and Vi. If first-attempt delivery is poor, test 2Factor. No provider guarantees delivery: plan for 90–97% first attempt, about 99% with fallback (estimate).

### 6. Security: keeping guests out of the admin panel
- **Architecture:** one app. `/admin` is role-gated; every `/api/admin/*` route has auth + role + tenant middleware. Hiding the URL is not security. [13]
- **Owner login:** email + strong password hashed with Argon2id, plus authenticator/email code. Secure, HttpOnly, SameSite=Strict session cookie; 30-minute idle, 12-hour max; rate-limited login; single-use 15-minute reset; "logout all devices". [13]
- **Kitchen login:** owner-generated one-time 6–8 digit code, valid 10 minutes, exchanged for a revocable restaurant-bound device session; no shared owner password.
- **Authorization:** owner, manager, kitchen roles. Restaurant ID comes from the session, never the request body. Object-level checks on every read/write; foreign IDs return 404. Menu/status changes staff-only; explicit state machine; guest cancels only before acceptance. Log admin actions. Cross-tenant tests mandatory.

| Risk | Control |
|---|---|
| QR used remotely | Token selects table; OTP at order; per-table/phone limits; kitchen may reject; rotate QR. |
| Guest edits price/quantity/total | Accept item ID + quantity only; recompute discount, tax, total from DB; snapshot. |
| Double tap / duplicate order | Idempotency key + unique DB constraint. |
| OTP brute force / SMS pumping | Hashed single-use OTP; attempt cap; rate limits; spend alerts. |

**Do:** authorize every object server-side; validate input; HTTPS/HSTS, CORS allowlist, CSRF protection; secrets out of git; tested restores. **Never:** trust client-side role, restaurant ID, price or total; put service-role keys/tokens in frontend/localStorage; wildcard CORS; log OTPs, tokens or phone numbers; let guests mutate menu/status.

**Privacy:** collect only name + phone; consent line + privacy link; marketing opt-in separate, unchecked; mask phone numbers in logs; retain order data about 30–90 days (tax records longer if invoicing); honour deletion requests. DPDP basics; counsel should review the policy. [14]

**Payments later:** pay-at-counter v1 avoids card data and webhooks. For UPI/Razorpay: create amount server-side, verify webhook signatures on raw body, deduplicate events, never fulfil from browser redirect.

## Part B — Internal: hosting, costs and profitability (do not share with restaurants)

### 1. Recommended hosting
One full-stack monolith + managed PostgreSQL + object storage in India, recommended on DigitalOcean Bangalore (BLR1). No Kubernetes, microservices, multi-region or free production tiers. No Cloudflare at launch: registrar DNS + TLS and Spaces suffice; add only for WAF/DDoS. [15][16][17][18] The stack is sized for the target of under 1,000 concurrent diners; load-test before onboarding a large chain.

| Fixed monthly item | Basis | ₹/month |
|---|---:|---:|
| App droplet (2 GB/1 vCPU) | $12/mo | 1,080 |
| Managed PostgreSQL (1 GB/1 vCPU) | $15.15/mo | 1,364 |
| Spaces object storage (250 GB) | $5/mo | 450 |
| Weekly server backup (20%) | $2.40/mo | 216 |
| `.in` domain | ₹899/year | 75 |
| Transactional email — Resend Pro | $20/mo | 1,800 |
| Uptime monitoring — UptimeRobot Solo | $9/mo | 810 |
| DLT portal fee (one entity) | ₹5,900/year | 492 |
| Subtotal | | 6,287 |
| Buffer (12%) | | 754 |
| **Fixed total** | | **≈7,040** |

FX: ₹90 = US$1. Email and monitoring can cut up to roughly ₹2,500/month on lighter tiers. Lean option: Hostinger KVM 2 VPS (₹1,199/month renewal, self-managed Postgres) gives roughly ₹4,900/month fixed including DLT and buffer; you own patching, backups and recovery. [20]

For planning, assume about 99.5% uptime on one server (a few hours of downtime a month); do not promise 99.9% unless you have redundancy and monitoring to prove it. Use managed backups, nightly dump to Spaces, quarterly restore tests, alerts and connection pooling. Move to 4 GB RAM only when load justifies it.

### 2. What each restaurant costs us
Assumptions: ₹1,500/month revenue excluding our GST; 60 orders/restaurant/day (1,800/month); OTP ₹0.25 pre-GST; high = one OTP/order (worst case); low = one per verified table session (~0.4/order); Razorpay fee 2% + 18% GST on fee = 2.36% [19]. Excludes founder salaries, support, sales/marketing, CA/legal and setup fee. If the WhatsApp fallback fires, Fast2SMS bills that message at WhatsApp rates (₹0.13–₹0.95/message), so budget roughly 10% extra for fallback/retries.

| Restaurants | Revenue | OTP cost (high–low) | Payment fee | All-in cost (high–low) | Surplus / (loss) |
|---:|---:|---:|---:|---:|---:|
| 1 | 1,500 | 450–180 | 35 | 7,525–7,255 | (6,025)–(5,755) |
| 5 | 7,500 | 2,250–900 | 177 | 9,467–8,117 | (1,967)–(617) |
| 15 | 22,500 | 6,750–2,700 | 531 | 14,321–10,271 | 8,179–12,229 (36%–54%) |
| 50 | 75,000 | 22,500–9,000 | 1,770 | 31,310–17,810 | 43,690–57,190 (58%–76%) |

### 3. Is ₹5,000 + ₹1,500/month profitable?
- **Break-even:** 7 restaurants with high OTP cost (profit at 7 only about ₹62/month); 6 if each guest verifies once per table session. Lean VPS: 5 / 4.
- **1–5 restaurants lose money:** at 5, about ₹617–1,967/month depending on OTP reuse; at 1, about ₹5,755–6,025/month.
- **15:** about ₹8,179–12,229/month surplus before founder salaries, support and sales — useful side income, not two salaries.
- **50:** about ₹43,690–57,190/month before those costs — a real small business.
- **₹5,000 setup is onboarding cash, not profit.** After payment fee (₹118) and about ₹200 QR printing, about ₹4,680 remains before founder time; it covers roughly 0.7 month of fixed stack. Annual DLT fee alone (₹5,900) exceeds one setup fee. Charge as non-refundable, scope-bound onboarding (menu upload, 2 QR stands, training).
- **Quote ₹1,500 + GST, not all-in.** If ₹1,500 includes 18% GST, net revenue is about ₹1,271 and margins shrink.
- **Terms:** 1,000 OTPs/month included, extra about ₹0.30/SMS; one OTP per guest device + table session; annual plan ₹15,000; under 5 clients, run lean VPS or charge about ₹2,500/month. Keep pay-at-counter v1.
- **Positioning:** plain QR-menu products start lower (EatPe QR menu from ₹365/year and QR Max ₹299/month; QRTable $29/month, no setup; Petpooja bundles QR ordering into ₹20k–30k/year plans). At ₹1,500/month + ₹5,000 setup, sell kitchen display, control and reports — not just "a digital menu". [1][3]

### 4. Build order, pilot and v2 triggers
- Build: (1) menu + QR + cart; (2) OTP + ordering + kitchen screen; (3) owner panel, taxes/offers, analytics; (4) security, backups, admin hardening. Pilot: 2–3 restaurants, 3–4 weeks.
- Pilot measures: orders/day, QR table share, OTP success and cost/order, kitchen screen use at peak, order accuracy, uptime, willingness to pay ₹1,500/month.
- Add only on a real trigger: online payments when repeatedly requested or prepaid orders needed; shared cart if multiple paying outlets ask; inventory when out-of-stock complaints are weekly; loyalty when repeat demand is proven; multi-branch when asked; WebSockets only if polling visibly lags; AI only when a paying customer asks and simpler features are maxed.
- Uncertainties: OTP delivery varies by carrier; 60 orders/day/outlet is an assumption; hosting/OTP prices change; tax and DPDP need CA/legal confirmation.

## Sources
[1] Petpooja pricing: https://www.petpooja.com/poss/pricing
[2] Petpooja Scan & Order: https://www.petpooja.com/poss/scan-and-order and live menu observed: https://dinein.petpooja.com/qr/y85ik0qv/1
[3] EatPe pricing: https://eatpe.in/pricing ; QRTable: https://qrtable.io/
[4] Toast KDS overview: https://doc.toasttab.com/doc/platformguide/platformKDSOverview.html ; Square KDS complete/undo: https://squareup.com/help/us/en/article/8171-complete-orders-with-square-kds ; Toast bump bar: https://doc.toasttab.com/doc/platformguide/platformKitchenUsingBumpBars.html
[5] Square reports: https://squareup.com/help/us/en/article/5381-in-app-summaries-and-reports ; Toast menu report: https://support.toasttab.com/en/article/Menu-Report-Overview-1492794696577
[6] MenuScan demo: https://menuscan.in/demo/menu ; Dishoom menu: https://dishoom.com/menu/all-day-main/ ; Toast modifier groups: https://doc.toasttab.com/doc/platformguide/platformWorkingWithModifierGroupsMenuManager.html
[7] me&u OTP timing: https://help.meandu.com/hc/en-us/articles/6539839881743 ; web.dev SMS OTP form: https://web.dev/articles/sms-otp-form
[8] GST Council 56th meeting press release: https://gstcouncil.gov.in/sites/default/files/2025-09/press_release_press_information_bureau_0.pdf
[9] CBIC valuation/discounts: https://taxinformation.cbic.gov.in/content-page/explore-act/1000284/1000001 ; PIB on service charge: https://pib.gov.in/PressReleseDetailm.aspx?PRID=1839133
[10] TRAI DLT advice: https://trai.gov.in/advice-to-senders ; Fast2SMS bulk pricing/DLT: https://www.fast2sms.com/bulk-sms-pricing
[11] Fast2SMS OTP: https://www.fast2sms.com/otp-sms ; Fast2SMS WhatsApp pricing: https://www.fast2sms.com/whatsapp-pricing
[12] 2Factor pricing: https://2factor.in/v3/bulk-sms-pricing ; MSG91 OTP pricing: https://msg91.com/in/pricing/otp ; Twilio India SMS: https://www.twilio.com/en-us/sms/pricing/in
[13] OWASP Cheat Sheets — Authentication: https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html ; Authorization: https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html ; Session Management: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html ; Multi-Tenant Security: https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html ; Business Logic Security: https://cheatsheetseries.owasp.org/cheatsheets/Business_Logic_Security_Cheat_Sheet.html
[14] DPDP Act 2023 (PRS summary): https://prsindia.org/billtrack/digital-personal-data-protection-bill-2023
[15] DigitalOcean Droplets: https://www.digitalocean.com/pricing/droplets
[16] DigitalOcean Managed Databases: https://www.digitalocean.com/pricing/managed-databases
[17] DigitalOcean Spaces: https://www.digitalocean.com/pricing/spaces-object-storage ; regions: https://docs.digitalocean.com/platform/regional-availability/
[18] Resend pricing: https://resend.com/pricing ; UptimeRobot pricing: https://uptimerobot.com/pricing/
[19] Razorpay pricing: https://razorpay.com/pricing/
[20] Hostinger VPS: https://www.hostinger.in/vps-hosting
