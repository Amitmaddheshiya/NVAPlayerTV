# API Reference — cloud-backend

Base URL: `SERVER_URL` (e.g. `http://192.168.1.9:3000`). All routes under
`/api` unless noted. Auth: `Authorization: Bearer <jwt>`.

## Auth types

- **User JWT** — CMS login (`/api/auth/login`); carries `userId`, `role`
  (`admin`/`dealer`/`user`/`sub-user`), permissions, resourceAccess.
  Login response also returns `session: { timeoutHours, idleMinutes }`
  (from GlobalConfig) which the CMS caches for idle-logout.
- **Device JWT** — issued at activation/refresh; `deviceAuth` middleware;
  1h TTL, auto-refreshed by APK.
- **Media file auth** — `/api/media/file/*` accepts user bearer OR
  `?deviceToken=` query param (for Range-capable players).

## Password policy & lockout

Password policy (all roles, enforced server-side by
`utils/passwordPolicy.ts`): 6-15 chars, ≥1 uppercase, ≥1 digit, ≥1 symbol.
Failed logins beyond `loginMaxAttempts` (GlobalConfig, default 5) lock the
account for `loginLockoutMinutes` (default 15) → HTTP 423. Admin/dealer/
parent password resets clear the lock.

## Endpoints

### Auth — `/api/auth`
| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/register` | rate-limited + `ALLOW_PUBLIC_REGISTER` | Create account (cannot self-grant admin; off by default) |
| POST | `/login` | rate-limited | Login → JWT + `session` info. 423 when account locked |
| POST | `/logout` | user JWT | Blacklist the presented token in Redis until its natural expiry — the session is invalidated server-side |

### Devices — `/api/devices`
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/stats` | user | Device stats |
| GET | `/mode-distribution` | user | Mode-wise device counts |
| GET | `/` | user + `devices` perm | Paginated device list (non-admin: assigned only). Admin params: `assignedUserId`, `excludeAssignedUserId`, `status` (online/offline/30D+), `search`, `page`, `limit` |
| GET | `/:id` | user + perm | Device detail (sub-user scope checked) |
| GET | `/:id/media` | user + perm | Device media list |
| GET | `/:id/config-history` | user + perm | Config rollback history |
| GET | `/:id/activation` | public | Check activation status |
| GET | `/:id/cloud-config` | device | Device-facing config fetch |
| POST | `/` | admin/dealer | Create device. Dealers get expiry automatically from the per-mode `modeExpiryDays` default — client-sent `expiryPlan`/`graceDays` are ignored for dealers |
| POST | `/:id/heartbeat` | device | Heartbeat → returns configVersion, emergencyAlert, config if stale, and the device's per-mode `heartbeatSeconds` (GlobalConfig.modeHeartbeatSeconds) |
| POST | `/:id/health` | device | Health report |
| POST | `/:id/sync-status` | device | Config apply status (pending/ready/failed + media counts) |
| POST | `/:id/config` | user + perm | Save device config (processConfigForStorage → socket push) |
| POST | `/:id/emergency` | user + perm | Trigger emergency alert |
| POST | `/:id/emergency/clear` | user + perm | Clear emergency alert |
| POST | `/:id/retry-cloud-sync` | user + perm | Force cloud sync |
| POST | `/:id/command` | user + perm | Send command (restart/sync/clear-cache) |
| POST | `/:id/device-secret` | user + perm | Generate device secret |
| DELETE | `/:id/device-secret` | user + perm | Revoke device secret |
| POST | `/:id/fingerprint/reset` | user + perm | Reset hardware-fingerprint binding |
| GET | `/:id/license` | user | Device license info |
| POST | `/:id/license` | user | Claim a license key onto the device |
| POST | `/:id/license/renew` | user | Renew license (consumes a new unused key; reactivates only `expired` devices) |
| PUT | `/:id` | admin (full) / dealer (whitelist) | Update device. Dealers may ONLY send `assignedUserId` + `activated` — any other field → 403. `expiryPlan`/`graceDays`/`mode` are admin-only. Dealers cannot reactivate expired devices |
| PATCH | `/:id/mode` | admin (`mode`) / scoped user (`currentMode` on multi) | Playback-mode change is admin-only; `currentMode` LAN⇄Cloud toggle allowed for in-scope users on multi-mode devices |
| DELETE | `/:id` | admin | Delete device (dealers → 403; they deactivate instead — expired devices free quota automatically) |

### Media — `/api/media`
| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/upload` | user + `library` | Single-file upload (multer, allowlist, sha256) |
| POST | `/uploads/init` | user + `library` | Init chunked upload session |
| GET | `/uploads/:uploadId` | user + `library` | Chunked upload status |
| DELETE | `/uploads/:uploadId` | user + `library` | Cancel session |
| PUT | `/uploads/:uploadId/chunks/:index` | user + `library` | Upload chunk (per-chunk sha256) |
| POST | `/uploads/:uploadId/complete` | user + `library` | Complete (size + whole-file hash verify) |
| GET | `/stats` | admin | Media stats |
| GET | `/` | user + `library` | Paginated media list. Admin param: `uploadedBy` (view a specific user's library) |
| GET | `/folders` | user + `library` | Folder list (admin param: `uploadedBy`) |
| GET | `/media-list` | device | Device-facing media list |
| DELETE | `/:id` | user + `library` | Delete (blocked if in-use) |
| POST | `/:id/assign` | user + `library` | Assign media to devices (counts 1 assign op) |
| PUT | `/:id` | user + `library` | Update media metadata |
| GET | `/file/<path>` | fileAccessAuth | Stream media file (Range → 206). **S3 media:** 302 redirect to a short-lived signed URL (CloudFront or S3 presign) — clients must follow redirects; Range is honored on the signed URL |

### Groups — `/api/groups`
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/` | user + `groups` | Group list |
| GET | `/:id` | user + `groups` | Single group (canAccessGroup) |
| POST | `/` | user + `groups` | Create group |
| PUT | `/:id` | user + `groups` | Update group |
| DELETE | `/:id` | user + `groups` | Delete group |
| POST | `/:id/configure` | user + `groups` | Apply config to all group devices (counts 1 assign op) |
| GET | `/:id/config-history` | user + `groups` | Config history |
| POST | `/:id/emergency` | user + `groups` | Group emergency alert |
| POST | `/:id/emergency/clear` | user + `groups` | Clear group emergency |

### Schedules — `/api/schedules`
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/` | user | List schedule templates (target-scoped) |
| POST | `/` | user | Create template |
| PUT | `/:id` | user | Update template |
| DELETE | `/:id` | user | Delete template |

### Users — `/api/users`
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/me` | user | Own profile + `usage` quota object (see below) |
| PUT | `/me` | user + `settings` | Update profile |
| POST | `/me/change-password` | user + `settings` | Change password |
| GET | `/me/sub-users` | user | List sub-users |
| POST | `/me/sub-users` | user | Create sub-user |
| PUT | `/me/sub-users/:id` | user | Update sub-user |
| DELETE | `/me/sub-users/:id` | user | Delete sub-user |
| GET | `/` | admin | All users — each row includes effective `monthlyUploadLimit` (from GlobalConfig; `null` for admins), month-reset `currentMonthUpload`, and parent-account `storageUsed`/`currentMonthUpload` for sub-users |
| GET | `/dealers/usage` | admin | Dealer usage summary |
| GET | `/:id` | admin | User detail |
| GET | `/:id/stats` | admin | User stats |
| POST | `/:id/logo` | admin | Upload dealer logo (multipart) |
| DELETE | `/:id/logo` | admin | Remove dealer logo |
| POST | `/` | admin | Create user (any role; password policy enforced) |
| PUT | `/:id` | admin | Update user (password changes policy-checked; resets clear login lock) |
| POST | `/:id/suspend` | admin | Suspend user — blocks login, deactivates devices, revokes sockets, and denies media-file access |
| POST | `/:id/unsuspend` | admin | Unsuspend user |
| GET | `/:id/delete-preview` | admin | Preview what a delete will do — for dealers: live licenses → admin, customers with active devices → admin, rest deleted |
| DELETE | `/:id` | admin | Delete user. **Dealer delete = offboarding:** live purchased/grant licenses transfer to the admin account (active keys keep devices running), customers with ≥1 active device are re-parented to admin, everything else is purged. Comp licenses are revoked. Dealer-initiated customer deletes and non-dealer deletes keep the revoke-everything behavior |
| POST | `/:id/devices` | admin | Assign devices — rejected with `400` when the FINAL assigned count would exceed `maxDevicesPerUser` (devices not in the list are unassigned, so swaps within the limit are allowed) |

### Dealer — `/api/dealer` (role: dealer, scope = own customers)
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/dashboard` | dealer | Dealer dashboard (mode-wise usage, limits) |
| GET | `/customers` | dealer | Own customer accounts |
| POST | `/customers` | dealer | Create customer (enforces `userLimit`) |
| PUT | `/customers/:id` | dealer | Update own customer |
| DELETE | `/customers/:id` | dealer | Delete own customer |
| POST | `/customers/:id/devices` | dealer | Assign devices to own customer (scope + `deviceLimit` + per-mode quota enforced) |
| GET/POST/PUT/DELETE | `/customers/:customerId/sub-users[/:id]` | dealer | Manage a customer's sub-users (same logic as customer CMS, scope-checked) |
| GET | `/users`, `/users/:id` | dealer | Tree view: customers + their sub-users |
| PUT | `/profile` | dealer | Update own profile (incl. password change — policy enforced) |

Dealer device permissions (enforced server-side, see Devices table):
create + assign/unassign + activate/deactivate only. No edit, no delete,
no expiry/mode/grace changes, no expired-device reactivation.

### Dealer licensing — `/api/dealer` (same mount, `dealerOnly`)
| Method | Path | Description |
|---|---|---|
| GET | `/products` | Buyable products with pricing (tier discount applies per order quantity — see note below) |
| POST | `/orders` | Place order (manual payment → pending) |
| GET | `/orders` | Own orders |
| POST | `/orders/:id/cancel` | Cancel pending order |
| GET | `/licenses` | Own licenses (unused/active/expired) |
| GET | `/entitlements` | Effective mode limits (free + purchased) |

### Admin licensing — `/api/admin` (adminOnly)
| Method | Path | Description |
|---|---|---|
| GET/POST/PUT/DELETE | `/products[/:id]` | Product catalog CRUD (sku, mode, price, discounts, grace, validity) |
| GET/PUT | `/tier-thresholds` | Per-order quantity thresholds for Silver/Gold/Platinum bulk discounts + refund deduction % |
| GET | `/orders` | All orders (QR-activation orders include `activation` metadata + live `activationDevice` status + buyer phone) |
| POST | `/orders/:id/confirm` | Confirm payment → auto-generate licenses; QR-activation orders also upsert + activate the target device (`activation` in response). `transactionRef` is unique across pending/paid orders (DB-enforced) — a reused reference is rejected |
| GET | `/orders/:id/refund-preview` | Per-license refund preview (status, pricePaid, refundAmount after deduction %, 7-day window state) |
| POST | `/orders/:id/refund` | Partial refund — body `{ licenseIds[], reason? }`; revokes only selected UNUSED purchased licenses (active/comp/grant rejected), amount computed server-side, order → `refunded` when no refundable licenses remain |
| DELETE | `/orders/:id` | Delete order record. `paid` orders are NEVER deletable (financial record — refund first); `refunded` orders CAN be deleted after admin confirmation; blocked while any live license (unused/active/suspended) still references the order |
| GET | `/dealers/:id/entitlements` | Dealer effective limits |
| POST | `/dealers/:id/grant` | Grant free mode limit |
| PATCH | `/dealers/:id/mode-limits` | Set dealer free mode limits |
| GET/DELETE | `/licenses` | List / bulk-delete licenses |

### Public self-serve activation — `/api/public/activate` (no auth)

QR code on the TV activation lock screen (`GET /api/public/activate/qr.png?d=<deviceId>`)
encodes `{FRONTEND_URL}/activate?d=<deviceId>` — the public CMS page where a
customer fills the activation form. Nothing activates until an admin confirms
the resulting order.

| Method | Path | Description |
|---|---|---|
| GET | `/products` | Sellable usb/lan products with MRP + `isLifetime` flag (cloud/adminOnly excluded) |
| GET | `/device/:id` | Device registration status (`exists`, `activated`, `mode`, `name`) |
| GET | `/qr.png?d=<deviceId>` | QR PNG encoding the `/activate` URL (shown on the TV lock screen) |
| POST | `/` | Create pending activation order. Body: `deviceId`, `deviceName`, `businessName`, `mobile` (10-digit), `location`, `mode` (`usb`\|`lan`), `productSku`, `paymentRef` (optional customer-declared UPI txn id → stored as `Order.activation.paymentRef`, informational only). Finds/creates a `user` account by mobile, stores `Order.activation` metadata. 409 if device already activated or a pending order exists for it. Rate-limited 10 req/15min per IP; pending orders auto-cancel after 72h so they can't block a device forever |

### Audit — `/api/audit-logs`
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/` | admin | Audit log list (60-day TTL) |
| DELETE | `/` | admin | Purge audit logs — body: `{ids:[...]}` (max 500), `{action,targetType,from,to}` filters, or `{all:true}`. Every purge self-logs an `audit_purge` entry |

### Global config — `/api/config`
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/public` | public | Basic limits + `deviceHeartbeatSeconds` + payment details (`paymentUpiId`, `paymentPayeeName`, `paymentBankDetails`, `paymentInstructions`) — no auth |
| GET | `/` | admin | Full config (incl. security/session + branding + announcement + payment fields) |
| PUT | `/` | admin | Update config (APK version, quota limits, security/session, maintenance, announcement, grace/heartbeat timing incl. per-mode `modeHeartbeatSeconds`, payment details, `logoText` ≤13 chars). Numeric fields validated: finite non-negative (`400` otherwise); payment fields are length-capped strings |
| POST/DELETE | `/logo` | admin | Upload/remove global branding logo (multipart) |
| GET | `/branding` | user | Resolved branding for caller's role (dealer logo → global fallback) |
| GET | `/branding/public` | public | Public branding payload |
| GET | `/cleanup/preview` | admin | Storage cleanup scan (temp + orphan files >24h) |
| POST | `/cleanup` | admin | Run storage cleanup |

Public branding assets: `GET /api/branding/:key` (no auth — for `<img>` tags).

## Quotas & usage

Per-account limits (defaults, admin-tunable via `PUT /api/config`):

| Limit | Default | Scope |
|---|---|---|
| `storageLimitGB` | 1 GB | library storage per user |
| `singleUploadLimitMB` | 500 MB | max single file |
| `monthlyUploadLimitGB` | 10 GB | upload bytes/month |
| `monthlyUploadOpsLimit` | 10 | uploads/month (1 file = 1 op) |
| `monthlyAssignOpsLimit` | 15 | assign/configure calls/month — counts media assign, group configure, AND single-device config save (1 call = 1 op) |
| `maxDevicesPerUser` | 4 | TVs per account |
| `archivedMediaRetentionDays` | 30 | archived media purge window |

`GET /api/users/me` returns a `usage` object. For sub-users the usage
counters reflect the PARENT (quota-owning) account — sub-user uploads and
assignments accrue to the parent — and the response includes
`quotaAccountId` (the account the counters belong to):

```json
{
  "quotaAccountId": "<userId>",
  "usage": {
    "storage":        { "usedBytes": 0, "limitBytes": 1073741824, "limitGB": 1 },
    "monthlyUpload":  { "usedBytes": 0, "limitBytes": 10737418240, "limitGB": 10 },
    "uploadOps":      { "used": 0, "limit": 10 },
    "assignOps":      { "used": 0, "limit": 15 },
    "devices":        { "used": 0, "limit": 4 },
    "fileSizeLimitMB": 500,
    "resetsAt": "month-start"
  }
}
```

Quota breach responses: `400` for storage/file-size limits, `429` for
monthly ops limits — body `{ error: "<human-readable message>" }` which the
CMS surfaces as an alert dialog. Admin uploads/assignments are unmetered.
Monthly counters (`uploadUsageMonth` = `YYYY-MM`) reset lazily on first
request of the new month. Archived media (`deletedFromLibrary`) is purged
after `archivedMediaRetentionDays` by a daily job — only when no device
config or schedule template still references it.

### Misc
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/health` | public | Health check |

## Conventions

- Errors: `{ error: string }` with 4xx/5xx status.
- Pagination: `?page=&limit=` → `{ data, total, page, ... }`.
- Config payloads: sections-based (`contentType`: multimedia/web/youtube),
  processed server-side into stored shape (absolute URLs + mediaItems).
- Rate limit: global `/api` limiter (env-configurable; off in development).
