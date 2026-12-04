/**
 * Migrate dealer modeLimits → grant licenses.
 *
 * Free admin-granted mode slots used to live on User.modeLimits. They are
 * now materialized as License docs (licenseSource='grant', productSku
 * FREE-<MODE>) so every device slot is a real, claimable license key.
 *
 * For every dealer with modeLimits[mode] > 0 this script:
 *   1. Ensures the hidden FREE-<MODE> product exists.
 *   2. Creates (limit - existingGrants) grant licenses — idempotent.
 *   3. Zeroes User.modeLimits so licenses become the single source of truth.
 *
 * Run: node scripts/migrate-modelimits-to-licenses.js [--dry-run]
 */
require('dotenv').config();
const mongoose = require('mongoose');
const crypto = require('crypto');

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error('MONGODB_URI is not set.');
  process.exit(1);
}
const DRY_RUN = process.argv.includes('--dry-run');

const FREE_PRODUCT_PREFIX = 'FREE-';
const FREE_PRODUCT_MODES = ['usb', 'lan', 'cloud', 'cloudByos']; // Product.mode enum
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

async function main() {
  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  const users = db.collection('users');
  const products = db.collection('products');
  const licenses = db.collection('licenses');
  const orders = db.collection('orders');

  const dealers = await users
    .find({ role: 'dealer', modeLimits: { $exists: true, $ne: {} } })
    .project({ email: 1, modeLimits: 1 })
    .toArray();

  console.log(`Found ${dealers.length} dealer(s) with modeLimits.`);
  let totalCreated = 0;

  for (const dealer of dealers) {
    const limits = dealer.modeLimits || {};
    let dealerCreated = 0;
    for (const mode of FREE_PRODUCT_MODES) {
      const desired = Math.max(0, Math.trunc(Number(limits[mode]) || 0));
      if (!desired) continue;

      const sku = `${FREE_PRODUCT_PREFIX}${mode.toUpperCase()}`;
      let product = await products.findOne({ sku });
      if (!product) {
        if (!DRY_RUN) {
          const res = await products.insertOne({
            sku,
            name: FREE_PRODUCT_NAMES[mode],
            mode,
            billingType: 'one_time',
            mrp: 0,
            dealerDiscounts: { silver: 0, gold: 0, platinum: 0 },
            graceDays: 0,
            validityDays: 0,
            isActive: true,
            isSystemGrant: true,
            sortOrder: 9999,
            createdAt: new Date(),
            updatedAt: new Date(),
          });
          product = { _id: res.insertedId };
        } else {
          product = { _id: new mongoose.Types.ObjectId() };
        }
        console.log(`  [${dealer.email}] created product ${sku}`);
      } else {
        if (!product.isActive && !DRY_RUN) {
          await products.updateOne({ _id: product._id }, { $set: { isActive: true } });
        }
        if (!product.isSystemGrant && !DRY_RUN) {
          await products.updateOne({ _id: product._id }, { $set: { isSystemGrant: true } });
        }
      }

      const existing = await licenses.countDocuments({
        ownerId: dealer._id,
        productSku: sku,
        licenseSource: 'grant',
        status: { $in: ['unused', 'active'] },
      });
      const deficit = desired - existing;
      if (deficit <= 0) {
        console.log(`  [${dealer.email}] ${mode}: desired ${desired}, grants ${existing} — nothing to do`);
        continue;
      }
      console.log(`  [${dealer.email}] ${mode}: creating ${deficit} grant license(s) (desired ${desired}, had ${existing})`);
      if (!DRY_RUN) {
        // Every grant is backed by a paid ₹0 admin-grant order — same audit
        // trail as grants issued via the admin UI.
        const year = new Date().getFullYear();
        const orderCount = await orders.countDocuments({ orderNo: { $regex: `^ORD-${year}-` } });
        const orderNo = `ORD-${year}-${String(orderCount + 1).padStart(4, '0')}-${dealer._id.toString().slice(-4).toUpperCase()}`;
        const orderRes = await orders.insertOne({
          orderNo,
          buyerId: dealer._id,
          buyerRole: 'dealer',
          items: [{ productSku: sku, qty: deficit, unitPrice: 0, mode, discountPct: 0, tierAtPurchase: 'standard' }],
          totalAmount: 0,
          currency: 'INR',
          status: 'paid',
          paidAt: new Date(),
          paymentRef: 'ADMIN-GRANT',
          isAdminGrant: true,
          grantNote: 'mode-limits migration',
          createdBy: dealer._id,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        const docs = [];
        for (let i = 0; i < deficit; i++) {
          docs.push({
            licenseKey: generateLicenseKey(),
            productSku: sku,
            orderId: orderRes.insertedId,
            ownerId: dealer._id,
            status: 'unused',
            pricePaid: 0,
            discountPct: 0,
            tierAtPurchase: 'standard',
            licenseSource: 'grant',
            createdAt: new Date(),
            updatedAt: new Date(),
          });
        }
        await licenses.insertMany(docs);
      }
      dealerCreated += deficit;
      totalCreated += deficit;
    }

    if (!DRY_RUN) {
      await users.updateOne({ _id: dealer._id }, { $set: { modeLimits: {} } });
    }
    console.log(`  [${dealer.email}] done — ${dealerCreated} license(s) created, modeLimits zeroed`);
  }

  console.log(DRY_RUN ? `\nDRY RUN — would create ${totalCreated} license(s).` : `\nDone — created ${totalCreated} grant license(s).`);
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
