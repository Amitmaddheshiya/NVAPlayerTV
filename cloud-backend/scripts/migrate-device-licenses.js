/**
 * Audit + optional migration: devices without a bound license.
 *
 * Under the license-mandatory model every non-adminOnly device needs a
 * license to (re)activate. Devices created before the model may be active
 * with no licenseId — they keep working until deactivated, then get stuck.
 *
 * This script:
 *   1. Reports license-less devices grouped by mode + resolved owner.
 *   2. With --grant, issues a grant license (FREE-<MODE> product) per
 *      device and binds it — owner = device.createdBy when that user is a
 *      dealer, else the assigned user's dealer (parentId), else skipped.
 *
 * Run: node scripts/migrate-device-licenses.js [--dry-run] [--grant] [--all]
 *   --dry-run  report only (default is report-only too; --grant writes)
 *   --grant    actually create+bind grant licenses
 *   --all      include inactive devices too (default: activated only)
 */
require('dotenv').config();
const mongoose = require('mongoose');
const crypto = require('crypto');

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error('MONGODB_URI is not set.');
  process.exit(1);
}
const DRY_RUN = !process.argv.includes('--grant'); // grant implies write
const INCLUDE_ALL = process.argv.includes('--all');

const FREE_PRODUCT_PREFIX = 'FREE-';
const FREE_PRODUCT_NAMES = {
  usb: 'Free USB Slot',
  lan: 'Free LAN Slot',
  cloud: 'Free Cloud Slot',
  cloudByos: 'Free Cloud (BYOS) Slot',
};

function generateLicenseKey() {
  const hex = crypto.randomBytes(8).toString('hex').toUpperCase();
  return `NV-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;
}

async function ensureFreeProduct(db, mode) {
  const sku = `${FREE_PRODUCT_PREFIX}${mode.toUpperCase()}`;
  let product = await db.collection('products').findOne({ sku });
  if (!product) {
    const res = await db.collection('products').insertOne({
      sku,
      name: FREE_PRODUCT_NAMES[mode] || `Free ${mode} Slot`,
      mode,
      billingType: 'one_time',
      mrp: 0,
      dealerDiscounts: { silver: 0, gold: 0, platinum: 0 },
      graceDays: 0,
      validityDays: 0,
      isActive: true,
      sortOrder: 9999,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    product = { _id: res.insertedId };
    console.log(`  created product ${sku}`);
  }
  return sku;
}

async function main() {
  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  const devices = db.collection('devices');
  const users = db.collection('users');
  const licenses = db.collection('licenses');

  const filter = { mode: { $ne: 'adminOnly' }, licenseId: { $exists: false } };
  if (!INCLUDE_ALL) filter.activated = true;
  const orphans = await devices.find(filter).project({
    deviceId: 1, name: 1, mode: 1, activated: 1, createdBy: 1, assignedUserId: 1, licenseSource: 1,
  }).toArray();

  console.log(`License-less devices: ${orphans.length}${INCLUDE_ALL ? ' (all)' : ' (activated only)'}`);
  if (!orphans.length) { await mongoose.disconnect(); return; }

  // Resolve owner per device: createdBy-dealer > assigned user's dealer.
  const userIds = [...new Set(orphans.flatMap((d) => [d.createdBy, d.assignedUserId]).filter(Boolean))];
  const userDocs = await users.find({ _id: { $in: userIds } }).project({ role: 1, parentId: 1, email: 1 }).toArray();
  const userMap = new Map(userDocs.map((u) => [String(u._id), u]));

  const plan = [];
  const skipped = [];
  for (const d of orphans) {
    let ownerId = null;
    let ownerLabel = '';
    const creator = d.createdBy ? userMap.get(String(d.createdBy)) : null;
    if (creator && creator.role === 'dealer') {
      ownerId = creator._id; ownerLabel = `dealer:${creator.email}`;
    } else {
      const assignee = d.assignedUserId ? userMap.get(String(d.assignedUserId)) : null;
      if (assignee?.parentId) {
        const dealer = userMap.get(String(assignee.parentId));
        if (dealer?.role === 'dealer') { ownerId = dealer._id; ownerLabel = `dealer:${dealer.email} (via customer)`; }
      }
      if (!ownerId && creator?.role === 'admin') {
        ownerId = creator._id; ownerLabel = `admin:${creator.email}`;
      }
    }
    if (!ownerId) { skipped.push(d); continue; }
    plan.push({ device: d, ownerId, ownerLabel });
  }

  // Group summary
  const byMode = {};
  for (const p of plan) byMode[p.device.mode] = (byMode[p.device.mode] || 0) + 1;
  console.log('Plan:', JSON.stringify(byMode));
  console.log(`Skipped (no dealer/admin owner): ${skipped.length}`);
  for (const d of skipped.slice(0, 10)) console.log(`  ! ${d.deviceId} (${d.mode}) createdBy=${d.createdBy} assigned=${d.assignedUserId}`);

  if (DRY_RUN) {
    console.log('\nDRY RUN — re-run with --grant to create+bind licenses.');
    await mongoose.disconnect();
    return;
  }

  let created = 0, bound = 0;
  for (const p of plan) {
    const sku = await ensureFreeProduct(db, p.device.mode);
    const lic = {
      licenseKey: generateLicenseKey(),
      productSku: sku,
      ownerId: p.ownerId,
      boundDeviceId: p.device._id,
      status: 'active',
      pricePaid: 0,
      discountPct: 0,
      tierAtPurchase: 'standard',
      licenseSource: 'grant',
      startsAt: new Date(),
      expiresAt: null,
      graceEndsAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const res = await licenses.insertOne(lic);
    await devices.updateOne(
      { _id: p.device._id },
      { $set: { licenseId: res.insertedId, licenseSource: 'free' } }
    );
    created++; bound++;
  }
  console.log(`\nDone — created+bound ${created} grant license(s). Skipped ${skipped.length}.`);
  await mongoose.disconnect();
}

main().catch((err) => { console.error(err); process.exit(1); });
