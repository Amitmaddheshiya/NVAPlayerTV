/**
 * Backfill User.assignedDevices from Device.assignedUserId.
 *
 * activateOrderDevice (self-serve QR activation) set Device.assignedUserId
 * but never pushed the deviceId into the denormalized User.assignedDevices
 * array — so the Admin Users page showed 0 devices for those customers.
 * This script rebuilds the array for EVERY user so it exactly mirrors
 * Device.assignedUserId (fixes both missing and stale entries).
 *
 * assignedDevices stores deviceId STRINGS (not ObjectIds) — same shape the
 * app writes via $addToSet in device.controller / order.service.
 *
 * Run: node scripts/backfill-user-assigned-devices.js [--dry-run]
 */
require('dotenv').config();
const mongoose = require('mongoose');

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error('MONGODB_URI is not set.');
  process.exit(1);
}
const DRY_RUN = process.argv.includes('--dry-run');

async function main() {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  const db = mongoose.connection.db;
  const devices = db.collection('devices');
  const users = db.collection('users');

  // deviceId strings grouped by owner (assignedUserId may be ObjectId or string)
  const byOwner = new Map(); // ownerIdString -> Set<deviceId>
  const cursor = devices.find(
    { assignedUserId: { $exists: true, $ne: null } },
    { projection: { deviceId: 1, assignedUserId: 1 } }
  );
  let deviceCount = 0;
  for await (const d of cursor) {
    deviceCount++;
    const owner = String(d.assignedUserId);
    if (!byOwner.has(owner)) byOwner.set(owner, new Set());
    byOwner.get(owner).add(String(d.deviceId));
  }

  // Every user whose assignedDevices differs from the device-derived truth.
  let scanned = 0;
  let updated = 0;
  const userCursor = users.find({}, { projection: { assignedDevices: 1 } });
  const ops = [];
  for await (const u of userCursor) {
    scanned++;
    const truth = [...(byOwner.get(String(u._id)) || [])].sort();
    const current = Array.isArray(u.assignedDevices) ? [...u.assignedDevices].sort() : [];
    if (JSON.stringify(current) !== JSON.stringify(truth)) {
      ops.push({
        updateOne: {
          filter: { _id: u._id },
          update: { $set: { assignedDevices: truth } },
        },
      });
      updated++;
    }
  }

  console.log('\n=== User.assignedDevices backfill ===');
  console.log(`Devices with owner scanned: ${deviceCount}`);
  console.log(`Users scanned:               ${scanned}`);
  console.log(`Users to update:             ${updated}${DRY_RUN ? ' (dry-run, nothing written)' : ''}`);

  if (!DRY_RUN && ops.length) {
    const res = await users.bulkWrite(ops, { ordered: false });
    console.log(`Modified:                    ${res.modifiedCount}`);
  }

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('backfill-user-assigned-devices failed:', err);
  process.exit(1);
});
