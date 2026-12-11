# Database — MongoDB

Mongoose models in `cloud-backend/src/models/`. Atlas replica set recommended
for production; `autoIndex` creates indexes on boot.

## Collections

### `users`
CMS accounts. Roles: `admin`, `dealer` (sub-admin — provisions devices and
customer accounts, buys licenses), `user` (owner), `sub-user` (`parentId` →
owner, `resourceAccess` scoping devices/groups/media/schedules). Dealer
customers are normal `user` accounts with `parentId` → dealer.
Key fields: `email`, `password` (bcrypt), `role`, `parentId`,
`resourceAccess`, `permissions`, `modeLimits` (free per-mode device limits),
`deviceLimit`/`userLimit` (dealer caps), `logoUrl`/`logoText` (dealer
branding; `logoText` capped at 13 chars server-side), `suspended`.
Login-security fields: `failedLoginAttempts` (counter), `lockedUntil`
(timestamp — account frozen until then; cleared on successful login or any
admin/dealer/parent password reset).

Quota/usage fields (enforced by `src/utils/quota.ts`, limits live in
`globalconfigs`). NOTE: the legacy `monthlyUploadLimit` field was removed —
the effective limit always comes from `globalconfigs.monthlyUploadLimitGB`:
- `storageUsed` — bytes currently stored in the user's library
- `currentMonthUpload` — bytes uploaded in the current usage month
- `uploadUsageMonth` — `YYYY-MM` marker; counters reset lazily when it rolls
- `monthlyUploadOps` — upload operations this month (1 file = 1 op)
- `monthlyAssignOps` — assignment operations this month (1 assign/configure
  API call = 1 op, regardless of device count)

### `devices`
TV devices. Key fields:
- `deviceId` — unique device identifier (used in URLs/rooms)
- `assignedUserId` — owning CMS user
- `config` — full player config (sections, layout, ticker, widgets, schedule
  profiles embedded — bounded at 20/device)
- `configHistory` — last 2 configs (rollback)
- `cacheInfo` — `configVersion`, `lastSyncTime`, `cachedMedia`,
  `totalCacheSize`
- `expiryPlan` — '7d'|'30d'|'3m'|'6m'|'1y'|'never' (default 'never')
- `expiresAt` / `graceEndsAt` — expiry date and hard enforcement date
  (expiresAt + graceDays); both null for 'never'
- `graceDays` — grace period after expiry before auto-deactivation
  (default 3, max 30)
- `deactivatedReason` — 'expired' (auto) | 'manual' | null
- `health` — heartbeat state, `cloudSync` status (pending/ready/failed,
  media counts, storage bytes)
- `status`, `lastSeen`, `appVersion`, `storage`, `location`,
  `emergencyAlert`, `activation` fields
- `contactName` / `mobileNo` — optional customer contact info shown in CMS
  (admin + dealer device forms; not used by the TV)

Indexes: `{updatedAt:-1}`, `{assignedUserId:1,updatedAt:-1}`,
`Group.devices` multikey (see groups).

### `media`
Uploaded media metadata. Key fields: `filename`, `originalName`, `path`
(storage-relative), `url` (absolute, `SERVER_URL` at upload), `mimeType`,
`size`, `hash` (SHA-256), `folder`, `assignedDevices[]`, `uploadedBy`.

### `groups`
Device groups with shared config. Key fields: `name`, `devices[]` (deviceIds),
`config`, `configHistory`, `ownerId`/`assignedUserId`.
Index: multikey on `devices` (batch schedule sync depends on it).

### `scheduletemplates`
Reusable schedule templates. Key fields: `name`, `targetType`
(device/group), `targetId`, `schedules[]` (mode, days/dates, times,
priority, config snapshot), `ownerId`.

### `auditlogs`
Admin/security audit trail. TTL index on `timestamp` — **60 days**
auto-delete. `action` values: `upload_media`, `delete_media`,
`configure_device`, `assign_device`, `unassign_device`, `delete_device`,
`create_user`, `update_user` (role changes log `previousRole`/`newRole`),
`delete_user`, `create_group`, `update_group`, `delete_group`,
`device_expired` (auto-expiry sweep; `ipAddress='system'`),
`audit_purge` (admin manual deletion; `targetType='audit'`). Admin can also
manually purge via `DELETE /api/audit-logs` (ids / filters / all).

### `products`
License catalog (admin-managed). Key fields: `sku` (unique), `name`, `mode`
(usb/lan/cloud/adminOnly), `billingType` (one_time/annual/yearly), `mrp`,
`dealerDiscounts` {silver,gold,platinum} %, `graceDays`, `validityDays`
(0=lifetime), `sortOrder`, `isActive`.

### `licenses`
Purchased/issued license keys. Key fields: `licenseKey` (unique),
`productSku`, `ownerId` (dealer/user), `orderId`, `source`
(purchase/grant/comp), `status` (unused/active/expired/revoked),
`boundDeviceId`, `expiresAt`, `graceEndsAt`, `claimedAt`, `revokedAt`.
Indexes: `{licenseKey:1}` unique, `{ownerId:1,status:1}`,
`{productSku:1,status:1}`, `{status:1,expiresAt:1}`.
Retention: `expired` licenses hard-delete 7 days after `graceEndsAt`
(renewal-chain licenses are kept); `revoked` licenses hard-delete 90 days
after revocation (`updatedAt`). `suspended`/`unused`/`active` never auto-purge.

### `orders`
License purchase orders (manual payment). Key fields: `orderNo` (unique),
`buyerId`, `items[]` {productSku,qty,unitPrice,discountPct,lineTotal},
`totalAmount`, `status` (pending/paid/refunded/cancelled), `paymentRef`,
`paidAt`, `refundedAt`, `refundReason`, `confirmedBy`.
`activation` (optional subdoc — self-serve QR flow via
`POST /api/public/activate`): `{deviceId, deviceName, businessName, mobile,
location, mode}`. When present, `confirmOrder` upserts the Device and claims
the generated license onto it automatically.
Indexes: `{orderNo:1}` unique, `{buyerId:1,createdAt:-1}`,
`{status:1,createdAt:-1}`.
Retention: `pending` orders auto-cancel after 7 days; `cancelled` orders
hard-delete after 90 days when no live license references them. `paid` and
`refunded` orders are financial records — never auto-deleted (refunded can
be removed manually by admin).

### `globalconfigs`
Singleton app config: upload limits, APK version/url, feature flags.
Quota fields (all admin-tunable via `PUT /api/config`):
- `storageLimitGB` — per-user library cap (default 1)
- `singleUploadLimitMB` — max single file size (default 500)
- `monthlyUploadLimitGB` — per-user monthly upload bytes (default 10)
- `monthlyUploadOpsLimit` — uploads per month per user (default 10)
- `monthlyAssignOpsLimit` — assign/configure ops per month (default 15)
- `maxDevicesPerUser` — TVs per account (default 4)
- `archivedMediaRetentionDays` — days before archived media is purged
  (default 30; in-use files are never purged)
- `modeExpiryDays` — per-mode auto-expiry days on device create/mode change
  (lan/cloud/usb/adminOnly; 0 = no auto-expiry)
- `modeHeartbeatSeconds` — per-mode heartbeat cadence in seconds
  (usb 86400 / lan 43200 / cloud 900 / adminOnly 900 defaults; 60s–72h).
  Echoed per-device on heartbeat responses; the offline sweep derives each
  device's stale threshold from the same map. `deviceHeartbeatSeconds`
  remains as the fallback for unknown modes.
- `tierThresholds` — per-order quantity thresholds for bulk-buy discounts
  `{silver, gold, platinum}` (defaults 10/25/50; admin-editable via
  `PUT /api/admin/tier-thresholds`). Tier applies to ONE order's total
  quantity only — a dealer's lifetime license count never affects price.
- Branding: `logoUrl`, `logoText` (global CMS logo + sidebar text;
  `logoText` max 13 chars — enforced in `updateConfig` + dealer
  create/update)
- Maintenance: `maintenanceMode`, `maintenanceMessage`
- Announcement: `announcementText`, `announcementType` (info/warning/critical)
- Security/session: `loginMaxAttempts` (default 5), `loginLockoutMinutes`
  (default 15), `sessionTimeoutHours` (JWT lifetime, default 168),
  `sessionIdleMinutes` (CMS idle logout, default 30; 0 = disabled)

## Indexes (auto-created on backend restart)

| Collection | Index | Purpose |
|---|---|---|
| `groups` | `{devices: 1}` multikey | batch schedule sync, group device lookup |
| `devices` | `{updatedAt: -1}` | device list sorting |
| `devices` | `{assignedUserId: 1, updatedAt: -1}` | non-admin device lists |
| `devices` | `{expiresAt: 1}` | expiry list sort/filter |
| `devices` | `{graceEndsAt: 1, activated: 1}` | hourly expiry sweep job |
| `auditlogs` | `{timestamp: 1}` TTL 60d | retention |

Verify after deploy:

```js
db.groups.getIndexes(); db.devices.getIndexes(); db.auditlogs.getIndexes();
```

## Relationships

- `devices.assignedUserId` → `users._id`
- `users.parentId` → `users._id` (sub-users)
- `groups.devices[]` → `devices.deviceId`
- `media.assignedDevices[]` → `devices.deviceId` (derived from configs;
  kept complete by `backfill-assigned-devices.js` + sync hooks)
- `scheduletemplates.targetId` → device/group

## Data scripts (`cloud-backend/scripts/`)

- `backfill-assigned-devices.js` — add-only reconcile of
  `Media.assignedDevices` from `Device.config` (incl. schedule profiles).
- `fix-media-url-hosts.js` — rewrite stale media URL origins to current
  `SERVER_URL` (`--dry-run` supported).
- `analyze-config-size.js` — measure `Device.config` storage amplification.
- `check-config-sizes.js` — config size distribution.
- `load-test.js` — seed/load harness (`--seed/--devices/--cleanup`).

See `docs/DATABASE_MIGRATION_GUIDE.md` for migration/rollback details.
