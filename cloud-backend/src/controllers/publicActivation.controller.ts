import { Request, Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import QRCode from 'qrcode';
import Product, { SELLABLE_PRODUCT_FILTER } from '../models/Product';
import Device from '../models/Device';
import User from '../models/User';
import Order from '../models/Order';
import env from '../config/env';
import { createOrder } from '../services/order.service';

/**
 * Public self-serve activation API — the QR code on the TV's activation
 * lock screen points here. No auth: the admin order-confirm is the gate,
 * nothing activates until payment is verified manually.
 *
 *   GET  /api/public/activate/products        — sellable usb/lan products + MRP
 *   GET  /api/public/activate/device/:id      — device registration status
 *   GET  /api/public/activate/qr.png?d=<id>   — QR PNG the APK displays
 *   POST /api/public/activate                 — create pending activation order
 */

/** Modes a customer may self-activate. Cloud is excluded (server cost);
 *  adminOnly has no player screen. 'lan-lifetime' is a UI pseudo-mode —
 *  the real mode is always 'lan'; the product SKU decides lifetime. */
const SELF_SERVE_MODES = new Set(['usb', 'lan']);

const normDeviceId = (v: unknown): string => String(v || '').trim();
const normText = (v: unknown, max: number): string => String(v || '').trim().slice(0, max);

/** GET /products — catalog for the activation form (public prices = MRP). */
export const getActivationProducts = async (_req: Request, res: Response): Promise<void> => {
  try {
    const products = await Product.find({
      ...SELLABLE_PRODUCT_FILTER,
      isActive: true,
      mode: { $in: ['usb', 'lan'] },
    })
      .select('sku name mode billingType mrp validityDays graceDays sortOrder')
      .sort({ sortOrder: 1, sku: 1 })
      .lean();
    res.json({
      products: products.map((p: any) => ({
        sku: p.sku,
        name: p.name,
        mode: p.mode,
        billingType: p.billingType,
        price: p.mrp,
        validityDays: p.validityDays,
        graceDays: p.graceDays,
        // Lifetime = one_time billing with no expiry — drives the
        // "LAN Lifetime" pseudo-mode grouping in the UI.
        isLifetime: p.billingType === 'one_time' && Number(p.validityDays) === 0,
      })),
    });
  } catch (error) {
    console.error('Activation products error:', error);
    res.status(500).json({ error: 'Failed to load products' });
  }
};

/** GET /device/:deviceId — is this TV already registered/activated? */
export const getActivationDevice = async (req: Request, res: Response): Promise<void> => {
  try {
    const deviceId = normDeviceId(req.params.id);
    if (!deviceId) {
      res.status(400).json({ error: 'deviceId is required' });
      return;
    }
    const device = await Device.findOne({ deviceId }).select('deviceId name mode activated deactivatedReason').lean();
    if (!device) {
      res.json({ exists: false, activated: false });
      return;
    }
    res.json({
      exists: true,
      activated: !!(device as any).activated,
      mode: (device as any).mode,
      name: (device as any).name,
      deactivatedReason: (device as any).deactivatedReason || null,
    });
  } catch (error) {
    console.error('Activation device lookup error:', error);
    res.status(500).json({ error: 'Failed to check device' });
  }
};

/** GET /qr.png?d=<deviceId> — QR the APK shows on the lock screen.
 *  Encodes {FRONTEND_URL}/activate?d=<deviceId>. */
export const getActivationQr = async (req: Request, res: Response): Promise<void> => {
  try {
    const deviceId = normDeviceId(req.query.d);
    if (!deviceId || deviceId.length > 120) {
      res.status(400).json({ error: 'Valid deviceId is required' });
      return;
    }
    const url = `${env.FRONTEND_URL.replace(/\/+$/, '')}/activate?d=${encodeURIComponent(deviceId)}`;
    const png = await QRCode.toBuffer(url, { type: 'png', width: 320, margin: 1, errorCorrectionLevel: 'M' });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(png);
  } catch (error) {
    console.error('Activation QR error:', error);
    res.status(500).json({ error: 'Failed to generate QR' });
  }
};

/** POST / — create a pending activation order. Admin confirm activates. */
export const createActivationOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    const deviceId = normDeviceId(req.body?.deviceId);
    const deviceName = normText(req.body?.deviceName, 120);
    const businessName = normText(req.body?.businessName, 160);
    const mobile = normText(req.body?.mobile, 20);
    const location = normText(req.body?.location, 160);
    const mode = normText(req.body?.mode, 20).toLowerCase();
    const productSku = normText(req.body?.productSku, 60).toUpperCase();
    // Optional customer-declared payment ref (UPI txn id) — stored inside
    // activation metadata, NOT order.paymentRef (unique index = admin-verified only).
    const paymentRef = normText(req.body?.paymentRef, 120);

    // ---- validation: every field required ----
    if (!deviceId) { res.status(400).json({ error: 'Device ID is required' }); return; }
    if (!deviceName) { res.status(400).json({ error: 'Device Name is required' }); return; }
    if (!businessName) { res.status(400).json({ error: 'Customer Business Name is required' }); return; }
    if (!/^\d{10}$/.test(mobile)) { res.status(400).json({ error: 'Valid 10-digit Mobile Number is required' }); return; }
    if (!location) { res.status(400).json({ error: 'Location is required' }); return; }
    if (!SELF_SERVE_MODES.has(mode)) { res.status(400).json({ error: 'Invalid playback mode' }); return; }
    if (!productSku) { res.status(400).json({ error: 'License Plan is required' }); return; }

    // ---- product must be sellable, active, and match the chosen mode ----
    const product = await Product.findOne({
      ...SELLABLE_PRODUCT_FILTER,
      sku: productSku,
      isActive: true,
    }).lean();
    if (!product) { res.status(400).json({ error: 'Selected plan is not available' }); return; }
    if ((product as any).mode !== mode) {
      res.status(400).json({ error: `Selected plan is for ${(product as any).mode} mode` });
      return;
    }

    // ---- device must not already be activated ----
    const existing = await Device.findOne({ deviceId }).select('activated deactivatedReason').lean();
    if (existing && (existing as any).activated) {
      res.status(409).json({ error: 'This device is already activated' });
      return;
    }

    // ---- one pending activation order per device ----
    // Pending orders older than the TTL are auto-cancelled first so an
    // abandoned/fake order can't block the device's real activation forever.
    const ACTIVATION_ORDER_TTL_MS = 72 * 60 * 60 * 1000;
    await Order.updateMany(
      { 'activation.deviceId': deviceId, status: 'pending', createdAt: { $lt: new Date(Date.now() - ACTIVATION_ORDER_TTL_MS) } },
      { $set: { status: 'cancelled' } }
    );
    const pending = await Order.findOne({
      'activation.deviceId': deviceId,
      status: 'pending',
    }).select('orderNo').lean();
    if (pending) {
      res.status(409).json({ error: `An activation request is already pending for this device (${(pending as any).orderNo})` });
      return;
    }

    // ---- find or create the customer user (keyed by mobile) ----
    // Self-serve customers get a real 'user' account so the license has an
    // owner and the device an assignee — same shape as admin-created users.
    let user = await User.findOne({ phone: mobile, role: 'user' }).select('_id').lean();
    if (!user) {
      const email = `mob-${mobile}@selfserve.local`;
      const password = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
      try {
        const created = await User.create({
          email,
          password,
          role: 'user',
          phone: mobile,
          businessName,
          city: location,
        });
        user = created.toObject() as any;
      } catch (err: any) {
        // Concurrent submit with same mobile — re-fetch.
        if (err?.code === 11000) {
          user = await User.findOne({ phone: mobile, role: 'user' }).select('_id').lean();
        }
        if (!user) throw err;
      }
    }
    if (!user) { res.status(500).json({ error: 'Failed to resolve customer account' }); return; }

    const result = await createOrder({
      buyerId: String((user as any)._id),
      buyerRole: 'user',
      items: [{ sku: productSku, qty: 1 }],
      activation: { deviceId, deviceName, businessName, mobile, location, mode, paymentRef: paymentRef || undefined },
    });
    if (result.error || !result.order) {
      res.status(400).json({ error: result.error || 'Failed to create order' });
      return;
    }

    res.status(201).json({
      success: true,
      orderNo: (result.order as any).orderNo,
      totalAmount: (result.order as any).totalAmount,
      message: 'Activation request submitted. It will go live once the admin confirms the payment.',
    });
  } catch (error) {
    console.error('Create activation order error:', error);
    res.status(500).json({ error: 'Failed to submit activation request' });
  }
};
