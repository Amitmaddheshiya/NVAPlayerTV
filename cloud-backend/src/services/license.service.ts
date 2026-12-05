import crypto from 'crypto';
import mongoose from 'mongoose';
import License, { ILicense } from '../models/License';
import Order from '../models/Order';
import Product from '../models/Product';
import Device from '../models/Device';
import User from '../models/User';
import { computeExpiryFromDays } from '../utils/expiry';
import { refreshDealerTier } from './pricing.service';
import { invalidateDealerQuota } from '../utils/dealerModeQuota';
import { invalidateDeviceActive } from '../utils/fileAccessCache';

/** NV-XXXX-XXXX-XXXX-XXXX — 16 hex chars, crypto-random, unguessable. */
export function generateLicenseKey(): string {
  const hex = crypto.randomBytes(8).toString('hex').toUpperCase();
  return `NV-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;
}

/** Generate N license docs for a paid order. Called once on order confirm.
 *  Idempotent: tops up only the missing count per SKU, so a crashed confirm
 *  can be safely retried without duplicating licenses. */
export async function generateLicensesForOrder(order: any): Promise<ILicense[]> {
  const docs: any[] = [];
  for (const item of order.items) {
    const product = await Product.findOne({ sku: item.productSku });
    if (!product) continue;
    // System-grant products (FREE-*) are never order-generated — their
    // licenses come from grantModeLicenses with licenseSource 'grant'.
    if (product.isSystemGrant) continue;
    const already = await License.countDocuments({ orderId: order._id, productSku: item.productSku });
    const deficit = Math.max(0, Number(item.qty || 0) - already);
    for (let i = 0; i < deficit; i++) {
      docs.push({
        licenseKey: generateLicenseKey(),
        productSku: item.productSku,
        orderId: order._id,
        ownerId: order.buyerId,
        status: 'unused',
        pricePaid: item.unitPrice,
        discountPct: Number(item.discountPct || 0),
        tierAtPurchase: String(item.tierAtPurchase || 'standard'),
        licenseSource: 'purchased',
      });
    }
  }
  // One insertMany instead of N sequential creates — a 500-license order
  // confirm used to cost 500 round-trips. licenseKey unique index still
  // guards against collisions (crypto-random keys make that ~impossible).
  const created = docs.length ? (await License.insertMany(docs)) as unknown as ILicense[] : [];
  await refreshDealerTier(order.buyerId);
  return created;
}

/**
 * Issue an admin "comp" license directly onto a device — used when an admin
 * activates a device with a chosen product plan. The license is born
 * 'active' and bound to the device; it never sits in a pool and has no
 * order. Callers must AuditLog the issuance.
 */
export async function issueCompLicense(opts: {
  device: any;
  product: any;
  ownerId: string | object;
}): Promise<{ ok: boolean; error?: string; license?: ILicense }> {
  const { device, product, ownerId } = opts;
  if (!product) return { ok: false, error: 'Product not found' };
  if (product.mode !== device.mode) {
    return { ok: false, error: `Product is for ${product.mode} mode, but the device is ${device.mode}` };
  }
  if (device.mode === 'adminOnly') {
    return { ok: false, error: 'adminOnly devices do not require a license' };
  }
  const now = new Date();
  let expiresAt: Date | null = null;
  let graceEndsAt: Date | null = null;
  if (Number(product.validityDays) > 0) {
    const computed = computeExpiryFromDays(product.validityDays, product.graceDays, now);
    expiresAt = computed.expiresAt;
    graceEndsAt = computed.graceEndsAt;
  }
  const license = await License.create({
    licenseKey: generateLicenseKey(),
    productSku: product.sku,
    ownerId,
    status: 'active',
    licenseSource: 'comp',
    pricePaid: 0,
    boundDeviceId: device._id,
    startsAt: now,
    expiresAt,
    graceEndsAt,
  });
  device.licenseId = license._id;
  device.licenseSource = 'comp';
  device.expiresAt = expiresAt;
  device.graceEndsAt = graceEndsAt;
  device.graceDays = product.graceDays;
  await device.save();
  await invalidateDealerQuota();
  return { ok: true, license };
}

/** Retire a comp license when an admin switches the device's plan — the old
 *  license is revoked (audit trail kept) before the new one is issued. */
export async function revokeCompLicense(licenseId: string | object): Promise<void> {
  await License.findByIdAndUpdate(licenseId, {
    $set: { status: 'revoked', revokedReason: 'plan-changed' },
  });
}

export interface ClaimResult {
  ok: boolean;
  error?: string;
  license?: ILicense;
}

/** SKU prefix for the hidden system products that back admin-granted
 *  (free) mode-slot licenses: FREE-USB, FREE-LAN, FREE-CLOUD, FREE-CLOUDBYOS. */
export const FREE_PRODUCT_PREFIX = 'FREE-';

/** Product.mode enum has no 'adminOnly' — those devices need no license. */
const FREE_PRODUCT_MODES = new Set(['usb', 'lan', 'cloud', 'cloudByos']);

const FREE_PRODUCT_NAMES: Record<string, string> = {
  usb: 'Free USB Slot',
  lan: 'Free LAN Slot',
  cloud: 'Free Cloud Slot',
  cloudByos: 'Free Cloud (BYOS) Slot',
};

/** Map a License.licenseSource onto the Device.licenseSource enum. */
const toDeviceLicenseSource = (source?: string): 'free' | 'purchased' | 'comp' => {
  if (source === 'comp') return 'comp';
  if (source === 'grant') return 'free';
  return 'purchased';
};

/** Find or create the hidden system product backing grant licenses for a
 *  mode. Lifetime validity (validityDays=0), MRP 0 — never sellable. */
export async function ensureFreeModeProduct(mode: string) {
  const m = String(mode || '').toLowerCase();
  if (!FREE_PRODUCT_MODES.has(m)) return null;
  const sku = `${FREE_PRODUCT_PREFIX}${m.toUpperCase()}`;
  let product = await Product.findOne({ sku });
  if (!product) {
    product = await Product.create({
      sku,
      name: FREE_PRODUCT_NAMES[m] || `Free ${m} Slot`,
      mode: m,
      billingType: 'one_time',
      mrp: 0,
      dealerDiscounts: { silver: 0, gold: 0, platinum: 0 },
      graceDays: 0,
      validityDays: 0,
      isActive: true,
      isSystemGrant: true,
      sortOrder: 9999,
    });
  } else {
    // Repair legacy FREE-* docs created before the flag existed.
    const dirty = !product.isSystemGrant || !product.isActive;
    if (!product.isSystemGrant) product.isSystemGrant = true;
    if (!product.isActive) product.isActive = true;
    if (dirty) await product.save();
  }
  return product;
}

/** Count valid (unused+active) grant licenses a dealer holds for a mode. */
export async function countGrantLicenses(ownerId: string | object, mode: string): Promise<number> {
  return License.countDocuments({
    ownerId,
    productSku: `${FREE_PRODUCT_PREFIX}${String(mode).toUpperCase()}`,
    licenseSource: 'grant',
    status: { $in: ['unused', 'active'] },
  });
}

/** Generate `qty` admin-granted (free) licenses for a dealer, mode-scoped.
 *  These appear in the dealer's license pool and count toward mode quota,
 *  but never toward the purchased-license tier. */
export async function grantModeLicenses(
  ownerId: string | object,
  mode: string,
  qty: number,
  opts?: { orderId?: string | object }
): Promise<{ ok: boolean; error?: string; created?: number }> {
  const amount = Math.max(0, Math.trunc(Number(qty) || 0));
  if (!amount) return { ok: false, error: 'qty must be a positive integer' };
  if (amount > 10000) return { ok: false, error: 'Maximum 10000 licenses per grant' };
  const product = await ensureFreeModeProduct(mode);
  if (!product) return { ok: false, error: `Mode ${mode} cannot be licensed` };

  const docs = Array.from({ length: amount }, () => ({
    licenseKey: generateLicenseKey(),
    productSku: product.sku,
    orderId: opts?.orderId,
    ownerId,
    status: 'unused' as const,
    pricePaid: 0,
    discountPct: 0,
    tierAtPurchase: 'standard',
    licenseSource: 'grant' as const,
  }));
  await License.insertMany(docs);
  await invalidateDealerQuota();
  return { ok: true, created: amount };
}

/** Revoke up to `qty` UNUSED grant licenses for owner+mode (limit decrease).
 *  Active licenses bound to devices are never touched — returns the number
 *  actually revoked so callers can warn about the remainder. */
export async function revokeUnusedGrantLicenses(
  ownerId: string | object,
  mode: string,
  qty: number
): Promise<number> {
  const amount = Math.max(0, Math.trunc(Number(qty) || 0));
  if (!amount) return 0;
  const docs = await License.find({
    ownerId,
    productSku: `${FREE_PRODUCT_PREFIX}${String(mode).toUpperCase()}`,
    licenseSource: 'grant',
    status: 'unused',
  }).limit(amount);
  if (!docs.length) return 0;
  await License.updateMany(
    { _id: { $in: docs.map((lic) => lic._id) }, status: 'unused' },
    { $set: { status: 'revoked', revokedReason: 'limit-reduced' } }
  );
  await invalidateDealerQuota();
  return docs.length;
}

/**
 * Release the device's bound license when the device mode no longer matches
 * the license product (mode switch). The license returns to the owner's
 * 'unused' pool; the device is deactivated until a matching license is
 * claimed. Returns true when a license was released.
 */
export async function releaseMismatchedLicense(device: any): Promise<boolean> {
  if (!device.licenseId) return false;
  const lic = await License.findById(device.licenseId);
  if (!lic || (lic.status !== 'active' && lic.status !== 'expired')) return false;
  const product = await Product.findOne({ sku: lic.productSku }).select('mode').lean();
  if (!product || (product as any).mode === device.mode) return false;

  if (lic.licenseSource === 'comp') {
    // Comp licenses are admin-issued per-device — they must NEVER return to
    // the claimable pool. Revoke instead.
    lic.status = 'revoked';
    lic.revokedReason = 'mode-changed';
    await lic.save();
  } else {
    lic.status = 'unused';
    lic.boundDeviceId = undefined;
    lic.startsAt = null;
    lic.expiresAt = null;
    lic.graceEndsAt = null;
    await lic.save();
  }

  device.licenseId = undefined;
  device.licenseSource = undefined;
  if (device.activated) {
    device.activated = false;
    device.deactivatedReason = 'expired';
  }
  await refreshDealerTier(lic.ownerId);
  await invalidateDealerQuota();
  return true;
}

/**
 * Claim an unused license key for a device. Validates:
 *   - key exists and is 'unused'
 *   - product.mode matches the device's mode (cloudByos accepts only
 *     cloud-byos product; cloud accepts only cloud product)
 *   - license owner is in the device's owner scope (dealer tree or self)
 * On success: binds device, sets startsAt/expiresAt/graceEndsAt, syncs the
 * device's expiry fields, marks license 'active'.
 */
export async function claimLicense(
  licenseKey: string,
  device: any,
  scopeUserIds?: string[]
): Promise<ClaimResult> {
  const key = String(licenseKey || '').trim().toUpperCase();
  if (!key) return { ok: false, error: 'License key is required' };

  // One ACTIVE license per device. Buying more licenses is always allowed —
  // they stay 'unused' until claimed. A device whose current license is
  // expired/revoked (or past grace) may claim a new key; the stale binding
  // is cleared first so the old license can't double-count.
  if (device.licenseId) {
    const existing = await License.findById(device.licenseId);
    const stillValid =
      existing &&
      existing.status === 'active' &&
      (!existing.graceEndsAt || new Date(existing.graceEndsAt) > new Date());
    if (stillValid) {
      return { ok: false, error: 'Device already has an active license. Revoke it before claiming a new one.' };
    }
    // Stale binding — release it so the new claim can take over. The old
    // license must also be retired and unbound: leaving it 'active' with a
    // boundDeviceId would let the hourly sweep deactivate this device via
    // the stale pointer even after the new license is claimed.
    if (existing) {
      existing.boundDeviceId = undefined;
      if (existing.status === 'active') existing.status = 'expired';
      await existing.save();
    }
    device.licenseId = undefined;
    device.licenseSource = undefined;
  }

  const license = await License.findOne({ licenseKey: key });
  if (!license) return { ok: false, error: 'Invalid license key' };
  if (license.status !== 'unused') return { ok: false, error: `License is ${license.status}` };
  // Comp licenses are born 'active' and device-bound — never claimable.
  if (license.licenseSource === 'comp') {
    return { ok: false, error: 'This license cannot be claimed' };
  }

  const product = await Product.findOne({ sku: license.productSku });
  if (!product) return { ok: false, error: 'License product not found' };

  // Mode match: the product's mode must equal the device's mode.
  if (product.mode !== device.mode) {
    return { ok: false, error: `This license is for ${product.mode} mode, but the device is ${device.mode}` };
  }

  // Owner scope: license owner must be the device owner, the device creator,
  // or inside the dealer's customer tree.
  const ownerId = String(license.ownerId);
  const deviceOwner = String(device.assignedUserId || '');
  const deviceCreator = String(device.createdBy || '');
  const inScope =
    ownerId === deviceOwner ||
    ownerId === deviceCreator ||
    (Array.isArray(scopeUserIds) && scopeUserIds.includes(ownerId));
  if (!inScope) {
    return { ok: false, error: 'License does not belong to this device owner' };
  }

  // Compute validity window.
  const now = new Date();
  let expiresAt: Date | null = null;
  let graceEndsAt: Date | null = null;
  if (product.validityDays > 0) {
    const computed = computeExpiryFromDays(product.validityDays, product.graceDays, now);
    expiresAt = computed.expiresAt;
    graceEndsAt = computed.graceEndsAt;
  }

  // Atomic claim — the status:'unused' guard makes concurrent claims of the
  // same key safe: only the first request flips it to 'active'.
  const claimed = await License.findOneAndUpdate(
    { _id: license._id, status: 'unused' },
    {
      $set: {
        status: 'active',
        boundDeviceId: device._id,
        startsAt: now,
        expiresAt,
        graceEndsAt,
      },
    },
    { new: true }
  );
  if (!claimed) return { ok: false, error: 'License is no longer available' };

  // Sync device fields. Only the expiry sweep's deactivation is reversed —
  // an admin/manual/suspended deactivation must stay off until explicitly
  // re-enabled (same rule as renewDeviceLicense).
  const wasExpiredOff = device.deactivatedReason === 'expired';
  device.licenseId = license._id;
  device.licenseSource = toDeviceLicenseSource(license.licenseSource);
  device.expiresAt = expiresAt;
  device.graceEndsAt = graceEndsAt;
  device.graceDays = product.graceDays;
  // Claiming a license activates the device — unless it was deliberately
  // turned off for another reason (manual/suspended/fingerprint).
  if (wasExpiredOff || (!device.activated && !device.deactivatedReason)) {
    device.deactivatedReason = null;
    device.activated = true;
  }
  await device.save();
  // Activation may flip false→true — drop any cached inactive marker.
  await invalidateDeviceActive(device.deviceId);

  await invalidateDealerQuota();
  return { ok: true, license: claimed };
}

/**
 * Renew a device's license with a new unused key. The new validity window
 * starts at max(now, current expiry) so remaining paid time is never lost.
 * The old license is retired ('expired') and the new one is bound to the
 * device with renewedFromLicenseId pointing back — full audit trail.
 * Reactivates the device when it was auto-deactivated by the expiry sweep.
 */
export async function renewDeviceLicense(
  licenseKey: string,
  device: any,
  scopeUserIds?: string[]
): Promise<ClaimResult> {
  const key = String(licenseKey || '').trim().toUpperCase();
  if (!key) return { ok: false, error: 'License key is required' };

  if (!device.licenseId) {
    return { ok: false, error: 'Device has no license to renew. Claim a license first.' };
  }

  const oldLicense = await License.findById(device.licenseId);

  const license = await License.findOne({ licenseKey: key });
  if (!license) return { ok: false, error: 'Invalid license key' };
  if (license.status !== 'unused') return { ok: false, error: `License is ${license.status}` };
  if (license.licenseSource === 'comp') {
    return { ok: false, error: 'This license cannot be claimed' };
  }
  // A license can never renew itself.
  if (oldLicense && String(license._id) === String(oldLicense._id)) {
    return { ok: false, error: 'This is the license already bound to the device' };
  }

  const product = await Product.findOne({ sku: license.productSku });
  if (!product) return { ok: false, error: 'License product not found' };

  if (product.mode !== device.mode) {
    return { ok: false, error: `This license is for ${product.mode} mode, but the device is ${device.mode}` };
  }

  // Owner scope: same rule as claim — license owner must be the device owner,
  // the device creator, or inside the dealer's customer tree.
  const ownerId = String(license.ownerId);
  const deviceOwner = String(device.assignedUserId || '');
  const deviceCreator = String(device.createdBy || '');
  const inScope =
    ownerId === deviceOwner ||
    ownerId === deviceCreator ||
    (Array.isArray(scopeUserIds) && scopeUserIds.includes(ownerId));
  if (!inScope) {
    return { ok: false, error: 'License does not belong to this device owner' };
  }

  // New window starts where the old one ends (or now, whichever is later).
  const now = new Date();
  const oldExpiry = oldLicense?.expiresAt
    ? new Date(oldLicense.expiresAt)
    : device.expiresAt
      ? new Date(device.expiresAt)
      : null;
  const base = oldExpiry && oldExpiry > now ? oldExpiry : now;
  let expiresAt: Date | null = null;
  let graceEndsAt: Date | null = null;
  if (product.validityDays > 0) {
    const computed = computeExpiryFromDays(product.validityDays, product.graceDays, base);
    expiresAt = computed.expiresAt;
    graceEndsAt = computed.graceEndsAt;
  }

  // Atomic claim — same race guard as claimLicense.
  const claimed = await License.findOneAndUpdate(
    { _id: license._id, status: 'unused' },
    {
      $set: {
        status: 'active',
        boundDeviceId: device._id,
        startsAt: now,
        expiresAt,
        graceEndsAt,
        renewedFromLicenseId: oldLicense?._id,
      },
    },
    { new: true }
  );
  if (!claimed) return { ok: false, error: 'License is no longer available' };

  // Retire the previous license so it stops counting as active.
  if (oldLicense && (oldLicense.status === 'active' || oldLicense.status === 'expired')) {
    oldLicense.status = 'expired';
    await oldLicense.save();
  }

  // Only the expiry sweep's deactivation is reversed by a renewal — an
  // admin/suspended deactivation must stay off until explicitly re-enabled.
  const wasExpiredOff = device.deactivatedReason === 'expired';
  device.licenseId = license._id;
  device.licenseSource = toDeviceLicenseSource(license.licenseSource);
  device.expiresAt = expiresAt;
  device.graceEndsAt = graceEndsAt;
  device.graceDays = product.graceDays;
  if (wasExpiredOff || (!device.activated && !device.deactivatedReason)) {
    device.deactivatedReason = null;
    device.activated = true;
  }
  await device.save();
  // Activation may flip false→true — drop any cached inactive marker.
  await invalidateDeviceActive(device.deviceId);

  await invalidateDealerQuota();
  // Tier counts shift: one unused license consumed, one active retired.
  if (oldLicense?.ownerId) await refreshDealerTier(oldLicense.ownerId);
  await refreshDealerTier(claimed.ownerId);
  return { ok: true, license: claimed };
}

/** Revoke a license (refund, admin action). Bound device is deactivated. */
export async function revokeLicense(licenseId: string | object, reason: string): Promise<void> {
  const license = await License.findById(licenseId);
  if (!license || license.status === 'revoked') return;
  license.status = 'revoked';
  license.revokedReason = reason;
  await license.save();

  if (license.boundDeviceId) {
    const boundDevice = await Device.findById(license.boundDeviceId).select('deviceId').lean();
    await Device.updateOne(
      { _id: license.boundDeviceId },
      { $set: { activated: false, deactivatedReason: 'suspended', licenseId: null, licenseSource: null } }
    );
    if (boundDevice?.deviceId) await invalidateDeviceActive(boundDevice.deviceId);
  }
  await refreshDealerTier(license.ownerId);
  await invalidateDealerQuota();
}

/** Revoke all licenses belonging to an order (refund path).
 *  Batched: one license updateMany, one device updateMany, one tier refresh
 *  per owner, one quota invalidation — instead of N×(save+updateOne+recount). */
export async function revokeOrderLicenses(orderId: string | object, reason: string): Promise<number> {
  const licenses = await License.find({ orderId, status: { $in: ['unused', 'active'] } })
    .select('_id ownerId boundDeviceId status');
  if (!licenses.length) return 0;

  const licenseIds = licenses.map((lic) => lic._id);
  const boundDeviceIds = licenses
    .filter((lic) => lic.status === 'active' && lic.boundDeviceId)
    .map((lic) => lic.boundDeviceId);
  const ownerIds = [...new Set(licenses.map((lic) => String(lic.ownerId)))];

  // Atomic status flip — the status guard keeps already-revoked docs untouched.
  await License.updateMany(
    { _id: { $in: licenseIds }, status: { $in: ['unused', 'active'] } },
    { $set: { status: 'revoked', revokedReason: reason } }
  );

  // Deactivate every device bound to a revoked license (same fields as
  // revokeLicense's per-device update).
  if (boundDeviceIds.length) {
    await Device.updateMany(
      { _id: { $in: boundDeviceIds } },
      { $set: { activated: false, deactivatedReason: 'suspended', licenseId: null, licenseSource: null } }
    );
    const deactivated = await Device.find({ _id: { $in: boundDeviceIds } }).select('deviceId').lean();
    for (const d of deactivated) await invalidateDeviceActive(d.deviceId);
  }

  for (const ownerId of ownerIds) {
    await refreshDealerTier(ownerId);
  }
  await invalidateDealerQuota();
  return licenses.length;
}

/** Sweep: mark licenses past graceEndsAt as expired and deactivate devices.
 *  Batched: one license updateMany + one device updateMany + one quota
 *  invalidation (was per-license save + per-device updateOne). */
export async function sweepExpiredLicenses(): Promise<number> {
  const now = new Date();
  const expired = await License.find({
    status: 'active',
    graceEndsAt: { $ne: null, $lt: now },
  }).select('_id boundDeviceId');
  if (!expired.length) return 0;

  const licenseIds = expired.map((lic) => lic._id);
  const boundDeviceIds = expired
    .map((lic) => lic.boundDeviceId)
    .filter((id): id is NonNullable<typeof id> => !!id);

  await License.updateMany(
    { _id: { $in: licenseIds }, status: 'active' },
    { $set: { status: 'expired' } }
  );

  // Only deactivate devices still bound to one of the swept licenses —
  // same guard as the old per-license {_id, licenseId} filter: a device
  // that re-claimed a newer license points at a different licenseId and
  // must stay on.
  if (boundDeviceIds.length) {
    await Device.updateMany(
      { _id: { $in: boundDeviceIds }, licenseId: { $in: licenseIds } },
      { $set: { activated: false, deactivatedReason: 'expired' } }
    );
    // Only devices still bound to a swept license were deactivated — resolve
    // their deviceId strings for the active-cache invalidation.
    const deactivated = await Device.find({
      _id: { $in: boundDeviceIds },
      licenseId: { $in: licenseIds },
    }).select('deviceId').lean();
    for (const d of deactivated) await invalidateDeviceActive(d.deviceId);
  }

  await invalidateDealerQuota();
  return expired.length;
}
