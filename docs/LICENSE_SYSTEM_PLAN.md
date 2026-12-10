# License & Mode System — Detailed Implementation Plan

Status: **IMPLEMENTED** (2026-12-04) — kept as design reference.
**Update 2026-12-07:** `cloudByos` mode was later fully removed (see
`CHANGELOG.md`); final modes are `usb`, `lan`, `cloud`, `adminOnly`, and a
`LAN-LIFETIME` product (mode `lan`, one-time, `validityDays: 0`) was added.
See `CHANGELOG.md` for as-built details (incl. license renewal
`POST /devices/:id/license/renew`).
**Update 2026-12-07 (2):** the "future-ready" QR self-serve flow (§0) is now
IMPLEMENTED — TV lock-screen QR → public `/activate` page → pending order →
admin confirm auto-activates the device (`Order.activation` +
`activateOrderDevice` in `order.service.ts`, `/api/public/activate/*`).
**Update 2026-12-10 (CORRECTION):** the "dealer tiers auto-calculated from
total active purchased licenses" design below (§0, §3.1, §3.5) was NOT the
final behavior. As-built: tier is decided **per order by that order's total
quantity only** (`getPriceQuote` in `pricing.service.ts`) — a dealer's
lifetime license count never affects price. Silver/Gold/Platinum are bulk-buy
discounts for a single order, not a dealer status. `User.tier`,
`getDealerTier`, `getTierProgress`, `refreshDealerTier` still exist but only
feed informational displays (no pricing effect); lifetime-tier UI was
removed from dealer/admin pages on 2026-12-10. Do NOT reintroduce
lifetime-count pricing.
Date: 2026-12-03

---

## 0. Decisions Locked (from discussion)

- **6 modes → 5 modes**: `multi` removed completely; `cloudByos` added.
  Final modes: `usb`, `lan`, `cloud`, `cloudByos`, `adminOnly`.
- **`adminOnly` = free**, no license, no quota product.
- **`multi` is NOT a product.** Removed everywhere (backend, APK, CMS).
- **Plans page/model deleted.** Admin sets mode limits directly on dealer.
- **Two limit channels**:
  - **Free limits** (`User.modeLimits`) — admin grants, lifetime, editable anytime.
  - **Purchased licenses** (`License` docs) — dealer self-buys via Buy page, per-mode, any combination.
- **Effective limit per mode = freeLimit + valid purchased licenses.**
- **Payment = manual.** Dealer places order → admin verifies bank/UPI → clicks Confirm → licenses auto-generate.
- **Dealer tiers auto-calculated** from total active purchased licenses:
  - 0–9 → Standard (MRP rate — see Open Decision #1)
  - 10–24 → Silver (USB/LAN 50% off, Cloud 10% off)
  - 25–49 → Gold (USB/LAN 60% off, Cloud 20% off)
  - 50+ → Platinum (USB/LAN 70% off, Cloud 30% off)
- **Admin has full CRUD** on Products (price, discount %, billing, grace days, active flag).
- **Future-ready**: direct users will buy via QR flow — same License/Order models, `buyerRole='user'`.

---

## 1. Mode Changes — `multi` Remove + `cloudByos` Add

### 1.1 Backend (`cloud-backend/src/`)

| File | Change |
|---|---|
| `utils/deviceMode.ts` | `DEVICE_MODES = ['lan','cloud','cloudByos','usb','adminOnly']`. Capabilities: `cloudByos` = same as `cloud` (cloudPlayer only). `resolveEffectiveMode`: `cloudByos` → `'cloud'`. Remove all `multi` branches. |
| `models/Device.ts` | `mode` enum → new list. **`currentMode` field: remove** (only existed for multi toggle). Add `cloudServerUrl?: string` — BYOS devices point to customer's own server (see §7). |
| `models/User.ts` | `modeLimits`: remove `multi`, add `cloudByos`. Remove `planId`. |
| `models/GlobalConfig.ts` | `modeExpiryDays`: same key change. |
| `utils/dealerModeQuota.ts` | `MODE_LIMIT_KEYS` auto-derives from `DEVICE_MODES` — verify sanitize/count paths. Error messages updated. |
| `controllers/device.controller.ts` | Mode validation strings, `createDevice` quota call, `PATCH /:id/mode` (admin-only per latest changelog), heartbeat `currentMode` self-report block (multi-only) → remove, `getDevices` mode filter comment. |
| `socket/socket.ts` | `pushModeToDevice` payload — drop `currentMode` or keep harmless; verify heartbeat response shape consumed by APK. |
| `utils/configMedia.ts`, `configProcessor.ts`, `middleware/fileAccess.middleware.ts`, `controllers/group.controller.ts`, `controllers/media.controller.ts`, `controllers/globalConfig.controller.ts` | Audit each `multi`/`currentMode` reference — most are `multimedia` contentType (untouched); fix only real mode refs. |
| `controllers/user.controller.ts`, `controllers/dealer.controller.ts` | Remove plan-assign logic (`planId`, modeLimits copy from Plan). |
| `controllers/plan.controller.ts`, `routes/plan.routes.ts`, `models/Plan.ts`, `app.ts` mount | **Delete.** |

### 1.2 APK (`src/`)

| File | Change |
|---|---|
| `services/deviceModeService.ts` | `DeviceMode` type + `isDeviceMode` + capabilities + `isUsbPlaybackAllowed` + `isEmbeddedCmsAllowed` + `deviceModeInfoToAppMode` — remove `multi`, add `cloudByos` (behaves as cloud). `currentMode`/`userCanSwitchMode` logic removed. |
| `app/App.tsx` | Remove multi branches (~28 refs — audit each; most are `multimedia`). `cloudByos` → `cloudMode` path. |
| `services/setupService.ts`, `setup/ModeSelectionScreen.tsx` | Mode picker: remove multi option. |
| `services/cloudService.ts` | **BYOS support**: activation/heartbeat response may carry `cloudServerUrl` → store per-device override → `getApiUrl()` uses it when present. Fallback to compiled URL. |
| `services/configService.ts`, `services/playbackController.ts`, `services/storagePermissionService.ts`, `admin/AdminCmsPanel.tsx`, `admin/AdminOnlyScreen.tsx`, `player/SlideRenderer*.tsx`, `types/config.ts` | Audit `multi` refs — fix real mode refs only. |

### 1.3 CMS Frontend (`cloud-frontend/src/`)

- Mode dropdowns/filters/badges: `AdminDeviceEdit`, `AdminDevices`, `DealerDevices`, `UserDevices`, `UserDeviceDetail`, `UserGroupConfigure`, `DeviceModeBadge`, `DeviceExpiryBadge`, dashboards, `api.ts` types.
- **Delete**: `pages/admin/AdminPlans.tsx`, `planAPI` in `api.ts`, route + sidebar item in `App.tsx`/`AdminLayout.tsx`.
- `AdminDealers.tsx`: remove Plan Template dropdown → direct per-mode limit inputs (lan, cloud, cloudByos, usb).
- `AdminDeviceEdit.tsx`: mode dropdown new list; BYOS devices get optional `cloudServerUrl` field.

### 1.4 DB Migration (`cloud-backend` script)

- `Device.mode='multi'` → `'cloud'` (see Open Decision #2).
- `Device.currentMode` → drop field.
- `User.modeLimits`: delete `multi` key, add `cloudByos: 0`.
- `GlobalConfig.modeExpiryDays`: same.
- **Critical**: for every dealer, set `modeLimits[mode] = max(existing, currentUsedCount)` so no existing device breaks quota.
- `Plan` collection → drop (after reference check).
- Existing activated devices → optional comp `License` docs (`source='comp'`, lifetime) for unified tracking — see Open Decision #3.

---

## 2. New Data Models

### 2.1 `Product` (price catalog — admin CRUD)

```ts
{
  sku: string            // 'usb-standalone' | 'lan-onprem' | 'cloud-managed' | 'cloud-byos'
  name: string
  mode: 'usb'|'lan'|'cloud'|'cloudByos'   // which device mode it licenses
  billingType: 'one_time'|'annual'|'yearly'
  mrp: number            // paisa? NO — INR rupees, integer
  dealerDiscounts: { silver: number; gold: number; platinum: number }  // percent
  graceDays: number      // post-expiry grace (default 7)
  validityDays: number   // 365 for annual/yearly; 0 = lifetime
  isActive: boolean
  sortOrder: number
}
```

Seed (from user's price list):

| sku | mode | billing | MRP | silver/gold/platinum % | grace |
|---|---|---|---|---|---|
| usb-standalone | usb | one_time | 2499 | 50/60/70 | 7 |
| lan-onprem | lan | annual | 2999 | 50/60/70 | 7 |
| cloud-managed | cloud | yearly | 3499 | 10/20/30 | 7 |
| cloud-byos | cloudByos | one_time | 16999 | 10/20/30 | 7 |

### 2.2 `License` (per-device entitlement key)

```ts
{
  licenseKey: string       // 'NV-XXXX-XXXX-XXXX' crypto-random, unique index
  productSku → Product
  orderId → Order
  ownerId → User           // dealer who purchased
  assignedUserId → User    // customer (optional, dealer assigns later)
  boundDeviceId → Device   // set at activation
  status: 'unused'|'active'|'expired'|'revoked'|'suspended'
  pricePaid: number        // snapshot
  discountPct: number      // snapshot
  tierAtPurchase: string   // snapshot
  startsAt, expiresAt, graceEndsAt: Date|null
  licenseSource: 'purchased'|'comp'|'grant'
  renewedFromLicenseId → License
}
```

### 2.3 `Order`

```ts
{
  orderNo: string          // 'ORD-2026-0001'
  buyerId → User, buyerRole: 'dealer'|'user'|'admin'
  items: [{ productSku, qty, unitPrice, mode }]
  totalAmount: number, currency: 'INR'
  status: 'pending'|'paid'|'refunded'|'cancelled'
  paymentRef?: string      // UTR/txn id given by buyer
  paidAt?, paidBy? → User  // admin who confirmed
  priceSnapshot: true      // embedded — immune to later price changes
  createdBy → User
}
```

### 2.4 Device additions

```ts
licenseId → License        // consuming license (null = free pool / comp / adminOnly)
licenseSource: 'free'|'purchased'|'comp'|'adminOnly'|null
cloudServerUrl?: string    // BYOS only
```

`expiresAt`/`graceEndsAt` remain the enforcement cache — synced from license when `licenseSource='purchased'`.

---

## 3. Services (new)

### 3.1 `pricing.service.ts`

- `getDealerTier(dealerId)` → count `License` where `ownerId=dealer AND status IN ('unused','active')` → tier.
- `resolvePrice(product, buyer)` → dealer? apply `dealerDiscounts[tier]` : MRP. Returns `{unitPrice, discountPct, tier}`.
- `getPriceQuote(buyerId, items[])` → per-line + total for Buy page preview.

### 3.2 `license.service.ts`

- `generateLicenses(order)` → N keys per item, status `unused`.
- `claimLicense({licenseKey, deviceId})` → validate: exists, `unused`, product.mode === device.mode (or device.mode==='cloudByos' accepts cloud-byos only), owner scope → bind, set `startsAt`, compute `expiresAt` (one_time→null; annual/yearly→+validityDays), `graceEndsAt`, status `active`, sync device fields.
- `consumeFreeSlot(device)` → activation without key when free capacity remains → `licenseSource='free'`.
- `revokeLicense(licenseId, reason)` → status `revoked` → if bound device → deactivate (`deactivatedReason='license-revoked'` — distinct from account suspension so unsuspend never revives revoked devices).
- `renewLicense(oldLicenseId, newOrder)` → extends `expiresAt = max(now, old.expiresAt) + validityDays`.
- `syncDeviceExpiry(device)` → write license dates onto device doc.

### 3.3 `order.service.ts`

- `createOrder(buyer, items)` → validate buyer role, products active, qty>0 → price snapshot → `pending`.
- `confirmOrder(orderId, adminId, transactionRef)` → `paid` → `generateLicenses` → notify buyer (socket + in-app).
- `refundOrder(orderId, adminId, reason)` → `refunded` → revoke its licenses → deactivate bound devices.
- `cancelOrder` → buyer cancels own pending order.

### 3.4 `entitlement.service.ts` (quota rewrite)

- `getModeEntitlement(dealerId, mode)` → `{freeLimit, purchasedValid, used, effectiveLimit}`.
  - `purchasedValid` = licenses `unused`+`active` for that mode's product(s).
  - `used` = devices in tree with that mode, unexpired (existing count logic).
- `checkModeEntitlement(...)` → replaces `checkDealerModeQuota` internals; same signature so callers unchanged.
- Invalidate Redis `dq:` cache on: license generate/bind/revoke/expire, device write, grant.

### 3.5 Tier recompute

- After every license status change → recount → `User.tier` update (store for display).
- Price snapshot means past orders unaffected by tier change.

---

## 4. API Surface

### Dealer (`auth` + `dealerOnly`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/dealer/products` | Active products + dealer-resolved prices + tier + progress-to-next-tier |
| POST | `/api/dealer/orders` | Create order `{items:[{sku,qty}], paymentRef?}` |
| GET | `/api/dealer/orders` | Own orders list |
| POST | `/api/dealer/orders/:id/cancel` | Cancel own pending order |
| GET | `/api/dealer/licenses` | License pool: per-mode unused/active/expired counts + keys list |
| GET | `/api/dealer/entitlements` | Per-mode `{free, purchased, used, effective}` for dashboard |

### Admin (`auth` + `adminOnly`)

| Method | Path | Purpose |
|---|---|---|
| CRUD | `/api/admin/products` | Full product management |
| GET | `/api/admin/orders` | All orders, filter by status/buyer |
| POST | `/api/admin/orders/:id/confirm` | `{transactionRef}` → paid + generate licenses |
| POST | `/api/admin/orders/:id/refund` | Revoke licenses + deactivate |
| GET | `/api/admin/dealers/:id/entitlements` | Usage vs free vs purchased per mode |
| POST | `/api/admin/dealers/:id/grant` | `{mode, qty, note}` → `modeLimits[mode] += qty` + AuditLog |
| PATCH | `/api/admin/dealers/:id/mode-limits` | Direct set (existing user update — verify it covers modeLimits) |

### Device activation (public + deviceAuth)

- `POST /api/devices/:id/activate` (existing flow) → **extend**: accept optional `licenseKey`.
  - Free capacity available → activate `licenseSource='free'`.
  - Else valid `licenseKey` → `claimLicense`.
  - Neither → 402-style error `{error:'LICENSE_REQUIRED', mode}` → APK shows "enter license key" screen.
- `GET /api/devices/:id/activation` (public, existing) → response adds `licenseStatus`, `expiresAt`, `serverTime` (already partially there).
- Heartbeat → include `licenseStatus` so APK can show expiry warning (expiry fields already sent).

### Mode change rule

- `PATCH /:id/mode` (admin-only): target mode needs entitlement capacity OR bound license for new mode. Old bound license → returns to `unused` (if still valid) — device keeps history via `renewedFrom`/audit.

---

## 5. Frontend Pages

### Admin (new/changed)

- **Products** `/admin/products` — table + create/edit modal: sku, mode, billing, MRP, 3 discount %, graceDays, validityDays, active toggle.
- **Orders** `/admin/orders` — tabs pending/paid/refunded; confirm dialog asks transactionRef; refund dialog asks reason.
- **Dealers list** → row click opens **Manage Limits drawer**: per-mode bars (used / free / purchased / effective), grant form (mode + qty + note), last-10 grant history from AuditLog.
- **AdminDealers add/edit** — remove Plan Template; direct inputs: deviceLimit, userLimit, modeLimits (lan/cloud/cloudByos/usb).
- **AdminDeviceEdit** — mode dropdown (5 modes); `cloudServerUrl` input shown only for `cloudByos`.
- Sidebar: remove Plans, add Products + Orders.

### Dealer (new)

- **Buy Licenses** `/dealer/buy` — tier badge + progress bar ("18/24 → Gold at 25"), 4 product cards (icon, name, MRP struck → dealer price, billing, Buy). Buy → qty stepper → order summary → place order (optional paymentRef field).
- **Orders** `/dealer/orders` — status chips, license keys visible after paid (copyable).
- **Devices** — activation shows license-key input when `LICENSE_REQUIRED`; expiry badge already exists.
- **Dashboard** — entitlement card per mode (used/effective bars).

### User / Sub-user / duser / dsub-user

- Mode dropdowns: `multi` removed (shared components).
- No buy UI yet (future QR flow). Device forms unchanged otherwise.

---

## 6. APK Changes Detail

1. `deviceModeService.ts` — mode union, capabilities, USB/CMS gates.
2. `App.tsx` — remove multi screen-toggle logic; `cloudByos` boots as cloudMode.
3. `cloudService.ts` — `getApiUrl()`: check stored `cloudServerUrl` (from activation payload) → else compiled default. Persist per device.
4. `ModeSelectionScreen.tsx` — remove multi card.
5. Activation flow — handle `LICENSE_REQUIRED` response → license-key entry screen → resubmit.
6. Heartbeat — already receives `expiresAt`/`serverTime`; add `licenseStatus` display in admin/CMS surfaces if needed.

---

## 7. BYOS (`cloudByos`) Specifics

- Product `cloud-byos` licenses mode `cloudByos`.
- Device doc gets `cloudServerUrl` — the customer's own CMS/cloud server.
- Activation response includes `cloudServerUrl` → APK stores → all cloud API calls (config, media, socket) go to that URL instead of compiled default.
- CMS (dealer/customer) needs a field to set `cloudServerUrl` on device create/edit — admin/dealer form.
- Validation: URL must be http(s), sanitized, no credentials in URL.

---

## 8. Edge Cases & Leak-Proofing

| Case | Rule |
|---|---|
| License key reuse | `boundDeviceId` set → second claim rejected |
| Wrong-mode key | product.mode !== device.mode → reject |
| Key for other dealer's device | owner scope check → reject |
| Free pool full, no key | `LICENSE_REQUIRED` — no silent activation |
| Mode change | needs entitlement in target mode; old license → `unused` |
| License expiry | sweep job (existing) deactivates after `graceEndsAt`; slot frees; tier recounts |
| Renewal | new license `renewedFrom` chain; `expiresAt = max(now, old) + validity` — no lost days |
| Refund | licenses `revoked` → bound devices deactivate |
| Dealer suspended | devices deactivate; licenses → `suspended`; descendants (customers/sub-users) blocked via ancestor check in auth/login/fileAccess; unsuspend re-validates each device's license before reactivating |
| Dealer/user deleted | `purgeUserAccount` revokes every live license owned by the tree (`owner-deleted`) and deactivates foreign devices still bound to them — no orphaned paid keys |
| Quota race | Redis `dq:` cache invalidated on every license/device/grant write; TTL 30s worst-case |
| Price change mid-order | order stores snapshot — old orders keep old price |
| Tier downgrade | immediate recount; past orders safe via snapshot |
| adminOnly devices | bypass all license/quota checks |
| Legacy devices (no license) | `licenseSource='free'` or `'comp'` — never blocked |
| APK offline | cached config keeps playing; expiry enforced server-side on next heartbeat |

---

## 9. Build Order (execution sequence)

1. **Mode refactor** — backend enum/utils/models + migration script (multi→cloud, key changes) + APK + frontend dropdowns. Tests green.
2. **Plan system delete** — model/routes/controller/page/API/sidebar/planId refs.
3. **New models** — Product, License, Order + seed script.
4. **Services** — pricing, license, order, entitlement (quota rewrite).
5. **APIs** — dealer products/orders/licenses/entitlements; admin products/orders/grants; activation licenseKey extension.
6. **APK** — mode updates, BYOS URL, LICENSE_REQUIRED screen.
7. **Frontend** — Products page, Orders page (admin), Buy Licenses + Orders (dealer), Manage Limits drawer, AdminDealers form update, sidebar.
8. **Migration run** — modeLimits floor = current usage; comp licenses if approved.
9. **Tests** — pricing math, tier boundaries, quota effective-limit, license claim/reject paths, order confirm→generate, refund→revoke, expiry sweep integration.
10. **Docs** — CHANGELOG entry, ARCHIMATE/README updates, .md sync.

---

## 10. Decisions — ALL LOCKED (2026-12-03)

1. **Dealer <10 licenses → MRP rate** (same as direct customer). Discount starts at Silver (10+).
2. **`multi` → `cloud` migration: YES** — existing multi devices become cloud-mode + comp lifetime license. Admin can manually switch individual devices to `lan` if needed.
3. **Comp licenses for existing devices: YES** — all currently-activated devices get `License(source='comp', lifetime)` for unified quota/reporting.
4. **`adminOnly` stays in modeLimits**, default 0 — admin grants explicitly.
5. **BYOS `cloudServerUrl` per device: YES** — but Phase 1 only sets price/mode/limits. Customer server setup flow = separate later phase (see §11).
6. **Grace days = 7 default** on all products, admin-editable per product.

---

## 11. BYOS Future Phase — Zero Admin Expense (design note, NOT in current build)

Goal: BYOS customer hosts EVERYTHING on their own server — admin ka koi recurring expense nahi.

**Architecture:**
- Customer ke paas apna server hota hai (uska VPS/local PC — unka expense).
- Customer apne server pe **same cloud-backend + MongoDB + media storage** chalata hai (humara software, unka hardware).
- Device `cloudByos` mode me → `cloudServerUrl` = customer ka server → APK saara traffic (config, media, socket) customer server pe.
- **License validation** customer server se nahi — hamare central server se hoti hai (ek chhota auth endpoint ya signed license token jo customer server verify kare locally via public key).

**Zero-expense options (best → acceptable):**
1. **Signed license token** (recommended): hamara server license issue karta hai = JWT signed with our private key, contains `{deviceId, product, expiresAt}`. Customer server sirf public key se verify karta hai — **koi callback/expense nahi**, fully offline-capable. Renewal pe naya token.
2. **Periodic re-validation**: customer server roz/weekly hamare `/api/license/verify` ko hit kare — minimal bandwidth, but requires customer server internet + hamare server uptime. Free tier pe chalega (verify endpoint cheap hai).
3. **Full self-hosted CMS**: customer ko poora cloud-frontend + backend install karne ka installer dena (jaise `server/` installer already hai LAN ke liye) — sab unke server pe, hum sirf license keys bechte hain.

**Recommendation**: Option 1 (signed JWT license) + Option 3 (self-hosted CMS installer) combo — customer apna server rakhta hai, hum sirf license sell karte hain. Admin ka expense = sirf license-issue endpoint (bohot lightweight, existing server pe free me chalega).

**Is phase me kya banana hai (baad me)**:
- `cloudServerUrl` field + APK routing (already in this plan §7)
- License JWT signing (backend) + customer-server verifier (small middleware)
- BYOS installer package (cloud-backend + frontend static build + MongoDB instructions)
- Admin dashboard me BYOS customer ka server health optional check (ping only, no data stored)
