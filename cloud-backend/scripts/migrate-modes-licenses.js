/**
 * Migration: multi-mode removal + cloudByos introduction + license system prep.
 *
 * Steps:
 *   1. Device.mode 'multi' -> 'cloud' (multi devices become managed-cloud;
 *      admin can manually switch individual devices to 'lan' afterwards).
 *   2. Drop Device.currentMode field (multi-only, no longer used).
 *   3. User.modeLimits: delete 'multi' key, ensure 'cloudByos' key exists.
 *   4. GlobalConfig.modeExpiryDays: same key migration.
 *   5. modeLimits floor = current usage: for every dealer, each mode's free
 *      limit is raised to at least the number of devices their tree already
 *      uses in that mode — no existing device breaks quota.
 *   6. Comp licenses: every activated device gets a License doc
 *      (source='comp', lifetime, status='active', bound to the device) so
 *      quota/reporting is unified. Idempotent — skips devices that already
 *      have licenseId or an existing comp license.
 *   7. Drop the 'plans' collection (Plan system removed).
 *
 * Usage: node scripts/migrate-modes-licenses.js [--dry-run]
 */
const { MongoClient, ObjectId } = require('mongodb');
const crypto = require('crypto');
require('dotenv').config();

const MODES = ['lan', 'cloud', 'cloudByos', 'usb', 'adminOnly'];

function genLicenseKey() {
  // NV-XXXX-XXXX-XXXX-XXXX — 16 hex chars grouped, crypto-random.
  const hex = crypto.randomBytes(8).toString('hex').toUpperCase();
  return `NV-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;
}

async function migrate() {
  const dryRun = process.argv.includes('--dry-run');
  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/nvaplayer-signage';
  const client = new MongoClient(uri);
  await client.connect();
  console.log(`Connected to MongoDB${dryRun ? ' (DRY RUN)' : ''}`);

  const db = client.db();
  const devices = db.collection('devices');
  const users = db.collection('users');
  const licenses = db.collection('licenses');
  const globalConfigs = db.collection('globalconfigs');

  // ── 1. multi -> cloud ──────────────────────────────────────────────
  const multiCount = await devices.countDocuments({ mode: 'multi' });
  console.log(`Devices with mode='multi': ${multiCount}`);
  if (!dryRun && multiCount > 0) {
    const r = await devices.updateMany({ mode: 'multi' }, { $set: { mode: 'cloud' } });
    console.log(`  -> migrated ${r.modifiedCount} device(s) to 'cloud'`);
  }

  // ── 2. drop currentMode ────────────────────────────────────────────
  const withCurrent = await devices.countDocuments({ currentMode: { $exists: true } });
  console.log(`Devices with currentMode field: ${withCurrent}`);
  if (!dryRun && withCurrent > 0) {
    await devices.updateMany({}, { $unset: { currentMode: '' } });
    console.log(`  -> unset currentMode on ${withCurrent} device(s)`);
  }

  // ── 3+4. modeLimits / modeExpiryDays key migration ─────────────────
  const dealers = await users.find({ role: 'dealer' }).project({ email: 1, modeLimits: 1 }).toArray();
  let dealersFixed = 0;
  for (const d of dealers) {
    const ml = d.modeLimits && typeof d.modeLimits === 'object' ? { ...d.modeLimits } : {};
    let changed = false;
    if ('multi' in ml) { delete ml.multi; changed = true; }
    for (const m of MODES) {
      if (typeof ml[m] !== 'number') { ml[m] = 0; changed = true; }
    }
    if (changed) {
      dealersFixed++;
      if (!dryRun) await users.updateOne({ _id: d._id }, { $set: { modeLimits: ml } });
    }
  }
  console.log(`Dealers needing modeLimits key fix: ${dealersFixed}`);

  const gc = await globalConfigs.findOne({});
  if (gc && gc.modeExpiryDays && typeof gc.modeExpiryDays === 'object') {
    const med = { ...gc.modeExpiryDays };
    let changed = false;
    if ('multi' in med) { delete med.multi; changed = true; }
    for (const m of MODES) {
      if (typeof med[m] !== 'number') { med[m] = 0; changed = true; }
    }
    if (changed) {
      console.log('GlobalConfig.modeExpiryDays needs key fix');
      if (!dryRun) await globalConfigs.updateOne({ _id: gc._id }, { $set: { modeExpiryDays: med } });
    }
  }

  // ── 5. modeLimits floor = current usage ────────────────────────────
  // For every dealer, raise each mode's free limit to at least the number of
  // devices their tree already uses in that mode (post multi->cloud).
  let floorRaised = 0;
  for (const d of dealers) {
    const dealerId = d._id;
    const customers = await users.find({ parentId: dealerId, role: 'user' }).project({ _id: 1 }).toArray();
    const scopeIds = [dealerId, ...customers.map((c) => c._id)];
    const counts = await devices.aggregate([
      {
        $match: {
          $or: [
            { assignedUserId: { $in: scopeIds } },
            { createdBy: dealerId, assignedUserId: { $in: [...scopeIds, null] } },
          ],
        },
      },
      { $group: { _id: '$mode', count: { $sum: 1 } } },
    ]).toArray();
    const countByMode = {};
    for (const row of counts) countByMode[row._id] = row.count;

    const current = await users.findOne({ _id: dealerId }, { projection: { modeLimits: 1 } });
    const ml = { ...(current?.modeLimits || {}) };
    let changed = false;
    for (const m of MODES) {
      const used = countByMode[m] || 0;
      const limit = Number(ml[m] || 0);
      if (used > limit) { ml[m] = used; changed = true; }
    }
    if (changed) {
      floorRaised++;
      console.log(`  ${d.email}: modeLimits floor raised -> ${JSON.stringify(ml)}`);
      if (!dryRun) await users.updateOne({ _id: dealerId }, { $set: { modeLimits: ml } });
    }
  }
  console.log(`Dealers whose modeLimits were raised to current usage: ${floorRaised}`);

  // ── 6. Comp licenses for activated devices ─────────────────────────
  const activatedDevices = await devices.find({ activated: true, licenseId: { $exists: false } })
    .project({ _id: 1, deviceId: 1, mode: 1, assignedUserId: 1, createdBy: 1 })
    .toArray();
  console.log(`Activated devices needing comp licenses: ${activatedDevices.length}`);

  // Map device -> owner (assigned user, else creator, else skip ownerId).
  let compCreated = 0;
  const BATCH = 500;
  for (let i = 0; i < activatedDevices.length; i += BATCH) {
    const batch = activatedDevices.slice(i, i + BATCH);
    const ops = [];
    for (const dev of batch) {
      const ownerId = dev.assignedUserId || dev.createdBy;
      if (!ownerId) continue;
      const productSku = dev.mode === 'cloudByos' ? 'CLOUD-BYOS'
        : dev.mode === 'cloud' ? 'CLOUD-MANAGED'
        : dev.mode === 'lan' ? 'LAN-ONPREM'
        : dev.mode === 'usb' ? 'USB-STANDALONE'
        : null;
      if (!productSku) continue; // adminOnly — no license needed
      const key = genLicenseKey();
      ops.push({
        updateOne: {
          filter: { licenseKey: key },
          update: {
            $set: {
              licenseKey: key,
              productSku,
              ownerId,
              boundDeviceId: dev._id,
              status: 'active',
              pricePaid: 0,
              discountPct: 0,
              tierAtPurchase: 'comp',
              licenseSource: 'comp',
              startsAt: new Date(),
              expiresAt: null,
              graceEndsAt: null,
            },
          },
          upsert: true,
        },
      });
      if (!dryRun) {
        // Link device -> license after insert (need the _id).
      }
    }
    if (!dryRun && ops.length) {
      const res = await licenses.bulkWrite(ops, { ordered: false });
      compCreated += res.upsertedCount + res.modifiedCount;
      // Second pass: link devices to their comp licenses by boundDeviceId.
      const bound = await licenses.find({ licenseSource: 'comp', boundDeviceId: { $exists: true, $ne: null } })
        .project({ _id: 1, boundDeviceId: 1 }).toArray();
      for (const lic of bound) {
        await devices.updateOne(
          { _id: lic.boundDeviceId, licenseId: { $exists: false } },
          { $set: { licenseId: lic._id, licenseSource: 'comp' } }
        );
      }
    } else {
      compCreated += ops.length;
    }
  }
  console.log(`Comp licenses ${dryRun ? 'would be' : ''} created: ${compCreated}`);

  // ── 7. Drop plans collection ───────────────────────────────────────
  const planCount = await db.collection('plans').countDocuments().catch(() => 0);
  console.log(`Plans collection documents: ${planCount}`);
  if (!dryRun && planCount > 0) {
    await db.collection('plans').drop();
    console.log('  -> dropped plans collection');
  }

  console.log(dryRun ? 'Dry run complete — no changes written.' : 'Migration complete.');
  await client.close();
  process.exit(0);
}

migrate().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
