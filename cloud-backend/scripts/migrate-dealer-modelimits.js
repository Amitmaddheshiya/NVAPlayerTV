/**
 * Migration: populate `modeLimits` for existing dealer accounts.
 *
 * Semantics (matches cloud-backend/src/utils/dealerModeQuota.ts):
 *   - Every mode is a plain non-negative integer; 0 = no devices allowed.
 *   - No "unlimited" value exists — admins sell fixed per-mode allowances.
 *
 * Strategy — zero breakage:
 *   For each dealer, count their tree's devices per mode (customers'
 *   assigned devices + dealer-created unassigned ones) and set each mode's
 *   limit to max(currentCount, fallback) where fallback preserves the
 *   dealer's previous freedom:
 *     - deviceLimit > 0 (had a total cap)  → each mode gets deviceLimit
 *       (previously they could put all devices in any single mode).
 *     - deviceLimit = 0 (was unlimited)   → each mode gets max(count, 1)
 *       so existing usage keeps working and the dealer can trial each mode
 *       once; admin tightens per-mode caps afterwards.
 *
 * Dealers that already have modeLimits are skipped (idempotent — safe to
 * re-run).
 *
 * Usage: node scripts/migrate-dealer-modelimits.js
 */
const { MongoClient, ObjectId } = require('mongodb');
require('dotenv').config();

const MODES = ['lan', 'cloud', 'multi', 'usb', 'adminOnly'];

async function migrate() {
  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/nvaplayer-signage';
  const client = new MongoClient(uri);
  await client.connect();
  console.log('Connected to MongoDB');

  const db = client.db();
  const users = db.collection('users');
  const devices = db.collection('devices');

  const dealers = await users.find({ role: 'dealer' }).project({ email: 1, deviceLimit: 1, modeLimits: 1 }).toArray();
  console.log(`Found ${dealers.length} dealer(s)`);

  let updated = 0;
  let skipped = 0;

  for (const dealer of dealers) {
    if (dealer.modeLimits && typeof dealer.modeLimits === 'object') {
      skipped++;
      continue;
    }

    const dealerId = String(dealer._id);
    const customers = await users.find({ parentId: dealer._id, role: 'user' }).project({ _id: 1 }).toArray();
    const scopeIds = [dealer._id, ...customers.map((c) => c._id)];

    const counts = await devices.aggregate([
      {
        $match: {
          $or: [
            { assignedUserId: { $in: scopeIds } },
            { createdBy: dealer._id, assignedUserId: { $in: [...scopeIds, null] } },
          ],
        },
      },
      { $group: { _id: '$mode', count: { $sum: 1 } } },
    ]).toArray();
    const countByMode = {};
    for (const row of counts) countByMode[row._id] = row.count;

    const totalLimit = Number(dealer.deviceLimit || 0);
    const modeLimits = {};
    for (const mode of MODES) {
      const current = countByMode[mode] || 0;
      modeLimits[mode] = totalLimit > 0 ? totalLimit : Math.max(current, 1);
    }

    await users.updateOne({ _id: dealer._id }, { $set: { modeLimits } });
    updated++;
    console.log(`  ${dealer.email}: ${JSON.stringify(modeLimits)} (devices: ${JSON.stringify(countByMode)})`);
  }

  console.log(`Migration complete: ${updated} dealer(s) updated, ${skipped} skipped (already had modeLimits)`);
  await client.close();
  process.exit(0);
}

migrate().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
