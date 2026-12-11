# Architecture

## Overview

Three deployables + two data stores:

```
┌─────────────┐   HTTPS/WS    ┌──────────────────┐   Mongoose   ┌────────────┐
│  TV APK     │ ◄───────────► │  cloud-backend   │ ◄──────────► │  MongoDB   │
│ (React      │  heartbeat,   │  (Express+Socket)│              │ (Atlas)    │
│  Native TV) │  config,      │                  │   cacheGet/  ├────────────┤
└─────────────┘  media files  │                  │   Set/Del    │  Redis     │
      ▲                       └────────┬─────────┘              │ (cache,    │
      │                                │                        │  rate-limit│
      │                                ▼                        │  future    │
┌─────┴──────┐                 ┌──────────────┐                 │  socket    │
│ cloud-     │   REST + WS     │  uploads/    │                 │  adapter)  │
│ frontend   │ ◄──────────────►│  (local disk │                 └────────────┘
│ (React CMS)│                 │  or S3 later)│
└────────────┘                 └──────────────┘
```

## TV APK (`src/`, `android/`)

- **React Native 0.83 / React 19 / TypeScript** player app for Android TV.
- CMS-assigned device modes (`docs/MODE_SYSTEM_PLAN.md`): **usb** (default;
  LAN player + USB/storage + embedded CMS), **lan**, **cloud**,
  **adminOnly**. The APK boots
  straight into the assigned screen; unmanaged/unactivated devices see a
  Device ID + support lock page (`DeviceActivationScreen`) with a bundled
  standby video background (see below). Every activated managed device keeps
  heartbeat + socket connectivity regardless of mode.
- Cloud pipeline (`src/services/cloudService.ts`): device registration,
  device-token auth (1h JWT, auto-refresh), heartbeat with
  `configVersion` (status sync only — config/emergency/commands arrive via
  socket instantly), config fetch, emergency alerts, playback-error reports,
  APK update checks. Heartbeat cadence is **mode-aware**
  (`GlobalConfig.modeHeartbeatSeconds`: usb 24h / lan 12h / cloud+adminOnly
  15min defaults) — echoed per-device on every heartbeat response and
  adopted live by the APK.
- Config apply pipeline (`src/app/App.tsx` `config:update` handler): stages
  incoming config into a **new cache generation**, prefetches media
  (`mediaService.prefetchMediaItems`), verifies size/hash
  (`verifyCachedMediaItems`), and only then commits config + generation.
  Previous playlist keeps playing until verification succeeds.
- Media cache (`src/services/mediaService.ts`): per-mode directories
  (LAN/Cloud), manifest JSON with size/mtime/SHA-256, temp-download +
  atomic move, deduped in-flight downloads, adaptive concurrency, low-space
  preflight, generation pruning.
- Schedule resolution (`src/services/scheduleService.ts`): time/date/priority
  based profile selection, overnight rules, conflict detection.
- Socket.io client for instant `config:update`, commands, emergency alerts;
  heartbeat is the fallback convergence path.

## Cloud backend (`cloud-backend/`)

- **Express + TypeScript**, entry `src/index.ts` (socket init, DB connect,
  listen, background jobs); `src/app.ts` is the Express app without listen
  (used by tests).
- **Routes**: `/api/auth`, `/api/devices`, `/api/media`, `/api/schedules`,
  `/api/groups`, `/api/users`, `/api/config`, `/api/admin`,
  `/api/public/activate` (unauthenticated self-serve QR activation) — see `API.md`.
- **Middleware**: `auth` (user JWT), `deviceAuth` (device JWT), `adminOnly`,
  `requirePermission`, `fileAccessAuth` (media file auth), `rateLimit`.
- **Socket.io**: device rooms (`device:<id>`), `config:update` push on config
  save, heartbeat events, emergency alerts. User sockets are rejected for
  suspended accounts and force-disconnected on suspend
  (`disconnectUserSockets`). **Single-node only** — no Redis
  adapter yet (see `docs/SOCKET_SCALING.md`).
- **Storage**: `STORAGE_TYPE=local` (default, `uploads/`) or `s3` (stub).
  Chunked uploads staged under `uploads/temp/chunked/<userId>/`.
- **Config processing** (`src/utils/configProcessor.ts`): validates media
  ownership/existence, normalizes EVERY media URL (relative or absolute, any
  historical host) to the current `SERVER_URL`, builds per-section
  `mediaItems` metadata (size/hash/mtimeMs) for TV cache verification.
  `rewriteConfigMediaUrlsForDelivery()` re-hosts stored config media URLs to
  the current `SERVER_URL` at every delivery point (heartbeat, cloud-config,
  socket `config:update`, `GET /api/devices/:id`) so a LAN IP change never
  breaks TV sync or CMS preview without a re-save. Media↔config matching is
  PATH-based (`getConfiguredMediaPaths`), never URL-based.
- **Background jobs**: upload-session cleanup, index `autoIndex` on boot,
  offline-device detection (60s check, **per-mode** no-heartbeat threshold —
  2 missed beats + 2min jitter derived from `modeHeartbeatSeconds`),
  archived-media purge (daily), storage reconciliation (`storageUsed` vs
  `Media.size` sum, monthly), expiry sweep (hourly + once after boot —
  deactivates devices past `graceEndsAt`, revokes sockets, writes
  `device_expired` audit log), license sweep+purge (15min — expired licenses
  hard-delete after 7d, revoked after 90d), order retention (hourly —
  pending→cancelled after 7d, cancelled→delete after 90d when no live
  license references them; paid/refunded never auto-deleted).
- **Device expiry**: `expiryPlan`/`expiresAt`/`graceEndsAt`/`graceDays` on
  Device; dates computed server-side only. Heartbeat + activation responses
  carry `serverTime` + expiry fields so the TV badge never trusts the device
  clock. Deactivated devices fail `deviceAuth` (activated:true) → activation
  screen. Per-mode defaults live in `GlobalConfig.modeExpiryDays` and apply
  automatically at device creation / mode switch when no manual expiry is
  set.
- **Roles & device permissions**: admin = full control (expiry, mode,
  delete, reactivate). Dealer = provisioning only — create devices
  (expiry auto from mode default), assign/unassign to own customers,
  activate/deactivate. `PUT /api/devices/:id` whitelists dealers to
  `assignedUserId`+`activated`; `expiryPlan`/`graceDays`/`mode`/delete are
  admin-only; dealers cannot reactivate expired devices. Mode quotas
  (`User.modeLimits`) count only unexpired devices, so expired devices free
  their slot automatically — no delete needed.

## Cloud CMS (`cloud-frontend/`)

- **React + Vite + TypeScript**, TanStack Query for server state, Axios
  client (`src/services/api.ts`, 60s timeout, chunked upload with per-chunk
  + whole-file SHA-256 via `src/utils/sha256.ts`).
- Pages: Dashboard, Devices, Device detail (config editor), Groups, Library,
  Schedules, Users, admin pages. Real server-side pagination on lists.
- Socket.io client for live device heartbeat/config updates; auth token read
  fresh on every (re)connect.

## Data stores

- **MongoDB** (Mongoose): users, devices, media, groups, schedule templates,
  audit logs, global config — see `DATABASE.md`.
- **Redis** (optional but recommended): device-list summary cache (30s),
  media-auth cache, rate-limit backing, future socket adapter. App degrades
  gracefully without it.
- **Local disk / S3**: media binaries. `Media.path` is storage-relative;
  `Media.url` is absolute (`SERVER_URL` at upload time) but is REWRITTEN to
  the current `SERVER_URL` when served (media list, device media list,
  config delivery) — stored values may carry an old host after an IP change.

## Key flows

### Config push (CMS → TV)

1. CMS `POST /api/devices/:id/config` (or group configure).
2. Backend `processConfigForStorage` → save `device.config`,
   `cacheInfo.configVersion++`, socket `config:update` to device room.
3. TV receives via socket (or next heartbeat if offline) → stages config,
   downloads media to new generation, verifies, commits, reports
   `sync-status` (`pending`/`ready`/`failed`).

### Media upload (CMS → backend)

- Small files: `POST /api/media/upload` (multer, allowlist, sha256).
- Large files (>32MB): chunked session — init → PUT chunks (per-chunk hash)
  → complete (assembled-size + optional whole-file hash verify) → media doc.
Self-serve QR activation (TV lock screen → CMS → auto-activate)

1. Unactivated TV shows `DeviceActivationScreen` — a bundled standby video
   (`standby_video_landscape.mp4` / `standby_video_portrait.mp4` in
   `android/app/src/main/assets`, picked by screen orientation, muted loop,
   `asset:///` URI via `NativeVideoPlayer`/ExoPlayer; transparent card +
   dim overlay, `onError` falls back to the plain dark background) behind a
   QR PNG served by
   `GET /api/public/activate/qr.png?d=<deviceId>` encoding
   `{FRONTEND_URL}/activate?d=<deviceId>`.
2. Customer opens the public `/activate` page (cloud-frontend, no auth),
   fills device/customer details + mode (usb/lan/lan-lifetime) + plan →
   `POST /api/public/activate` creates a **pending order** with
   `Order.activation` metadata (buyer = auto-created `user` by mobile).
3. Admin confirms in Orders → `confirmOrder` → `activateOrderDevice`
   upserts the Device (mode/contact/assignee) and claims the order's
   license via `claimLicense` → TV activates on next heartbeat.
   Refunds are license-level partial refunds (`refundSelectedLicenses`):
   admin picks UNUSED licenses on the order's refund page, each is revoked
   at `pricePaid − GlobalConfig.refundDeductionPct`, and the order flips to
   `refunded` only when no refundable licenses remain. Active licenses and
   their bound devices are never touched by a refund.

### 
### Media playback (TV → backend)

- `GET /api/media/file/<path>?deviceToken=...` with `Range` header → 206
  partial content. `fileAccessAuth` verifies device activation + that the
  file is in the device's configured media (incl. schedule profiles,
  emergency media); Redis-cached.

## Scaling constraints (current)

- Socket.io single-node → run **one** backend instance until Redis adapter
  + sticky sessions land (`docs/SOCKET_SCALING.md`).
- Media served from local disk → single-node disk throughput ceiling until
  S3/CloudFront.
- PM2 `ecosystem.config.js` defaults to cluster `max` — override to 1
  instance for production until socket adapter exists.
