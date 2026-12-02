/**
 * Seed default dealer plan templates (Basic / Pro / Enterprise).
 * Idempotent — existing plans (matched by name) are skipped.
 *
 * Usage:  node scripts/seed-plans.js
 */
require('dotenv').config();
const mongoose = require('mongoose');

const DEFAULT_PLANS = [
  {
    name: 'Basic',
    description: 'Entry plan — LAN/USB playback for small deployments',
    deviceLimit: 10,
    userLimit: 5,
    modeLimits: { lan: 5, cloud: 0, multi: 0, usb: 5, adminOnly: 0 },
    isActive: true,
  },
  {
    name: 'Pro',
    description: 'Cloud + multi-mode support for growing dealers',
    deviceLimit: 50,
    userLimit: 20,
    modeLimits: { lan: 20, cloud: 20, multi: 10, usb: 10, adminOnly: 0 },
    isActive: true,
  },
  {
    name: 'Enterprise',
    description: 'Full mode access including admin-only devices',
    deviceLimit: 0, // 0 = unlimited
    userLimit: 0,
    modeLimits: { lan: 200, cloud: 200, multi: 100, usb: 100, adminOnly: 20 },
    isActive: true,
  },
];

async function main() {
  await mongoose.connect(process.env.MONGODB_URI || process.env.MONGO_URI);
  const db = mongoose.connection.db;
  const plans = db.collection('plans');

  let created = 0;
  let skipped = 0;
  for (const plan of DEFAULT_PLANS) {
    const existing = await plans.findOne({ name: plan.name });
    if (existing) {
      console.log(`skip  ${plan.name} (already exists)`);
      skipped++;
      continue;
    }
    await plans.insertOne({ ...plan, createdAt: new Date(), updatedAt: new Date() });
    console.log(`create ${plan.name}`);
    created++;
  }
  console.log(`Done — ${created} created, ${skipped} skipped.`);
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
