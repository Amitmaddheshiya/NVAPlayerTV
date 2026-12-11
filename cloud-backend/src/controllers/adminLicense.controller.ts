import { Response } from 'express';
import mongoose from 'mongoose';
import { AuthRequest } from '../middleware/auth.middleware';
import Product from '../models/Product';
import Order from '../models/Order';
import License from '../models/License';
import User from '../models/User';
import Device from '../models/Device';
import AuditLog from '../models/AuditLog';
import GlobalConfig, { invalidateConfigCache } from '../models/GlobalConfig';
import { confirmOrder, getRefundPreview, refundSelectedLicenses } from '../services/order.service';
import { getDealerModeUsage, sanitizeModeLimits, getModeLimit, MODE_LIMIT_KEYS, invalidateDealerQuota } from '../utils/dealerModeQuota';
import { DEVICE_MODES, DeviceMode, isDeviceMode } from '../utils/deviceMode';
import { getDealerTier, getTierProgress, getTierThresholds, refreshDealerTier } from '../services/pricing.service';
import { getDealerScopeUserIds } from '../utils/dealerScope';
import { revokeUnusedGrantLicenses, countGrantLicenses, grantModeLicenses } from '../services/license.service';

// ── Products CRUD ────────────────────────────────────────────────────

export const getProducts = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { includeInactive } = req.query;
    // Hidden system-grant products (FREE-*) are never listed — they exist
    // only as license-backing records. adminOnly catalog products ARE shown
    // so admins can CRUD them.
    const filter: any = {
      isSystemGrant: { $ne: true },
      sku: { $not: /^FREE-/ },
      ...(includeInactive === 'true' ? {} : { isActive: true }),
    };
    const products = await Product.find(filter).sort({ sortOrder: 1, mrp: 1 }).lean();
    res.json({ products });
  } catch (error) {
    console.error('Get products error:', error);
    res.status(500).json({ error: 'Failed to fetch products' });
  }
};

export const createProduct = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { sku, name, mode, billingType, mrp, dealerDiscounts, graceDays, validityDays, isActive, sortOrder } = req.body || {};
    if (!sku || !name || !mode || !billingType || mrp === undefined) {
      res.status(400).json({ error: 'sku, name, mode, billingType and mrp are required' });
      return;
    }
    if (!isDeviceMode(mode)) {
      res.status(400).json({ error: 'Invalid mode for a product' });
      return;
    }
    if (!['one_time', 'annual', 'yearly'].includes(billingType)) {
      res.status(400).json({ error: 'billingType must be one_time, annual or yearly' });
      return;
    }
    const product = await Product.create({
      sku: String(sku).trim().toUpperCase(),
      name: String(name).trim(),
      mode,
      billingType,
      mrp: Math.max(0, Math.round(Number(mrp) || 0)),
      dealerDiscounts: {
        silver: Math.min(100, Math.max(0, Number(dealerDiscounts?.silver) || 0)),
        gold: Math.min(100, Math.max(0, Number(dealerDiscounts?.gold) || 0)),
        platinum: Math.min(100, Math.max(0, Number(dealerDiscounts?.platinum) || 0)),
      },
      graceDays: Math.min(90, Math.max(0, Math.round(Number(graceDays) || 7))),
      validityDays: Math.max(0, Math.round(Number(validityDays) || 0)),
      isActive: isActive !== false,
      sortOrder: Math.round(Number(sortOrder) || 0),
    });
    if (req.userId) {
      await AuditLog.create({
        userId: req.userId,
        action: 'product_create',
        targetType: 'product',
        targetId: String(product._id),
        details: { sku: product.sku, name: product.name, mode: product.mode, mrp: product.mrp },
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      }).catch((err) => console.error('Product audit log failed:', err));
    }
    res.status(201).json({ product });
  } catch (error: any) {
    if (error?.code === 11000) {
      res.status(409).json({ error: 'A product with this SKU already exists' });
      return;
    }
    console.error('Create product error:', error);
    res.status(500).json({ error: 'Failed to create product' });
  }
};

export const updateProduct = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const product = await Product.findById(req.params.id);
    if (!product) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }
    const { name, mode, billingType, mrp, dealerDiscounts, graceDays, validityDays, isActive, sortOrder } = req.body || {};
    if (name !== undefined) product.name = String(name).trim();
    if (mode !== undefined) {
      if (!isDeviceMode(mode)) {
        res.status(400).json({ error: 'Invalid mode for a product' });
        return;
      }
      product.mode = mode;
    }
    if (billingType !== undefined) {
      if (!['one_time', 'annual', 'yearly'].includes(billingType)) {
        res.status(400).json({ error: 'billingType must be one_time, annual or yearly' });
        return;
      }
      product.billingType = billingType;
    }
    if (mrp !== undefined) product.mrp = Math.max(0, Math.round(Number(mrp) || 0));
    if (dealerDiscounts !== undefined) {
      product.dealerDiscounts = {
        silver: Math.min(100, Math.max(0, Number(dealerDiscounts.silver) || 0)),
        gold: Math.min(100, Math.max(0, Number(dealerDiscounts.gold) || 0)),
        platinum: Math.min(100, Math.max(0, Number(dealerDiscounts.platinum) || 0)),
      };
    }
    if (graceDays !== undefined) product.graceDays = Math.min(90, Math.max(0, Math.round(Number(graceDays) || 0)));
    if (validityDays !== undefined) product.validityDays = Math.max(0, Math.round(Number(validityDays) || 0));
    if (isActive !== undefined) product.isActive = !!isActive;
    if (sortOrder !== undefined) product.sortOrder = Math.round(Number(sortOrder) || 0);
    await product.save();
    if (req.userId) {
      await AuditLog.create({
        userId: req.userId,
        action: 'product_update',
        targetType: 'product',
        targetId: String(product._id),
        details: { sku: product.sku, name: product.name, mode: product.mode, mrp: product.mrp, isActive: product.isActive },
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      }).catch((err) => console.error('Product audit log failed:', err));
    }
    res.json({ product });
  } catch (error) {
    console.error('Update product error:', error);
    res.status(500).json({ error: 'Failed to update product' });
  }
};

export const deleteProduct = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const product = await Product.findById(req.params.id);
    if (!product) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }
    // System-grant products (FREE-*) back live grant licenses — never deletable.
    if (product.isSystemGrant || String(product.sku).startsWith('FREE-')) {
      res.status(400).json({ error: 'System grant products cannot be deleted' });
      return;
    }
    // Hard delete is only safe when no license references this SKU — claim
    // resolves the product by sku, so deleting it would orphan live keys.
    const licenseCount = await License.countDocuments({ productSku: product.sku });
    if (licenseCount > 0) {
      res.status(400).json({
        error: `Cannot delete — ${licenseCount} license(s) reference this product. Deactivate it instead.`,
      });
      return;
    }
    await Product.findByIdAndDelete(product._id);
    if (req.userId) {
      await AuditLog.create({
        userId: req.userId,
        action: 'product_delete',
        targetType: 'product',
        targetId: String(product._id),
        details: { sku: product.sku, name: product.name, mode: product.mode },
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      }).catch((err) => console.error('Product audit log failed:', err));
    }
    res.json({ success: true });
  } catch (error) {
    console.error('Delete product error:', error);
    res.status(500).json({ error: 'Failed to delete product' });
  }
};

// ── Tier thresholds ──────────────────────────────────────────────────

/** GET /admin/tier-thresholds — current silver/gold/platinum license-count thresholds + refund deduction %. */
export const getTierThresholdSettings = async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    const cfg: any = await (GlobalConfig as any).getConfig();
    res.json({
      thresholds: await getTierThresholds(),
      refundDeductionPct: Math.min(100, Math.max(0, Number(cfg?.refundDeductionPct ?? 30) || 0)),
    });
  } catch (error) {
    console.error('Get tier thresholds error:', error);
    res.status(500).json({ error: 'Failed to fetch tier thresholds' });
  }
};

/** PUT /admin/tier-thresholds — update silver/gold/platinum thresholds and/or refund deduction %. */
export const updateTierThresholdSettings = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { silver, gold, platinum, refundDeductionPct } = req.body || {};
    const clean = (v: unknown, fallback: number) => {
      const n = Math.trunc(Number(v));
      return Number.isFinite(n) && n >= 0 ? n : fallback;
    };
    const current = await getTierThresholds();
    const next = {
      silver: clean(silver, current.silver),
      gold: clean(gold, current.gold),
      platinum: clean(platinum, current.platinum),
    };
    // Thresholds must be strictly increasing — silver=0 would make every
    // dealer "silver" instantly, and inverted values break tier resolution.
    if (!(next.silver >= 1 && next.silver < next.gold && next.gold < next.platinum)) {
      res.status(400).json({
        error: 'Thresholds must satisfy 1 ≤ Silver < Gold < Platinum (e.g. 10 / 25 / 50)',
      });
      return;
    }
    const setFields: any = { tierThresholds: next };
    let nextDeduction: number | null = null;
    if (refundDeductionPct !== undefined) {
      const pct = Number(refundDeductionPct);
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
        res.status(400).json({ error: 'Refund deduction must be between 0 and 100' });
        return;
      }
      nextDeduction = Math.round(pct * 100) / 100;
      setFields.refundDeductionPct = nextDeduction;
    }
    await GlobalConfig.findOneAndUpdate(
      {},
      { $set: setFields },
      { upsert: true, new: true }
    );
    // findOneAndUpdate bypasses the getConfig() singleton cache — drop it so
    // refundDeductionPct/tierThresholds readers see the new values at once.
    invalidateConfigCache();
    await AuditLog.create({
      userId: req.userId,
      action: 'product_update',
      targetType: 'product',
      targetId: 'tier-thresholds',
      details: { previous: current, next, ...(nextDeduction !== null ? { refundDeductionPct: nextDeduction } : {}) },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json({ thresholds: next, ...(nextDeduction !== null ? { refundDeductionPct: nextDeduction } : {}) });
  } catch (error) {
    console.error('Update tier thresholds error:', error);
    res.status(500).json({ error: 'Failed to update tier thresholds' });
  }
};

// ── Orders ───────────────────────────────────────────────────────────

export const getOrders = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { status, buyerId, search, page = '1', limit = '20' } = req.query;
    const filter: any = {};
    if (status && ['pending', 'paid', 'refunded', 'cancelled'].includes(String(status))) filter.status = status;
    if (buyerId) filter.buyerId = buyerId;

    // Text search: orderNo / paymentRef on the order, or buyer email/businessName.
    const q = String(search || '').trim();
    let buyerMatchIds: any[] | null = null;
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ orderNo: rx }, { paymentRef: rx }];
      const matchedBuyers = await User.find({
        $or: [{ email: rx }, { businessName: rx }],
      }).select('_id').limit(200).lean();
      buyerMatchIds = matchedBuyers.map((b: any) => b._id);
      if (buyerMatchIds.length) filter.$or.push({ buyerId: { $in: buyerMatchIds } });
    }

    const lim = Math.min(100, parseInt(String(limit), 10) || 20);
    const skip = (Math.max(1, parseInt(String(page), 10) || 1) - 1) * lim;
    const [orders, total] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(lim).lean(),
      Order.countDocuments(filter),
    ]);
    // Populate buyer emails for display.
    const allBuyerIds = [...new Set(orders.map((o: any) => String(o.buyerId)))];
    const buyers = await User.find({ _id: { $in: allBuyerIds } }).select('email businessName role phone').lean();
    const buyerMap = new Map(buyers.map((b: any) => [String(b._id), b]));
    // QR-activation orders: attach the live device record so admin sees
    // whether the target TV is registered/activated without opening Devices.
    const actDeviceIds = [...new Set(
      orders.map((o: any) => String(o.activation?.deviceId || '')).filter(Boolean)
    )];
    const actDevices = actDeviceIds.length
      ? await Device.find({ deviceId: { $in: actDeviceIds } }).select('deviceId name mode activated deactivatedReason').lean()
      : [];
    const deviceMap = new Map(actDevices.map((d: any) => [String(d.deviceId), d]));
    const enriched = orders.map((o: any) => ({
      ...o,
      buyer: buyerMap.get(String(o.buyerId)) || null,
      activationDevice: o.activation?.deviceId ? (deviceMap.get(String(o.activation.deviceId)) || null) : null,
    }));
    res.json({ orders: enriched, total, page: parseInt(String(page), 10) || 1, totalPages: Math.ceil(total / lim) });
  } catch (error) {
    console.error('Get orders error:', error);
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
};

export const confirmOrderPayment = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { transactionRef } = req.body || {};
    const result = await confirmOrder(req.params.id, req.userId!, transactionRef);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    await AuditLog.create({
      userId: req.userId,
      action: 'confirm_order',
      targetType: 'order',
      targetId: req.params.id,
      details: { orderNo: result.order!.orderNo, totalAmount: result.order!.totalAmount, transactionRef },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json({ success: true, order: result.order, ...(result.licenseWarning ? { licenseWarning: result.licenseWarning } : {}), ...(result.activation ? { activation: result.activation } : {}) });
  } catch (error) {
    console.error('Confirm order error:', error);
    res.status(500).json({ error: 'Failed to confirm order' });
  }
};

/** GET /admin/orders/:id/refund-preview — every license on the order with
 *  per-license refund price (pricePaid − GlobalConfig deduction %). */
export const getOrderRefundPreview = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const result = await getRefundPreview(req.params.id);
    if (!result.ok) {
      res.status(404).json({ error: result.error });
      return;
    }
    res.json(result.preview);
  } catch (error) {
    console.error('Refund preview error:', error);
    res.status(500).json({ error: 'Failed to build refund preview' });
  }
};

/** POST /admin/orders/:id/refund — revoke admin-selected UNUSED licenses.
 *  Body: { licenseIds: string[], reason?: string }. Amount is computed
 *  server-side; the client never sends money figures. */
export const refundOrderLicenses = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { licenseIds, reason } = req.body || {};
    const result = await refundSelectedLicenses(req.params.id, licenseIds, req.userId!, String(reason || ''));
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    await AuditLog.create({
      userId: req.userId,
      action: 'refund_order',
      targetType: 'order',
      targetId: req.params.id,
      details: {
        reason,
        licenseIds: Array.isArray(licenseIds) ? licenseIds.length : 0,
        refundedCount: result.refundedCount,
        amount: result.amount,
        orderStatus: result.orderStatus,
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json({ success: true, amount: result.amount, refundedCount: result.refundedCount, orderStatus: result.orderStatus });
  } catch (error) {
    console.error('Refund order error:', error);
    res.status(500).json({ error: 'Failed to refund order' });
  }
};

/**
 * DELETE /admin/orders/:id — permanently remove an order record.
 * Safety rules (deep-checked, not just status):
 *  - 'paid' orders are NEVER deleted — money was received and never returned;
 *    the record is the only proof of that payment.
 *  - 'refunded' orders MAY be deleted by admin — the refund already settled
 *    the money back, so the record is cleanup, not a live financial trail.
 *    The live-license check below still applies.
 *  - Any order still referenced by a live license (unused/active/suspended)
 *    is blocked regardless of status — deleting it would orphan keys that a
 *    dealer could still claim.
 *  - pending / cancelled orders with no live licenses delete cleanly.
 */
export const deleteOrderPayment = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    if (order.status === 'paid') {
      // Paid orders are financial records — money came in and was never
      // returned. Refund it first; only then can the record be removed.
      res.status(400).json({ error: 'Paid orders cannot be deleted — they are financial records. Refund the order first.' });
      return;
    }
    const liveLicenses = await License.countDocuments({
      orderId: order._id,
      status: { $in: ['unused', 'active', 'suspended'] },
    });
    if (liveLicenses > 0) {
      res.status(400).json({
        error: `Cannot delete — ${liveLicenses} live license(s) still reference this order. Refund/revoke them first.`,
      });
      return;
    }
    const orderNo = order.orderNo;
    const totalAmount = order.totalAmount;
    const buyerId = order.buyerId;
    await Order.findByIdAndDelete(order._id);
    await AuditLog.create({
      userId: req.userId,
      action: 'delete_order',
      targetType: 'order',
      targetId: req.params.id,
      details: { orderNo, totalAmount, buyerId: String(buyerId), previousStatus: order.status },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    }).catch((err) => console.error('Delete order audit log failed:', err));
    res.json({ success: true });
  } catch (error) {
    console.error('Delete order error:', error);
    res.status(500).json({ error: 'Failed to delete order' });
  }
};

/**
 * DELETE /admin/licenses — bulk-delete selected license keys.
 * Body: { ids: string[] } (max 500).
 * Only 'unused', 'revoked' and 'expired' licenses with no bound device are
 * eligible — 'active'/'suspended' keys (and anything still bound to a device)
 * are ALWAYS skipped, so a dealer's live purchased keys can never be removed
 * through this endpoint. Skipped items are reported back so the UI can show
 * exactly what was protected.
 */
export const deleteLicenses = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (!ids.length) {
      res.status(400).json({ error: 'ids array is required' });
      return;
    }
    if (ids.length > 500) {
      res.status(400).json({ error: 'Maximum 500 licenses per request' });
      return;
    }
    const objectIds = ids
      .map((id: any) => (mongoose.Types.ObjectId.isValid(String(id)) ? new mongoose.Types.ObjectId(String(id)) : null))
      .filter(Boolean);
    if (!objectIds.length) {
      res.status(400).json({ error: 'No valid license ids provided' });
      return;
    }

    const licenses = await License.find({ _id: { $in: objectIds } }).select('licenseKey status boundDeviceId ownerId licenseSource productSku').lean();
    const foundIds = new Set(licenses.map((l: any) => String(l._id)));
    const missing = objectIds.filter((id: any) => !foundIds.has(String(id))).length;

    const eligible: any[] = [];
    const skipped: { licenseKey: string; status: string; reason: string }[] = [];
    for (const lic of licenses as any[]) {
      // Only LIVE statuses are protected. boundDeviceId on revoked/expired/
      // unused licenses is stale data from a previous binding — it must not
      // block cleanup, otherwise old revoked keys can never be deleted.
      if (lic.status === 'active' || lic.status === 'suspended') {
        skipped.push({ licenseKey: lic.licenseKey, status: lic.status, reason: 'license is live on a device' });
      } else if (lic.status === 'unused' && lic.licenseSource === 'purchased') {
        // Paid-but-unclaimed keys are customer assets — deleting them loses
        // money with no refund trail. Refund through the order flow first
        // (refund marks them 'revoked', which IS deletable below).
        skipped.push({ licenseKey: lic.licenseKey, status: lic.status, reason: 'paid license — refund through the order first' });
      } else {
        eligible.push(lic);
      }
    }

    let deleted = 0;
    if (eligible.length) {
      const result = await License.deleteMany({ _id: { $in: eligible.map((l) => l._id) } });
      deleted = result.deletedCount || 0;
      const ownerIds = [...new Set(eligible.map((l) => String(l.ownerId)))];
      await invalidateDealerQuota();
      // Grant/purchased pools feed tier + quota math — refresh cached tiers.
      await Promise.all(ownerIds.map((oid) => refreshDealerTier(oid).catch(() => {})));
    }

    await AuditLog.create({
      userId: req.userId,
      action: 'license_delete',
      targetType: 'license',
      targetId: `bulk:${deleted}`,
      details: {
        requested: objectIds.length,
        deleted,
        skipped: skipped.length,
        missing,
        sampleKeys: eligible.slice(0, 20).map((l) => l.licenseKey),
        skippedKeys: skipped.slice(0, 20),
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    }).catch((err) => console.error('License delete audit log failed:', err));

    res.json({ success: true, deleted, skipped, missing });
  } catch (error) {
    console.error('Delete licenses error:', error);
    res.status(500).json({ error: 'Failed to delete licenses' });
  }
};

// ── Dealer entitlements & grants ─────────────────────────────────────

/** GET /admin/dealers/:id/entitlements — usage vs free vs purchased per mode. */
export const getDealerEntitlementsAdmin = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const dealerId = req.params.id;
    const dealer = await User.findById(dealerId).select('email businessName role modeLimits tier deviceLimit').lean();
    if (!dealer || (dealer as any).role !== 'dealer') {
      res.status(404).json({ error: 'Dealer not found' });
      return;
    }
    const scopeIds = await getDealerScopeUserIds(dealerId);
    const usage = await getDealerModeUsage(dealerId, scopeIds);
    const modes = DEVICE_MODES.map((mode) => ({
      mode,
      used: usage[mode].used,
      purchased: usage[mode].purchased,
      granted: usage[mode].granted,
      comp: usage[mode].comp,
      effectiveLimit: usage[mode].limit,
      remaining: usage[mode].limit - usage[mode].used,
    }));
    const tier = await getDealerTier(dealerId);
    const progress = await getTierProgress(dealerId);
    res.json({ dealer, modes, tier, progress });
  } catch (error) {
    console.error('Admin dealer entitlements error:', error);
    res.status(500).json({ error: 'Failed to fetch entitlements' });
  }
};

/**
 * POST /admin/dealers/:id/grant — { mode, qty, note } → issues `qty`
 * admin-granted (free) LICENSES for the mode. They appear in the dealer's
 * license pool (GET /dealer/licenses), count toward mode quota, and are
 * claimed per-device like purchased keys. modeLimits is no longer written.
 */
export const grantDealerModeLimit = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const dealerId = req.params.id;
    const { mode, qty, note } = req.body || {};
    if (!isDeviceMode(mode) || mode === 'adminOnly') {
      res.status(400).json({ error: 'Invalid mode' });
      return;
    }
    const rawQty = Math.round(Number(qty));
    if (!Number.isFinite(rawQty) || rawQty < 1) {
      res.status(400).json({ error: 'qty must be a positive integer' });
      return;
    }
    const amount = Math.min(10000, rawQty);
    const dealer = await User.findById(dealerId);
    if (!dealer || dealer.role !== 'dealer') {
      res.status(404).json({ error: 'Dealer not found' });
      return;
    }

    // Grant = direct grant licenses (no order) — audited via AuditLog below.
    const granted = await grantModeLicenses(dealerId, mode, amount);
    if (!granted.ok) {
      res.status(400).json({ error: granted.error || 'Failed to issue grant licenses' });
      return;
    }

    await AuditLog.create({
      userId: req.userId,
      action: 'dealer_limit_grant',
      targetType: 'user',
      targetId: dealerId,
      details: { mode, qty: amount, note: String(note || '').slice(0, 200) },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json({ success: true, mode, granted: amount });
  } catch (error) {
    console.error('Grant mode limit error:', error);
    res.status(500).json({ error: 'Failed to grant limit' });
  }
};

/**
 * PATCH /admin/dealers/:id/mode-limits — direct set of per-mode free slots.
 * Implemented as license sync: legacy modeLimits are materialized into
 * grant licenses once, then the grant pool is grown/shrunk to the desired
 * total. modeLimits is zeroed afterwards — licenses are the source of truth.
 * Shrinking only revokes UNUSED grants; slots active on devices stay until
 * they expire (a warning is returned).
 */
export const setDealerModeLimits = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const dealerId = req.params.id;
    const sanitized = sanitizeModeLimits(req.body?.modeLimits);
    if (sanitized === null || sanitized === undefined) {
      res.status(400).json({ error: 'Invalid modeLimits. Each mode must be a non-negative integer.' });
      return;
    }
    const dealer = await User.findById(dealerId);
    if (!dealer || dealer.role !== 'dealer') {
      res.status(404).json({ error: 'Dealer not found' });
      return;
    }

    const warnings: string[] = [];
    for (const mode of MODE_LIMIT_KEYS) {
      if (mode === 'adminOnly') continue; // no licensable product for adminOnly
      const desired = Math.max(0, Math.trunc(Number((sanitized as any)[mode]) || 0));
      const legacy = getModeLimit(dealer, mode);
      const grants = await countGrantLicenses(dealerId, mode);

      // Materialize legacy free slots as grant licenses exactly once —
      // modeLimits is zeroed below so this cannot double-count on re-run.
      if (legacy > 0) {
        await grantModeLicenses(dealerId, mode, legacy);
      }
      const delta = desired - (grants + legacy);
      if (delta > 0) {
        await grantModeLicenses(dealerId, mode, delta);
      } else if (delta < 0) {
        const revoked = await revokeUnusedGrantLicenses(dealerId, mode, -delta);
        if (revoked < -delta) {
          warnings.push(`${mode}: ${-delta - revoked} slot(s) could not be removed — still active on devices`);
        }
      }
    }

    dealer.modeLimits = {} as any;
    await dealer.save();
    await invalidateDealerQuota();

    await AuditLog.create({
      userId: req.userId,
      action: 'dealer_limit_grant',
      targetType: 'user',
      targetId: dealerId,
      details: { modeLimits: sanitized, warnings },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json({ success: true, modeLimits: {}, warnings });
  } catch (error) {
    console.error('Set mode limits error:', error);
    res.status(500).json({ error: 'Failed to set mode limits' });
  }
};

/** GET /admin/licenses — all licenses (filter by owner/status). */
export const getAllLicenses = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { ownerId, status, search, page = '1', limit = '50' } = req.query;
    const filter: any = {};
    if (ownerId) filter.ownerId = ownerId;
    if (status && ['unused', 'active', 'expired', 'revoked', 'suspended'].includes(String(status))) filter.status = status;
    const q = String(search || '').trim();
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.licenseKey = rx;
    }
    const lim = Math.min(100, parseInt(String(limit), 10) || 50);
    const skip = (Math.max(1, parseInt(String(page), 10) || 1) - 1) * lim;
    const [licenses, total, byStatus] = await Promise.all([
      License.find(filter).sort({ createdAt: -1 }).skip(skip).limit(lim).lean(),
      License.countDocuments(filter),
      License.aggregate([
        { $match: filter.ownerId ? { ownerId: filter.ownerId } : {} },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
    ]);
    const statusCounts: Record<string, number> = {};
    for (const row of byStatus) statusCounts[row._id] = row.count;
    // Populate owner display info (same pattern as getOrders).
    const ownerIds = [...new Set(licenses.map((l: any) => String(l.ownerId)))];
    const owners = ownerIds.length
      ? await User.find({ _id: { $in: ownerIds } }).select('email businessName role').lean()
      : [];
    const ownerMap = new Map(owners.map((o: any) => [String(o._id), o]));
    const enriched = licenses.map((l: any) => ({ ...l, owner: ownerMap.get(String(l.ownerId)) || null }));
    res.json({ licenses: enriched, total, page: parseInt(String(page), 10) || 1, totalPages: Math.ceil(total / lim), statusCounts });
  } catch (error) {
    console.error('Get licenses error:', error);
    res.status(500).json({ error: 'Failed to fetch licenses' });
  }
};
