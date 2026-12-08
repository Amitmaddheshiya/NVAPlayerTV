import mongoose from 'mongoose';
import Order, { IOrder } from '../models/Order';
import License from '../models/License';
import Device from '../models/Device';
import AuditLog from '../models/AuditLog';
import { getPriceQuote } from './pricing.service';
import { generateLicensesForOrder, revokeOrderLicenses, claimLicense } from './license.service';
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
            }
          : undefined,
        createdBy: input.buyerId,
      });
    } catch (err: any) {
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
      // Keep customer details fresh; mode follows what was paid for.
      device.name = String(act.deviceName || act.businessName || device.name || deviceId).trim().slice(0, 120);
      if (['lan', 'cloud', 'usb', 'adminOnly'].includes(mode)) device.mode = mode as any;
      if (!device.assignedUserId) device.assignedUserId = order.buyerId;
      if (act.businessName) device.contactName = String(act.businessName).trim().slice(0, 160);
      if (act.mobile) device.mobileNo = String(act.mobile).trim().slice(0, 20);
      if (act.location) device.location = String(act.location).trim().slice(0, 160);
      await device.save();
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

  order.status = 'paid';
  order.paidAt = new Date();
  order.paidBy = new mongoose.Types.ObjectId(adminId);
  if (transactionRef) order.paymentRef = String(transactionRef).trim().slice(0, 120);
  await order.save();

  await generateLicensesForOrder(order);
  await invalidateDealerQuota();
  const licenseWarning = await verifyOrderLicenses(order);
  const activation = await activateOrderDevice(order);
  return { ok: true, order, licenseWarning: licenseWarning || undefined, activation };
}

/** Admin refunds a paid order → licenses revoked → bound devices deactivated. */
export async function refundOrder(orderId: string, adminId: string, reason: string): Promise<{ ok: boolean; error?: string; revoked?: number }> {
  const order = await Order.findById(orderId);
  if (!order) return { ok: false, error: 'Order not found' };
  if (order.status !== 'paid') return { ok: false, error: 'Only paid orders can be refunded' };

  const revoked = await revokeOrderLicenses(order._id, reason || 'refund');
  order.status = 'refunded';
  order.refundedAt = new Date();
  order.refundedBy = new mongoose.Types.ObjectId(adminId);
  order.refundReason = String(reason || '').trim().slice(0, 300) || undefined;
  await order.save();
  await invalidateDealerQuota();
  return { ok: true, revoked };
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
