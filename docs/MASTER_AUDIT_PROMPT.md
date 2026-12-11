# MASTER AUDIT & TESTING PROMPT — NVAPlayer Signage (Signage CMS Platform)

> **How to use:** In a future session, tell Cascade: *"Read `docs/MASTER_AUDIT_PROMPT.md` and run the audit."* Cascade will read this file and execute the full audit described below.

You are a senior QA architect and security auditor. Perform a **deep, read-only audit** of this repository (`d:\am\nvaplayertv`). Do NOT modify, create, or delete any files. Do NOT run destructive commands. You may run read-only commands (type-checks, tests, `git log`, file reads) and may propose commands for the user to approve.

## 1. System Under Audit

This repo contains **four deployables** that must be audited as one system:

- **TV APK** (`src/`, `android/`, `ios/`): React Native 0.83 / React 19 / TypeScript signage player for Android TV. Modes: `usb` (default), `lan`, `cloud`, `adminOnly`. Cloud pipeline in `src/services/cloudService.ts` (device registration, device-token JWT auth ~1h with auto-refresh, heartbeat carrying `configVersion` — cadence is mode-aware via `GlobalConfig.modeHeartbeatSeconds` (usb 24h / lan 12h / cloud+adminOnly 15min defaults, echoed per-device and adopted live by the APK), socket.io client for instant `config:update`/commands/emergency alerts). Config apply pipeline in `src/app/App.tsx` stages config into a new cache generation, prefetches media via `mediaService.prefetchMediaItems`, verifies size/hash via `verifyCachedMediaItems`, then commits. Media cache in `src/services/mediaService.ts` (per-mode dirs, manifest with size/mtime/SHA-256, temp-download + atomic move, deduped downloads, adaptive concurrency, low-space preflight, generation pruning). Schedule resolution in `src/services/scheduleService.ts` (time/date/priority profiles, overnight rules, conflict detection). Player UI in `src/player/` (PlayerScreen, CloudPlayerScreen, SlideRenderer ~129KB, Ticker, ClockWidget, WeatherWidget, EmergencyAlertWidget).
- **Cloud backend** (`cloud-backend/`): Express 4 + TypeScript + Mongoose 8 + Socket.io 4. Entry `src/index.ts` (socket init, DB connect, background jobs); `src/app.ts` is the testable Express app. Routes: `/api/auth`, `/api/devices`, `/api/media`, `/api/schedules`, `/api/groups`, `/api/users`, `/api/config`, `/api/admin`, `/api/public/activate`, `/api/dealer`, `/api/orders`, `/api/licenses`, `/api/branding`. Middleware: `auth` (user JWT), `deviceAuth` (device JWT), `adminOnly`, `requirePermission`, `fileAccessAuth` (media file auth incl. Range/206), `rateLimit`. Storage: `STORAGE_TYPE=local` (default `uploads/`) or `s3`. Chunked uploads staged under `uploads/temp/chunked/<userId>/`. `configProcessor.ts` validates media ownership, normalizes ALL media URLs to current `SERVER_URL`, builds per-section `mediaItems` metadata. `rewriteConfigMediaUrlsForDelivery()` re-hosts URLs at every delivery point. Background jobs: upload-session cleanup, `autoIndex` on boot, offline-device detection (60s check, per-mode threshold = 2 missed beats + 2min jitter), archived-media purge (daily), storage reconciliation (monthly), license sweep+purge (15min — expired 7d, revoked 90d), order retention (hourly — pending→cancelled 7d, cancelled→delete 90d), expiry sweep (hourly + boot).
- **Cloud CMS frontend** (`cloud-frontend/`): React 18 + Vite + TS, TanStack Query, Axios (`src/services/api.ts`, 60s timeout, chunked upload with per-chunk + whole-file SHA-256 via `src/utils/sha256.ts`), socket.io-client, Tailwind. Pages: `admin/` (14), `dealer/` (10), `user/` (9), plus public `ActivateDevice.tsx` and `Login.tsx`.
- **Legacy/local server** (`server/`): Express + `public/` static CMS + Inno Setup installer (`server/installer/`). Determine whether it is still live or deprecated; flag inconsistencies.
- **Deprecated code**: `src/services/licenseService.ts` (Vercel) and root `App.tsx` are marked `[DEPRECATED]` — verify they cannot be accidentally invoked.

## 2. Business Domains to Audit

- **Roles & tenancy**: `admin`, `dealer`, `user`, `sub-user`. Dealer scope = `[dealerId, ...customerIds]` where customers are `role:'user'` + `parentId=dealer._id`. **Critical check**: `auth.middleware` must detect sub-users by `role==='sub-user'` ONLY — any `parentId`-based detection would break dealer customers' data ownership. Verify legacy `role:'user'+parentId` migration exists.
- **Licensing**: Product/License/Order models. Dealer buys via `/dealer/buy-licenses`; admin confirms orders; devices claim via `POST /devices/:id/license`; renewal via `POST /devices/:id/license/renew` (new window starts at `max(now, currentExpiry)`, old license → `expired`, `renewedFromLicenseId` set, device reactivated ONLY if `deactivatedReason==='expired'`). Refunds are license-level partial (`refundSelectedLicenses`, `pricePaid − GlobalConfig.refundDeductionPct`, order → `refunded` only when no refundable licenses remain; active licenses/devices untouched).
- **Device lifecycle**: create → activate (admin, dealer, or self-serve QR `POST /api/public/activate` → pending order → `confirmOrder` → `activateOrderDevice` → `claimLicense`) → assign → license → expire (`expiryPlan`/`expiresAt`/`graceEndsAt`/`graceDays`; per-mode defaults in `GlobalConfig.modeExpiryDays`) → deactivate → reactivate. Dealer permissions are whitelisted on `PUT /api/devices/:id` (`assignedUserId`+`activated` only; `expiryPlan`/`graceDays`/`mode`/delete admin-only; dealers cannot reactivate expired devices). Mode quotas (`User.modeLimits`) count only unexpired devices.
- **Config & scheduling**: per-device config, group configure, schedule templates with profiles, emergency alerts, commands, APK update checks.
- **Media**: upload (small via multer allowlist+sha256; large via chunked session with per-chunk hash + assembled-size + optional whole-file hash), archive/purge, storage reconciliation, file serving with `fileAccessAuth` (device must be activated AND file must be in device's configured media incl. schedule profiles + emergency media; Redis-cached).
- **Branding**: `GlobalConfig.logoUrl` (global) + `User.logoUrl` (per-dealer); `GET /api/config/branding` (auth) and `GET /api/branding/:key` (public for `<img>`); `BrandLogo` component in all three layouts.
- **Multi-tenancy isolation**: every list/detail endpoint must scope by role — admin sees all, dealer sees scope, user sees own, sub-user sees parent's.

## 3. Audit Dimensions (cover ALL)

### A. Functional correctness
- Trace every user-facing workflow end-to-end across all three apps: login → dashboard → device create/activate/assign/license/renew/expire → config edit → schedule → media upload (both paths) → TV receives config → media downloads → playback → sync-status reporting → emergency alert → APK update.
- Verify socket `config:update` AND heartbeat fallback convergence produce identical final state.
- Verify schedule profile resolution: overnight rules, priority conflicts, timezone/DST edges, empty-profile fallback.
- Verify chunked upload edge cases: chunk out-of-order, duplicate chunk, session expiry mid-upload, hash mismatch, disk-full, concurrent uploads same file.
- Verify config generation commit: previous playlist must keep playing until new generation verifies; failed verification must roll back cleanly; orphaned generations must be pruned.
- Verify `configVersion` semantics: missed heartbeat, socket disconnect mid-push, TV reboot during apply.

### B. Security
- JWT handling: user vs device tokens — algorithm confusion, expiry, refresh races, token leakage in logs/URLs (`?deviceToken=` in media URLs — check referrer/log exposure).
- `fileAccessAuth` bypass attempts: path traversal (`../`, URL-encoded), accessing unconfigured media, expired/deactivated device tokens, token of device A requesting device B's files.
- `POST /api/public/activate` abuse: rate limiting, device-ID enumeration, order spam, license claiming without payment, replay of activation QR.
- IDOR across every `/api/*` route: dealer accessing other dealers' customers/devices/media; user accessing other users' data; sub-user privilege escalation (can a sub-user call admin/dealer endpoints?).
- Upload security: MIME/extension spoofing, polyglot files, zip bombs, oversized files, multer limits, chunked-upload path traversal in `uploads/temp/chunked/<userId>/`.
- Injection: NoSQL injection in Mongoose queries (`$gt`, `$where`, operator injection via query params/body), XSS in CMS-rendered config fields (tickers, slide text rendered on TV), SSRF via media URL fields.
- Secrets: hardcoded keys, `.env` committed, JWT secrets strength, `SERVER_URL` trust.
- Rate limiting coverage: login, activation, heartbeat, media file, chunked upload — and whether Redis-down degrades safely.
- Socket.io: room isolation (`device:<id>`), can a device join another's room? Are user sockets properly rejected for suspended accounts and force-disconnected?

### C. Data integrity & database
- Mongoose schema validation vs actual writes; missing indexes on hot queries (devices by `assignedUserId`/`deviceId`, media by `uploadedBy`, orders by status, heartbeats); the `ensure-media-indexes` script — is it run in deploy?
- Orphaned data: media deleted but still referenced in configs/schedules; device deleted with active license; user deleted with devices/media/orders; license revoked but device still active.
- Transaction safety: order confirm + license claim + device upsert — partial failure states; refund + license revoke atomicity.
- `storageUsed` vs actual disk drift; reconciliation job correctness.
- Migration risks: legacy `role:'user'+parentId` docs, old config URL formats, deprecated license service data.

### D. Error handling & resilience
- Backend: uncaught exceptions, unhandled rejections, Mongo disconnect mid-request, Redis absent, S3 stub behavior, multer errors, JSON parse errors — do they return sane HTTP codes without leaking internals?
- TV APK: network loss during config apply, heartbeat failure backoff, socket reconnect storm, media download failure mid-playlist, corrupt cache manifest, low disk space, video codec unsupported, WebView/native player fallback.
- CMS: API timeout (60s) UX, chunked upload resume after refresh, socket disconnect indicators, stale TanStack Query cache after mutations.
- Background jobs: what happens if a job throws — does it crash the process? Overlapping runs?

### E. Performance & scalability
- Socket.io is **single-node only** (no Redis adapter) — PM2 cluster `max` default in `ecosystem.config.js` is a production hazard; verify docs warn and config is safe.
- Media served from local disk — single-node ceiling; Range request efficiency; `compression` middleware on media routes (should be OFF for binary?).
- Heartbeat load: N devices × per-mode cadence (cloud 15min, lan 12h, usb 24h) — DB write amplification, Redis cache hit rates, index usage.
- CMS list endpoints: real pagination everywhere? Any unbounded `find()`?
- APK: SlideRenderer is ~129KB — bundle/startup impact; media prefetch concurrency vs TV hardware limits; memory leaks in long-running playback (24/7 signage).

### F. Production readiness
- Deployment: `docs/AWS_DEPLOYMENT_GUIDE.md`, `nginx.conf`, PM2 ecosystem, env var completeness (`docs/ENVIRONMENT_VARIABLES.md` vs `env.example` vs actual `process.env` reads — find undocumented/missing vars).
- Observability: audit logs coverage (device_expired etc.), playback-error reports ingestion, any metrics/alerting, log rotation.
- Backup/restore: `scripts/backup-mongo.js` — tested? Media backup strategy for local disk?
- Known pre-existing test failures: jest suite has env failures (login "Invalid credentials", mode 'multi' enum) — catalog them; run `tsc --noEmit` for all three TS projects and `npm test` where feasible.
- Dead code: deprecated license service, unused `consumeFreeSlot`, S3 stub — flag removal candidates.

## 4. Deliverables

Produce a structured audit report with:

1. **Executive summary** — overall production readiness verdict per deployable.
2. **Critical/High/Medium/Low findings** — each with: file:line evidence, reproduction scenario, business impact, recommended fix (do NOT implement).
3. **Workflow test matrix** — every workflow in §2 with pass/fail criteria and edge cases.
4. **Security findings** — ranked, with exploit scenarios.
5. **Missing features / gaps** — vs. what a commercial signage CMS typically needs (multi-region, DRM, proof-of-play analytics, etc.) — only where genuinely absent.
6. **Test coverage assessment** — what `__tests__/`, `cloud-backend/tests/`, `slideRendererUtils.test.ts` etc. actually cover vs. critical untested paths.
7. **Prioritized remediation roadmap** — P0 (blocks production), P1, P2, P3.
8. **Open questions for the user** — anything ambiguous you could not resolve from code.

Be exhaustive and evidence-based: cite exact files and line numbers for every finding. Distinguish confirmed bugs from risks and hypotheses. Do not pad with generic advice — every finding must tie to this codebase.
