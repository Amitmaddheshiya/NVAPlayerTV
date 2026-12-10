import mongoose, { Document, Schema, Types } from 'mongoose';

/**
 * Order — a dealer's (or future direct user's) license purchase request.
 * Payment is manual: the buyer places the order, admin verifies the bank/UPI
 * transfer and confirms; licenses are generated only on confirmation.
 *
 * priceSnapshot is embedded per line so later Product price edits never
 * change what an old order was charged.
 */
export type OrderStatus = 'pending' | 'paid' | 'refunded' | 'cancelled';

/** One partial-refund event: admin-selected unused licenses revoked and the
 *  refund amount computed server-side from each license's stored pricePaid
 *  minus the GlobalConfig refundDeductionPct at refund time. */
export interface IOrderRefund {
  at: Date;
  by: Types.ObjectId;
  reason?: string;
  licenseIds: Types.ObjectId[];
  licenseCount: number;
  amount: number;
  deductionPct: number;
}

export interface IOrderItem {
  productSku: string;
  qty: number;
  unitPrice: number;
  mode: string;
  discountPct?: number;
  tierAtPurchase?: string;
}

export interface IOrder extends Document {
  orderNo: string;
  buyerId: Types.ObjectId;
  buyerRole: 'dealer' | 'user' | 'admin';
  items: IOrderItem[];
  totalAmount: number;
  currency: string;
  status: OrderStatus;
  paymentRef?: string;
  paidAt?: Date | null;
  paidBy?: Types.ObjectId;
  refundReason?: string;
  refundedAt?: Date | null;
  refundedBy?: Types.ObjectId;
  /** Partial refund history — populated by license-level refunds. The order
   *  stays 'paid' while refundable licenses remain; 'refunded' only when
   *  every refundable license has been returned. */
  refunds: IOrderRefund[];
  /** Sum of all refund amounts paid out across partial refunds. */
  refundedAmount: number;
  /** True for admin-issued comp grants — a paid ₹0 order record created on
   *  behalf of a dealer so every license grant has an auditable order. */
  isAdminGrant: boolean;
  grantNote?: string;
  /** Self-serve QR activation request (POST /api/public/activate). When
   *  present, confirming the order also upserts + activates the device. */
  activation?: {
    deviceId: string;
    deviceName?: string;
    businessName?: string;
    mobile?: string;
    location?: string;
    mode: string;
    /** Customer-declared payment reference (UPI txn ID) — informational only,
     *  stored inside activation so it never hits the order.paymentRef unique
     *  index. Admin compares it against the real txn ref at confirm time. */
    paymentRef?: string;
  };
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const OrderItemSchema = new Schema<IOrderItem>(
  {
    productSku: { type: String, required: true },
    qty: { type: Number, required: true, min: 1 },
    unitPrice: { type: Number, required: true, min: 0 },
    mode: { type: String, required: true },
    discountPct: { type: Number, default: 0 },
    tierAtPurchase: { type: String },
  },
  { _id: false }
);

const OrderSchema = new Schema<IOrder>(
  {
    orderNo: { type: String, required: true, unique: true, index: true },
    // No field-level index on buyerId/status — the compound indexes below
    // ({buyerId,status} and {status,createdAt}) already cover those prefixes.
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    buyerRole: { type: String, enum: ['dealer', 'user', 'admin'], required: true },
    items: { type: [OrderItemSchema], required: true },
    totalAmount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'INR' },
    status: { type: String, enum: ['pending', 'paid', 'refunded', 'cancelled'], default: 'pending' },
    paymentRef: { type: String, trim: true },
    paidAt: { type: Date, default: null },
    paidBy: { type: Schema.Types.ObjectId, ref: 'User' },
    refundReason: { type: String, trim: true },
    refundedAt: { type: Date, default: null },
    refundedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    refunds: {
      type: [new Schema<IOrderRefund>({
        at: { type: Date, required: true },
        by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        reason: { type: String, trim: true },
        licenseIds: { type: [Schema.Types.ObjectId], default: [] },
        licenseCount: { type: Number, default: 0 },
        amount: { type: Number, default: 0 },
        deductionPct: { type: Number, default: 0 },
      }, { _id: false })],
      default: [],
    },
    refundedAmount: { type: Number, default: 0, min: 0 },
    isAdminGrant: { type: Boolean, default: false },
    grantNote: { type: String, trim: true },
    activation: {
      deviceId: { type: String, trim: true },
      deviceName: { type: String, trim: true },
      businessName: { type: String, trim: true },
      mobile: { type: String, trim: true },
      location: { type: String, trim: true },
      mode: { type: String, trim: true },
      paymentRef: { type: String, trim: true },
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

OrderSchema.index({ buyerId: 1, status: 1 });
OrderSchema.index({ status: 1, createdAt: -1 });
// One payment reference = one order, enforced by the DB (not just app-level
// checks) so two concurrent confirms can't both win. Scoped to pending/paid:
// cancelled/refunded orders keep their ref for accounting but must not block
// a legitimate re-use of the reference on a new order.
OrderSchema.index(
  { paymentRef: 1 },
  {
    unique: true,
    partialFilterExpression: {
      paymentRef: { $type: 'string' },
      status: { $in: ['pending', 'paid'] },
    },
  }
);

export default mongoose.model<IOrder>('Order', OrderSchema);
