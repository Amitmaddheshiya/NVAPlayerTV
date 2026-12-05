import mongoose, { Document, Schema, Types } from 'mongoose';

/**
 * License — a per-device entitlement key issued from a paid Order (or comp/
 * grant for admin-issued freebies). One license = one device slot for one
 * mode. The licenseKey is claimed once at device activation; it can never
 * be reused on a second device.
 */
export type LicenseStatus = 'unused' | 'active' | 'expired' | 'revoked' | 'suspended';
export type LicenseSource = 'purchased' | 'comp' | 'grant';

export interface ILicense extends Document {
  licenseKey: string;
  productSku: string;
  orderId?: Types.ObjectId;
  /** Dealer (or future direct user) who owns this license pool entry. */
  ownerId: Types.ObjectId;
  /** Optional customer the license is earmarked for. */
  assignedUserId?: Types.ObjectId;
  boundDeviceId?: Types.ObjectId;
  status: LicenseStatus;
  pricePaid: number;
  discountPct: number;
  tierAtPurchase: string;
  licenseSource: LicenseSource;
  startsAt?: Date | null;
  expiresAt?: Date | null;
  graceEndsAt?: Date | null;
  renewedFromLicenseId?: Types.ObjectId;
  revokedReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const LicenseSchema = new Schema<ILicense>(
  {
    licenseKey: { type: String, required: true, unique: true, index: true },
    productSku: { type: String, required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    // No field-level index on ownerId — the {ownerId,productSku,status}
    // compound below covers ownerId-prefix queries.
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    assignedUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    boundDeviceId: { type: Schema.Types.ObjectId, ref: 'Device' },
    status: { type: String, enum: ['unused', 'active', 'expired', 'revoked', 'suspended'], default: 'unused', index: true },
    pricePaid: { type: Number, default: 0, min: 0 },
    discountPct: { type: Number, default: 0, min: 0, max: 100 },
    tierAtPurchase: { type: String, default: 'standard' },
    licenseSource: { type: String, enum: ['purchased', 'comp', 'grant'], default: 'purchased' },
    startsAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    graceEndsAt: { type: Date, default: null },
    renewedFromLicenseId: { type: Schema.Types.ObjectId, ref: 'License' },
    revokedReason: { type: String, trim: true },
  },
  { timestamps: true }
);

// Fast per-owner/per-sku pool counts used by entitlement checks.
LicenseSchema.index({ ownerId: 1, productSku: 1, status: 1 });
LicenseSchema.index({ boundDeviceId: 1 });
LicenseSchema.index({ expiresAt: 1 }); // expiry sweep

export default mongoose.model<ILicense>('License', LicenseSchema);
