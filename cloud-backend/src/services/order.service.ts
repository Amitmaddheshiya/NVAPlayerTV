import mongoose from 'mongoose';
import Order, { IOrder } from '../models/Order';
import License from '../models/License';
import AuditLog from '../models/AuditLog';
import { getPriceQuote } from './pricing.service';
import { generateLicensesForOrder, revokeOrderLicenses } from './license.service';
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

/** Admin confirms payment → order paid + licenses generated. */
export async function confirmOrder(orderId: string, adminId: string, transactionRef?: string): Promise<{ ok: boolean; error?: string; order?: IOrder; licenseWarning?: string }> {
  const order = await Order.findById(orderId);
  if (!order) return { ok: false, error: 'Order not found' };
  if (order.status === 'paid') {
    // Idempotent recovery: a previous confirm may have crashed after marking
    // paid but before all licenses were written. Top up any missing licenses
    // and return success instead of erroring forever.
    await generateLicensesForOrder(order);
    await invalidateDealerQuota();
    const licenseWarning = await verifyOrderLicenses(order);
    return { ok: true, order, licenseWarning: licenseWarning || undefined };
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
  return { ok: true, order, licenseWarning: licenseWarning || undefined };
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
