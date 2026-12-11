# Future Work — Licensing System

Items intentionally deferred from the dynamic licensing implementation (2026-12-04).

> **Other deferred features:** See `docs/GLOBAL_BROADCAST_PLAN.md` — admin-only fullscreen overlay broadcast (text/image/video + duration billing) across all devices.

## 1. Online Payment Gateway

**Current:** Orders are `pending` → admin manually confirms payment (UPI/bank ref) → licenses auto-generate. No money moves through the platform.

**Future:** Integrate a payment gateway (Razorpay/Stripe/PayU) so dealers can pay online at order time.

**What it needs:**
- `POST /api/dealer/orders` → create Razorpay order, return checkout payload
- Webhook endpoint `POST /api/payments/webhook` → verify signature → call `confirmOrderPayment` automatically
- `paymentRef` stores gateway payment ID; `transactionRef` stores gateway order ID
- Refund flow → call gateway refund API before `refundSelectedLicenses` (per-license refund endpoint)
- Env vars: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
- Frontend: Razorpay Checkout.js modal in `DealerBuyLicenses.tsx` instead of "Place Order" → pending

**Why deferred:** Manual confirm is enough for launch; gateway adds PCI/compliance surface + webhook infra.

## 2. BYOS Customer Server Setup Flow — REMOVED (2026-12-07)

**Status:** `cloudByos` mode was fully removed from the codebase (backend, CMS, APK) and replaced by the **LAN Lifetime** product (`LAN-LIFETIME`: mode `lan`, `billingType: one_time`, `validityDays: 0` → never expires). `Device.cloudServerUrl` and all BYOS routing were deleted. If customer-hosted servers are ever needed again, this section is the starting point.

**Original plan (kept for reference):**

**What it needs:**
- BYOS server registration endpoint (customer runs a small agent/installer that calls `POST /api/byos/register` with a pairing code)
- Server capability handshake (version, storage, media sync protocol version)
- `cloudServerUrl` auto-populated from registration instead of manual entry
- Health monitoring of BYOS servers (heartbeat → CMS status badge)
- Possibly a separate `byosServers` collection (url, ownerId, status, lastSeen)

**Why deferred:** BYOS customers are enterprise; manual URL entry is acceptable until volume justifies automation.

## 3. License Key Entry in APK — NOT NEEDED (removed from scope)

**Decision:** Devices are activated by admin/dealer manually in CMS (`activated: true`) or via the **self-serve QR flow** (implemented 2026-12-07 — see below). The license system works at the **quota level** — purchased licenses increase the dealer's effective device limit per mode. No per-device key entry required.

**How it works today:**
- Dealer buys N cloud licenses → `effectiveLimit = free modeLimits + purchased` → dealer can activate N more cloud devices
- `POST /api/devices/:id/license` exists for optional per-device binding (expiry tracking), but is **not required** for activation
- Device expiry is controlled by `expiryPlan`/`graceDays` on the device itself, independent of license keys

**Self-serve QR activation (IMPLEMENTED 2026-12-07):**
- TV lock screen shows a QR → `{FRONTEND_URL}/activate?d=<deviceId>`
- Public `/activate` page (no auth): customer fills device/customer details,
  picks mode (usb/lan/lan-lifetime — cloud excluded) + plan, submits a
  **pending order** (`Order.activation` metadata, buyer = auto-created
  `user` account keyed by mobile)
- Admin confirms in Orders → `confirmOrder` → `activateOrderDevice`
  upserts the Device + claims the license → TV activates on next heartbeat
- Still manual payment — same confirm gate as dealer orders. Online
  payment gateway (section 1) would auto-confirm these too.

**If per-device license binding is ever needed:** Add a "License Key" field in the CMS device edit form (AdminDeviceEdit/DealerDevices) — not in the APK. The APK never sees license keys.

## 4. CMS-Configurable Standby Video (activation lock screen)

**Current (2026-12-11):** `DeviceActivationScreen` plays a video bundled in
the APK — `standby_video_landscape.mp4` / `standby_video_portrait.mp4` in
`android/app/src/main/assets`, chosen by orientation, muted loop via
`NativeVideoPlayer` (`asset:///` URI). Changing the video requires an APK
rebuild; there is zero server cost and no network dependency.

**Future (only if per-customer videos are ever needed):** Let admins upload
a standby/attract video per device/customer via CMS.

**What it needs:**
- Public (unauthenticated) media endpoint — device has no token before activation; e.g. a signed/short-lived URL or a dedicated `/api/public/standby-video` that resolves the device's assigned video
- CMS upload field (reuse chunked media upload) + a `standbyVideoId`/`standbyVideoUrl` field on Device or GlobalConfig
- APK: on activation screen, fetch URL → download to cache → play; fall back to the bundled asset on any failure (offline-first)
- Orientation variants (landscape/portrait) if both are ever required per customer

**Why deferred:** One permanent brand video covers all devices; per-customer
videos add a public media surface + download/cache complexity for no current demand.
