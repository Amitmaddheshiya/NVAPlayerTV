# Changelog

Important code changes, bug fixes and features. Newest first.

## 2026-12-11 (Production readiness: P0 blockers + multer 2.x)

- **`ecosystem.config.js`:** `instances: 'max'`/cluster → **`instances: 1`/fork**.
  Socket.io rooms, in-memory rate limiting and caches are per-process — cluster
  mode would have silently dropped ~(N-1)/N of device commands in production.
- **`nginx.conf`:** upstream reduced to single `127.0.0.1:3000` (was 4 stale
  servers) and the **`/uploads/` static alias removed** — it bypassed
  `fileAccessAuth` entirely; media now only flows through `/api/media/file/*`.
- **`Device` indexes:** added `{ createdAt: -1 }` and
  `{ assignedUserId: 1, createdAt: -1 }` — the devices list now defaults to
  latest-added-first and these keep that sort indexed at scale.
- **`multer` 1.x → 2.5.0** — fixes known 1.x vulnerabilities; usage was
  standard `diskStorage`/`single()` so no code changes needed.

## 2026-12-11 (Admin/Dealer Devices: latest-added first)

- Devices list default sort changed `updatedAt desc` → **`createdAt desc`**
  on both Admin → Devices and Dealer → Devices — newly added devices now
  appear on top.
- Admin → Devices table gained a sortable **Created** column (desktop) and
  an **Added** row (mobile cards); column widths rebalanced.

## 2026-12-11 (Self-serve activation: User.assignedDevices sync fix)

- **Bug:** `activateOrderDevice` set `Device.assignedUserId` but never
  pushed the deviceId into the denormalized `User.assignedDevices` array —
  Admin → Users showed **0 devices** for QR self-serve customers while
  Admin → Devices and the customer's own CMS worked fine.
- **Fix:** after assignment, `User.findByIdAndUpdate(buyerId, { $addToSet:
  { assignedDevices: deviceId } })` — guarded so a device owned by someone
  else is never credited to the buyer. `$addToSet` = idempotent.
- **Backfill:** new `cloud-backend/scripts/backfill-user-assigned-devices.js`
  rebuilds `User.assignedDevices` for every user from
  `Device.assignedUserId` (fixes missing + stale entries).
  Run once on the server: `node scripts/backfill-user-assigned-devices.js`
  (`--dry-run` first).

## 2026-12-11 (Exit App button in USB/Storage settings)

- `UsbSettingsPanel` (remote-OK / mouse panel) gained an **"Exit App
  (Disable Auto-Reopen)"** button for remote-less users — two-tap confirm
  (first tap arms + warns, second tap exits), danger styling.
- New `DeviceIdModule.exitApp()` ReactMethod wraps the existing static
  `disableAutoReopenAndCloseApp()` — identical to embedded CMS "Reopen
  OFF" / long-press BACK: kiosk auto-reopen disabled, reopen alarms
  cancelled, `finishAndRemoveTask()`. App reopens manually from launcher;
  boot auto-start unaffected.

## 2026-12-11 (Standby video on activation lock screen)

- `DeviceActivationScreen` now plays a bundled attract video behind the
  activation card — `standby_video_landscape.mp4` / `_portrait.mp4` in
  `android/app/src/main/assets`, picked by `useWindowDimensions` orientation.
  Uses the existing `NativeVideoPlayer` (ExoPlayer, `asset:///` URI),
  muted + repeat + cover. Card background is fully transparent (was navy
  `#14202d`) with a 40% dim overlay so the video shows through; `onError`
  falls back to the plain dark background. Zero network/server cost.

## 2026-12-11 (Brand lockup shifted left)

- `.brand-lockup` in `cloud-frontend/src/index.css` gained
  `margin-left: -8px` — orb, arrow and text move slightly left together
  on every CMS screen that uses the component.

## 2026-12-11 (logoText limit 12 → 13)

- `logoText` max length raised 12 → 13 everywhere: AdminConfig +
  AdminDealers inputs (`maxLength`), `globalConfig.controller` and
  `user.controller` (dealer create/update) `slice(0, 13)`.

## 2026-12-11 (Audit Logs page responsive)

- `AdminAuditLogs.tsx` now matches the other admin pages: mobile/tablet
  (`<lg`) renders a card list (checkbox, expand, actor/action/target/IP)
  instead of a horizontally-scrolling table; desktop keeps the full table.
  Pagination row wraps on narrow screens. Filters already flex-wrap.

## 2026-12-11 (Full rebrand → "NVAPlayer Signage")

- **Product renamed everywhere** — old names `SignagePlayerTV` /
  `NVA Player TV` replaced by new brand **NVAPlayer Signage**
  (pre-production, so `applicationId` change is safe).
- **Android**: `applicationId`/`namespace` → `com.nvaplayer.signage`,
  native package `com.signageplayertv` → `com.nvaplayer.signage`
  (16 files moved), manifest package attr, `app_name` → "NVAPlayer
  Signage", Gradle root project → `NVAPlayerSignage`, RN root component
  → `NVAPlayerSignage`, release APK → `NVAPlayer-Signage.apk`, APK
  self-update download name → `NVAPlayer-Signage-update.apk`.
- **RN app**: `app.json` name `NVAPlayerSignage` / displayName
  "NVAPlayer Signage", `package.json` → `nvaplayer-signage`, splash +
  mode-panel brand text → "NVAPlayer Signage", cloud embed origin →
  `https://com.nvaplayer.signage`.
- **Cloud CMS**: tab title → "NVAPlayer Signage CMS", login fallback +
  heading rebranded.
- **LAN/PC CMS (`server/`)**: exe → `NVAPlayer-Signage.exe`, installer
  `NVAPlayer-Signage-Setup.exe`, Inno script names/URLs/firewall rules,
  CMS page title/heading, runtime data dir → "NVAPlayer Signage",
  package → `nvaplayer-signage-server`.
- **Infra**: PM2 app → `nvaplayer-signage-backend`, nginx site/logs →
  `nvaplayer-signage`, dev DB default → `nvaplayer-signage`, S3 backup
  archives → `nvaplayer-signage-db-*`.
- **iOS**: project/target/scheme/source dir renamed to
  `NVAPlayerSignage` (Podfile target updated).
- **Docs**: README, DEPLOYMENT, RUNBOOK, ROLLBACK, MASTER_AUDIT_PROMPT,
  installer README updated to new names.
- **Second pass (user-visible strings)**: keep-alive notification title →
  "NVAPlayer Signage", embedded CMS login heading → "NVAPlayer Signage
  Login", deprecated root `App.tsx` placeholder, CMS backup export
  filenames → `nvaplayer-signage-backup-*`, dev-script default Mongo DB
  names unified → `nvaplayer-signage`. AsyncStorage `@signage_*` keys
  intentionally unchanged (renaming would log out every device).
- **CMS login page**: BrandLogo fallback + heading now "NVAPlayer" /
  "NVAPlayer Login" (was "NVAPlayer Signage").
- **Arrow alignment**: dotted brand arrow now vertically centred on the
  text — splash uses flex-centering (`top/bottom:0`), CMS BrandLogo
  viewBox padded (`0 -1.5 48 27`) so dots keep a small gap top/bottom.
- **APK brand text**: splash screen + device-panel header now show
  "NVAPlayer" only ("Signage" dropped on those two screens);
  `app.json` displayName stays "NVAPlayer Signage".
- **Build fix**: `android/gradle.properties` gained
  `android.useFullClasspathForDexingTransform=true` — workaround for
  intermittent `DexArchiveMergerException` (`mergeExtDex*`) on AGP 8.x.
  Verified: `assembleDebug` BUILD SUCCESSFUL after clean rebuild.
- **Deploy hardening**: new `cloud-backend/scripts/deploy.sh` — builds,
  then deletes BOTH legacy (`nvaplayer-backend`) and current PM2 names
  before start (no port-3000 conflict after rename). `server/index.js`
  auto-migrates the PC-CMS data dir `NVA SignagePlayerTV` →
  `NVAPlayer Signage` on first launch (existing installs keep data).
  DEPLOYMENT.md documents the deploy script, nginx site name and the
  uninstall-old-APK warning. S3 backup retention is prefix-based
  (`db-backups/`), so legacy `nva-db-*` archives are still purged — no
  change needed there.
- **Unchanged on purpose**: device identity (ANDROID_ID + hardware
  fingerprint — same signing key keeps IDs stable), license keys
  (`NV-XXXX`), API paths, MongoDB collections, deprecated Vercel URLs in
  `licenseService.ts` (historical).

## 2026-12-11 (Admin audit log manual deletion)

- **`DELETE /api/audit-logs`** (admin-only) — three purge modes:
  `{ids:[...]}` (max 500 per call), `{action,targetType,from,to}` filter
  match, or `{all:true}`. Empty filter bodies are rejected so a malformed
  request can't silently wipe the collection.
- **Self-auditing** — every purge writes an `audit_purge` entry
  (`targetType='audit'`, `targetId='bulk'`) recording the admin, mode,
  deleted count and filter, so accountability survives the cleanup.
- **Audit Logs page** — row checkboxes + select-all, "Delete selected",
  "Delete filtered" (uses the active filters — e.g. old month) and a red
  "Clear all" button; all actions confirm first.
- `AuditLog` enums extended with `audit_purge` action and `audit`
  targetType.

## 2026-12-11 (Mode-wise heartbeat, data retention jobs, admin Audit Logs page)

- **Per-mode heartbeat cadence** — new `GlobalConfig.modeHeartbeatSeconds`
  `{usb: 86400, lan: 43200, cloud: 900, adminOnly: 900}` (60s–72h, editable
  in Admin → Config). The heartbeat response now echoes the interval for
  the device's own mode; the APK adopts it live (clamp widened to 72h).
  USB/LAN devices — which play offline — check in 48–96× less often than
  cloud. Offline detection sweep now derives each
  device's stale threshold from its mode (2 missed beats + 2min jitter),
  so long-cadence devices are not falsely flagged offline. Legacy
  `deviceHeartbeatSeconds` remains the fallback for unknown modes.
- **Revoked license purge** — `purgeRevokedLicenses()` hard-deletes
  `revoked` licenses 90 days after revocation (runs in the 15-min license
  sweep). Expired-license purge (7d) unchanged; renewal chains, suspended,
  unused and active licenses are never touched. Per-owner `license_delete`
  audit summaries preserved.
- **Order retention job (hourly)** — `pending` orders auto-cancel after 7
  days (bank-transfer buyers get a week, not 72h); `cancelled` orders
  hard-delete after 90 days only when no live license references them.
  `paid`/`refunded` orders are never auto-deleted — refunded remain
  manually deletable by admin.
- **Audit log retention 90d → 60d** — TTL index spec updated; boot
  migration rebuilds `timestamp_1` only when the stored
  `expireAfterSeconds` differs (no-op afterwards).
- **Admin → Audit Logs page** (`/admin/audit-logs`) — full audit trail
  viewer: action/target-type/date filters, expandable details JSON, IP,
  actor role, pagination. Defaults to the last 60 days. Sidebar entry
  added; dealer activity modal unchanged.
- **Schedule template cap** — verified already enforced
  (`MAX_TEMPLATES_PER_TARGET = 20` per device/group target); no change
  needed.

## 2026-12-11 (Admin orders — refunded orders now deletable)

- **Refunded orders can be deleted** — `DELETE /api/admin/orders/:id`
  previously rejected both `paid` and `refunded` orders as financial
  records. Now only `paid` orders are hard-blocked (money received, never
  returned — refund first); `refunded` orders delete cleanly since the
  refund already settled the money.
- **Safety checks unchanged** — deletion is still refused while any live
  license (`unused`/`active`/`suspended`) references the order, and every
  delete writes a `delete_order` audit log entry.
- **CMS confirm dialog** — `AdminOrders` delete modal now shows
  status-specific consequences: refunded orders warn that the order +
  refund/payment history is permanently removed; pending/cancelled keep
  the existing warning.

## 2026-12-10 (Payment instructions — UPI QR + bank details in GlobalConfig)

- **New GlobalConfig payment fields** — `paymentUpiId`, `paymentPayeeName`,
  `paymentBankDetails`, `paymentInstructions` (defaults: Kotak UPI
  `patel.madhabhai79@kotak`, payee `3 VIEW TRADE LLP`, Kotak bank a/c +
  IFSC + GST). Editable in Admin → Config → Payment Instructions card;
  length-validated in `PUT /config`, exposed via `GET /config/public`.
- **Auto-generated UPI QR** — new `PaymentInfoBox` component
  (`react-qr-code`) builds a `upi://pay?pa=…&pn=…&cu=INR` QR from the
  configured UPI ID — no image upload needed, always in sync. Renders
  nothing when no payment info is configured.
- **Shown where money changes hands** — public self-serve activation
  page (`ActivateDevice`, before submit) and dealer buy-licenses order
  card (above the payment-reference input).
- **Customer payment ref on activation orders** — `ActivateDevice` now
  has an optional "Payment Reference" field; stored as
  `Order.activation.paymentRef` (deliberately NOT `order.paymentRef` —
  that field has a unique index reserved for admin-verified refs).
  AdminOrders confirm dialog shows it in an amber "verify before
  confirming" box.
- **Success-screen payment reminder** — after submitting, the
  activation page shows the order number plus the payment box again so
  a customer who hasn't paid yet can still scan the UPI QR.
- **Payment visibility polish** — DealerOrders shows the payment box
  again while any order is pending and displays each order's payment
  ref; AdminOrders list rows show the customer-declared ref (amber)
  next to the verified one; ActivateDevice shows payment details
  before the ref input.

## 2026-12-10 (GlobalConfig — grace days + server-owned heartbeat)

- **Grace days now configurable** — new `defaultGraceDays` (default 3) and
  `maxGraceDays` (default 30) on `GlobalConfig`, editable in Admin →
  Config → Device Timing & Grace. `clampGraceDays` accepts bounds;
  `createDevice`, `updateDevice` (plan/grace change) and mode-change
  auto-expiry all pass the configured values. `maxGraceDays >=
  defaultGraceDays` is enforced server-side.
- **`modeExpiryDays` finally has a UI** — the per-mode auto-expiry days
  (lan/cloud/usb/adminOnly) were API-only; the same Config card now
  exposes them. Defaults: lan=365, cloud=365, usb=0, adminOnly=0. A
  startup migration seeds these on existing GlobalConfig docs that still
  hold the old all-zero values.
- **Heartbeat interval is server-owned** — new
  `deviceHeartbeatSeconds` (default 900, range 60–3600) on GlobalConfig,
  echoed as `heartbeatSeconds` on every `POST /devices/:id/heartbeat`
  response and in `GET /config/public`. The APK adopts it live
  (`cloudService.applyServerHeartbeatInterval`) and re-arms its timer —
  no APK update needed to retune cadence.
- **Offline threshold auto-derives** — the backend offline-detection job
  now computes its threshold from the same config value
  (`heartbeatSeconds × 2 + 120s` jitter ≈ 32min at the 900s default)
  instead of the stale hardcoded 8 minutes that assumed a 180s heartbeat.
  Fixes false-offline flapping when a heartbeat is delayed.
- **Licensed devices exempt from mode auto-expiry** — `validityDays=0`
  on a Product means lifetime (FREE-* grant licenses rely on this), so
  `modeExpiryDays` must never override it. Both mode-change paths
  (`POST /devices/:id/mode` and `PUT /devices/:id` with `mode`) now skip
  auto-expiry when `device.licenseId` is set — previously the dedicated
  endpoint leaked the mode default onto lifetime-licensed devices, and
  the PUT path skipped `modeExpiryDays` entirely (inconsistent).

## 2026-12-10 (CMS — global support contact)

- **Admin → Config → Support Contact card** — new `supportPhone` /
  `supportEmail` fields on `GlobalConfig` (phone max 30 chars, email max
  120). Saved via the existing `PUT /config` endpoint.
- **Shown everywhere dealers/users need help** — new `SupportContact`
  component renders tap-to-call (`tel:`) and tap-to-mail (`mailto:`)
  links in the sidebar footer (desktop + mobile menu) of Admin, User and
  Dealer layouts, and on the login page. Hidden entirely when both
  fields are empty.
- **API** — `GET /config/public`, `GET /config/branding` and
  `GET /config/branding/public` now return `supportPhone`/`supportEmail`
  so the unauthenticated login page can show them too.

## 2026-12-10 (Cloud backend — suspended users count fix)

- **`GET /users?suspended=true|false` now actually filters** — `getUsers`
  destructured the `suspended` query param but never applied it to the
  Mongo filter, so the admin dashboard "Suspended" card showed the total
  user count instead of the suspended count. `suspended=true` now matches
  `suspended: true`; `suspended=false` matches `$ne: true` so legacy docs
  without the field still count as active.

## 2026-12-10 (APK — remote DOWN-key screen rotation)

- **DOWN key rotates the screen on tvMode (USB/LAN) devices** — pressing
  DPAD_DOWN on the TV remote cycles orientation
  horizontal → vertical → reverse-horizontal → reverse-vertical. The
  native side already emitted `tvRemoteKey` "down" events
  (`MainActivity.kt`); they were previously unused in JS.
- **Player-only gate** — rotation works only while the bare player is on
  screen. USB settings, admin/CMS panel, mode selection, splash/boot,
  activation/lock, maintenance, update, APK-download, PDF-conversion and
  emergency-alert screens all keep it disabled via
  `playerScreenActiveRef`.
- **Persistent across power cycles** — the choice is stored in AsyncStorage
  key `screen_orientation_override_v1` (NOT config.json), so the embedded
  CMS server config re-fetched on every boot cannot wipe it. USB Settings
  panel saves now sync the same override so panel and remote never fight.
- **Cloud mode excluded** — server config owns orientation there; the
  override only applies when `appMode === "tvMode"`. 400ms debounce guards
  against remote key-repeat.

## 2026-12-10 (Docs — master audit prompt)

- Added `docs/MASTER_AUDIT_PROMPT.md` — a reusable, project-specific
  audit & testing prompt covering all four deployables (TV APK, cloud
  backend, cloud CMS, legacy server), business domains (roles/tenancy,
  licensing, device lifecycle, config/schedules, media, branding), and
  audit dimensions (functional, security, data integrity, error
  handling, performance, production readiness). Re-run anytime by
  asking Cascade to read the file and execute the audit.

## 2026-12-10 (Suspension hardening — media + socket cutoff)

- **Suspended users lose media access** — `fileAccessAuth` now selects and
  checks `User.suspended` (15s cache) and returns `403 Account is suspended`.
  Previously a suspended dealer/customer could keep streaming media files
  with their existing JWT until token expiry.
- **Suspended users' sockets are killed** — socket auth middleware now
  rejects suspended users, and `suspendUser` force-disconnects the target's
  `user:<id>` room (dealer suspension also drops every customer socket in
  the tree; sub-user sockets ride their parent's room). New helper
  `disconnectUserSockets()` in `socket/socket.ts`.
- **Audit correction** — all backend search endpoints were already
  case-insensitive (`'i'` regex flag); no change needed. Dealer-delete
  media cleanup already matched the requested behavior (deleted accounts'
  media purged, admin-transferred customers' media kept).

## 2026-12-10 (Dealer offboarding — license/user transfer on delete)

- **Dealer delete no longer kills customer devices** — when an ADMIN deletes
  a dealer, `purgeUserAccount` runs in transfer mode: live purchased/grant
  licenses move to the admin account (active keys keep their devices
  running), customers with ≥1 active device are re-parented to admin
  (role stays `user`), and only the rest of the tree is purged. Comp
  licenses are still revoked. Dealer-initiated customer deletes and
  non-dealer deletes keep the old revoke-everything behavior.
- **Delete preview** — `GET /api/users/:id/delete-preview` (admin) returns
  what a dealer delete will transfer vs delete; the AdminDealers delete
  dialog shows it before confirming. Response/audit now include
  `licensesTransferred` + `usersTransferred`.

## 2026-12-10 (Payment/order/QR/sub-user hardening — round 2)

Backend (`cloud-backend`):

- **One payment ref = one order, DB-enforced** — new partial unique index
  on `Order.paymentRef` (pending/paid only; cancelled/refunded keep their
  ref for accounting but don't block reuse). `createOrder` and
  `confirmOrder` now surface duplicate-key errors instead of retrying or
  crashing, closing the concurrent-confirm race the app-level check
  couldn't.
- **Tier clarified as per-order bulk discount** — pricing stays
  order-quantity-based (silver/gold/platinum unlock only by buying enough
  in ONE order; lifetime license count never affects price). Removed the
  misleading lifetime-tier displays: `DealerSettings` account overview,
  `AdminDealers` list rows, and the entitlements modal tier/next-tier
  lines (purchased-license count kept).
- **QR activation abuse hardened** — `POST /api/public/activate` gets a
  strict 10/15min per-IP rate limit; pending activation orders older than
  72h are auto-cancelled so a fake/abandoned order can't block a device's
  real activation; `activateOrderDevice` refuses already-activated
  devices and no longer overwrites name/mode/contact of a device owned by
  someone else (attacker-supplied QR data can't hijack it).
- **Sub-user permission gaps closed** — `PATCH /devices/:id/mode` now
  requires the `devices` permission; `auth` middleware merges stored
  sub-user permissions over schema defaults so legacy accounts without a
  permissions object no longer get implicit access (subUsers stays off).

## 2026-12-10 (License & suspension leak fixes — deep hardening)

Backend (`cloud-backend`):

- **Unsuspend no longer revives dead licenses** — license revocation now
  marks devices `deactivatedReason: 'license-revoked'` (new enum value)
  instead of `'suspended'`, and `unsuspendUser` re-validates every
  candidate: only devices with a still-valid bound license, `adminOnly`
  mode, or a live legacy expiry plan are reactivated. Revoked/expired
  licenses stay off. Response/audit now report `skippedDevices`.
- **Account purge revokes owned licenses** — `purgeUserAccount` (admin
  user delete + dealer customer delete) now revokes every `unused`/
  `active`/`suspended` license owned by the deleted tree
  (`revokedReason: 'owner-deleted'`), deactivating any foreign device
  still bound to one. Paid keys can no longer be orphaned.
- **Paid keys protected from bulk delete** — `DELETE /admin/licenses`
  skips `unused` + `purchased` licenses ("refund through the order
  first"); only comp/grant/expired/revoked keys are deletable.
- **Suspension cascades through the tree** — new `hasSuspendedAncestor`
  helper walks the parent chain; `auth` middleware, `login`, and
  `fileAccess` now reject sub-users/customers while any ancestor
  (parent customer or dealer) is suspended.
- **License claim/renew race fixed** — device binding is now an atomic
  `Device.updateOne` conditioned on the previously-read `licenseId`;
  on conflict the freshly-claimed license rolls back to `unused`
  instead of being orphaned. Old license retires only after the new
  bind succeeds.
- **Sub-user license routes gated** — `POST/GET /devices/:id/license*`
  and `POST /devices` now require `devices` permission.
- **Duplicate payment refs blocked** — `confirmOrder` rejects a
  `transactionRef` already used by another paid order.
- **Grant qty validated** — `POST /admin/dealers/:id/grant` rejects
  `qty < 1` instead of silently granting 1 license.
- **Refunded orders undeletable** — `DELETE /admin/orders/:id` now
  blocks `refunded` orders too (financial records).
- **Public config whitelisted** — `GET /config/public` returns only
  update/branding/announcement/quota-display fields; tier thresholds,
  refund deduction and security/session tuning are no longer exposed.
  Admin UI switched to the full `GET /config` endpoint.
- **License sweep 15 min** — expired licenses stop counting toward
  dealer tier/quota within 15 minutes instead of an hour.

## 2026-12-09 (CMS apply → silent, no splash)

- Embedded CMS (`EmbeddedCmsServer.java`) and LAN CMS (`server/routes/config.js`)
  no longer restart the app after upload+save (`restartAfterUpload`). They now
  emit `media-updated` instead, so config/media changes apply live — like
  cloud mode — without the 5s boot splash. Explicit "Restart App" actions
  still restart as before.

## 2026-12-09 (Orb glass highlight removed)

- Removed the white glass/reflection overlay from the orb in both the TV
  splash (`SplashScreen.tsx`) and the CMS `BrandLogo` fallback — the
  Indian-flag rows + Ashoka Chakra now render flat and clean.

## 2026-12-09 (CMS brand orb → flag + chakra; heartbeat 7 min)

- `BrandLogo` fallback orb (no uploaded logo) now shows the Indian-flag
  design — saffron/white/green rows + navy Ashoka Chakra SVG — matching
  the TV splash; spinning ring palette updated to flag colours. Uploaded
  logos are unaffected.
- APK heartbeat interval increased 3 min → **7 min** (`cloudService.ts`);
  config/emergency still arrive instantly via socket.

## 2026-12-09 (Splash orb → Indian flag + Ashoka Chakra)

- `SplashScreen.tsx` orb rows changed from red/white/blue to Indian flag
  colours (saffron `#ff9933` / white / green `#138808`); the spinning
  segmented ring dots match the same palette. The centre brand letter is
  replaced by a navy Ashoka Chakra (24 spokes + hub, drawn with plain
  Views — no SVG dependency). Black background and arrow/text animation
  unchanged. Chakra matches real Ashoka Chakra proportions — thin rim,
  24 spokes stopping at a small centre nave (~18% diameter), sized
  inside the orb's white middle row (0.3×).

## 2026-12-09 (CMS "Made in India" badge)

- New `MadeInIndia` component (simplified Ashoka Chakra SVG + text) shown
  bottom-center on the login page and in the sidebar footer (desktop +
  mobile menu) of Admin, Dealer and User layouts — covers admin, dealer,
  user, sub-user, duser and dsub-user areas.

## 2026-12-09 (TV splash background → black)

- **APK boot splash** (`src/components/SplashScreen.tsx`) background changed
  from white to black; brand lockup (orb + dotted arrow + "NVA Player" text)
  unchanged.

## 2026-12-09 (Cleanup: dead code, stale tier, config cache, logout)

- **Dead code removed** — `revokeOrderLicenses()` deleted from
  `license.service.ts` (no callers after the license-level refund refactor).
- **`GET /dealer/products` slimmed** — dropped the unused `progress` query
  (`getTierProgress` license count) and the misleading always-MRP
  `unitPrice`/`discountPct`/`tier` fields; the buy page prices tiers
  client-side from `mrp` + `tierDiscounts` + `thresholds`.
- **Stored `User.tier` freshness** — `sweepExpiredLicenses()` now refreshes
  each affected owner's tier after marking licenses expired (active→expired
  drops the valid-license count; previously the stored tier drifted stale
  until the next license mutation).
- **GlobalConfig cache invalidation** — new `invalidateConfigCache()` called
  after the `findOneAndUpdate` in `PUT /admin/tier-thresholds`, so
  `refundDeductionPct`/threshold changes apply immediately instead of after
  the 30s cache TTL.
- **Logout consistency** — Admin/Dealer/User layouts now also clear the
  `session` and `lastActivity` localStorage keys (previously only the idle
  timeout did).
- **API.md** — refund endpoints documented as license-level partial refunds.

## 2026-12-09 (License-level refunds + order-qty tier pricing)

- **Partial license refunds** — Orders → Refund now opens a dedicated page
  (`/admin/orders/:id/refund`) listing every license on the order with its
  status, purchase price and computed refund price. Admin selects which
  UNUSED licenses to refund; active/in-use, expired, revoked and
  comp/grant licenses are never refundable. Amount is computed
  server-side from each license's stored `pricePaid` — the client never
  sends money figures.
- **Refund deduction setting** — new `GlobalConfig.refundDeductionPct`
  (default 30%) editable on Admin → Products next to the tier thresholds;
  the same value drives every refund calculation.
- **7-day refund window** — refunds are only allowed within 7 days of
  `paidAt`; older orders show "Refund window closed" and the API rejects.
- **Order refund history** — `Order.refunds[]` + `refundedAmount` record
  every partial refund; the order stays `paid` until every refundable
  license is returned, then flips to `refunded`.
- **Tier pricing fix** — dealer discount tier (silver/gold/platinum) is
  now resolved from THIS order's quantity only; previously owned licenses
  no longer count toward the discount. Buy page prices, tier badge and
  "next tier" hint all mirror the same order-qty rule, so displayed price
  always equals charged price.
- **Expired license purge** — licenses in `expired` status for more than
  7 days are hard-deleted by the hourly license sweep (renewal-chain
  licenses referenced via `renewedFromLicenseId` are kept); per-owner
  `license_delete` audit entries are written.

## 2026-12-08 (Mode panel cleanup + conditional device secret)

- **"Mode Locked" box removed** — CMS-managed devices no longer see a
  pointless lock notice on the TV-remote back panel; it is now a clean
  Device Info panel (CMS access / cloud status + Device ID + Close).
  Legacy unmanaged devices keep the LAN/Cloud/Admin mode buttons.
- **Device Secret box is now conditional** — shown only when the CMS
  actually requires a secret (`secretRequired` flag persisted from the
  activation-check response) AND the device is in cloud mode. LAN/USB
  devices never see it.
- **Auto-close pause on secret focus** — the panel's 8s auto-hide timer
  holds while the secret `TextInput` is focused (remote typing is slow),
  and resets cleanly when the panel closes.
- **Panel UI redesign** — branded header (NVA orb + "Device Panel"),
  card-based layout, ambient glows, responsive scaling (`sp()` units)
  and ScrollView so it fits phones, tablets and TVs in both orientations.
- **QR + IP chip in USB/Storage Settings header** — a small QR code
  (LAN CMS URL) with the TV IP underneath now sits next to the
  Refresh App / Close buttons, so a remote-less user can open this panel
  via mouse click and scan it to reach the CMS.
- **Group Manager redesign (embedded CMS)** — the group editor now shows
  every discovered device in one scrollable list: membership checkbox,
  online badge and an inline rename field per row. Devices already in a
  group are locked (checked + disabled, "In: <group>" badge) so they
  cannot join a second group; the group being edited stays editable.
  `saveGroup` also filters locked IDs server-side as a safety net.
- **USB/nvsign playback animation = none** — `buildUsbConfig` now forces
  `animation: "none"` so USB/Storage slides cut directly between items in
  USB and LAN modes (previously the CMS `"slide"` default leaked in via
  the base-config spread). Cloud mode was already hardcoded to none.
- **Embedded CMS "Reopen OFF" now closes the app** — the button sends
  `closeApp: true` to `/config/auto-reopen`; the server then runs the
  same path as long-press BACK (auto-reopen off + alarms cancelled +
  `finishAndRemoveTask`). The file-picker pre-step still only disables
  auto-reopen without closing.

## 2026-12-08 (Offline enforcement + brand splash)

- **APK offline guard** (APK-side only, zero backend cost) —
  `offlineGuardService` tracks the last successful server contact
  (heartbeat / device-token / activation check). After
  `OFFLINE_GUARD_BANNER_DAYS` (75) a slim warning banner shows over
  playback; after `OFFLINE_GUARD_LOCK_DAYS` (90) a full-screen
  "Internet Connection Required" overlay blocks playback with a
  **Connect to Wi-Fi** button (`DeviceIdModule.openNetworkSettings`
  native method → Android Wi-Fi/network settings intents). Any
  successful heartbeat auto-clears the overlay; a high-water clock mark
  prevents date-change bypass. Thresholds live in
  `cloudRuntimeConfig.ts` (fractional values allowed for testing).
- **Brand splash on boot** — first ~6s of every cold start shows
  `SplashScreen`, an RN port of the CMS `BrandLogo` lockup: red/white/blue
  orb (first letter), dotted ">" arrow, and live-write "NVA Player" text
  with the same red/blue two-tone and stagger timing. Fixed brand text —
  no API calls, identical on every device online or offline.

## 2026-12-07 (Self-serve QR TV activation)

- **APK lock screen QR** — `DeviceActivationScreen` now shows a QR code
  (served as PNG by the backend) that encodes
  `{FRONTEND_URL}/activate?d=<deviceId>`. No new APK dependencies — the
  image is a plain remote PNG.
- **Public activation API** (`/api/public/activate`, no auth):
  `GET /products` (sellable usb/lan catalog + MRP), `GET /device/:id`
  (registration status), `GET /qr.png?d=` (QR image), `POST /` (create
  pending activation order). Cloud/adminOnly modes are not offered.
- **`/activate` page** (cloud-frontend, public route) — mobile-friendly
  form: Device ID (prefilled from QR), Device Name, Business Name,
  Mobile, Location (all required + validated), Playback Mode
  (USB / LAN / LAN Lifetime pseudo-mode) with live price and per-mode
  price cards in the header. Submits a pending order.
- **Order → auto-activation** — `Order.activation` subdoc stores the
  device/customer/mode metadata. `confirmOrder` now calls
  `activateOrderDevice`: upserts the Device (mode + contact details +
  assignee = order buyer), claims the order's license via the existing
  `claimLicense` engine, and the TV activates on its next heartbeat.
  Idempotent on re-confirm; failures surface as `activation.error`
  without breaking the order confirm. Refunds already deactivate bound
  devices via `revokeOrderLicenses`.
- **Customer accounts** — self-serve buyers get a real `user` account
  keyed by mobile (`mob-<mobile>@selfserve.local`, random password) so
  licenses have an owner and devices an assignee.
- **Admin Orders visibility** — `getOrders` now attaches buyer `phone`
  and a live `activationDevice` record (name/mode/activated) for
  QR-activation orders. AdminOrders shows a cyan **QR Activation**
  badge, device id + mode + Activated/Pending/Not-registered status,
  buyer phone, an activation info block in the confirm modal, and a
  post-confirm toast reporting whether the device activated.
- New backend dep: `qrcode` (+ `@types/qrcode`) for QR PNG generation.

## 2026-12-07 (cloudByos removed + LAN Lifetime product)

- **`cloudByos` mode fully removed** — the mode, `Device.cloudServerUrl`
  field, and all BYOS server-URL routing are gone from backend models,
  services, controllers, CMS frontend, and the APK. Final device modes:
  `usb`, `lan`, `cloud`, `adminOnly`. No data migration needed (no
  cloudByos devices existed in dev).
- **New `LAN-LIFETIME` product** — seeded in `scripts/seed-products.js`:
  mode `lan` (identical LAN player/CMS behaviour as `LAN-ONPREM`),
  `billingType: 'one_time'`, `validityDays: 0` → license `expiresAt: null`
  (never expires). MRP ₹4,999 (admin-editable like any product); same
  dealer tier discounts as LAN-ONPREM. Devices activated with a
  LAN-LIFETIME license run the LAN player and never expire.
- **Cleanup** — `FREE-CLOUDBYOS` grant SKU removed from
  `license.service.ts`/`seed-products.js`; mode lists, badges, filters,
  quota keys, `modeExpiryDays`, `modeLimits`, and dealer/admin UI updated
  everywhere (AdminProducts, AdminDevices, AdminDeviceEdit, AdminDealers,
  AdminDashboard, AdminUsers, DealerDevices, DealerDashboard,
  DealerBuyLicenses, DeviceModeBadge, api.ts, deviceModeService,
  cloudService, App.tsx). One-time `scripts/migrate-*.js` files keep
  their historical cloudByos references (already executed; not re-run).
- **"LAN Lifetime" pseudo-mode in device forms** — Admin/Dealer device
  create forms now show a `LAN Lifetime` option in the Playback Mode
  dropdown (only when a lifetime lan product exists in the catalog). It
  is UI-only: the device is always created with `mode: 'lan'`; the plan/
  license picker is restricted to one_time + validityDays=0 lan products
  (LAN-LIFETIME). `getDevices` now attaches `licenseProductSku` and
  `DeviceModeBadge` renders a teal **LAN Lifetime** badge for lan devices
  bound to a LAN-LIFETIME license (AdminDevices, DealerDevices,
  UserDevices). DealerBuyLicenses cards got per-SKU label/desc overrides
  so LAN-LIFETIME no longer shows the "LAN On-Prem" subtitle.
- **DB migration** — `scripts/migrate-byos-to-lanlifetime.js` rewrote the
  existing CLOUD-BYOS product doc to LAN-LIFETIME and stripped
  `modeLimits.cloudByos` / `modeExpiryDays.cloudByos` keys.

## 2026-12-07 (Security & Session settings)

- **Unified password policy** — every role (admin/dealer/user/sub-user)
  now requires 6-15 chars + 1 uppercase + 1 number + 1 symbol. Single
  validator `utils/passwordPolicy.ts` (backend) mirrored in
  `cloud-frontend/src/utils/passwordPolicy.ts`. Applied at ALL password
  touchpoints — previously `register` and admin `updateUser` had NO
  validation, and 6 other spots only checked length ≥6. Frontend forms
  (AdminUsers, DealerUsers, UserSubUsers, DealerSubUsers, UserSettings,
  DealerSettings) validate before submit and show the rule in placeholders.
- **Account lockout** — `User.failedLoginAttempts` + `User.lockedUntil`.
  After `loginMaxAttempts` (default 5) failed logins the account freezes
  for `loginLockoutMinutes` (default 15) → HTTP 423 with retry time.
  Successful login resets the counter; admin/dealer/parent password resets
  clear the lock so no account gets stuck.
- **Config-driven session** — `GlobalConfig` gains `loginMaxAttempts`,
  `loginLockoutMinutes`, `sessionTimeoutHours` (JWT lifetime, default
  168h = 7d, was hardcoded `'7d'`), `sessionIdleMinutes` (default 30,
  0 = off). All editable in Admin → Config → new "Security & Session"
  card; JWT expiry applies to NEW logins only.
- **Idle logout (CMS)** — new `SessionTimeout` component tracks activity
  (mouse/key/scroll/touch, throttled), logs out + blacklists the JWT via
  `/auth/logout` after `sessionIdleMinutes` of inactivity. Login response
  now returns `session: { timeoutHours, idleMinutes }`.
- **Hardening** — `createUser` now normalizes email (trim+lowercase)
  before the duplicate check, closing a case-variant duplicate gap.

## 2026-12-05 (Storage Cleanup tool)

- **Admin → Config → Storage Cleanup card** — "Preview Cleanup" scans and
  shows counts/sizes, "Delete Now" (with confirm dialog) removes them.
- **What gets deleted** (only files older than 24h):
  - *Temp uploads* — incomplete multer/chunked-upload leftovers under
    `uploads/temp/` (never get a Media record).
  - *Orphan files* — objects under `users/` (local disk AND S3) whose
    path has no `Media` document — leftovers from failed deletes.
- **What is NEVER touched**: any file with a Media record = every user's
  actual library, including archived (`deletedFromLibrary`) media still
  referenced by device configs. In-flight uploads (<24h) are safe too.
- **Backend**: `GET /api/config/cleanup/preview` + `POST /api/config/cleanup`
  (admin-only), new `services/storageCleanup.ts` (local walk + S3
  ListObjectsV2/DeleteObjects), audit-logged as `storage_cleanup`.
- Empty directories under `temp/` and `users/` are pruned after cleanup.

## 2026-12-05 (Upload file-type whitelist)

- **Media uploads restricted to 7 types** — `.jpg .jpeg .png .webp
  .mp4 .mov .m4v` (covers iPhone `.mov`/`.m4v` and Android `.mp4`).
  Enforced in both paths: multer `fileFilter` (`media.routes.ts`) and
  chunked-upload init (`chunkedUpload.controller.ts` extension +
  canonical MIME map). Removed `.gif .bmp .mkv .webm .avi .3gp .mpg
  .mpeg .pdf` — formats the TV player can't reliably play.
- **CMS upload picker** (`UserLibrary`) `accept` attribute updated to
  match, so unsupported files can't even be selected.
- **Emergency Alert box synced** — `EmergencyAlertBox` now accepts only
  the same 7 types (it uploads through the same `/media/upload` API, so
  `.gif`/`.bmp` would have been rejected server-side anyway).

## 2026-12-05 (Logo text limit + spacing)

- **`logoText` capped at 12 characters** — `maxLength` on both admin
  inputs (global config + dealer form) plus server-side `.slice(0, 12)`
  in `updateConfig` and dealer create/update so API bypass can't exceed it.
- **Brand text moved closer to the orb** — `.brand-text` margin-left
  -10px → -18px.

## 2026-12-05 (Login page fixed branding)

- **Login page always shows "Signage CMS"** — new `textOnly` prop on
  `BrandLogo` skips the branding fetch entirely and renders the animated
  lockup with the fixed fallback text. No logo image, no global/dealer
  branding leaks onto the sign-in screen; also immune to backend outages.

## 2026-12-05 (Dealer logoText + config-save cache fix)

- **Per-dealer `logoText`** — new `User.logoText` field, editable in
  Admin → Dealers add/edit form. Branding resolution for dealer and
  their customers: `dealer.logoText → dealer.businessName →
  global logoText → layout fallback`. Admin keeps global-only.
- **Config save now refreshes branding** — `handleSave` in AdminConfig
  invalidates the BrandLogo module cache and the announcement react-query
  cache, so `logoText`/announcement changes apply immediately without a
  page reload.

## 2026-12-05 (Admin Config: logoText, APK rollout, maintenance, announcement)

- **Global `logoText`** — new `GlobalConfig.logoText` field set from
  Admin → Config → Branding. `GET /api/config/branding` and
  `/branding/public` now return `logoText`; `BrandLogo` uses it as the
  animated live-write text everywhere (overrides per-layout fallbacks
  like "Admin CMS"), including the login page.
- **APK rollout control** — new fields `apkMinVersion`, `apkForceUpdate`,
  `apkRolloutPercent` (0-100). Player `checkForUpdate()` now: skips the
  update for devices outside the staged-rollout bucket (stable hash of
  deviceId), treats `apkForceUpdate` OR `currentVersion < apkMinVersion`
  as a non-dismissible "Update Required" prompt (cancel/close/Back all
  blocked), and still allows normal dismissible updates otherwise.
- **Maintenance mode** — new `maintenanceMode` + `maintenanceMessage`.
  Login rejects non-admin roles with 503 + message (admins keep access).
  New `maintenanceGuard` middleware on `/api` blocks all non-GET requests
  for non-admin/non-device tokens while GETs, `/api/auth/*`, admin and
  device traffic pass through. Player shows a full-screen "Under
  Maintenance" overlay (Back swallowed) when the public config reports
  maintenance.
- **Announcement banner** — new `announcementText` + `announcementType`
  (info/warning/critical). Returned by both branding endpoints; new
  `AnnouncementBanner` component renders a colored banner at the top of
  every CMS dashboard (Admin/Dealer/User layouts). Empty text = hidden.
- **AdminConfig UI** — Branding card gained a Logo Text input; APK card
  gained Min Version, Rollout %, and Force Update controls; two new
  cards: Maintenance Mode (toggle + message + impact note) and
  Announcement Banner (message + type select).

## 2026-12-05 (License-driven limits + settings lockdown)

- **Customer slots = cloud licenses** — dealer customer limit is now 1 per
  valid `cloud`/`cloudByos` license (was 2 per license of ANY mode).
  LAN/USB/adminOnly licenses no longer create customer accounts; those
  devices stay under the dealer's own account.
- **Sub-user slots = active devices** — manual `subUserLimit` removed
  from admin/dealer UIs and all create/update endpoints. Limit is now
  computed: 1 live activated device (`activated`, no `deactivatedReason`,
  grace not expired) = 1 sub-user. Deactivating/expiring a device frees
  the slot for NEW sub-users only; existing sub-users are untouched.
- **Settings are read-only for user accounts** — profile
  self-edit (`updateProfile`) returns 403 for `user`/`sub-user`
  roles; phone/businessName are managed by admin/dealer only.
  Sub-users additionally cannot change password at all.
- **Password change cooldown** — self-service password changes limited
  to once per 7 days via new `User.passwordChangedAt`; response includes
  `nextAllowedAt`. Admin/dealer resets via `updateUser` are unaffected.
- **Per-user rate limits on settings writes** — new
  `userScopedRateLimit` middleware (keyed by userId, not IP, so shared
  office NATs don't share quota): profile update 10/hour, password
  change 5/hour. Disabled in development like the global limiter.
- **`/dealer/settings` expanded** — added Change Password card (7-day
  cooldown + rate limit apply automatically), Account Overview (email,
  role, tier, member-since), and Usage & Quota card (customers/devices
  used-vs-limit, per-mode license chips, pending-orders notice).
- **Dealer logo is admin-managed only** — removed the Dealer Logo card
  from `/dealer/settings` and deleted the `POST/DELETE /api/dealer/logo`
  self-service endpoints + handlers. Admins set dealer logos via
  AdminUsers → dealer edit; prevents repeated storage writes.
- **Settings page polish** — "Last Password Change" and "Account
  Created" now show real dates instead of hardcoded "Never"/"Recently";
  locked password form shows the next allowed date.

## 2026-12-05 (Audit Round 2) — Device-auth caching + write/read reduction

- **`verifyDeviceToken` uses the 30s device-active cache** — every
  heartbeat, health report, sync-status post, cloud-config fetch and
  socket connect used to cost one Mongo `findOne`. Now hits
  `fileauth:deviceactive` first (same cache file-access already used).
  All deactivation paths invalidate it: updateDevice, updateDeviceMode,
  deleteDevice, suspend/unsuspend, account purge, expiry sweep, and all
  three license deactivation paths (revoke, order refund, license sweep).
- **TV activation poll relaxed 60s → 5min** for activated devices —
  socket push remains the primary deactivation channel; the poll is only
  a fallback (~667 → ~133 DB reads/sec at 40k devices).
- **Dead `cacheInfo.cachedMedia`/`totalCacheSize` removed** — duplicated
  `config.sections` media URLs on every config save, never read by CMS,
  TV or any decision path. Writes stopped in device/group/schedule/user
  paths; boot migration `$unset`s legacy fields.
- **License issuance batched** — `generateLicensesForOrder` and
  `grantModeLicenses` now use one `insertMany` (was N sequential
  `create`s — a 500-license order confirm cost 500 round-trips);
  `revokeUnusedGrantLicenses` uses one `updateMany`.
- **3 redundant Device indexes dropped** (`status_1`,
  `assignedUserId_1`, `assignedUserId_1_status_1`) — covered by compound
  indexes; less write amplification on every heartbeat. Boot migration
  drops them on existing deployments.
- **Socket disconnect no longer flushes `devices:*` cache** — every
  disconnect used to invalidate every user's device-list cache; 60s TTL
  already bounds staleness.
- **`modeExpiryDays` lookups use cached `getConfig()`** (was uncached
  `findOne().lean()` on device create + mode change).
- **`playback-ok` health report skips its extra read** when no fileName
  is sent (unset of a missing field is a no-op; 404 still handled by the
  update itself).
- **Group media-assignment reconciliation batched** — 2 queries + 1
  `bulkWrite` (was 2 queries + 2 updates per device).
- **CMS device-sync polling relaxed 10s → 30s** on device detail and
  group configure pages (read-only; socket covers realtime).

## 2026-12-04 (Audit P3) — Caching + batching polish

- **`GlobalConfig.getConfig()` 30s in-memory cache** — it ran a Mongo
  findOne on every quota check, upload and config read. Cached doc is
  the same mongoose instance callers mutate+save, so writes stay
  consistent.
- **`getUsers` dealer-ID set cached 60s** (`users:dealerIds`) — was a
  full dealer scan per uncached request; flushed by existing `users:*`
  invalidations.
- **Dealer tier double-count removed** — `getDealerProducts` /
  `getDealerEntitlements` called `getDealerTier` + `getTierProgress`
  (two `countValidLicenses` aggregations); now reuse `progress.tier`.
- **`sweepExpiredLicenses` batched** — one license `updateMany` + one
  device `updateMany` + one quota invalidation (was per-license
  save + per-device updateOne).
- **`createOrder` duplicate-key retry** — `nextOrderNo`'s
  check-then-insert could race a concurrent order → 500; now retries
  with a fresh orderNo (3 attempts).
- **File-access user lookup cached 15s** — every media range request
  (CMS video preview) hit `User.findById`; now cached per user.

## 2026-12-04 (Audit P2) — Missing audit coverage + group audit fan-out

- **New audit actions** (AuditLog enum, backward-compatible):
  `schedule_create/update/delete`, `update_device`, `config_update`;
  new targetTypes `schedule`, `config`.
- **Schedule template CRUD** now audited (name, target, mode, enabled).
- **Product CRUD** now audited (sku/name/mode/mrp) — enum actions existed
  but were never emitted.
- **GlobalConfig update** now audited (fields changed + new values).
- **`updateDevice`** now audits mode/expiry-plan/grace/activation changes
  (previously only assignment changes were logged).
- **`updateDeviceMode`** now audited (previousMode → newMode).
- **`cancelOrder`** now audited (`cancel_order` action existed, unused).
- **`configureGroup` audit fan-out removed** — was one `configure_device`
  entry PER DEVICE (100-device group = 100 docs); now ONE group-level
  entry with applied/failed device counts.

## 2026-12-04 (Audit P1) — Device-list scan, cache thrash, refund batching

- **`GET /devices` health/expiry summaries** now cached under a
  filter-only key (`devices:health:*`, 60s) — paginated variants of the
  same filter reuse one summary instead of re-fetching every matching
  device document per request. Still invalidated by `devices:*` wipes.
- **Offline + expiry sweeps no longer wipe `devices:*`** — every offline
  event flushed the entire device-list cache for all users; the 60s list
  TTL already bounds status staleness (same rule as heartbeat).
- **`revokeOrderLicenses` batched** — refund of a large order ran
  N×(license save + device updateOne + tier recount + cache wipe).
  Now: one license `updateMany`, one device `updateMany`, one tier
  refresh per owner, one quota invalidation. Same end state.

## 2026-12-04 (Audit fixes) — License leak + unassign persistence

- **`createDevice` license-mandatory invariant** — a device created with
  `activated=true` was saved BEFORE the license claim/comp attempt; a
  failed claim left an activated, license-less device that played for
  free and never hit the expiry sweep. Now deactivates the device when
  no license ends up bound (adminOnly exempt, same as before).
- **`purgeUserAccount` license release** — deleting a user/dealer left
  bound licenses `active` on unassigned devices (paid slots leaked,
  devices kept playing). Now releases the license back to its owner's
  pool (comp → revoked `owner-deleted`, purchased → `unused`), clears
  the device binding, deactivates the device, revokes its sockets, and
  refreshes dealer tiers once per affected owner. License-less devices
  (adminOnly/legacy expiry plans) are untouched.
- **Unassign persistence** — `Device.updateMany({ assignedUserId: undefined })`
  in `purgeUserAccount` and `assignDevices` could be silently dropped by
  the driver; switched to `$unset` so unassignment always persists.

## 2026-12-04 (Phase 11) — Dashboard depth: orders, licenses, suspended, sub-users

- **Admin dashboard** — new stat cards: Pending Orders (click → orders),
  Suspended accounts (click → users); new "License Pool" card
  (total/unused/active/expired+revoked). Stats grid now 6 cards.
- **`GET /admin/licenses`** returns `statusCounts` aggregation (same
  shape as dealer endpoint) — powers the License Pool card.
- **`GET /users`** supports `suspended=true|false` filter (admin only,
  included in cache key) — powers the Suspended card.
- **Dealer dashboard** — "Pending Orders" card (click → orders) +
  "Recent Orders" card (last 5: orderNo, items, amount, status).
- **`GET /users/me`** returns `usage.subUsers {used, limit}` — User
  dashboard "Your Plan & Usage" gains a Sub-users tile (7 tiles,
  responsive grid).
- Fixed pre-existing syntax error: duplicated catch block at end of
  `user.controller.ts`.

## 2026-12-04 (Phase 10) — Dashboard gaps wired end-to-end

- **Dealer dashboard** — new "Customer Accounts" card (`used/limit` from
  `/dealer/usage`, license-derived 2×licenses) and "Unused License Keys"
  card (per-mode claimable key counts).
- **`GET /dealer/licenses`** now returns `unusedBySku` aggregation so the
  dashboard shows key counts without shipping the whole pool.
- **`GET /api/health`** — real DB-aware probe (mongoose readyState +
  uptime, 503 when disconnected). Admin dashboard "System Health" card
  now shows live API/DB status instead of hardcoded "Operational".
- **Sub-user dashboard verified** — `getMe` already scopes quota/devices
  to the parent account (`effectiveUserId`), which is correct since
  sub-user usage accrues to the parent. No change needed.
- Also fixed: `issue_comp_license` added to AuditLog action enum (was
  causing 500 on admin device create with plan); admin add-device form
  defaults Activate=ON + auto-picks mode's first plan; product
  deactivate/delete split (Phase 9).

## 2026-12-04 (Phase 9) — AdminProducts: separate Deactivate + permanent Delete

- **Deactivate/Activate toggle** — new Power button flips `isActive` via
  `updateProduct` (no confirm needed; reversible).
- **`DELETE /admin/products/:id` is now a hard delete** — was soft-delete.
  Guards: `FREE-*`/`isSystemGrant` products can never be deleted, and a
  product with ANY license referencing its SKU is rejected ("deactivate
  instead") because `claimLicense` resolves products by sku — deleting
  would orphan live keys.
- UI: trash button opens "Are you sure? permanently deleted" confirm;
  mobile cards got Edit / Deactivate-Activate / Delete buttons.

## 2026-12-04 (Phase 8) — Grants no longer create orders; single Apply UI

- **`createAdminGrantOrder` deleted** — admin mode-slot grants now write
  grant licenses directly (`grantModeLicenses`, `orderId` null) + one
  `AuditLog` entry. No more fake ₹0 orders per mode — Orders page shows
  real purchases only. `setDealerModeLimits` syncs all modes in one call
  with direct license create/revoke (was up to 4 orders per click).
- **AdminDealers entitlements modal** — "Grant Free Limit" section
  removed; "Set Granted Slots" is now 4 mode inputs + one **Apply**
  button (was per-mode onBlur auto-save firing separate API calls).
- Legacy `isAdminGrant`/`grantNote` Order fields kept — old grant orders
  still display their badge.

## 2026-12-04 (Phase 7) — Manual customer limit removed; slots are license-derived

- **`User.userLimit` no longer settable** — `createUser`/`updateUser` ignore
  it (always 0); `AdminDealers` form lost the "Customer Limit" input and the
  dealers table lost the "Customer Limit" column (desktop + mobile card).
  `AdminUsers` dealer section shows an info note instead of the input.
- **Customer slots = 2 × valid licenses** — `getEffectiveUserLimit` now
  counts ALL valid licenses (unused+active, any mode/source) × 2; the old
  "admin base + cloud-only bonus, 0 = unlimited" semantics are gone. A
  dealer with 0 licenses can create 0 customer accounts (hard cap in
  `createDealerCustomer`).
- **UI cleanup** — `DealerDashboard` lost the Customer Limit card and
  header text; dealer action buttons (suspend/limits/activity/edit/delete)
  got descriptive `title` tooltips on desktop + mobile.
- `User.userLimit` field kept in schema for legacy data only.

## 2026-12-04 (Phase 6) — Licensing hardening: modeLimits leak closed, dead code removed

- **`modeLimits` write path removed** — `createUser`/`updateUser` no longer
  accept `modeLimits`; `AdminDealers` dealer form lost the per-mode number
  inputs. Previously an admin could grant unlimited free device slots with
  no order/license record. All free slots now go exclusively through the
  audited grant endpoints (order-backed licenses).
- **Quota is license-only** — `dealerModeQuota` effective limit = valid
  licenses (purchased + grant + comp); `User.modeLimits` is never read for
  quota anymore. New `getDealerModeLicenseBreakdown` returns per-source
  counts (purchased/granted/comp) powering the entitlements table
  (Free → Granted column).
- **Licensed-device expiry lock** — `updateDevice` rejects `expiryPlan`/
  `graceDays` changes when `device.licenseId` exists; expiry is owned by
  the license (claim/renew/plan only). Closes the "set expiryPlan:never to
  bypass license expiry" hole.
- **Dead code deleted** — `consumeFreeSlot()`, `entitlement.service`
  device-quota functions (`getDealerEntitlements`/`checkModeEntitlement`/
  `getModeRemaining` — superseded by dealerModeQuota), `countDealerModeLicenses`.
  `entitlement.service` now only handles the purchased-cloud customer-slot
  bonus.
- **AdminDealers UI** — grant-mode dropdown excludes `adminOnly`; "Set
  Granted Slots" now shows/edits actual grant-license counts (was raw
  modeLimits, always 0); stale "free modeLimits" copy removed.

## 2026-12-04 (Phase 5) — Product-driven licensing: comp plans, order-backed grants, leak fixes

- **Product catalog is the single source of truth** — `Product.mode` now
  includes `adminOnly`; new `isSystemGrant` flag + `SELLABLE_PRODUCT_FILTER`
  hide `FREE-*` grant products and `adminOnly` entries from every product
  list, price quote and order path (previously a FREE SKU could be ordered
  at ₹0). `ADMIN-ONLY` catalog product seeded; `seed-products.js` also
  flags legacy `FREE-*` docs.
- **Admin device activation = auto comp license** — `planSku` on
  `POST/PUT /devices` issues a `comp` license (`issueCompLicense`) with the
  product's validity/grace; expiry is derived from the license, never from
  a manual expiry plan. Plan change revokes the old comp license
  (`plan-changed`) and issues the new one; purchased/grant licenses are
  rejected with a clear error. `activated` flag is normalized server-side
  so `'true'`/`1` can't bypass the license gate.
- **Comp-license leak fixes** — comp licenses are born `active`+bound and
  can never return to the claimable pool: `claimLicense`/`renewDeviceLicense`
  reject `licenseSource:'comp'`, `releaseMismatchedLicense` revokes them on
  mode change, device delete revokes them (`device-deleted`).
- **Admin grants are real orders** — `POST /admin/dealers/:id/grant` and
  mode-limits sync now create paid ₹0 `isAdminGrant` orders
  (`createAdminGrantOrder`) with `ADMIN-GRANT` payment ref; grant licenses
  carry `orderId`. Admin + dealer Orders pages show an "Admin Granted"
  badge; refunding a grant order revokes its licenses.
- **Dynamic UI** — Add/Edit Device (admin) and Add Device (dealer) mode
  dropdowns are filtered by the live product catalog; admin gets a Plan
  select (`name — N days/Lifetime`) replacing the Expiry + License Key
  inputs, plus an Activate checkbox. `AdminDeviceEdit` gained an Activated
  checkbox + Product Plan select (empty = keep current). `AdminProducts`
  mode list includes `adminOnly`.
- **Migration** — `migrate-modelimits-to-licenses.js` now writes
  order-backed grant licenses and flags `FREE-*` products.

## 2026-12-04 (Phase 4) — Device-license migration script

- **License picker → dropdown** — Add Device (admin + dealer) license key
  field is now a `Select` listing only `unused` licenses matching the
  selected playback mode; free-text entry removed so only valid unassigned
  keys can be picked.

- **`scripts/migrate-device-licenses.js`** — audits devices without a
  bound license and (with `--grant`) issues a `grant` license per device
  backed by the `FREE-<MODE>` product, then binds it
  (`licenseId` + `licenseSource:'free'`). Owner resolution: device
  `createdBy` dealer → assigned user's dealer (`parentId`) → admin.
  Devices with no resolvable owner are reported and skipped. Flags:
  `--dry-run` (default), `--grant`, `--all` (include inactive).
  Ran on dev: 6 licenses bound; 40,499 owner-less test devices skipped.

## 2026-12-04 (Phase 3) — License detail view, atomic claims, order verify, tests

- **Atomic claim/renew** — `claimLicense`/`renewDeviceLicense` now flip
  `status:'unused'→'active'` via `findOneAndUpdate` with a status guard;
  concurrent claims of the same key can no longer double-bind.
- **License detail endpoint** — `GET /devices/:id/license` returns the
  bound license (key, product, status, source, order, validity window).
  `DeviceLicenseCard` now shows key/product/source/dates/order.
- **Dealer license pool UI** — Orders & Licenses page gained status filter
  tabs (all/unused/active/expired/revoked), a Source column, grace-end
  display and pagination.
- **Order confirm verification** — `confirmOrder` counts generated
  licenses vs `sum(items.qty)`; a shortfall logs an error, writes a
  `suspicious_activity` audit entry and returns `licenseWarning` to the
  admin (re-confirm tops up the deficit).
- **Regression tests** — `tests/license.test.ts`: claim/renew/sweep/
  grant/mode-release service tests + API tests for license-mandatory
  activation.

## 2026-12-04 — License-mandatory devices + grant-license system (Phase 2)

- **License required to activate** — `updateDevice` rejects `activated:true`
  without a bound `licenseId` (all modes except `adminOnly`, which has no
  player screen). `createDevice` accepts `activated:true` only when a
  `licenseKey` is supplied; the key is claimed immediately after insert.
- **Claim = activate** — `claimLicense`/`renewDeviceLicense` now set
  `device.activated=true` for fresh/expired-off devices (manual, suspended
  and fingerprint deactivations stay off). `device.licenseSource` maps
  from the license (`purchased`/`comp`/`grant`→`free`).
- **Admin grants are real licenses** — `POST /admin/dealers/:id/grant` and
  `PATCH /admin/dealers/:id/mode-limits` now issue `licenseSource='grant'`
  License docs backed by hidden `FREE-<MODE>` products (lifetime, MRP 0)
  instead of writing `User.modeLimits`. Grants appear in the dealer's
  license pool, count toward mode quota, never toward tier.
- **Mode-change license release** — switching a device's mode releases a
  bound license whose product mode no longer matches back to the owner's
  `unused` pool and deactivates the device until a matching license is
  claimed (`releaseMismatchedLicense`, used by both PUT /devices/:id and
  PATCH /devices/:id/mode).
- **Quota counts all license sources** — `countDealerPurchasedLicenses`
  no longer filters `licenseSource:'purchased'`; grant/comp licenses count
  toward the effective mode limit. Tier pricing still counts purchased-only.
- **Add-device license picker** — Dealer and Admin device forms show a
  license-key input with a datalist of the caller's unused keys filtered
  by the selected playback mode (manual entry still allowed).
- **Migration script** — `scripts/migrate-modelimits-to-licenses.js`
  converts existing `User.modeLimits` into grant licenses (idempotent,
  `--dry-run` supported) and zeroes `modeLimits`.

### Phase 1 critical fixes (same day)

- **Sweep/re-claim race** — `claimLicense` stale-binding path now retires
  the old license (`expired` + unbound) and `sweepExpiredLicenses` only
  deactivates a device still bound to that exact license
  (`licenseId` match in the update filter).
- **Device delete license leak** — `deleteDevice` releases an active bound
  license back to `unused` (dates reset) and refreshes the owner's tier.
- **Suspended customer devices** — `suspendUser`/`unsuspendUser` now
  deactivate/reactivate devices for regular `user` accounts too, not just
  dealers (device tokens are independent of user auth).
- **claimLicense reason wipe** — `deactivatedReason` is only cleared for
  `'expired'` (with auto-reactivation); manual/suspended reasons preserved.

## 2026-12-03 — Licensing hardening: claim UI, sweep, order guards, APK cleanup

- **Legacy Vercel license flow retired in APK** — `App.tsx` no longer reads
  `licenseService` (Vercel key check); activation is owned solely by the
  cloud CMS device record (mode + activated flag). Old code commented out,
  not deleted.
- **License claim UI** — new `DeviceLicenseCard` component (key input +
  claim via `POST /devices/:id/license`). Mounted on Admin Device Edit,
  User Device Detail, and a Claim/License modal on Dealer Devices.
- **License expiry sweep scheduled** — `sweepExpiredLicenses` now runs
  hourly + once after boot in `index.ts`; expired licenses stop counting
  toward dealer tier/quota and bound devices deactivate.
- **Order quantity caps** — `createOrder` rejects >100 qty per item,
  >500 total, >20 line items.
- **Idempotent order confirm + license generation** — re-confirming a
  paid order tops up missing licenses instead of erroring; license
  generation fills only the per-SKU deficit so a crashed confirm can be
  safely retried. Order items now snapshot `discountPct`/`tierAtPurchase`
  onto each generated license.
- **Double-claim guard** — `claimLicense` refuses only when the device has
  an ACTIVE unexpired license; expired/revoked bindings are auto-released
  so a renewed license can be claimed. Buying more licenses is never
  blocked — they stay `unused` until claimed.
- **Tier threshold validation** — `PUT /admin/tier-thresholds` requires
  `1 ≤ Silver < Gold < Platinum`.
- **Public registration disabled by default** — `POST /auth/register`
  returns 403 unless `ALLOW_PUBLIC_REGISTER=true` in env; accounts are
  created by admin/dealers only.

## 2026-12-04 — Prospective tier pricing + licensing pages responsive

- **Order-level tier upgrade** — `getPriceQuote` accepts `extraLicenses`;
  `createOrder` passes cart qty so buying enough licenses in one order
  unlocks the higher tier price immediately (e.g. 11 licenses → Silver
  pricing on that order itself). Dealer Buy Licenses page mirrors this
  client-side: product cards, tier strip highlight, and Order Summary
  (MRP / % OFF / You Pay) all recalculate live as qty changes, with a
  "This order unlocks X pricing" banner.
- **Responsive pass** on licensing pages — Admin Dealers, Admin Products,
  Admin Orders, Dealer Buy Licenses, Dealer Orders now use the same
  mobile-first pattern as other pages (`p-1.5 sm:p-2 md:p-3`, stacked
  headers, `flex-col sm:flex-row`, full-width buttons, `min-w-*` tables
  inside `overflow-x-auto`, stacked modal form grids).
- **Mobile card views** — all licensing tables now render as stacked
  card lists below `md` breakpoint (dealers, products, admin orders,
  dealer orders, license keys) instead of cramped horizontal-scroll
  tables; tier-discount matrix on Buy Licenses becomes per-product
  4-tier price cards on mobile; modals use `p-4 sm:p-6`.

## 2026-12-04 — Tier thresholds admin-editable + dealer buy page redesign

- **Admin-editable tier thresholds** — `GlobalConfig.tierThresholds`
  (silver/gold/platinum license counts) replaces hardcoded values in
  `pricing.service`. New admin endpoints `GET/PUT /api/admin/tier-thresholds`
  + editor card on Admin → Products page.
- **Dealer products API** now returns `thresholds` and per-product
  `tierDiscounts` so the Buy Licenses page can render the full
  tier-vs-discount matrix.
- **Dealer Buy Licenses page redesigned** — colorful gradient mode cards
  (USB=emerald, LAN=blue, Cloud=violet, BYOS=amber), per-card discount
  badge + savings notice, and a tier-wise discount table showing % off and
  final price per product for Standard/Silver/Gold/Platinum with the
  dealer's current tier highlighted. Order summary shows total savings.
- **Cloud customer bonus** — each purchased cloud/cloudByos license grants
  2 extra customer slots on top of the admin-set `userLimit`
  (`entitlement.service.getEffectiveUserLimit`), enforced in dealer
  customer creation and shown in dealer/admin usage dashboards.
- **Bug fixes** — `AuditLog` enums extended for licensing actions
  (`confirm_order`, `refund_order`, `license_claim`, `dealer_limit_grant`,
  `product_*`) and target types (`order`, `license`, `product`) — fixes 500
  on order confirm; dealer entitlements 404 fixed (`role` missing from
  select); orders list supports `search` (order no, buyer, payment ref).

## 2026-12-04 — Dynamic licensing system + mode refactor

- **`multi` mode removed everywhere** — replaced by `cloudByos` (Cloud BYOS)
  across backend enums, APK `DeviceMode`, CMS dropdowns, badges, and quota
  logic. `cloudServerUrl` field added to Device schema + edit forms.
- **Plan system deleted** — `Plan` model, `plan.controller`, `plan.routes`,
  `Plan.tsx` page, and all `planId`/`planLimits` references removed.
  Migration script drops the `plans` collection.
- **New licensing models** — `Product` (SKU catalog: MRP, per-tier dealer
  discounts, graceDays, validityDays, billingType), `License` (key, owner,
  bound device, status unused/active/expired/revoked, expiry+grace),
  `Order` (pending→paid→refunded/cancelled, manual payment confirm).
- **Pricing tiers** — standard/silver/gold/platinum by total purchased
  license count; `pricing.service` computes unit price + progress-to-next-tier.
- **Dealer quota = free + purchased** — `dealerModeQuota` now sums admin-
  granted `modeLimits` with active/unused licenses per mode; purchased pool
  is consumed only after free slots are full.
- **APIs** — dealer: `GET /api/dealer/products|orders|licenses|entitlements`,
  `POST /api/dealer/orders`; admin: full CRUD `/api/admin/products`,
  order confirm/refund `/api/admin/orders/:id/*`, grant/set mode limits
  `/api/admin/dealers/:id/*`, license list `/api/admin/licenses`;
  device license claim `POST /api/devices/:id/license`.
- **CMS pages** — dealer: Buy Licenses (cart + tier pricing), Orders &
  Licenses; admin: Products (CRUD + pricing), Orders (confirm/refund),
  Manage Limits drawer on Dealers page (entitlements table + grant +
  direct modeLimits edit).
- **Migration** — `scripts/migrate-modes-licenses.js`: multi→cloud,
  modeLimits floor=usage, comp licenses for existing devices, drops plans.
  `scripts/seed-products.js` seeds the 4-product catalog.
- **Expiry sweep** — `license.service.sweepExpiredLicenses` marks expired
  licenses + deactivates bound devices (grace-aware).

## 2026-12-03 — Dealer lockdown: add/assign/activate only

- **Dealer device permissions locked down** — dealers can now only:
  - Create devices (add form: ID, name, customer business name, mobile,
    location, assign-at-creation, playback mode — expiry is auto from the
    per-mode default, dealers cannot pick it)
  - Assign/unassign devices to their own customers (Users → Devices page +
    bulk assign)
  - Activate/deactivate devices
- **Backend enforcement (UI bypass-proof):**
  - `updateDevice` — dealer requests are whitelisted to `assignedUserId` +
    `activated` only; any other field → 403
  - `deleteDevice` — dealer → 403 (admin-only)
  - `expiryPlan` / `graceDays` / `mode` changes — admin-only (was admin+dealer)
  - `PATCH /devices/:id/mode` — playback `mode` admin-only; `currentMode`
    screen toggle on multi devices unchanged
  - Dealer `createDevice` ignores client-sent `expiryPlan`/`graceDays`
  - Dealer cannot reactivate an expired device (`graceEndsAt` past → 403);
    only admin can (e.g. after renewal)
- **Quota counts unexpired devices only** — `countDealerModeDevices` and the
  dealer tree `deviceLimit` counts now exclude devices past `graceEndsAt`,
  so expired devices free their slot automatically (no delete needed).
  Deactivated-but-unexpired devices still count → deactivate→add→reactivate
  cannot exceed plan limits.
- **Dealer UI cleanup** — Edit/Delete icons, bulk-delete, delete dialogs,
  and the expiry dropdown removed from the dealer devices page;
  `DealerDeviceEdit` page + route deleted; legacy device redirect for
  dealers now lands on the devices list.

## 2026-12-02 — Device contact fields + form parity + deviceLimit UI removal

- **Device contact fields wired end-to-end** — new `contactName` (Customer
  Business Name) + `mobileNo` fields on the Device schema, accepted by
  `createDevice`/`updateDevice` (sanitized, maxlength-capped). Previously the
  edit forms sent `username`/`city`/`mobileNo` which the schema silently
  dropped — dead inputs that never persisted.
- **Edit forms (Admin + Dealer)** — "Username" renamed to "Customer Business
  Name" (`contactName`), dead "City" field removed (`location` already covers
  it), Mobile Number kept.
- **Add-device forms (Admin + Dealer)** — now have full parity with edit:
  Device ID, Device Name, Customer Business Name, Mobile Number, Location,
  Assign to User/Customer, Playback Mode, Expiry.
- **Device lists** — contact name + mobile shown under the device name in
  both mobile card and desktop table views (Admin + Dealer devices pages).
- **deviceLimit removed from UI** — AdminDealers, AdminPlans, AdminUsers no
  longer show/edit the legacy flat device limit; mode-wise `modeLimits` is the
  real enforcement. Backend field kept (harmless, plan-assign compatible).
- **AdminDealers plan auto-fill** — selecting a Plan Template auto-fills the
  Mode Device Limits fields so admins see exactly what will be applied.
- **AdminDealers logo column** — list now shows "Own logo" / "Not set
  (global)" text badge instead of the logo image.

## 2026-12-02 — Zero-touch activation hardening + APK update fix

- **APK update check fixed** — `cloudService.checkForUpdate()` now calls
  `GET /api/config/public` (was `/api/config`, which requires admin auth and
  always 401'd for devices, so updates never triggered).
- **Fingerprint mismatch is warn-only** — activation + heartbeat no longer
  return `activated:false`/403 on fingerprint mismatch. The device keeps
  working; admins still get a critical socket alert + audit entry and can
  reset the binding from CMS → Device Security (existing Reset Binding).
  Prevents false lock screens after firmware updates / ANDROID_ID changes.
- **Stable device fingerprint (APK)** — `getDeviceFingerprint()` caches the
  computed fingerprint per deviceId in AsyncStorage and reuses it forever;
  a transient `DeviceInfo.getFingerprint()` failure can no longer degrade
  the value to deviceId-only and mismatch the server-bound hash.
- **Fail-open for provisioned devices (APK)** — when the activation poll
  fails (offline/timeout), a device whose cached mode record says
  `exists && activated` stays activated instead of falling back to the
  legacy local flag (which is false for LAN/USB-managed devices and caused
  false lock screens on offline boots).
- **Instant reactivation (APK)** — `device:reactivated` now restores
  `deviceActivated`/`deviceModeInfo.activated` and clears the lock reason
  immediately instead of waiting for the next poll.
- **Reason-specific lock screens (APK)** — `DeviceActivationScreen` accepts
  a `reason` prop (expired/manual/suspended/not_registered/not_activated/
  deactivated) and shows matching title + message; App tracks
  `deviceLockReason` from deactivated/activation-poll events.
- **Device secret zero-touch warning** — DeviceSecretCard warns admins the
  secret must be typed on the TV physically; remote fleets should leave it
  unset (deviceId-only issuance) unless on-site staff exist.
- **Update popup TV-remote support (APK)** — UpdatePopup buttons are now
  focusable Pressables with visible focus borders; TV remote Back dismisses
  the popup.
- **Test suite fixed** — `cloudService.test.ts` AsyncStorage mock gained
  `multiRemove`; stale expectations updated (compiled-in API URL,
  fingerprint param). 42/42 tests pass.

## 2026-12-02 — Tier 3: charts, warnings, bulk assign, activity log, auto-expiry

- **Mode distribution chart** — `GET /api/devices/mode-distribution` (admin)
  aggregates device counts per mode; AdminDashboard shows a CSS bar chart
  with total/online/activated per mode.
- **Quota 80% warning** — DealerDashboard device + customer limit bars now
  go amber at ≥80% and red at 100% with "Approaching limit" messaging
  (mode-wise cards already had this).
- **Bulk plan assignment** — `POST /api/plans/:id/assign-bulk { userIds }`
  (max 200, per-dealer failures reported); AdminPlans cards get an assign
  button opening a dealer multi-select modal.
- **Dealer activity log** — `GET /api/audit-logs` (admin-only, filters:
  userId/dealerId/action/targetType/date range, paginated, actor populated);
  AdminDealers rows get a History button opening a paginated audit modal
  covering the dealer + their sub-users.
- **Auto-expiry per mode** — `GlobalConfig.modeExpiryDays` (days per mode,
  0 = never) editable in AdminConfig; applied on device create and mode
  change when the device has no manual expiry. Existing expiries are never
  overridden.

## 2026-12-02 — Tier 2: plans, quota cache, suspend, fingerprint, alerts

- **Plan templates** — new `Plan` model + admin CRUD (`/api/plans`) and
  `POST /api/plans/:id/assign` which copies `deviceLimit`/`userLimit`/
  `modeLimits` onto the dealer's User doc (audit-logged). Seed script
  `scripts/seed-plans.js` creates Basic/Pro/Enterprise presets.
- **Quota cache** — dealer per-mode device counts cached in Redis for 30s
  (`dealer:quota:*`); invalidated on device create/update/delete, mode
  change, bulk assignment, and dealer customer create/delete.
- **Dealer suspend** — `POST /api/users/:id/suspend|unsuspend` (admin-only).
  Suspended dealers can't log in or call APIs; every device in their
  customer tree is deactivated with reason `suspended` and unsuspended
  devices are restored. Audit-logged.
- **Device fingerprint binding** — APK sends `deviceId|Build.FINGERPRINT`
  on activation + heartbeat; backend stores SHA-256 hash and rejects
  mismatched hardware with 403 + admin alert + audit log. Admin can reset
  via `POST /api/devices/:id/fingerprint/reset`.
- **Suspicious activity alerts** — >10 device creates or >5 deletes per
  dealer per 10 min emits `admin:alert` socket event + audit log
  (30-min cooldown per dealer+kind).
- **Frontend** — new `/admin/plans` page (CRUD + mode-limit grid);
  AdminDealers gains plan dropdown, SUSPENDED badge, suspend/unsuspend
  button; AdminLayout listens for `admin:alert` and toasts; DeviceSecretCard
  shows fingerprint binding status + reset.

## 2026-12-02 — Dealer per-mode device limits

- **`User.modeLimits`** — per-dealer caps for `lan`/`cloud`/`multi`/`usb`/
  `adminOnly` devices (0 = none; no "unlimited" — admins sell fixed
  allowances). Enforced tree-wide (customers' devices + dealer-created
  unassigned ones) via live `countDocuments` — deletes free quota instantly,
  no stored counters to drift.
- **Enforcement points** — `createDevice`, dealer `assignDevices`/`updateDevice`
  (only when a device newly enters the tree), and `updateDeviceMode` (dealer
  switching INTO a mode; old bucket frees automatically). Admins exempt.
- **Dealer cannot change device mode** — `updateDeviceMode` previously let any
  dealer bypass `canAccessDevice` entirely (**cross-dealer access bug**);
  now every role must pass the scope check.
- **Admin CRUD** — `createUser`/`updateUser` accept+validate `modeLimits`
  (non-negative integers); role change away from dealer `$unset`s it; every
  change writes an AuditLog entry with previous→new limits.
- **Endpoints** — `GET /api/dealer/usage` (dealer's own read-only plan
  consumption) and `GET /api/users/dealers/usage` (admin rollup of all
  dealers: customers, total devices, per-mode used/limit).
- **Frontend** — AdminDealers form gains 5 per-mode inputs + table column;
  AdminDashboard "Dealers Overview" table (customers/devices/mode chips with
  80%/100% warning colors); DealerDashboard "Mode-wise Device Limits" card.
- **Migration** — `scripts/migrate-dealer-modelimits.js` (idempotent):
  dealers with `deviceLimit>0` get that cap per mode; unlimited dealers get
  `max(currentCount,1)` per mode so nothing breaks; already-migrated skipped.

## 2026-12-02 — End-to-end audit fixes (dealer socket, media access, device secret)

- **Dealer live updates fixed** — socket auth now accepts `dealer` role and the
  socket joins every customer-tree `user:` room, so heartbeat/emergency events
  reach dealer dashboards (previously handshake was rejected → zero live updates).
- **Dealer customer media 403 fixed** — `fileAccessAuth` treated any `parentId`
  as sub-user scope; now only `role==='sub-user'` maps to parent, matching
  `auth.middleware`. Dealer customers can preview their own uploads again.
- **Device secret (optional hardening)** — `Device.deviceSecretHash` (select:false,
  SHA-256). New `POST/DELETE /api/devices/:id/device-secret` (admin/dealer/owner).
  When set, `GET /devices/:id/activation?issueToken=true` only issues a device
  JWT if `&secret=` matches (timing-safe compare); response adds `secretRequired`.
  Devices without a secret keep legacy deviceId-only issuance — nothing breaks
  until opted in. CMS: `DeviceSecretCard` on Admin/Dealer device edit pages
  (generate once-shown secret + revoke). APK: "Device Secret" field on the
  ModeSelectionScreen (TV back-button page, all modes) → AsyncStorage → sent on
  token requests, cleared on device-id change.
- Device list/detail responses expose `deviceSecretSet` boolean (hash never leaves DB).

## 2026-12-02 — Dead code cleanup

- Removed 9 verified-unused files (no imports/routes/tests anywhere):
  cloud-frontend legacy single-role pages `Dashboard/DeviceDetail/Devices/
  Library/Schedules.tsx` + `types/index.ts` (superseded by role-based
  admin/dealer/user pages); APK `admin/AdminPanel.tsx` (replaced by
  AdminCmsPanel), `admin/CloudSettingsPanel.tsx` (never wired),
  `setup/SetupScreen.tsx` (replaced by ModeSelectionScreen).
- LAN mode untouched: `server/` LAN server, `assets/cms` embedded CMS,
  AdminCmsPanel/UsbSettingsPanel/PlayerScreen all live.

## 2026-12-01 (latest) — Search & filter audit fixes

- **Backend** —
  - `getUsers` cache key now includes `userRole`+`userId` — previously an
    admin, dealer and user issuing identical params shared one cached page
    (**cross-account data leak**).
  - `getDevices` cache key now includes `mode` — mode filter could serve
    stale unfiltered results for up to 60s.
  - All search inputs (devices, users, media, groups, dealer customers/users)
    are regex-escaped — searches containing `(`, `[`, `\` etc. no longer
    crash with a 500.
  - `getMedia` `type` filter now matches `mimeType` prefix — the Media schema
    has no `type` field, so the filter always returned zero results. Sort
    whitelist updated (`type` → `mimeType`).
- **CMS** — `UserDevices`, `UserLibrary`, `UserGroups`: search input debounced
  (400ms) and page resets to 1 on filter change — previously every keystroke
  fired an API call and filtering on page >1 could show an empty page.

## 2026-12-01 — Device subscription expiry

- **Model** — `Device` gains `expiryPlan` ('7d'|'30d'|'3m'|'6m'|'1y'|'never'),
  `expiresAt`, `graceEndsAt`, `graceDays` (default 3, max 30),
  `deactivatedReason` ('expired'|'manual'), `expiryState` virtual, and indexes
  on `expiresAt` + `graceEndsAt`. Existing devices default to `never`.
- **Backend** —
  - `POST /api/devices` + `PUT /api/devices/:id` accept `expiryPlan`/`graceDays`;
    dates computed **server-side** (`utils/expiry.ts`). Plan change recomputes
    from now; renewing an expired device re-activates it.
  - Hourly `ExpirySweep` job (`index.ts`) deactivates devices past
    `graceEndsAt` (`activated=false`, `deactivatedReason='expired'`), revokes
    their sockets and writes a `device_expired` audit log. Runs once after boot.
  - Heartbeat + `GET /:id/activation` responses now carry `serverTime`,
    `expiresAt`, `graceEndsAt`, `deactivatedReason`. Deactivated devices are
    already rejected by `deviceAuth` (activated:true required).
  - `getDevices` sort whitelist includes `expiresAt`.
- **CMS** — new shared `DeviceExpiryBadge` (date + state chip: ok / amber
  "Expires in Xd" ≤7d / red "Expired (grace)" / "Never"). Expiry column added
  to Admin/Dealer/User devices tables + Admin/Dealer user-device cards;
  sortable by expiry. Create forms (admin + dealer) have an Expiry plan
  selector; edit pages allow plan change (renewal) — sent only when changed so
  the expiry clock is not reset on unrelated saves.
- **Dashboard** — `getDevices` response now includes `expirySummary`
  ({total, never, ok, expiringSoon, inGrace, expired}) computed over the same
  scope filter (zero extra queries). New `ExpirySummaryCard` on Admin,
  Dealer and User dashboards (covers user/sub-user/duser/dsub-user via shared
  routes); click opens a modal listing every scoped device with its expiry
  badge.
- **APK** — `cloudService` stores expiry meta from heartbeat/activation
  payloads and emits `device:expiry`; 401/403 heartbeats are confirmed via the
  activation endpoint before emitting `device:deactivated` (existing handler
  shows the activation screen). Shared `ExpiryBadge` renders top-right on
  cloud AND lan/usb player screens: amber "Expires in Xd" within 7 days, red
  "Subscription expired — Xd left" during grace. Badge uses **serverTime**,
  not the TV clock.
- **Note** — APK rebuild required.

## 2026-12-01 (latest) — Playback health false-positive fix

- **Problem** — CMS device health showed a sticky red "Sync Failed" chip
  ("Cloud image did not finish loading") even though the media played fine:
  the APK 15s image watchdog fired on a slow first load, and
  `health.lastError` was never cleared on recovery.
- **Fix** —
  - Backend `POST /api/devices/:id/health` accepts `kind: 'playback-ok'`:
    clears `health.lastError` only when the recovered fileName matches the
    recorded error (a healthy image cannot hide a broken video).
  - APK reports `playback-ok` when a cloud image finishes loading
    (`SlideRenderer.handleCloudImageLoad`) and when a cloud video becomes
    ready (`onVideoReady`), deduped per file, 60s throttle.
  - APK error reporting now requires **2 consecutive failures** per file
    before POSTing — one-off transient watchdog timeouts no longer create
    CMS errors; success resets the counter.
- **Note** — APK rebuild required.

## 2026-12-01 (latest) — Heartbeat interval 60s → 180s (scale prep)

- **APK** — `cloudService.startHeartbeat()` interval 60s → **180s**. Heartbeat
  ab sirf status/config-version sync ke liye hai; config, emergency alerts aur
  commands socket se turant pahunchte hain. 40k devices pe sustained load
  ~670 req/s → ~220 req/s.
- **Backend** — offline-detection threshold 2 min → **8 min**
  (`OFFLINE_THRESHOLD_MINUTES`), taaki 180s interval + ek missed heartbeat
  (360s) ke baad bhi devices online/offline flap na hon.
- **Mongo indexes verified** — `Device.deviceId` (unique), `status`,
  `lastSeen`, `{status,lastSeen}`, `{assignedUserId,status,lastSeen}`,
  `{cacheInfo.configVersion}`, `updatedAt` sorts; `Media.path` (unique),
  `url`, `assignedDevices`, folder/section/uploadedBy compounds — sab
  already present.
- **Note** — APK rebuild required for the interval change.

## 2026-12-01 (latest) — Stale media URL host fix (LAN IP change)

- **Problem** — media URLs are baked into stored configs as absolute URLs
  (`SERVER_URL/api/media/file/...`). After a LAN IP change (DHCP), old
  configs kept pointing at the dead host, so TV media sync failed
  ("media file(s) could not be cached") and CMS previews timed out.
- **Fix (host-proof media URLs)** —
  - `processConfigForStorage` now normalizes EVERY media URL (relative or
    absolute, any historical host) to the current `SERVER_URL`, so re-saving
    a config heals it.
  - New `rewriteConfigMediaUrlsForDelivery()` rewrites media URLs to the
    current `SERVER_URL` at every device/CMS delivery point: heartbeat,
    cloud-config, socket `config:update` (device/group/schedule/user
    controllers), `GET /api/devices/:id`. Existing stored configs work
    without re-save.
  - Media↔config matching is now PATH-based (`getConfiguredMediaPaths`)
    instead of URL-based in device/group config saves, so `assignedDevices`
    sync survives IP changes.
  - Media library list and device media list serve URLs derived from
    `path` + current `SERVER_URL`; delete/archive reference checks match
    configs by path regex (host-proof).
- **Note** — backend restart required; no APK change needed.

## 2026-12-01 (latest) — APK cloud-mode crash fix + health dot UI

- **APK crash fix** — cloud mode pe app open karte hi crash ho raha tha:
  `react-native-fs` ka `RNFSManager.reject()` generic download errors pe
  `promise.reject(null, ...)` call karta tha, jisse `PromiseImpl.reject`
  mein NPE aata tha (logcat: `RNFSManager$3.onTaskCompleted`). Patch
  (`patches/react-native-fs+2.20.0.patch`) error code `"EUNKNOWN"` deta
  hai; JS side pehle se try/catch hai to failed download ab gracefully
  handle hota hai, app crash nahi hota. `postinstall: patch-package`
  patch ko har install pe apply karega.
- **Health chip UI** — device list mein health ab text chip ki jagah sirf
  colored dot hai (green/yellow/red/gray) status badge ke paas; dot par
  click/focus se wahi hint popup khulta hai.

## 2026-12-01 (latest) — Device health monitoring across all CMS roles

- **Backend** — new `utils/deviceHealth.ts` computes a single health status
  (healthy / pending / failed / offline / unknown) per device from
  `status`, `lastSeen`, `health.cloudSync`, `health.lastError` and
  `cacheInfo.configVersion`. `GET /api/devices` now annotates every device
  with `healthStatus` and returns a `healthSummary` count set computed over
  the same scope filter (admin, dealer tree, user, sub-user — no cross-user
  leakage). `GET /api/devices/:id` annotates `healthStatus` too.
- **Frontend** — new `DeviceHealthChip` (colored chip + click hint popup)
  and `DeviceHealthSummary` ("X/Y healthy" box → modal listing every device
  in scope with its status message). Wired into Admin Devices, Admin User
  Devices, Dealer Devices, Dealer User Devices and User Devices pages.
- **APK** — no change needed: the app already reports `sync-status`
  (pending/ready/failed with media counts) and playback errors, which is
  what the health status reads.

## 2026-12-01 (latest) — LAN/USB slide animation defaults to none

- `SlideRenderer` animation fallback changed from `"slide"` to `"none"` —
  LAN CMS, USB and Storage playback now switch slides instantly like cloud
  mode. An explicit `config.animation` value still overrides the default.

## 2026-12-01 (latest) — LAN hybrid mode: USB/storage + LAN CMS together

- **LAN mode is now a local hybrid** — USB/storage (`nvsign/section1-3`,
  Ads, legacy folders) plays with priority and the embedded LAN CMS is the
  fallback, exactly like legacy devices. USB mode stays strictly
  storage-only; cloud/adminOnly stay USB-free.
- **Multi-mode LAN screen** — USB/storage playback is allowed only while
  the TV is on the LAN screen (`currentMode === 'lan'`); switching to the
  cloud screen drops the USB source immediately (mode-change handler,
  boot-time mode resolution, and the USB scan gate all enforce it).
- **Single gate** — new `isUsbPlaybackAllowed()` in `deviceModeService`
  is the one source of truth, used by the USB scan gate, the
  all-files-permission rescan, the offline-storage refresh, and the
  mode-change USB clear. Backend `usbStorage` capability updated to match
  (usb/lan/multi).
- **CMS-only toggle now really switches** — the embedded CMS
  `/config/toggle-cms-only` command previously only touched the source
  manager and was overwritten by the USB auto-rule on the next scan. It
  now goes through the same persisted path as the USB settings panel
  (`cms_only_playback_v1` + new `cms_only_manual_v1` flag), so a manual
  choice survives rescans on lan/multi-lan devices.
- **LAN discovery tightened** — subnet probes that fail `/status` (CMS
  locked, powered off) now remove stale entries from the discovered
  device list instead of lingering until the 90s expiry.

## 2026-12-01 (later) — USB mode is strictly storage-only

- USB-mode devices now play **only** USB/Storage (`nvsign/section1-3`)
  content — CMS slides can never leak onto them:
  - `cmsOnlyMode` is forced off in the source manager regardless of the
    stored preference, so USB always wins when media is present.
  - When USB is absent/empty, CMS sections are stripped from the player
    config and only the "USB MODE" badge renders.
  - The "CMS Only" toggle is hidden in the USB settings panel for
    USB-mode devices and `saveUsbSettings` forces the flag off.
- **LAN CMS locked for USB-mode devices** — `tvip:8080` no longer serves
  the embedded CMS to the network (HTTP gate + NSD discovery off). Only
  lan/multi devices (and unmanaged legacy devices) expose it; backend
  `embeddedCms` capability updated to match.
- **Legacy-device regression fixed** — legacy devices normalize to mode
  `'usb'`, so all USB-mode checks now go through `isUsbModeDevice()` /
  `isEmbeddedCmsAllowed()` which exclude `exists === false` records.
  Legacy devices keep combined USB+CMS playback and open LAN CMS.
- AdminOnly screen: removed the "Back to Mode Selection" button.

## 2026-12-01 — Mode scope hardening (deep audit fixes)

- **Embedded CMS lock extended** — `cmsLocked` was only set for USB-mode
  devices, leaving cloud/adminOnly devices' LAN CMS (port 8080) open to
  the network. Now locked for every managed mode except lan/multi
  (superseded by the USB-mode lock above), matching the backend
  `embeddedCms` capability.
- **`usbStorage` capability aligned** — backend `getDeviceCapabilities`
  now reports `usbStorage: true` only for USB-mode devices, matching the
  APK gate (previously lan/multi also claimed USB playback).
- **Mode-switch fallback closed** — the mode-selection overlay now locks
  switching when the device mode is unknown (`switchable` no longer
  defaults to true on null), while legacy devices (`exists=false`) keep
  free switching.
- **`selectAppMode` validation** — manual mode switches are rejected for
  managed non-multi devices and restricted to lan/cloud for multi-mode
  devices; enforcement calls and first-time setup are unaffected.

## 2026-11-30 — Mode selection auto-hide

- The mode-selection screen (TV remote BACK button) now auto-hides after
  **8 seconds in every mode** (usb / lan / cloud). Previously it only
  auto-closed after 15s and only in cloud mode, so USB/LAN devices could
  stay stuck on the overlay.

## 2026-11-28 (later) — USB playback gated to USB-mode devices

- `nvsign/section1-3` scanning/playback now only runs when the admin has
  assigned the device to **USB mode**. On lan/cloud/multi/adminOnly devices
  a plugged drive no longer hijacks playback or fights the CMS source
  (legacy devices without a CMS mode record keep the old behaviour).
- The USB/Storage settings panel (TV remote OK) was verified working on
  USB-mode devices; all options (rotation, CMS Only, slide time, grid
  layout/ratio, ticker, storage refresh) apply to USB playback via
  `buildUsbConfig`.

## 2026-11-28 (later) — Socket/heartbeat reconnect storm fix

- Every heartbeat carries `mode`/`currentMode`, and applying it created a
  new `deviceModeInfo` object each time → the cloud-services effect
  (deps included the object) tore down and re-created the socket +
  heartbeat every ~100ms. Now the effect depends on mode primitives
  (`mode`/`activated`/`exists`) and `applyDeviceModePayload` returns
  `null` when nothing changed (no state update, no AsyncStorage write).

## 2026-11-28 (later) — USB multi-section black screen fix

- `buildUsbConfig` emitted layout `"grid2"`/`"grid3"`, but `PlayerScreen` /
  `CloudPlayerScreen` only handle `"fullscreen" | "split" | "grid"` — so any
  USB drive with 2–3 `nvsign/sectionX` folders rendered **no sections at
  all** (black player, ticker still visible). USB playback now maps to
  `split` (2 sections) / `grid` (3 sections).
- Granting "All files access" (MANAGE_EXTERNAL_STORAGE) after the app was
  already running now triggers a USB rescan + player reload automatically
  instead of staying black until reboot (USB OTG reads are SELinux-blocked
  without it).

## 2026-11-28 (later) — Auto-reopen reliability fix

- `MainActivity.onResume` no longer re-enables auto-reopen: it fired after
  every pause (Wi-Fi settings, permission dialogs) and silently undid the
  long-press-BACK disable, which is why the app kept reopening.
  Auto-reopen is now restored only on a fresh launch (`onCreate`).
- Long-press BACK now also closes the app (`finishAndRemoveTask`) after
  disabling auto-reopen, so the TV stays off until manually reopened;
  reopening re-enables auto-reopen via `onCreate`.

## 2026-11-28 (later) — USB-mode devices locked out of LAN CMS

- Devices with `mode === 'usb'` no longer expose the embedded CMS on the
  LAN: `tvip:8080` shows an English "USB Mode" message page (LAN CMS
  requires a LAN subscription) instead of the login/CMS UI, and every
  non-loopback API request returns `403`. The player itself uses
  `127.0.0.1`, so config/media/USB playback are completely unaffected.
- LAN discovery is disabled while locked: `/status` probes fail,
  NSD `_tv._tcp` advertisement is unregistered, and subnet probing stops —
  other devices on the same network can neither discover nor manage a
  USB-mode TV.
- Empty player sections in USB mode show a plain badge instead of the
  CMS QR code + IP (`config.__cmsAccessLocked`), and the mode-selection
  screen (back button) shows a styled "USB MODE" panel — QR/IP/URL hidden —
  plus a correct "USB Mode is assigned" lock notice.
- Mode is pushed to native runtime info (`cmsLocked`/`mode`) on every
  mode resolve/change via the new `mergeDeviceRuntimeInfo` bridge, so
  switching a device to LAN mode restores CMS + QR instantly — no reboot.
- Legacy/unknown-mode devices remain unlocked (previous behavior).

## 2026-11-28 (later) — Sidebar logo stretches to fill its box

- `BrandLogo` image now uses `h-full w-full object-fill` instead of
  `object-contain`, so any uploaded logo (admin global or dealer) stretches
  to fill the bordered sidebar box regardless of its original size.

## 2026-11-28 (later) — Search boxes keep focus while typing

- Devices pages no longer unmount/remount on every debounced search:
  `placeholderData: keepPreviousData` added to the device queries in
  Admin Devices, Dealer Devices, User Devices (all user areas) and the
  available-devices queries on Admin/Dealer user-devices pages. The list
  refreshes in the background while the previous results stay visible,
  so the search input keeps focus and typing continues uninterrupted.
  No extra API/DB load — same request count as before.

## 2026-11-28 (later) — Mode filter on all devices pages

- **"Filter by Mode"** dropdown added next to "Filter by Status" on every
  devices page: Admin Devices, Admin user-devices (available list), Dealer
  Devices, Dealer user-devices (available list), and User Devices (shared
  by /user, /duser, /sub-user, /dsub-user). Options: All / USB / LAN /
  Cloud / Multi / Admin Only.
- Backend `GET /api/devices` accepts a `mode` query param (validated
  against the device-mode enum) and filters server-side, so pagination
  and totals stay correct.

## 2026-11-28 (later) — Multi-mode manual choice now persists

- **Root cause**: `selectAppMode` stopped the cloud heartbeat whenever the
  TV left cloudMode, so the backend never learned the user's LAN/Cloud
  choice (`currentMode` stayed `cloud`). The next mode-info fetch (boot,
  heartbeat response, socket push) then flipped the TV back to the cloud
  player within seconds, and reboots always opened cloud.
- **Fix**: heartbeat now keeps running in every managed mode (usb/lan/
  cloud/multi/adminOnly); manual mode switches call
  `cloudService.startHeartbeat()` so the new screen is reported
  immediately and the loop stays alive. The user's remote choice is now
  persisted on the server and restored on next boot (online and from
  cache offline). Removed the dead `@manual_mode_change` write.

## 2026-11-28 (later) — Silent boot + minimal empty-section UI

- **LAN empty section** now shows only a centered **SECTION N badge + QR
  code + IP:8080** — the "Section N is Empty" title and USB/CMS instruction
  box were removed (`SlideRenderer.tsx`). Cloud mode keeps its simple
  centered badge.
- **LAN/USB player no longer shows the "Connecting To CMS" spinner** — the
  `!ready` screen is now a plain dark background; all CMS discovery, config
  load, media sync and reconnect work happens silently in the background.
- **Player goes live earlier**: embedded-CMS path sets `ready` right after
  the local config loads (media sync continues in background); non-embedded
  path goes live as soon as a cached config exists.
- **Config refresh failures no longer drop playback** — removed the
  `setReady(false)` on config retry so cached content keeps playing.
- Removed the now-unused spinner/pulse animation loops and `Animated`/
  `Easing` imports.

## 2026-11-28 — Device mode system complete + production hardening

- **5 device modes**: `lan | cloud | multi | usb | adminOnly`; `usb` is the
  default for new devices. `adminOnly` opens the admin CMS surface with no
  player. Mode assignment UI in Admin/Dealer device create+edit pages;
  `DeviceModeBadge` shows all modes.
- **APK boots straight into the CMS-assigned screen** — no setup/mode-picker,
  no license-key page. Unregistered/unactivated/unknown devices get the
  Device ID + support lock page (`DeviceActivationScreen`), which polls the
  activation endpoint every 10s so admin activation applies without reboot.
- **Cloud connectivity for every managed mode**: all activated managed
  devices (usb/lan/cloud/multi/adminOnly) run heartbeat + socket → CMS
  online status, live mode pushes, emergency alerts, remote commands and
  APK update checks work regardless of assigned screen.
- **Device ID unified** on native `ANDROID_ID` (`DeviceIdModule`); stale
  cached IDs self-heal and old device tokens are dropped.
- **Server URL is compile-time canonical** (`DEFAULT_TEST_CLOUD_API_URL`);
  legacy stored `@signage_cloud_api_url` values are ignored everywhere
  (mode fetch, cloud service, activation check, mode-selection display).
- **Backend startup migration**: devices missing `mode` get `usb`.
- **Deactivation/removal handling**: `device:deactivated` and
  `device:not_registered` now invalidate cached mode info → lock page for
  every mode, not just cloudMode.
- **Activation response applies mode fields** so offline-first-boot devices
  open the assigned screen once the backend is reachable.
- **Multi-mode sync**: manual TV-side mode switch fires an immediate
  heartbeat so the CMS toggle updates without waiting 60s.
- **AdminOnly back button** re-resolves the CMS-assigned mode instead of
  dropping to the lock page.
- **Frontend fix**: `UserLayout` now wraps children in `ToastProvider`
  (user-area pages using `useToast` crashed without it).
- **Docs**: removed stale `APK_PRODUCT_DETAILS.md` and
  `docs/LOAD_TEST_REPORT.md`; `docs/MODE_SYSTEM_PLAN.md` marked IMPLEMENTED
  with as-built deltas.

## 2026-11-27 (later) — Dealer full admin-parity + dedicated admin Dealers page

- **Admin Dealers page** (`/admin/dealers`, `AdminDealers.tsx` + sidebar
  item): dedicated dealer CRUD — business name, email, password, phone,
  city, `deviceLimit`, `userLimit`, logo upload/remove, delete. Dealer
  fields remain in `AdminUsers` too.
- **Dealer = admin-parity inside its tree**: dealers can now create/edit/
  delete devices (`POST/PUT/DELETE /api/devices` via new `adminOrDealer`
  middleware; dealer must assign to a customer and stays under the tree
  `deviceLimit`) and manage customer sub-users
  (`GET/POST/PUT/DELETE /api/dealer/customers/:customerId/sub-users` —
  same logic as the customer's own CMS via `resolveSubUserParent`).
- **Dealer has NO group/schedule control** (same as admin): group and
  schedule routes now reject `role === 'dealer'` with 403 via a `noDealer`
  middleware in `group.routes.ts`/`schedule.routes.ts`. Groups,
  group-config, emergency and schedules are managed only by the owning
  customer/sub-user accounts in their own CMS — dealer customers and
  sub-users keep the exact same features as normal users.
- **`city` field** added to `User` (dealer + customers), admin dealer
  form, dealer profile (`PUT /api/dealer/profile`), dealer customer
  create/update, and `DealerSettings`/`DealerUsers` forms.
- **Dealer devices can be unassigned**: `Device.createdBy` tracks the
  creator; dealers may add/activate/edit/delete devices without a
  customer (`assignedUserId` optional in `createDevice`). Dealer-created
  unassigned devices stay visible/manageable via `createdBy` in
  `getDevices`, `canAccessDevice` (all device endpoints), dashboard
  stats and the `deviceLimit` count (no double-count on later
  assignment). The add-device form's customer dropdown lists the same
  customers managed on the Users page.
- **Account-area URL routing**: every user-type account now has its own
  URL prefix — `/user/*` (normal user), `/duser/*` (dealer customer),
  `/sub-user/*` (sub-user), `/dsub-user/*` (dealer customer's sub-user).
  New `utils/userArea.ts` (`getUserArea`/`areaBasePath`/`areaHomePath`)
  derives the area from `accountType`; `USER_ROUTE_DEFS` in `App.tsx`
  renders the same pages under all four prefixes and `ProtectedRoute`
  redirects mismatched areas to the correct home. Login response now
  includes `accountType`; `UserLayout` refreshes the stored profile on
  mount so area/permissions stay current without re-login.
- **Account-origin identification (`accountType`)**: every user payload
  now carries `accountType` — `admin` | `dealer` | `user` | `d-user`
  (dealer customer) | `sub-user` | `d-sub-user` (sub-user of a dealer
  customer) — computed in `getUsers`, `getUser`, `getMe`, `getSubUsers`
  (user.controller) and `getDealerUsers`/`getDealerUser`
  (dealer.controller). New shared `RoleBadge` component renders a
  distinct coloured badge everywhere: AdminUsers, DealerUsers,
  UserSubUsers, DealerSubUsers.
- **Dealer user device assignment page**: new `DealerUserDevices`
  (`/dealer/users/:userId/devices`) — admin-parity two-panel assign UI
  (assigned vs available devices, search/status filter, pagination,
  assignee labels) scoped to the dealer tree. `getDevices` now honours
  `excludeAssignedUserId` for dealers; unassigning a device sets
  `createdBy` to the dealer so it stays in their scope.
- **Dealer pages = admin parity, tree-scoped**:
  - `DealerDashboard` mirrors `AdminDashboard` (total users/devices,
    online/offline, storage, device-status bars, recent uploads, system
    health) fed by the extended `GET /api/dealer/dashboard` (now returns
    `users.{customers,subUsers,total}` + `recentUploads`).
  - `DealerMediaLibrary` mirrors `AdminMediaLibrary` — per-customer
    storage grid → new `DealerUserMediaDetail`
    (`/dealer/library/user/:userId`) with search/folder filter, bulk
    delete, thumbnails. Backend: `GET /api/dealer/users/:id` + dealer
    `uploadedBy` filter support in `getMedia`/`getMediaFolders` (only
    for accounts inside the dealer tree).
  - `DealerUsers` mirrors `AdminUsers` — same table (role badges,
    devices, storage, monthly upload, created), search/role filter,
    sort, pagination, add/edit/delete. Backed by new
    `GET /api/dealer/users` (customers + sub-users with admin-parity
    enrichment) and `GET /api/dealer/users/:id`. Customer rows get
    devices (`/dealer/devices?user=`) and sub-users
    (`/dealer/users/:id/sub-users`) actions; sub-user rows edit/delete
    via the existing `/api/dealer/customers/:cid/sub-users` endpoints.
- **Dealer frontend**: `DealerDevices` rewritten to full admin parity —
  same table/card UI, search, status/customer filters, sorting,
  pagination, bulk select/assign/delete, activate/deactivate toggle,
  add-device form (deviceId + customer assignment required) and a new
  `DealerDeviceEdit` page (`/dealer/devices/:deviceId/edit`). A usage
  banner shows `devicesUsed / deviceLimit` and the create button is
  disabled with a limit message when the cap is reached; backend
  `deviceLimit` errors surface as toasts. `DealerLayout` now wraps
  `ToastProvider`. `DealerUsers` gained sub-user management
  (`DealerSubUsers` page at `/dealer/users/:customerId/sub-users`).
  Dealer menu = Dashboard, Devices, Media Library, Users, Settings.

## 2026-11-27 — Dealer (sub-admin) accounts + white-label branding

- **New `dealer` role** (`User.ts`, `auth.middleware.ts`): dealers are
  scoped sub-admins. Their customers are normal `user` accounts with
  `parentId = dealer`. Dealer scope = `[dealerId, ...customerIds]`, loaded
  per-request into `req.scopeUserIds` (60s Redis/memory cache via
  `utils/dealerScope.ts`).
- **Sub-user detection fixed**: `isSubUser` is now `role === 'sub-user'`
  only (was `role || parentId`) in `auth.middleware`, `auth.controller`
  login, `user.controller.isSubUserAccount` and `AdminUsers.tsx`. Dealer
  customers keep `parentId` but own their data themselves — previously any
  `parentId` would have collapsed their ownership onto the dealer.
- **Dealer limits**: `User.deviceLimit` (max devices across the whole
  customer tree) and `User.userLimit` (max customer accounts), both
  admin-set, `0` = unlimited. Enforced in `assignDevices`,
  `updateDevice`, `createDevice` validation and
  `dealer.controller.createDealerCustomer`.
- **Dealer API** (`/api/dealer/*`, `dealerOnly` guard): dashboard stats,
  customer CRUD (`GET/POST/PUT/DELETE /customers`), device assignment
  (`POST /customers/:id/devices` reuses `assignDevices`), profile update,
  logo upload/delete. Customer delete reuses the extracted
  `purgeUserAccount()` so dealer-tree cleanup is identical to admin delete
  (media files, device configs, schedules, groups, sub-users).
- **Dealer-scoped existing endpoints**: `getDevices` (list + summary +
  per-customer `assignedUserId` filter), `getDevice`/`updateConfig`/
  commands/emergency/media, `getMedia`/`getMediaFolders`/`deleteMedia`/
  `assignMedia`/`updateMedia`, chunked-upload device check — all accept
  dealer scope via `canAccessOwnedResource()` / `ownerScopeFilter()`.
  `processConfigForStorage` and `buildEmergencyAlert` now accept
  `string | string[]` owner ids so dealers can use any media in their tree.
- **White-label branding**: `GlobalConfig.logoUrl` (global, admin) +
  `User.logoUrl` (per-dealer). Endpoints: `POST/DELETE /api/config/logo`
  (admin), `POST/DELETE /api/dealer/logo` (dealer),
  `POST/DELETE /api/users/:id/logo` (admin, dealer accounts only),
  `GET /api/config/branding` (resolved logo for the caller:
  dealer→own→global, customer→their dealer→global, admin→global),
  public `GET /api/branding/:key` (S3 signed redirect or local stream).
  Files stored under `branding/` in the storage backend, images only, 2 MB.
- **CMS frontend**: new `/dealer/*` section (`DealerLayout` + Dashboard,
  Devices, Media Library, Users, Settings pages); `BrandLogo` component
  replaces "Admin CMS"/"User CMS" text in all three layouts; `AdminConfig`
  gains a Branding card under APK Management; `AdminUsers` supports the
  dealer role (create/edit with device/customer limits + logo upload,
  role filter, badge).
- **Admin user CRUD**: `createUser`/`updateUser` accept `dealer` role with
  `deviceLimit`/`userLimit`/`logoUrl`; role switches reset the other
  role's limit fields; legacy `parentId → sub-user` normalization skips
  dealer customers.

## 2026-11-26 — Reliability, cost & security batch

- **Media streaming exempt from rate limit** (`rateLimit.middleware.ts`):
  `/api/media/file/*` skipped — Range requests are legitimate playback and
  multiple TVs behind one NAT share the IP counter; a quota would 429
  mid-playback. Route stays protected by `fileAccessAuth`.
- **In-memory cache + Redis optional** (`redis.ts` rewritten): cacheGet/Set/
  Del/DelPattern now use a bounded in-memory layer (5000 entries, TTL-aware
  eviction) with Redis as a shared second layer when reachable. App works
  fully without Redis; circuit breaker (30s cooldown) stops reconnect storms
  when Redis is down. ElastiCache can be dropped on single-instance deploys.
- **Duplicate mongoose index removed** (`Schedule.ts`): `ownerId` had both
  `index: true` and `schema.index()` — startup warning gone, less write
  overhead.
- **Config-update log spam cut** (`device.controller.ts`): full config JSON
  dumps replaced with one-line summaries — less CloudWatch ingestion.
- **aws-sdk v2 → v3 migration**: `storage.ts` (S3Storage) and
  `scripts/backup-mongo.js` now use `@aws-sdk/client-s3` +
  `@aws-sdk/lib-storage` + `@aws-sdk/s3-request-presigner`. Unused `uuid`
  dep removed; `aws-sdk` uninstalled. npm audit: 21 → 19 moderate (all
  remaining are dev-only jest/nodemon transitive deps).

## 2026-11-26 — Security & ops hardening

- **Dev admin password moved to env** (`testAdmin.ts`): hardcoded
  `TEST_ADMIN_PASSWORD` removed — now reads `DEV_ADMIN_PASSWORD`, skips
  bootstrap with a warning when unset, still disabled in production.
- **JWT logout revocation**: new `POST /api/auth/logout` blacklists the
  presented token (sha256 → Redis `revoked:<hash>`, TTL = remaining token
  life); `auth` middleware rejects revoked tokens. Fails open when Redis is
  down. CMS logout buttons (admin/user layouts + dashboard) now call it.
- **helmet** added to backend (`contentSecurityPolicy`/`crossOriginResourcePolicy`
  off — JSON API + media redirects must stay embeddable).
- **CORS env-driven**: new `CORS_ORIGINS` (comma-separated); random dev ports
  removed from the allowlist.
- **PII log cleanup**: login no longer prints emails/password attempts.
- **DB backup script** (`scripts/backup-mongo.js`, `npm run backup:db`):
  mongodump --gzip → tar → S3 `db-backups/` with `BACKUP_RETENTION_DAYS`
  cleanup — covers Atlas M0's missing backups. Cron documented in runbook.

## 2026-11-26 — Assignment & group integrity fixes

- **Device reassignment blocked** (`device.controller.ts` `updateDevice`):
  assigning a device already owned by another user now returns 400 —
  unassign first. Prevents accidental reassignment wiping config,
  schedules and media assignments.
- **Admin device-assignment UI** (`AdminUserDevices.tsx`): available-devices
  list still shows devices assigned to other users, but with an
  "Assigned to <email>" badge and no Assign button; `handleAssign` guards too.
- **One device = one group enforced server-side** (`group.controller.ts`):
  `createGroup`/`updateGroup` reject devices already in another group with a
  400 naming the conflicting group (update excludes the group being edited).
- **Group form UX** (`UserGroups.tsx`): edit button now passes the full group
  object so name + selected devices prefill; devices in other groups are
  disabled with an "In group: <name>" label, checked against an unpaginated
  groups list.
- **Bulk assign error reasons** (`AdminDevices.tsx`): toast now shows the
  first failure reasons instead of a bare count.
- **Reassign warning** (`AdminDeviceEdit.tsx`): amber hint when the selected
  assignee differs from the device's current owner.

## 2026-11-26 — S3/CloudFront media delivery, APK hash-first cache verify

- **S3 storage backend implemented** (`cloud-backend/src/config/storage.ts`):
  `S3Storage` now uploads (streamed — multipart-safe for multi-GB files),
  deletes, and moves (copy+delete) objects via aws-sdk v2. `getStorageService`
  accepts an optional per-record type so mixed local/S3 libraries work during
  migration; all delete/move call sites (`deleteMedia`, `updateMedia`,
  `purgeArchivedMedia`, `deleteUser`) now route by `Media.storageType`.
- **CDN delivery without URL migration**: `serveMediaFile` (`app.ts`) keeps
  `fileAccessAuth` (device/user JWT unchanged) then 302-redirects S3 media to
  a short-lived signed URL — CloudFront canned-policy signed URL when
  `CDN_BASE_URL`+`CLOUDFRONT_KEY_PAIR_ID`+`CLOUDFRONT_PRIVATE_KEY` are set,
  otherwise an S3 presigned GET. `Media.url` stays `/api/media/file/...` so
  DB records, device configs, schedule templates and the APK need **zero
  changes**; Range requests work natively on both signed URL types.
- **fileAccessAuth** now caches/stashes `storageType` per media path
  (`fileAccessCache` extended, backward-compatible with old cache entries).
- **APK hash-first cache verification** (`src/services/mediaService.ts`):
  `isManifestEntryUsable` now trusts the content hash over `mtimeMs`/`size`
  metadata — re-uploaded identical files (new `Media.updatedAt`) no longer
  trigger full re-downloads on every TV. Single gate covers prefetch,
  verify, storage preflight and generation copy.
- **AWS cost guide**: `docs/AWS_DEPLOYMENT_GUIDE.md` Phase B updated with
  the implemented delivery flow + console setup steps, and a cost
  optimization section (reserved pricing, right-sizing, Graviton, gp3,
  CloudWatch retention).

## 2026-11-26 — React Query migration, media thumbnails, error boundary, audit coverage, storage reconcile

- **React Query migration (CMS)**: all admin + user pages now fetch via
  `useQuery`/`useQueryClient` with cache invalidation instead of manual
  `useEffect`+`useState` fetching — `AdminDashboard`, `AdminStorage`,
  `AdminConfig`, `AdminDevices`, `AdminUsers`, `AdminMediaLibrary`,
  `AdminUserMediaDetail`, `AdminDeviceEdit`, `AdminGroups`,
  `UserDashboard`, `UserDevices`, `UserDeviceDetail` (kept manual — complex
  polling config editor), `UserLibrary`, `UserGroups`, `UserSubUsers`,
  `UserSchedules`, `UserSettings`. URL-param syncing (`useUrlParam`,
  `useUrlNumberParam`), skeleton loaders, bulk actions, and form
  validation preserved.
- **Media thumbnails**: new `MediaThumbnail` component
  (`cloud-frontend/src/components/MediaThumbnail.tsx`) — real image
  preview for `image/*` files (lazy-loaded, error fallback to type icon),
  icon for video/audio/other. Wired into `UserLibrary` (table + mobile
  card views; grid view already had previews) and `AdminUserMediaDetail`
  (mobile + desktop).
- **Error boundary**: new `ErrorBoundary` class component
  (`components/ErrorBoundary.tsx`) wrapping the whole app in `main.tsx` —
  render crashes now show a recoverable "Something went wrong" panel
  (Try again / Reload) instead of a white screen.
- **Audit log coverage**: previously only media upload/delete, device
  configure, and single-device assign were logged. Added `AuditLog.create`
  for `create_user`, `update_user` (includes `previousRole`/`newRole` on
  role change), `delete_user`, bulk `assignDevices`, `create_group`,
  `update_group` (with `previousName`), `delete_group`, and `delete_device`.
  `AuditLog` action enum extended with `update_user`/`update_group`.
- **Quota unit tests**: `tests/quota.test.ts` extended with limit-boundary
  cases (exact-limit allowed, +1 byte rejected, ops at limit-1 vs limit)
  and a sub-user case documenting that quota enforcement runs on the
  owner (parent) account counters.
- **Storage reconciliation**: new `services/storageReconcile.service.ts` +
  monthly job in `index.ts` — recomputes `user.storageUsed` from the actual
  `Media.size` sum per owner; auto-fixes drift ≤5% (or ≤1MB), logs larger
  drift for manual review. Runs on boot + first daily tick of each month.

## 2026-11-25 — Server-side pagination + shared UI components

- **Server-side pagination**: `AdminUserDevices` (assigned + available
  lists) and `AdminUserMediaDetail` now paginate/filter/search on the
  server instead of fetching `limit: 1000` and slicing client-side.
  Backend additions: `GET /api/devices?excludeAssignedUserId=` (admin),
  `GET /api/media?uploadedBy=` and `GET /api/media/folders?uploadedBy=`
  (admin-only). `AdminDashboard` users fetch reduced to `limit: 1`.
- **Config validation**: `PUT /api/config` rejects non-finite/negative
  numeric quota fields and non-string `apkVersion`/`apkUrl` with `400`.
- **Shared admin components** (`cloud-frontend/src/components/admin/`):
  `DeviceStatusBadge`, `MediaActions`, `Pagination` — replaced duplicated
  markup in `AdminDevices`, `AdminUserDevices`, `AdminUserMediaDetail`.
- **Toast + ConfirmDialog** (`components/ui/`): new `ToastProvider` +
  `useToast` (mounted in `AdminLayout`) and `ConfirmDialog` modal;
  replaced `alert()`/`confirm()` and custom alert banners in
  `AdminDevices`, `AdminUserDevices`, `AdminUserMediaDetail`,
  `AdminDeviceEdit`.
- **Responsive pass**: `AdminMediaLibrary`, `AdminDashboard`,
  `AdminConfig`, `AdminStorage`, `Login` — full-width containers,
  tighter padding, wrap-friendly pagination.

## 2026-11-25 — Quota wiring fixes (5 bugs)

- **Sub-user `GET /api/users/me` showed 0 usage** — usage counters now come
  from the parent (quota-owning) account for sub-users; response adds
  `quotaAccountId`. Month-reset also applies to the quota account.
- **Device-limit check corrected** (`POST /api/users/:id/devices`) — the
  limit is now compared against the FINAL assigned count
  (`deviceIds.length`), fixing false rejections when swapping devices
  within the limit.
- **Single-device config save now counts assign ops** — `PUT
  /api/devices/:id/config` runs `checkAssignQuota`/`recordAssign` like
  group configure and media assign did; `monthlyAssignOpsLimit` can no
  longer be bypassed via single-device saves.
- **Legacy `User.monthlyUploadLimit` field removed** from the schema —
  the effective limit always comes from `GlobalConfig`.
- **Chunked upload init rejects early when monthly upload-ops limit is
  reached** (was only checked at complete time, wasting bandwidth).

## 2026-11-25 — Admin quota CRUD + users list limit fix

- `AdminConfig` (`/admin/config`) now exposes ALL global quota fields:
  `storageLimitGB`, `monthlyUploadOpsLimit`, `monthlyAssignOpsLimit`,
  `maxDevicesPerUser`, `archivedMediaRetentionDays` (backend `PUT /api/config`
  already accepted them) + expanded settings summary.
- `GET /api/users` (admin list) no longer returns the stale legacy
  `User.monthlyUploadLimit` (always 10). Each row now carries the effective
  limit from `GlobalConfig.monthlyUploadLimitGB` (`null` for admins =
  unmetered), month-reset `currentMonthUpload`, and for sub-users the
  **parent account's** `storageUsed`/`currentMonthUpload` (sub-user uploads
  accrue to the parent). `AdminUsers` shows "Unlimited" for admins.

## 2026-11-25 — Config history capped at 2

- `Device.configHistory` and `Group.configHistory` now keep only the last 2
  entries (was 20) — write paths slice(0,2) in `device.controller.ts` /
  `group.controller.ts`; history endpoints also slice(0,2) so legacy records
  display at most 2.

## 2026-11-25 — Per-account quota system + usage dashboard

- New `cloud-backend/src/utils/quota.ts` — centralized quota checks:
  `checkUploadQuota`/`recordUpload` (storage cap, monthly bytes, monthly
  upload ops), `checkAssignQuota`/`recordAssign` (monthly assign ops),
  `checkDeviceLimit` (max TVs per account). Monthly counters reset lazily
  via `uploadUsageMonth` (`YYYY-MM`).
- `GlobalConfig` new fields (admin-tunable via `PUT /api/config`):
  `storageLimitGB` (1), `monthlyUploadOpsLimit` (10),
  `monthlyAssignOpsLimit` (15), `maxDevicesPerUser` (4),
  `archivedMediaRetentionDays` (30). `singleUploadLimitMB` default → 500.
- `User` model: `monthlyUploadOps`, `monthlyAssignOps` counters.
- Enforcement points: `uploadMedia` + chunked-upload init/complete
  (storage/bytes/ops), `assignMedia` + `configureGroup` (assign ops),
  `createDevice`/`updateDevice`/`assignDevices` (device limit).
  Admin uploads/assignments are unmetered.
- `GET /api/users/me` now returns a `usage` object (storage, monthly
  upload, uploadOps, assignOps, devices, fileSizeLimitMB).
- New daily `purgeArchivedMedia` job (`index.ts`): permanently deletes
  archived media (`deletedFromLibrary`) older than retention — only when
  no device config or schedule template still references it.
- CMS: `UserDashboard` "Your Plan & Usage" card (all quotas live),
  storage card shows real 1GB limit; `UserLibrary` shows backend quota
  error messages in alert dialog + storage used/limit.
- Tests: `tests/quota.test.ts` (upload/assign/device-limit/getMe/assign-429).

## 2026-11-24 — Production readiness docs + media URL fix

- Added 8 project docs: `README.md` (updated), `ARCHITECTURE.md`,
  `DATABASE.md`, `API.md`, `SECURITY.md`, `DEPLOYMENT.md`, `CHANGELOG.md`,
  `TESTING.md`.
- Deleted `IMPLEMENTATION_SUMMARY.md` (superseded) and
  `cloud-frontend/README.md` (boilerplate).
- Added `cloud-backend/scripts/fix-media-url-hosts.js` — rewrites stale media
  URL origins to current `SERVER_URL` (idempotent, `--dry-run`).
- Ran it on dev DB: 12 `Media.url` docs migrated `192.168.1.9` → `192.168.1.9`.
- Added `VITE_SERVER_URL` to `cloud-frontend/.env.local`.
- Load test executed (500 devices, 100 workers, 60s): heartbeat 138.9 req/s
  0 errors; media 24.7 req/s (~25MB/s), 6 errors (0.41%) — recorded in
  `docs/LOAD_TEST_REPORT.md`.

## 2026-11-23 — Fixes-first track complete (30 items)

See `docs/PRODUCTION_PROGRESS.md` for the full itemized list. Highlights:

- Backend: `src/app.ts` extracted from `index.ts`; Jest+supertest suite
  (27 tests); indexes (Group.devices multikey, Device sort, AuditLog TTL);
  body limit 1mb; device-list summary cache; heartbeat socket throttle;
  `GET /groups/:id`; `configureGroup` uses `processConfigForStorage`;
  `assignedDevices` completeness (backfill + sync hooks); load-test harness.
- CMS: device-list socket merge fix; fresh socket token per connect;
  axios 60s timeout; chunked upload whole-file SHA-256
  (`src/utils/sha256.ts`); `GET /groups/:id` usage.
- APK: `cloudService.test.ts` (18 tests); sync-progress throttle; dead
  `command-response` removed; whole-file hash support.
- Backend chunked upload: whole-file SHA-256 verify on complete
  (`chunkedUpload.controller.ts`).

## Earlier

- Cloud mode: device activation, heartbeat config sync, emergency alerts,
  offline media cache with staged generations, schedule templates,
  sub-user RBAC, chunked/resumable uploads.
- LAN mode: TV-hosted embedded CMS, QR access, USB playback, kiosk
  auto-reopen (see README APK section).
- LAN mode: TV-hosted embedded CMS, QR access, USB playback, kiosk
  auto-reopen (see README APK section).
