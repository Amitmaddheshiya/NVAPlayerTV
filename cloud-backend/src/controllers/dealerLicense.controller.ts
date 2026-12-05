import { Response } from 'express';
import mongoose from 'mongoose';
import { AuthRequest } from '../middleware/auth.middleware';
import Product, { SELLABLE_PRODUCT_FILTER } from '../models/Product';
import Order from '../models/Order';
import License from '../models/License';
import User from '../models/User';
import { getPriceQuote, getTierProgress, getTierThresholds } from '../services/pricing.service';
import { createOrder, cancelOrder } from '../services/order.service';
import { getDealerModeUsage } from '../utils/dealerModeQuota';
import { DEVICE_MODES } from '../utils/deviceMode';

/** GET /dealer/products — active products with dealer-resolved prices + tier. */
export const getDealerProducts = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    // Only sellable products — hidden FREE-* system grants and adminOnly
    // catalog entries never reach the dealer buy page.
    const products = await Product.find({ isActive: true, ...SELLABLE_PRODUCT_FILTER }).sort({ sortOrder: 1, mrp: 1 }).lean();
    // getTierProgress already resolves the tier — no second license count.
    const progress = await getTierProgress(req.userId!);
    const tier = progress.tier;
    const thresholds = await getTierThresholds();

    const data = products.map((p: any) => {
      const discountPct = tier === 'standard' ? 0 : Number(p.dealerDiscounts?.[tier] || 0);
      const unitPrice = Math.round(p.mrp * (1 - discountPct / 100));
      return {
        sku: p.sku,
        name: p.name,
        mode: p.mode,
        billingType: p.billingType,
        mrp: p.mrp,
        unitPrice,
        discountPct,
        graceDays: p.graceDays,
        validityDays: p.validityDays,
        // Per-tier discount % for this product — powers the tier table UI.
        tierDiscounts: {
          silver: Number(p.dealerDiscounts?.silver || 0),
          gold: Number(p.dealerDiscounts?.gold || 0),
          platinum: Number(p.dealerDiscounts?.platinum || 0),
        },
      };
    });

    res.json({ products: data, tier, progress, thresholds });
  } catch (error) {
    console.error('Dealer products error:', error);
    res.status(500).json({ error: 'Failed to fetch products' });
  }
};

/** POST /dealer/orders — create a pending order (price snapshot server-side). */
export const createDealerOrder = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { items, paymentRef } = req.body || {};
    if (!Array.isArray(items) || !items.length) {
      res.status(400).json({ error: 'items must be a non-empty array' });
      return;
    }
    const result = await createOrder({
      buyerId: req.userId!,
      buyerRole: 'dealer',
      items: items.map((i: any) => ({ sku: String(i.sku || ''), qty: Number(i.qty) || 1 })),
      paymentRef,
    });
    if (result.error) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(201).json({ order: result.order });
  } catch (error) {
    console.error('Create dealer order error:', error);
    res.status(500).json({ error: 'Failed to create order' });
  }
};

/** GET /dealer/orders — own orders. */
export const getDealerOrders = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { status, page = '1', limit = '20' } = req.query;
    const filter: any = { buyerId: req.userId };
    if (status && ['pending', 'paid', 'refunded', 'cancelled'].includes(String(status))) {
      filter.status = status;
    }
    const skip = (Math.max(1, parseInt(String(page), 10) || 1) - 1) * (parseInt(String(limit), 10) || 20);
    const [orders, total] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(parseInt(String(limit), 10) || 20).lean(),
      Order.countDocuments(filter),
    ]);
    res.json({ orders, total, page: parseInt(String(page), 10) || 1, totalPages: Math.ceil(total / (parseInt(String(limit), 10) || 20)) });
  } catch (error) {
    console.error('Dealer orders error:', error);
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
};

/** POST /dealer/orders/:id/cancel — cancel own pending order. */
export const cancelDealerOrder = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const result = await cancelOrder(req.params.id, req.userId!);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ success: true });
  } catch (error) {
    console.error('Cancel order error:', error);
    res.status(500).json({ error: 'Failed to cancel order' });
  }
};

/** GET /dealer/licenses — license pool summary + list. */
export const getDealerLicenses = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { status, page = '1', limit = '50' } = req.query;
    const filter: any = { ownerId: req.userId };
    if (status && ['unused', 'active', 'expired', 'revoked', 'suspended'].includes(String(status))) {
      filter.status = status;
    }
    const lim = Math.min(100, parseInt(String(limit), 10) || 50);
    const skip = (Math.max(1, parseInt(String(page), 10) || 1) - 1) * lim;
    const [licenses, total, byStatus, unusedBySkuRows] = await Promise.all([
      License.find(filter).sort({ createdAt: -1 }).skip(skip).limit(lim).lean(),
      License.countDocuments(filter),
      License.aggregate([
        { $match: { ownerId: new mongoose.Types.ObjectId(req.userId!) } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      // Unused keys grouped by SKU — powers the dashboard "keys ready to
      // claim" summary without shipping the whole pool to the client.
      License.aggregate([
        { $match: { ownerId: new mongoose.Types.ObjectId(req.userId!), status: 'unused' } },
        { $group: { _id: '$productSku', count: { $sum: 1 } } },
      ]),
    ]);
    const statusCounts: Record<string, number> = {};
    for (const row of byStatus) statusCounts[row._id] = row.count;
    const unusedBySku: Record<string, number> = {};
    for (const row of unusedBySkuRows) unusedBySku[row._id] = row.count;
    res.json({ licenses, total, page: parseInt(String(page), 10) || 1, totalPages: Math.ceil(total / lim), statusCounts, unusedBySku });
  } catch (error) {
    console.error('Dealer licenses error:', error);
    res.status(500).json({ error: 'Failed to fetch licenses' });
  }
};

/** GET /dealer/entitlements — per-mode free/purchased/used/effective. */
export const getDealerEntitlements = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const ids = req.scopeUserIds || [req.userId!];
    const usage = await getDealerModeUsage(req.userId!, ids);
    const modes = DEVICE_MODES.map((mode) => ({
      mode,
      used: usage[mode].used,
      purchased: usage[mode].purchased,
      granted: usage[mode].granted,
      comp: usage[mode].comp,
      effectiveLimit: usage[mode].limit,
      remaining: usage[mode].limit - usage[mode].used,
    }));
    const progress = await getTierProgress(req.userId!);
    res.json({ modes, tier: progress.tier, progress });
  } catch (error) {
    console.error('Dealer entitlements error:', error);
    res.status(500).json({ error: 'Failed to fetch entitlements' });
  }
};
