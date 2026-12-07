import mongoose, { Document, Schema } from 'mongoose';

export interface IUser extends Document {
  email: string;
  password: string;
  role: 'admin' | 'user' | 'sub-user' | 'dealer';
  phone?: string;
  city?: string;
  businessName?: string;
  assignedDevices: string[];
  subUserLimit: number;
  /** Dealer-only: max devices across the dealer's whole customer tree. 0 = unlimited. */
  deviceLimit: number;
  /** Dealer-only: LEGACY manual customer cap — no longer used; customer slots are license-derived (1 per valid cloud/cloudByos license). */
  userLimit: number;
  /** Dealer-only: per-mode device caps across the customer tree. Missing/0 = none allowed. */
  modeLimits?: {
    lan: number;
    cloud: number;
    cloudByos: number;
    usb: number;
    adminOnly: number;
  };
  /** Dealer branding logo filename (served via /api/branding/:file). Admins use GlobalConfig.logoUrl. */
  logoUrl?: string;
  /** Dealer brand text for the animated BrandLogo — falls back to businessName, then global logoText. */
  logoText?: string;
  /** Dealer tier auto-derived from active purchased license count (silver/gold/platinum). */
  tier?: 'standard' | 'silver' | 'gold' | 'platinum';
  /** Admin suspension — blocks login + API access; dealers also get tree devices deactivated. */
  suspended?: boolean;
  suspendedAt?: Date;
  suspendedBy?: mongoose.Types.ObjectId;
  suspensionReason?: string;
  /** Last self-service password change — enforces the 7-day cooldown. */
  passwordChangedAt?: Date;
  /** Consecutive failed login attempts — resets on success or admin/dealer password reset. */
  failedLoginAttempts?: number;
  /** Account frozen until this time after too many failed logins (GlobalConfig.loginMaxAttempts/loginLockoutMinutes). */
  lockedUntil?: Date;
  parentId?: mongoose.Types.ObjectId;
  permissions?: {
    devices?: boolean;
    groups?: boolean;
    library?: boolean;
    settings?: boolean;
    subUsers?: boolean;
  };
  resourceAccess?: {
    devices: string[];
    groups: string[];
  };
  storageUsed: number;
  currentMonthUpload: number;
  uploadUsageMonth?: string;
  monthlyUploadOps: number;
  monthlyAssignOps: number;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true },
    role: { type: String, enum: ['admin', 'user', 'sub-user', 'dealer'], default: 'user' },
    phone: { type: String, trim: true },
    city: { type: String, trim: true },
    businessName: { type: String, trim: true },
    assignedDevices: [{ type: String }],
    subUserLimit: { type: Number, default: 0, min: 0 },
    deviceLimit: { type: Number, default: 0, min: 0 },
    userLimit: { type: Number, default: 0, min: 0 },
    modeLimits: {
      lan: { type: Number, default: 0, min: 0 },
      cloud: { type: Number, default: 0, min: 0 },
      cloudByos: { type: Number, default: 0, min: 0 },
      usb: { type: Number, default: 0, min: 0 },
      adminOnly: { type: Number, default: 0, min: 0 },
    },
    logoUrl: { type: String, trim: true },
    logoText: { type: String, trim: true },
    tier: { type: String, enum: ['standard', 'silver', 'gold', 'platinum'], default: 'standard' },
    suspended: { type: Boolean, default: false },
    suspendedAt: { type: Date },
    suspendedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    suspensionReason: { type: String, trim: true },
    passwordChangedAt: { type: Date },
    failedLoginAttempts: { type: Number, default: 0, min: 0 },
    lockedUntil: { type: Date },
    parentId: { type: Schema.Types.ObjectId, ref: 'User' },
    permissions: {
      devices: { type: Boolean, default: true },
      groups: { type: Boolean, default: true },
      library: { type: Boolean, default: true },
      settings: { type: Boolean, default: true },
      subUsers: { type: Boolean, default: false },
    },
    resourceAccess: {
      devices: [{ type: String, trim: true }],
      groups: [{ type: String, trim: true }],
    },
    storageUsed: { type: Number, default: 0, min: 0 },
    currentMonthUpload: { type: Number, default: 0, min: 0 },
    uploadUsageMonth: { type: String, default: '' },
    monthlyUploadOps: { type: Number, default: 0, min: 0 },
    monthlyAssignOps: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
);

// {role:1} removed — covered by the {role:1,createdAt:-1} prefix below.
UserSchema.index({ role: 1, createdAt: -1 }); // Compound index for filtering by role and sorting by creation
UserSchema.index({ assignedDevices: 1 });
UserSchema.index({ parentId: 1 });
UserSchema.index({ createdAt: -1 });
// email:1 index is automatically created by unique: true, no need for explicit index

export default mongoose.model<IUser>('User', UserSchema);
