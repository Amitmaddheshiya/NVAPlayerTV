import http from 'http';
import connectDB from './config/database';
import env from './config/env';
import app from './app';
import { initializeSocket, pushDeviceHeartbeat, revokeDeviceSockets } from './socket/socket';
import { getRedisClient } from './config/redis';
import Device from './models/Device';
import User from './models/User';
import Order from './models/Order';
import License from './models/License';
import Media from './models/Media';
import AuditLog from './models/AuditLog';
import { syncDeviceSchedule } from './services/schedule.service';
import { sweepExpiredLicenses, purgeExpiredLicenses } from './services/license.service';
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
// APK heartbeat interval is 180s, so the threshold must tolerate at least one
// missed heartbeat (360s) plus jitter — 8 minutes avoids online/offline flapping.
const OFFLINE_THRESHOLD_MINUTES = 8;
const CHECK_INTERVAL_SECONDS = 60;

setInterval(async () => {
  try {
    const threshold = new Date();
    threshold.setMinutes(threshold.getMinutes() - OFFLINE_THRESHOLD_MINUTES);

    // Find all devices that are marked online but haven't sent heartbeat recently
    const staleDevices = await Device.find({
        status: 'online',
        lastSeen: { $lt: threshold }
      }).select('deviceId name assignedUserId status lastSeen appVersion storage');

    if (staleDevices.length > 0) {
      await Device.updateMany({ _id: { $in: staleDevices.map((device) => device._id) } }, { status: 'offline' });
      // NOTE: do NOT cacheDelPattern('devices:*') here — every offline event
      // flushed the entire device-list cache for all users. Status staleness
      // is already bounded by the 60s list-cache TTL (same rule as heartbeat).
      console.log(`[Offline Detection] Marked ${staleDevices.length} devices as offline (no heartbeat for ${OFFLINE_THRESHOLD_MINUTES}+ minutes)`);
      for (const device of staleDevices) {
        pushDeviceHeartbeat({ ...device.toObject(), status: 'offline' });
      }
    }
  } catch (error) {
    console.error('[Offline Detection] Error checking device status:', error);
  }
}, CHECK_INTERVAL_SECONDS * 1000);

console.log(`[Offline Detection] Background job running - checking every ${CHECK_INTERVAL_SECONDS}s, marking offline after ${OFFLINE_THRESHOLD_MINUTES}m without heartbeat`);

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

// Hourly sweep: licenses past graceEndsAt → 'expired' + bound device off.
// Without this, expired licenses keep counting toward dealer tier/quota.
const LICENSE_SWEEP_INTERVAL_MS = 60 * 60 * 1000;
const runLicenseSweep = async () => {
  await sweepExpiredLicenses().catch((error) => console.error('[LicenseSweep] Job failed:', error));
  // Purge runs after expiry marking so freshly-expired licenses get their
  // full 7-day retention before deletion.
  await purgeExpiredLicenses().catch((error) => console.error('[LicensePurge] Job failed:', error));
};
setInterval(() => {
  runLicenseSweep();
}, LICENSE_SWEEP_INTERVAL_MS);
setTimeout(() => {
  runLicenseSweep();
}, 2 * 60 * 1000);
console.log('[LicenseSweep] Background job scheduled (hourly + once after boot, incl. expired-license purge)');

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
