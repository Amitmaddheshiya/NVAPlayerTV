import mongoose, { Document, Schema } from 'mongoose';

/**
 * Product — the sellable license catalog. Admin has full CRUD; dealers see
 * only isActive products with their tier-resolved prices (never MRP math
 * client-side).
 *
 * billingType:
 *   one_time — lifetime license (expiresAt = null)
 *   annual   — renews every 365 days
 *   yearly   — same as annual (kept for pricing-table clarity)
 */
export interface IProduct extends Document {
  sku: string;
  name: string;
  /** Device mode this product licenses. 'adminOnly' products exist for
   *  catalog completeness — they are never sellable or claimable. */
  mode: 'usb' | 'lan' | 'cloud' | 'cloudByos' | 'adminOnly';
  billingType: 'one_time' | 'annual' | 'yearly';
  /** MRP in INR rupees (integer). Dealers below Silver pay this. */
  mrp: number;
  /** Dealer discount percent per tier (0-100). */
  dealerDiscounts: { silver: number; gold: number; platinum: number };
  /** Days of grace after expiresAt before the device deactivates. */
  graceDays: number;
  /** License validity in days (365 for annual/yearly; 0 = lifetime). */
  validityDays: number;
  isActive: boolean;
  /** Hidden system product backing admin-granted (FREE-*) licenses.
   *  Never listed, never purchasable — exists only so grant licenses have
   *  a productSku to reference. */
  isSystemGrant: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

const ProductSchema = new Schema<IProduct>(
  {
    sku: { type: String, required: true, unique: true, trim: true, uppercase: true },
    name: { type: String, required: true, trim: true },
    mode: { type: String, enum: ['usb', 'lan', 'cloud', 'cloudByos', 'adminOnly'], required: true, index: true },
    billingType: { type: String, enum: ['one_time', 'annual', 'yearly'], required: true },
    mrp: { type: Number, required: true, min: 0 },
    dealerDiscounts: {
      silver: { type: Number, default: 0, min: 0, max: 100 },
      gold: { type: Number, default: 0, min: 0, max: 100 },
      platinum: { type: Number, default: 0, min: 0, max: 100 },
    },
    graceDays: { type: Number, default: 7, min: 0, max: 90 },
    validityDays: { type: Number, default: 0, min: 0 },
    isActive: { type: Boolean, default: true },
    isSystemGrant: { type: Boolean, default: false },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true }
);

/**
 * Query fragment matching only SELLABLE products — excludes hidden
 * system-grant products (isSystemGrant / legacy FREE-* sku prefix) and
 * adminOnly catalog entries. Use in every product list/quote/order path.
 */
export const SELLABLE_PRODUCT_FILTER = {
  isSystemGrant: { $ne: true },
  mode: { $ne: 'adminOnly' },
  sku: { $not: /^FREE-/ },
};

export default mongoose.model<IProduct>('Product', ProductSchema);
