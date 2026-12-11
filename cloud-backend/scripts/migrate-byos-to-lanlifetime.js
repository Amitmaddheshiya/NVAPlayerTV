/**
 * One-off migration: cloudByos → LAN-LIFETIME cleanup.
 *
 *   node scripts/migrate-byos-to-lanlifetime.js --dry-run   (inspect only)
 *   node scripts/migrate-byos-to-lanlifetime.js             (apply)
 *
 * Steps:
 *   1. Product CLOUD-BYOS  → rewritten as LAN-LIFETIME (mode 'lan',
 *      one_time, validityDays 0). FREE-CLOUDBYOS deleted.
 *   2. Licenses with productSku CLOUD-BYOS → repointed to LAN-LIFETIME
 *      (only 'unused' ones are safe to repoint; active/expired are reported).
 *   3. Licenses with productSku FREE-CLOUDBYOS → deleted if unused, else reported.
 *   4. Devices with mode 'cloudByos' → reported (manual decision needed).
 *      Devices with a cloudServerUrl field → field unset.
 *   5. User.modeLimits.cloudByos / GlobalConfig.modeExpiryDays.cloudByos
 *      keys → removed.
 */
const { MongoClient } = require('mongodb');
require('dotenv').config();

const DRY_RUN = process.argv.includes('--dry-run');

const LAN_LIFETIME = {
  sku: 'LAN-LIFETIME',
  name: 'LAN Lifetime',
  mode: 'lan',
  billingType: 'one_time',
  mrp: 4999,
  dealerDiscounts: { silver: 50, gold: 60, platinum: 70 },
  graceDays: 7,
  validityDays: 0,
  isActive: true,
  sortOrder: 3,
};

async function main() {
  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/nvaplayer-signage';
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db();
  console.log(`Connected: ${uri}${DRY_RUN ? '  [DRY RUN]' : ''}`);

  const products = db.collection('products');
  const licenses = db.collection('licenses');
  const devices = db.collection('devices');
  const users = db.collection('users');
  const globalConfigs = db.collection('globalconfigs');

  // --- 1. Products ---
  const byos = await products.findOne({ sku: 'CLOUD-BYOS' });
  const freeByos = await products.findOne({ sku: 'FREE-CLOUDBYOS' });
  const existingLanLifetime = await products.findOne({ sku: 'LAN-LIFETIME' });
  console.log('\n[products]');
  console.log('  CLOUD-BYOS:', byos ? `found (mode=${byos.mode}, mrp=${byos.mrp})` : 'not found');
  console.log('  FREE-CLOUDBYOS:', freeByos ? 'found' : 'not found');
  console.log('  LAN-LIFETIME:', existingLanLifetime ? 'ALREADY EXISTS' : 'not found');

  if (!DRY_RUN) {
    if (byos) {
      const { sku, ...rest } = LAN_LIFETIME;
      await products.updateOne({ sku: 'CLOUD-BYOS' }, { $set: { sku: 'LAN-LIFETIME', ...rest } });
      console.log('  → CLOUD-BYOS rewritten as LAN-LIFETIME');
    } else if (!existingLanLifetime) {
      await products.insertOne({ sku: 'LAN-LIFETIME', ...LAN_LIFETIME });
      console.log('  → LAN-LIFETIME inserted');
    }
    if (freeByos) {
      await products.deleteOne({ sku: 'FREE-CLOUDBYOS' });
      console.log('  → FREE-CLOUDBYOS deleted');
    }
  }

  // --- 2. Licenses pointing at CLOUD-BYOS ---
  const byosLicenses = await licenses.find({ productSku: 'CLOUD-BYOS' }).toArray();
  console.log('\n[licenses productSku=CLOUD-BYOS]', byosLicenses.length);
  for (const l of byosLicenses) {
    console.log(`  ${l.licenseKey} status=${l.status} owner=${l.ownerId}`);
  }
  if (!DRY_RUN && byosLicenses.length) {
    const unusedIds = byosLicenses.filter((l) => l.status === 'unused').map((l) => l._id);
    if (unusedIds.length) {
      const r = await licenses.updateMany({ _id: { $in: unusedIds } }, { $set: { productSku: 'LAN-LIFETIME' } });
      console.log(`  → repointed ${r.modifiedCount} unused license(s) to LAN-LIFETIME`);
    }
    const bound = byosLicenses.filter((l) => l.status !== 'unused');
    if (bound.length) {
      console.log(`  ⚠ ${bound.length} non-unused license(s) left on CLOUD-BYOS — review manually`);
    }
  }

  // --- 3. Licenses pointing at FREE-CLOUDBYOS ---
  const freeLicenses = await licenses.find({ productSku: 'FREE-CLOUDBYOS' }).toArray();
  console.log('\n[licenses productSku=FREE-CLOUDBYOS]', freeLicenses.length);
  for (const l of freeLicenses) {
    console.log(`  ${l.licenseKey} status=${l.status} boundDevice=${l.boundDeviceId || '-'}`);
  }
  if (!DRY_RUN && freeLicenses.length) {
    const unusedIds = freeLicenses.filter((l) => l.status === 'unused').map((l) => l._id);
    if (unusedIds.length) {
      const r = await licenses.deleteMany({ _id: { $in: unusedIds } });
      console.log(`  → deleted ${r.deletedCount} unused FREE-CLOUDBYOS license(s)`);
    }
    const bound = freeLicenses.filter((l) => l.status !== 'unused');
    if (bound.length) {
      console.log(`  ⚠ ${bound.length} non-unused FREE-CLOUDBYOS license(s) left — review manually`);
    }
  }

  // --- 4. Devices ---
  const byosDevices = await devices.find({ mode: 'cloudByos' }).toArray();
  console.log('\n[devices mode=cloudByos]', byosDevices.length);
  for (const d of byosDevices) console.log(`  ${d.deviceId} name=${d.name}`);
  const urlDevices = await devices.find({ cloudServerUrl: { $exists: true, $ne: null } }).toArray();
  console.log('[devices with cloudServerUrl]', urlDevices.length);
  for (const d of urlDevices) console.log(`  ${d.deviceId} url=${d.cloudServerUrl}`);
  if (!DRY_RUN) {
    if (byosDevices.length) {
      // No cloudByos devices expected — if any exist, flip to 'cloud' is NOT
      // safe automatically; report only.
      console.log('  ⚠ cloudByos devices found — NOT auto-migrated, handle manually');
    }
    if (urlDevices.length) {
      const r = await devices.updateMany(
        { cloudServerUrl: { $exists: true, $ne: null } },
        { $unset: { cloudServerUrl: '' } }
      );
      console.log(`  → unset cloudServerUrl on ${r.modifiedCount} device(s)`);
    }
  }

  // --- 5. modeLimits / modeExpiryDays cloudByos keys ---
  const usersWithByos = await users.find({ 'modeLimits.cloudByos': { $exists: true } }).toArray();
  console.log('\n[users with modeLimits.cloudByos]', usersWithByos.length);
  const cfgsWithByos = await globalConfigs.find({ 'modeExpiryDays.cloudByos': { $exists: true } }).toArray();
  console.log('[globalconfigs with modeExpiryDays.cloudByos]', cfgsWithByos.length);
  if (!DRY_RUN) {
    if (usersWithByos.length) {
      const r = await users.updateMany(
        { 'modeLimits.cloudByos': { $exists: true } },
        { $unset: { 'modeLimits.cloudByos': '' } }
      );
      console.log(`  → unset modeLimits.cloudByos on ${r.modifiedCount} user(s)`);
    }
    if (cfgsWithByos.length) {
      const r = await globalConfigs.updateMany(
        { 'modeExpiryDays.cloudByos': { $exists: true } },
        { $unset: { 'modeExpiryDays.cloudByos': '' } }
      );
      console.log(`  → unset modeExpiryDays.cloudByos on ${r.modifiedCount} config(s)`);
    }
  }

  console.log(DRY_RUN ? '\n[DRY RUN] No changes written.' : '\nDone.');
  await client.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
