/**
 * Seed the Product catalog with the launch price list.
 * Idempotent — upserts by sku, never overwrites admin edits to isActive or
 * prices unless --force is passed (then only the seed defaults are restored
 * for skus that still match the previous seed values is NOT tracked, so
 * --force overwrites everything for these 4 skus).
 *
 * Usage: node scripts/seed-products.js [--force]
 */
const { MongoClient } = require('mongodb');
require('dotenv').config();

const PRODUCTS = [
  {
    sku: 'USB-STANDALONE',
    name: 'USB Standalone',
    mode: 'usb',
    billingType: 'one_time',
    mrp: 2499,
    dealerDiscounts: { silver: 50, gold: 60, platinum: 70 },
    graceDays: 7,
    validityDays: 0,
    isActive: true,
    sortOrder: 1,
  },
  {
    sku: 'LAN-ONPREM',
    name: 'LAN On-Prem',
    mode: 'lan',
    billingType: 'annual',
    mrp: 2999,
    dealerDiscounts: { silver: 50, gold: 60, platinum: 70 },
    graceDays: 7,
    validityDays: 365,
    isActive: true,
    sortOrder: 2,
  },
  {
    // Lifetime LAN license — same lan mode/player as LAN-ONPREM, but
    // one-time payment: validityDays 0 → expiresAt null (never expires).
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
  },
  {
    sku: 'CLOUD-MANAGED',
    name: 'Cloud Managed',
    mode: 'cloud',
    billingType: 'yearly',
    mrp: 3499,
    dealerDiscounts: { silver: 10, gold: 20, platinum: 30 },
    graceDays: 7,
    validityDays: 365,
    isActive: true,
    sortOrder: 4,
  },
  {
    // Catalog entry for adminOnly devices — never sellable (order paths
    // reject mode:'adminOnly'), exists so the mode has a product record.
    sku: 'ADMIN-ONLY',
    name: 'Admin Only',
    mode: 'adminOnly',
    billingType: 'one_time',
    mrp: 0,
    dealerDiscounts: { silver: 0, gold: 0, platinum: 0 },
    graceDays: 0,
    validityDays: 0,
    isActive: true,
    sortOrder: 99,
  },
];

/** Hidden system products backing admin-granted licenses — flagged so they
 *  never appear in product lists or orders. */
const SYSTEM_GRANT_SKUS = ['FREE-USB', 'FREE-LAN', 'FREE-CLOUD'];

async function seed() {
  const force = process.argv.includes('--force');
  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/nvaplayer-signage';
  const client = new MongoClient(uri);
  await client.connect();
  console.log('Connected to MongoDB');

  const db = client.db();
  const products = db.collection('products');

  let inserted = 0;
  let updated = 0;
  let skipped = 0;

  for (const p of PRODUCTS) {
    const existing = await products.findOne({ sku: p.sku });
    if (existing && !force) {
      skipped++;
      console.log(`  ${p.sku}: exists — skipped (use --force to overwrite)`);
      continue;
    }
    const { sku, ...rest } = p;
    await products.updateOne(
      { sku },
      { $set: { sku, ...rest } },
      { upsert: true }
    );
    if (existing) { updated++; console.log(`  ${p.sku}: updated`); }
    else { inserted++; console.log(`  ${p.sku}: inserted`); }
  }

  // Flag legacy FREE-* products as system grants (idempotent).
  const flagRes = await products.updateMany(
    { sku: { $in: SYSTEM_GRANT_SKUS }, isSystemGrant: { $ne: true } },
    { $set: { isSystemGrant: true } }
  );
  if (flagRes.modifiedCount) console.log(`  flagged ${flagRes.modifiedCount} FREE-* product(s) as system grants`);

  console.log(`Seed complete: ${inserted} inserted, ${updated} updated, ${skipped} skipped`);
  await client.close();
  process.exit(0);
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
