import http from 'http';
import connectDB from './config/database';
import env from './config/env';
import app from './app';
import { initializeSocket, pushDeviceHeartbeat, revokeDeviceSockets } from './socket/socket';
import { getRedisClient } from './config/redis';
import Device from './models/Device';
import GlobalConfig from './models/GlobalConfig';
import User from './models/User';
import Order from './models/Order';
import License from './models/License';
import Media from './models/Media';
import AuditLog from './models/AuditLog';
import { syncDeviceSchedule } from './services/schedule.service';
import { sweepExpiredLicenses, purgeExpiredLicenses, purgeRevokedLicenses } from './services/license.service';
import { ensureTestAdmin } from './config/testAdmin';
import { purgeArchivedMedia } from './controllers/media.controller';
import { reconcileStorageUsage } from './services/storageReconcile.service';
import { invalidateDeviceActive } from './utils/fileAccessCache';

const httpServer = http.createServer(app);

// Initialize Redis (optional - will fallback to DB if not available)
getRedisClient().catch((err) => {
  console.warn('Redis not available, running without caching:', err.message);
});

// Initialize Socket.io
initializeSocket(httpServer);

const PORT = env.PORT;
// Do not accept logins or device traffic until the database and test bootstrap
// are ready.
void (async () => {
  await connectDB();
  await ensureTestAdmin();

  // One-time migration: devices created before the mode field existed get the
  // new default 'usb'. Devices that already carry an explicit mode (including
  // intentional 'cloud' assignments) are left untouched.
  try {
    const migrated = await Device.updateMany(
      { mode: { $exists: false } },
      { $set: { mode: 'usb' } }
    );
    if (migrated.modifiedCount) {
      console.log(`[Mode Migration] Set mode='usb' on ${migrated.modifiedCount} legacy device(s)`);
    }
  } catch (error) {
    console.error('[Mode Migration] Failed:', error);
  }

  // One-time migration: drop redundant indexes removed from the schemas —
  // autoIndex never drops them, and each costs write amplification on every
  // heartbeat. Compound indexes covering the same prefixes remain.
  try {
    const redundant: Array<[any, string]> = [
      [Device, 'status_1'],
      [Device, 'assignedUserId_1'],
      [Device, 'assignedUserId_1_status_1'],
      [User, 'role_1'],
      [Order, 'buyerId_1'],
      [Order, 'status_1'],
      [License, 'ownerId_1'],
      [Media, 'uploadedBy_1'],
    ];
    for (const [model, name] of redundant) {
      try {
        await model.collection.dropIndex(name);
        console.log(`[Index Cleanup] Dropped redundant index ${model.modelName}.${name}`);
      } catch (err: any) {
        if (err?.codeName !== 'IndexNotFound' && err?.code !== 27) throw err;
      }
    }
  } catch (error) {
    console.error('[Index Cleanup] Failed:', error);
  }

  // One-time migration: audit log retention changed 90d → 60d. TTL index
  // specs can't be altered in place — drop the old index and let
  // createIndexes rebuild it with the new expireAfterSeconds. Only runs
  // when the stored spec actually differs, so it is a no-op after the
  // first successful rebuild.
  try {
    const AUDIT_TTL_SECONDS = 60 * 24 * 60 * 60;
    const indexes = await AuditLog.collection.indexes();
    const ttlIndex = indexes.find((i: any) => i.key && i.key.timestamp === 1 && i.expireAfterSeconds !== undefined);
    if (ttlIndex && ttlIndex.expireAfterSeconds !== AUDIT_TTL_SECONDS) {
      await AuditLog.collection.dropIndex('timestamp_1');
      await AuditLog.createIndexes();
      console.log(`[Index Cleanup] Rebuilt auditlogs TTL index (${AUDIT_TTL_SECONDS / 86400}-day retention)`);
    }
  } catch (error) {
    console.error('[Index Cleanup] auditlogs TTL rebuild failed:', error);
  }

  // One-time migration: drop the legacy top-level config.mediaUrls duplicate
  // (it copied sections[0].mediaUrls for fullscreen layouts). Only docs WITH
  // sections are touched — section-less legacy configs keep mediaUrls because
  // the APK uses it as the fallback media source when sections is absent.
  try {
    const mediaUrlsCleaned = await Device.updateMany(
      { 'config.sections.0': { $exists: true }, 'config.mediaUrls': { $exists: true } },
      { $unset: { 'config.mediaUrls': '' } }
    );
    if (mediaUrlsCleaned.modifiedCount) {
      console.log(`[MediaUrls Cleanup] Removed legacy config.mediaUrls from ${mediaUrlsCleaned.modifiedCount} device(s)`);
    }
  } catch (error) {
    console.error('[MediaUrls Cleanup] Failed:', error);
  }

  // One-time migration: drop the dead cacheInfo.cachedMedia/totalCacheSize
  // fields — they duplicated config.sections media URLs and were never read.
  try {
    const cleaned = await Device.updateMany(
      { $or: [{ 'cacheInfo.cachedMedia': { $exists: true } }, { 'cacheInfo.totalCacheSize': { $exists: true } }] },
      { $unset: { 'cacheInfo.cachedMedia': '', 'cacheInfo.totalCacheSize': '' } }
    );
    if (cleaned.modifiedCount) {
      console.log(`[CacheInfo Cleanup] Removed dead cachedMedia/totalCacheSize from ${cleaned.modifiedCount} device(s)`);
    }
  } catch (error) {
    console.error('[CacheInfo Cleanup] Failed:', error);
  }

  // One-time migration: modeExpiryDays shipped API-only with all-zero
  // defaults, so an existing GlobalConfig doc keeps stored 0s even after the
  // schema defaults changed to lan/cloud=365. All-zero means "never
  // configured" (no UI existed before), so seed the new defaults once.
  try {
    const gc: any = await (GlobalConfig as any).getConfig();
    const med = gc?.modeExpiryDays;
    if (med && Number(med.lan) === 0 && Number(med.cloud) === 0 && Number(med.usb) === 0 && Number(med.adminOnly) === 0) {
      gc.modeExpiryDays = { lan: 365, cloud: 365, usb: 0, adminOnly: 0 };
      await gc.save();
      console.log('[Config Migration] Seeded modeExpiryDays defaults (lan=365, cloud=365)');
    }
  } catch (error) {
    console.error('[Config Migration] modeExpiryDays seed failed:', error);
  }

  // Reconcile devices that already carry a schedule payload. This also clears
  // stale payloads when their templates were deleted while the server was
  // offline, without holding startup open for every device in the database.
  try {
    const devices = await Device.find({ 'config.schedule': { $exists: true } });
    const results = await Promise.allSettled(devices.map((device) => syncDeviceSchedule(device, { push: false })));
    const failures = results.filter((result) => result.status === 'rejected').length;
    if (devices.length) console.log(`[Schedule Repair] Reconciled schedule payloads for ${devices.length} device(s)`);
    if (failures) console.error(`[Schedule Repair] Failed to reconcile ${failures} device(s)`);
  } catch (error) {
    console.error('[Schedule Repair] Failed:', error);
  }

  httpServer.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
    console.log(`Environment: ${env.NODE_ENV}`);
    console.log(`Frontend URL: ${env.FRONTEND_URL}`);
  });
})();

// Background job to mark devices offline when heartbeats stop
// Runs every 60 seconds to check for devices that haven't sent heartbeat recently.
// The APK heartbeat interval is server-owned and MODE-AWARE
// (GlobalConfig.modeHeartbeatSeconds, echoed on every heartbeat response).
// The offline threshold tolerates TWO missed heartbeats plus 2 minutes of
// jitter — e.g. cloud 900s → 32min, lan 12h → ~24h, usb 24h → ~48h — so a
// single delayed heartbeat never flaps a device offline.
const CHECK_INTERVAL_SECONDS = 60;
const DEVICE_MODES = ['usb', 'lan', 'cloud', 'adminOnly'] as const;

setInterval(async () => {
  try {
    const hbConfig: any = await (GlobalConfig as any).getConfig();
    const modeHb: any = hbConfig?.modeHeartbeatSeconds || {};
    const fallbackSeconds = Number(hbConfig?.deviceHeartbeatSeconds) || 900;
    const intervalFor = (mode: string) => Number(modeHb?.[mode]) || fallbackSeconds;
    // Per-mode stale clauses: a device is stale only when its OWN mode's
    // interval has been missed twice (+2min jitter). Devices with a missing
    // or unknown mode fall back to the cloud cadence.
    const staleBefore = (seconds: number) => new Date(Date.now() - (seconds * 2 + 120) * 1000);
    const orClauses: any[] = DEVICE_MODES.map((mode) => ({
      mode,
      lastSeen: { $lt: staleBefore(intervalFor(mode)) },
    }));
    orClauses.push({
      mode: { $nin: [...DEVICE_MODES] },
      lastSeen: { $lt: staleBefore(fallbackSeconds) },
    });

    // Find all devices that are marked online but haven't sent heartbeat recently
    const staleDevices = await Device.find({
        status: 'online',
        $or: orClauses,
      }).select('deviceId name assignedUserId status lastSeen appVersion storage mode');

    if (staleDevices.length > 0) {
      await Device.updateMany({ _id: { $in: staleDevices.map((device) => device._id) } }, { status: 'offline' });
      // NOTE: do NOT cacheDelPattern('devices:*') here — every offline event
      // flushed the entire device-list cache for all users. Status staleness
      // is already bounded by the 60s list-cache TTL (same rule as heartbeat).
      const byMode = staleDevices.reduce((acc: Record<string, number>, d: any) => {
        const m = String(d.mode || 'unknown');
        acc[m] = (acc[m] || 0) + 1;
        return acc;
      }, {});
      console.log(`[Offline Detection] Marked ${staleDevices.length} devices as offline (per-mode thresholds; ${JSON.stringify(byMode)})`);
      for (const device of staleDevices) {
        pushDeviceHeartbeat({ ...device.toObject(), status: 'offline' });
      }
    }
  } catch (error) {
    console.error('[Offline Detection] Error checking device status:', error);
  }
}, CHECK_INTERVAL_SECONDS * 1000);

console.log(`[Offline Detection] Background job running - checking every ${CHECK_INTERVAL_SECONDS}s; offline threshold derives per-mode from GlobalConfig.modeHeartbeatSeconds (2 missed beats + 2m jitter)`);

// Hourly sweep: auto-deactivate devices whose grace period has ended.
// expiresAt is the user-facing expiry; graceEndsAt (= expiresAt + graceDays)
// is the hard enforcement point. Devices with expiresAt=null never expire.
const EXPIRY_SWEEP_INTERVAL_MS = 60 * 60 * 1000;
const sweepExpiredDevices = async () => {
  try {
    const now = new Date();
    const expired = await Device.find({
      activated: true,
      graceEndsAt: { $ne: null, $lt: now },
    }).select('deviceId name assignedUserId createdBy expiresAt graceEndsAt');
    if (!expired.length) return;

    const ids = expired.map((d) => d._id);
    await Device.updateMany(
      { _id: { $in: ids } },
      { $set: { activated: false, status: 'offline', deactivatedReason: 'expired' } }
    );
    // No devices:* cache wipe — list cache TTL (60s) bounds staleness; a
    // full-pattern delete on every sweep flushed every user's cached list.

    for (const device of expired) {
      revokeDeviceSockets(device.deviceId);
      await invalidateDeviceActive(device.deviceId);
      const auditUser = device.assignedUserId || device.createdBy;
      if (auditUser) {
        AuditLog.create({
          userId: auditUser,
          action: 'device_expired',
          targetType: 'device',
          targetId: device.deviceId,
          details: {
            deviceName: device.name,
            expiresAt: device.expiresAt,
            graceEndsAt: device.graceEndsAt,
            reason: 'grace period ended',
          },
          ipAddress: 'system',
          userAgent: 'expiry-sweep',
        }).catch((err) => console.error('[ExpirySweep] Audit log failed:', err));
      }
    }
    console.log(`[ExpirySweep] Auto-deactivated ${expired.length} device(s) past grace period`);
  } catch (error) {
    console.error('[ExpirySweep] Error:', error);
  }
};
setInterval(() => {
  sweepExpiredDevices().catch((error) => console.error('[ExpirySweep] Job failed:', error));
}, EXPIRY_SWEEP_INTERVAL_MS);
// Run once after boot (delayed so migrations/repairs finish first) so a
// restart does not leave expired devices active for a full hour.
setTimeout(() => {
  sweepExpiredDevices().catch((error) => console.error('[ExpirySweep] Boot run failed:', error));
}, 90 * 1000);
console.log('[ExpirySweep] Background job scheduled (hourly + once after boot)');

// License sweep: licenses past graceEndsAt → 'expired' + bound device off.
// 15-minute cadence — expired licenses must stop counting toward dealer
// tier/quota quickly, and devices shouldn't keep playing long past expiry.
const LICENSE_SWEEP_INTERVAL_MS = 15 * 60 * 1000;
const runLicenseSweep = async () => {
  await sweepExpiredLicenses().catch((error) => console.error('[LicenseSweep] Job failed:', error));
  // Purge runs after expiry marking so freshly-expired licenses get their
  // full 7-day retention before deletion.
  await purgeExpiredLicenses().catch((error) => console.error('[LicensePurge] Job failed:', error));
  // Revoked licenses (refunds/revocations) get a 90-day review window, then
  // hard-delete — they are dead keys, not financial records (the Order keeps
  // the money trail).
  await purgeRevokedLicenses().catch((error) => console.error('[LicensePurge] Revoked purge failed:', error));
};
setInterval(() => {
  runLicenseSweep();
}, LICENSE_SWEEP_INTERVAL_MS);
setTimeout(() => {
  runLicenseSweep();
}, 2 * 60 * 1000);
console.log('[LicenseSweep] Background job scheduled (every 15min + once after boot, incl. expired+revoked license purge)');

// Order retention (hourly):
//  - pending orders older than 7 days → 'cancelled' (buyer never completed
//    payment; matches the 72h activation-order TTL spirit but longer so a
//    dealer paying by bank transfer on day 3-7 is not cut off).
//  - cancelled orders older than 90 days → hard-deleted, but ONLY when no
//    live license still references them (defensive — pending orders never
//    have licenses since keys are minted on confirm, but the check keeps the
//    invariant explicit). Paid/refunded orders are NEVER touched here —
//    they are financial records.
const ORDER_PENDING_TTL_DAYS = 7;
const ORDER_CANCELLED_RETENTION_DAYS = 90;
const runOrderRetention = async () => {
  try {
    const now = Date.now();
    const pendingCutoff = new Date(now - ORDER_PENDING_TTL_DAYS * 24 * 60 * 60 * 1000);
    const cancelledCutoff = new Date(now - ORDER_CANCELLED_RETENTION_DAYS * 24 * 60 * 60 * 1000);

    const pendingResult = await Order.updateMany(
      { status: 'pending', createdAt: { $lt: pendingCutoff } },
      { $set: { status: 'cancelled' } }
    );
    if (pendingResult.modifiedCount) {
      console.log(`[OrderRetention] Auto-cancelled ${pendingResult.modifiedCount} stale pending order(s)`);
    }

    const staleCancelled = await Order.find({ status: 'cancelled', updatedAt: { $lt: cancelledCutoff } })
      .select('_id orderNo').lean();
    if (staleCancelled.length) {
      const ids = staleCancelled.map((o: any) => o._id);
      const withLiveLicenses = await License.distinct('orderId', {
        orderId: { $in: ids },
        status: { $in: ['unused', 'active', 'suspended'] },
      });
      const blocked = new Set(withLiveLicenses.map(String));
      const deletable = ids.filter((id: any) => !blocked.has(String(id)));
      if (deletable.length) {
        const del = await Order.deleteMany({ _id: { $in: deletable }, status: 'cancelled' });
        console.log(`[OrderRetention] Deleted ${del.deletedCount} cancelled order(s) older than ${ORDER_CANCELLED_RETENTION_DAYS} days`);
      }
      if (blocked.size) {
        console.log(`[OrderRetention] Kept ${blocked.size} cancelled order(s) — live licenses still reference them`);
      }
    }
  } catch (error) {
    console.error('[OrderRetention] Job failed:', error);
  }
};
setInterval(() => {
  runOrderRetention().catch((error) => console.error('[OrderRetention] Job failed:', error));
}, EXPIRY_SWEEP_INTERVAL_MS);
setTimeout(() => {
  runOrderRetention().catch((error) => console.error('[OrderRetention] Boot run failed:', error));
}, 3 * 60 * 1000);
console.log('[OrderRetention] Background job scheduled (hourly + once after boot)');

// Daily purge of archived media past the retention window. Only removes files
// no device config or schedule template still references (in-use files are
// skipped so active playlists never break).
const PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;
setInterval(() => {
  purgeArchivedMedia().catch((error) => console.error('[MediaPurge] Job failed:', error));
}, PURGE_INTERVAL_MS);
// Run once shortly after boot so retention is enforced even if the process
// restarts daily (e.g. deploys).
setTimeout(() => {
  purgeArchivedMedia().catch((error) => console.error('[MediaPurge] Boot run failed:', error));
}, 60 * 1000);
console.log('[MediaPurge] Background job scheduled (daily + once after boot)');

// Monthly storage reconciliation: compare user.storageUsed against the actual
// sum of Media.size per owner and repair small drift. Runs daily but only
// acts when the calendar month rolls over (tracked via a module-level marker).
const RECONCILE_INTERVAL_MS = 24 * 60 * 60 * 1000;
let lastReconcileMonth = '';
const runReconcileIfNewMonth = async () => {
  const month = new Date().toISOString().slice(0, 7);
  if (month === lastReconcileMonth) return;
  lastReconcileMonth = month;
  try {
    await reconcileStorageUsage();
  } catch (error) {
    console.error('[StorageReconcile] Job failed:', error);
  }
};
setInterval(() => {
  runReconcileIfNewMonth().catch((error) => console.error('[StorageReconcile] Job failed:', error));
}, RECONCILE_INTERVAL_MS);
// Also run once after boot so a fresh deploy reconciles immediately.
setTimeout(() => {
  runReconcileIfNewMonth().catch((error) => console.error('[StorageReconcile] Boot run failed:', error));
}, 2 * 60 * 1000);
console.log('[StorageReconcile] Background job scheduled (monthly + once after boot)');
