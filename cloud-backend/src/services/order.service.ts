import mongoose from 'mongoose';
import Order, { IOrder } from '../models/Order';
import License from '../models/License';
import Product from '../models/Product';
import Device from '../models/Device';
import User from '../models/User';
import AuditLog from '../models/AuditLog';
import { getPriceQuote, refreshDealerTier } from './pricing.service';
import { generateLicensesForOrder, claimLicense } from './license.service';
import GlobalConfig from '../models/GlobalConfig';
import { invalidateDealerQuota } from '../utils/dealerModeQuota';

let orderSeq = 0;

/** ORD-YYYY-NNNN — sequential per year, collision-safe via unique index retry. */
async function nextOrderNo(): Promise<string> {
  const year = new Date().getFullYear();
  for (let attempt = 0; attempt < 10; attempt++) {
    const count = await Order.countDocuments({ orderNo: { $regex: `^ORD-${year}-` } });
    const seq = String(count + 1 + attempt).padStart(4, '0');
    const candidate = `ORD-${year}-${seq}`;
    const exists = await Order.findOne({ orderNo: candidate }).lean();
    if (!exists) return candidate;
  }
  // Fallback: timestamp-based (still unique).
  return `ORD-${year}-${Date.now().toString(36).toUpperCase()}`;
}

export interface CreateOrderInput {
  buyerId: string;
  buyerRole: 'dealer' | 'user' | 'admin';
  items: { sku: string; qty: number }[];
  paymentRef?: string;
  /** Self-serve QR activation metadata — when present, confirming the order
   *  also upserts + activates the target device with the generated license. */
  activation?: {
    deviceId: string;
    deviceName?: string;
    businessName?: string;
    mobile?: string;
    location?: string;
    mode: string;
    /** Customer-declared payment ref — informational, see Order.activation. */
    paymentRef?: string;
  };
}

/** Hard caps — a single order can never mint an unbounded number of licenses. */
export const MAX_QTY_PER_ITEM = 100;
export const MAX_ORDER_QTY = 500;

/** Create a pending order with server-side price snapshot. */
export async function createOrder(input: CreateOrderInput): Promise<{ order?: IOrder; error?: string }> {
  if (!input.items?.length) return { error: 'Order must contain at least one item' };
  if (input.items.length > 20) return { error: 'Order can contain at most 20 line items' };

  let totalQty = 0;
  for (const i of input.items) {
    const qty = Math.trunc(Number(i.qty) || 0);
    if (qty < 1) return { error: `Invalid quantity for ${i.sku}` };
    if (qty > MAX_QTY_PER_ITEM) return { error: `Maximum ${MAX_QTY_PER_ITEM} licenses per product per order` };
    totalQty += qty;
  }
  if (totalQty > MAX_ORDER_QTY) return { error: `Maximum ${MAX_ORDER_QTY} licenses per order` };
  const quote = await getPriceQuote(input.buyerId, input.buyerRole, input.items, totalQty);
  if ('error' in quote) return { error: quote.error };

  // orderNo has a unique index; nextOrderNo's check-then-insert can still
  // race a concurrent order — retry with a fresh number on duplicate key.
  let order: IOrder | null = null;
  for (let attempt = 0; attempt < 3 && !order; attempt++) {
    const orderNo = await nextOrderNo();
    try {
      order = await Order.create({
        orderNo,
        buyerId: input.buyerId,
        buyerRole: input.buyerRole,
        items: quote.quotes.map((q) => ({
          productSku: q.product.sku,
          qty: q.qty,
          unitPrice: q.unitPrice,
          mode: q.product.mode,
          discountPct: q.discountPct,
          tierAtPurchase: q.tier,
        })),
        totalAmount: quote.total,
        currency: 'INR',
        status: 'pending',
        paymentRef: input.paymentRef ? String(input.paymentRef).trim().slice(0, 120) : undefined,
        activation: input.activation
          ? {
              deviceId: String(input.activation.deviceId).trim(),
              deviceName: input.activation.deviceName ? String(input.activation.deviceName).trim().slice(0, 120) : undefined,
              businessName: input.activation.businessName ? String(input.activation.businessName).trim().slice(0, 160) : undefined,
              mobile: input.activation.mobile ? String(input.activation.mobile).trim().slice(0, 20) : undefined,
              location: input.activation.location ? String(input.activation.location).trim().slice(0, 160) : undefined,
              mode: String(input.activation.mode).trim(),
              paymentRef: input.activation.paymentRef ? String(input.activation.paymentRef).trim().slice(0, 120) : undefined,
            }
          : undefined,
        createdBy: input.buyerId,
      });
    } catch (err: any) {
      // paymentRef unique-index violation is not an orderNo race — surface it.
      if (err?.code === 11000 && err?.keyPattern?.paymentRef) {
        return { error: 'This payment reference is already used by another order' };
      }
      if (err?.code !== 11000 || attempt === 2) throw err;
    }
  }

  return { order: order! };
}

/**
 * Post-generation verification: every paid order must have exactly
 * sum(items.qty) license docs. A shortfall means a crashed/partial write —
 * log loudly + audit so admin can re-run confirm (which tops up the deficit).
 */
async function verifyOrderLicenses(order: IOrder): Promise<string | null> {
  const expected = (order.items || []).reduce((s, i) => s + (Number(i.qty) || 0), 0);
  const actual = await License.countDocuments({ orderId: order._id });
  if (actual >= expected) return null;
  const msg = `Order ${order.orderNo}: expected ${expected} licenses, found ${actual} — re-confirm to top up`;
  console.error(`[order-verify] ${msg}`);
  try {
    await AuditLog.create({
      userId: order.paidBy || order.buyerId,
      action: 'suspicious_activity',
      targetType: 'order',
      targetId: String(order._id),
      details: { orderNo: order.orderNo, expectedLicenses: expected, actualLicenses: actual, issue: 'license_shortfall' },
    });
  } catch { /* audit failure must not break confirm */ }
  return msg;
}

/**
 * Self-serve QR activation: after an activation order is paid, upsert the
 * target device and claim the order's license onto it — the TV activates on
 * its next heartbeat/activation poll with no manual CMS step.
 * Idempotent: re-confirm skips when the device already holds this license.
 * Failures never break the confirm — they surface as activationError.
 */
async function activateOrderDevice(order: IOrder): Promise<{ activated: boolean; deviceId?: string; error?: string }> {
  const act = (order as any).activation;
  if (!act?.deviceId) return { activated: false };
  const deviceId = String(act.deviceId).trim();
  if (!deviceId) return { activated: false };

  try {
    const sku = String(order.items?.[0]?.productSku || '');
    // Prefer an unused license from this order; fall back to the already
    // active one (idempotent re-confirm path).
    let license = await License.findOne({ orderId: order._id, productSku: sku, status: 'unused' }).sort({ createdAt: 1 });
    if (!license) {
      license = await License.findOne({ orderId: order._id, productSku: sku, status: 'active' }).sort({ createdAt: 1 });
    }
    if (!license) return { activated: false, deviceId, error: 'No license found for this order' };

    const mode = String(act.mode || 'usb');
    let device = await Device.findOne({ deviceId });
    if (!device) {
      device = await Device.create({
        deviceId,
        name: String(act.deviceName || act.businessName || deviceId).trim().slice(0, 120),
        mode: ['lan', 'cloud', 'usb', 'adminOnly'].includes(mode) ? mode : 'usb',
        assignedUserId: order.buyerId,
        createdBy: order.buyerId,
        contactName: act.businessName ? String(act.businessName).trim().slice(0, 160) : undefined,
        mobileNo: act.mobile ? String(act.mobile).trim().slice(0, 20) : undefined,
        location: act.location ? String(act.location).trim().slice(0, 160) : undefined,
        activated: false,
      });
    } else {
      // Already live — a second order must never rewrite a running device.
      if ((device as any).activated) {
        return { activated: false, deviceId, error: 'Device is already activated' };
      }
      // Device owned by someone else (assignedUserId set and not this buyer):
      // leave every field untouched — the license claim below will fail the
      // owner-scope check anyway, and we must not clobber the real owner's
      // device details with attacker-supplied QR form data.
      const ownedByOther = !!device.assignedUserId && String(device.assignedUserId) !== String(order.buyerId);
      if (!ownedByOther) {
        // Keep customer details fresh; mode follows what was paid for — but
        // never change the mode of a device that already holds a license.
        device.name = String(act.deviceName || act.businessName || device.name || deviceId).trim().slice(0, 120);
        if (!device.licenseId && ['lan', 'cloud', 'usb', 'adminOnly'].includes(mode)) device.mode = mode as any;
        if (!device.assignedUserId) device.assignedUserId = order.buyerId;
        if (act.businessName) device.contactName = String(act.businessName).trim().slice(0, 160);
        if (act.mobile) device.mobileNo = String(act.mobile).trim().slice(0, 20);
        if (act.location) device.location = String(act.location).trim().slice(0, 160);
        await device.save();
      }
    }

    // Keep the denormalized User.assignedDevices list in sync — the Admin
    // Users page device count reads it (Device.assignedUserId is the real
    // ownership field used everywhere else). Only credit the buyer when the
    // device actually ended up assigned to them — never for a device owned
    // by someone else (ownedByOther path leaves assignedUserId untouched).
    const finalOwnerId = device.assignedUserId ? String(device.assignedUserId) : null;
    if (finalOwnerId && finalOwnerId === String(order.buyerId)) {
      await User.findByIdAndUpdate(order.buyerId, { $addToSet: { assignedDevices: deviceId } });
    }

    if (license.status === 'active' && String(license.boundDeviceId) === String(device._id)) {
      return { activated: true, deviceId }; // already claimed — idempotent
    }
    if (license.status === 'active') {
      return { activated: false, deviceId, error: 'License already bound to another device' };
    }

    const claim = await claimLicense(license.licenseKey, device);
    if (!claim.ok) return { activated: false, deviceId, error: claim.error };
    return { activated: true, deviceId };
  } catch (err: any) {
    console.error(`[order-activate] Order ${(order as any).orderNo} device ${deviceId}:`, err?.message || err);
    return { activated: false, deviceId, error: err?.message || 'Activation failed' };
  }
}

/** Admin confirms payment → order paid + licenses generated. */
export async function confirmOrder(orderId: string, adminId: string, transactionRef?: string): Promise<{ ok: boolean; error?: string; order?: IOrder; licenseWarning?: string; activation?: { activated: boolean; deviceId?: string; error?: string } }> {
  const order = await Order.findById(orderId);
  if (!order) return { ok: false, error: 'Order not found' };
  if (order.status === 'paid') {
    // Idempotent recovery: a previous confirm may have crashed after marking
    // paid but before all licenses were written. Top up any missing licenses
    // and return success instead of erroring forever.
    await generateLicensesForOrder(order);
    await invalidateDealerQuota();
    const licenseWarning = await verifyOrderLicenses(order);
    const activation = await activateOrderDevice(order);
    return { ok: true, order, licenseWarning: licenseWarning || undefined, activation };
  }
  if (order.status !== 'pending') return { ok: false, error: `Order is already ${order.status}` };

  // One transaction reference can fund exactly one order — a reused UPI/txn
  // ID on a second order is either an admin mistake or fraud.
  const ref = transactionRef ? String(transactionRef).trim().slice(0, 120) : '';
  if (ref) {
    const dup = await Order.countDocuments({ paymentRef: ref, status: 'paid', _id: { $ne: order._id } });
    if (dup > 0) {
      return { ok: false, error: 'This transaction reference is already used by another paid order' };
    }
  }

  order.status = 'paid';
  order.paidAt = new Date();
  order.paidBy = new mongoose.Types.ObjectId(adminId);
  if (ref) order.paymentRef = ref;
  try {
    await order.save();
  } catch (err: any) {
    // Unique paymentRef index — a concurrent confirm claimed this reference
    // between our check and save. Revert the status flip and report.
    if (err?.code === 11000 && err?.keyPattern?.paymentRef) {
      order.status = 'pending';
      order.paidAt = null;
      order.paidBy = undefined;
      return { ok: false, error: 'This transaction reference is already used by another paid order' };
    }
    throw err;
  }

  await generateLicensesForOrder(order);
  await invalidateDealerQuota();
  const licenseWarning = await verifyOrderLicenses(order);
  const activation = await activateOrderDevice(order);
  return { ok: true, order, licenseWarning: licenseWarning || undefined, activation };
}

/** Refunds are only allowed within this many days of payment confirmation. */
export const REFUND_WINDOW_DAYS = 7;
/** Hard cap on licenses refundable in one request. */
export const MAX_REFUND_LICENSES = 500;

const refundDeductionPct = async (): Promise<number> => {
  const cfg: any = await (GlobalConfig as any).getConfig();
  const pct = Number(cfg?.refundDeductionPct);
  if (!Number.isFinite(pct)) return 30;
  return Math.min(100, Math.max(0, pct));
};

/** Per-license refund = stored purchase price minus the configured deduction. */
const licenseRefundAmount = (pricePaid: number, deductionPct: number): number =>
  Math.round(Number(pricePaid || 0) * (1 - deductionPct / 100));

/**
 * Refund preview for the admin refund page: every license on the order with
 * its status, purchase price and computed refund price, plus the order-level
 * refund-window state. Amounts are computed server-side — the client never
 * sends money figures.
 */
export async function getRefundPreview(orderId: string): Promise<{ ok: boolean; error?: string; preview?: any }> {
  const order = await Order.findById(orderId).lean();
  if (!order) return { ok: false, error: 'Order not found' };

  const deductionPct = await refundDeductionPct();
  const licenses = await License.find({ orderId: order._id })
    .select('licenseKey productSku status pricePaid tierAtPurchase licenseSource createdAt boundDeviceId')
    .sort({ createdAt: 1 })
    .lean();

  const skus = [...new Set(licenses.map((l: any) => String(l.productSku)))];
  const products = await Product.find({ sku: { $in: skus } }).select('sku name mode').lean();
  const productBySku = new Map(products.map((p: any) => [String(p.sku), p]));

  const now = new Date();
  const paidAt = order.paidAt ? new Date(order.paidAt) : null;
  const windowEndsAt = paidAt ? new Date(paidAt.getTime() + REFUND_WINDOW_DAYS * 24 * 60 * 60 * 1000) : null;
  const windowOpen = !!paidAt && now <= windowEndsAt!;

  const items = licenses.map((l: any) => {
    const product: any = productBySku.get(String(l.productSku));
    const refundable = l.status === 'unused' && l.licenseSource === 'purchased';
    const refundAmount = refundable ? licenseRefundAmount(l.pricePaid, deductionPct) : 0;
    return {
      licenseId: String(l._id),
      licenseKey: l.licenseKey,
      sku: l.productSku,
      productName: product?.name || l.productSku,
      mode: product?.mode || '',
      status: l.status,
      licenseSource: l.licenseSource || 'purchased',
      pricePaid: Number(l.pricePaid || 0),
      tierAtPurchase: l.tierAtPurchase || null,
      refundAmount,
      refundable,
      createdAt: l.createdAt,
      boundDeviceId: l.boundDeviceId ? String(l.boundDeviceId) : null,
    };
  });

  const refundableCount = items.filter((i) => i.refundable).length;
  const totalRefund = items.reduce((sum, i) => sum + i.refundAmount, 0);

  return {
    ok: true,
    preview: {
      order: {
        id: String(order._id),
        orderNo: order.orderNo,
        status: order.status,
        totalAmount: order.totalAmount,
        paidAt: order.paidAt || null,
        refundWindowEndsAt: windowEndsAt,
        refundWindowOpen: windowOpen,
        refundedAmount: Number((order as any).refundedAmount || 0),
        refunds: (order as any).refunds || [],
        buyerId: String(order.buyerId),
      },
      deductionPct,
      licenses: items,
      refundableCount,
      totalRefund,
    },
  };
}

/**
 * Refund admin-selected UNUSED licenses of a paid order. Only licenses the
 * admin picked are revoked — active/used licenses and their devices are
 * never touched. The refund amount is computed here from each license's
 * stored pricePaid minus the CURRENT GlobalConfig deduction %, so the
 * client can never influence the payout.
 */
export async function refundSelectedLicenses(
  orderId: string,
  licenseIds: string[],
  adminId: string,
  reason: string
): Promise<{ ok: boolean; error?: string; amount?: number; refundedCount?: number; orderStatus?: string }> {
  if (!Array.isArray(licenseIds) || !licenseIds.length) {
    return { ok: false, error: 'Select at least one license to refund' };
  }
  if (licenseIds.length > MAX_REFUND_LICENSES) {
    return { ok: false, error: `Maximum ${MAX_REFUND_LICENSES} licenses per refund` };
  }
  const ids = [...new Set(licenseIds.map((id) => String(id).trim()).filter(Boolean))];
  if (!ids.length || ids.some((id) => !mongoose.Types.ObjectId.isValid(id))) {
    return { ok: false, error: 'Invalid license selection' };
  }

  const order = await Order.findById(orderId);
  if (!order) return { ok: false, error: 'Order not found' };
  if (order.status !== 'paid') return { ok: false, error: 'Only paid orders can be refunded' };

  const paidAt = order.paidAt ? new Date(order.paidAt) : null;
  if (!paidAt || Date.now() > paidAt.getTime() + REFUND_WINDOW_DAYS * 24 * 60 * 60 * 1000) {
    return { ok: false, error: `Refund window closed — orders can only be refunded within ${REFUND_WINDOW_DAYS} days of payment` };
  }

  const objectIds = ids.map((id) => new mongoose.Types.ObjectId(id));
  const licenses = await License.find({ _id: { $in: objectIds }, orderId: order._id })
    .select('_id status licenseSource pricePaid ownerId');
  if (licenses.length !== ids.length) {
    return { ok: false, error: 'One or more selected licenses do not belong to this order' };
  }

  // Only UNUSED purchased licenses are refundable. Active licenses are in
  // use on devices; comp/grant licenses were never paid for.
  const blocked = licenses.filter((l) => l.status !== 'unused' || l.licenseSource !== 'purchased');
  if (blocked.length) {
    return { ok: false, error: `${blocked.length} selected license(s) are not refundable (in use, expired, revoked, or not purchased)` };
  }

  const deductionPct = await refundDeductionPct();
  const amount = licenses.reduce((sum, l) => sum + licenseRefundAmount(l.pricePaid, deductionPct), 0);

  // Atomic flip — the status:'unused' guard means a concurrent claim or a
  // second admin refund cannot double-revoke the same license.
  const flipped = await License.updateMany(
    { _id: { $in: objectIds }, status: 'unused' },
    { $set: { status: 'revoked', revokedReason: `refund:${String(reason || 'admin').slice(0, 120)}` } }
  );
  if (flipped.modifiedCount !== licenses.length) {
    return { ok: false, error: 'Some licenses changed state during refund — refresh and retry' };
  }

  const remainingRefundable = await License.countDocuments({
    orderId: order._id,
    status: 'unused',
    licenseSource: 'purchased',
  });

  order.refunds = order.refunds || [];
  order.refunds.push({
    at: new Date(),
    by: new mongoose.Types.ObjectId(adminId),
    reason: String(reason || '').trim().slice(0, 300) || undefined,
    licenseIds: objectIds,
    licenseCount: licenses.length,
    amount,
    deductionPct,
  });
  order.refundedAmount = Number(order.refundedAmount || 0) + amount;
  if (remainingRefundable === 0) {
    order.status = 'refunded';
    order.refundedAt = new Date();
    order.refundedBy = new mongoose.Types.ObjectId(adminId);
    order.refundReason = String(reason || '').trim().slice(0, 300) || undefined;
  }
  await order.save();

  const ownerIds = [...new Set(licenses.map((l) => String(l.ownerId)))];
  for (const ownerId of ownerIds) {
    await refreshDealerTier(ownerId).catch(() => undefined);
  }
  await invalidateDealerQuota();

  return { ok: true, amount, refundedCount: licenses.length, orderStatus: order.status };
}

/** Buyer cancels their own pending order. */
export async function cancelOrder(orderId: string, buyerId: string): Promise<{ ok: boolean; error?: string }> {
  const order = await Order.findById(orderId);
  if (!order) return { ok: false, error: 'Order not found' };
  if (String(order.buyerId) !== String(buyerId)) return { ok: false, error: 'Not your order' };
  if (order.status !== 'pending') return { ok: false, error: `Order is already ${order.status}` };
  order.status = 'cancelled';
  await order.save();
  await AuditLog.create({
    userId: order.buyerId,
    action: 'cancel_order',
    targetType: 'order',
    targetId: String(order._id),
    details: { orderNo: order.orderNo, totalAmount: order.totalAmount, itemCount: (order.items || []).length },
  }).catch((err) => console.error('Cancel order audit log failed:', err));
  return { ok: true };
}
