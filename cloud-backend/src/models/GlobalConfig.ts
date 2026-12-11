import mongoose, { Document, Schema } from 'mongoose';

export interface IGlobalConfig extends Document {
  monthlyUploadLimitGB: number;
  singleUploadLimitMB: number;
  storageLimitGB: number;
  monthlyUploadOpsLimit: number;
  monthlyAssignOpsLimit: number;
  maxDevicesPerUser: number;
  archivedMediaRetentionDays: number;
  apkVersion: string;
  apkUrl?: string;
  /** Devices below this semver MUST update (force prompt, non-dismissible). */
  apkMinVersion?: string;
  /** When true every device gets the update prompt regardless of version diff. */
  apkForceUpdate: boolean;
  /** Staged rollout — % of devices (stable hash of deviceId) that see the update. 0-100. */
  apkRolloutPercent: number;
  /** Global CMS logo filename served via /api/branding/:file (fallback when no dealer logo). */
  logoUrl?: string;
  /** Global brand text for the animated BrandLogo live-write (overrides per-page fallback). */
  logoText?: string;
  /** Public support contact shown in CMS sidebars/login — dealers & users call/mail for help. */
  supportPhone?: string;
  supportEmail?: string;
  /** When true, non-admin logins are rejected and non-admin mutations return 503. */
  maintenanceMode: boolean;
  maintenanceMessage?: string;
  /** Banner shown at the top of every CMS dashboard. Empty = hidden. */
  announcementText?: string;
  announcementType: 'info' | 'warning' | 'critical';
  /** Failed logins before the account locks (per-account, not per-IP). */
  loginMaxAttempts: number;
  /** How long a locked account stays frozen, in minutes. */
  loginLockoutMinutes: number;
  /** JWT lifetime for CMS logins, in hours (applies to NEW logins only). */
  sessionTimeoutHours: number;
  /** CMS idle-logout after this many minutes without activity. 0 = disabled. */
  sessionIdleMinutes: number;
  /** Auto-expiry defaults per device mode (days; 0 = no auto-expiry). Applied on device create/mode change when no manual expiry is set. */
  modeExpiryDays: { lan: number; cloud: number; usb: number; adminOnly: number };
  /** Dealer tier thresholds — min valid purchased licenses for silver/gold/platinum. */
  tierThresholds: { silver: number; gold: number; platinum: number };
  /** % deducted from a license's purchase price when it is refunded. 0-100. */
  refundDeductionPct: number;
  /** Default grace days applied when a device/user does not specify one. */
  defaultGraceDays: number;
  /** Upper bound for any grace-days value (device field, API input). */
  maxGraceDays: number;
  /** APK heartbeat interval in seconds — echoed on every heartbeat response so
   *  devices and the offline-detection threshold stay in sync. Fallback for
   *  modes not listed in modeHeartbeatSeconds. */
  deviceHeartbeatSeconds: number;
  /** Per-mode heartbeat cadence (seconds). Offline/local modes check in rarely;
   *  cloud mode stays frequent for real-time management. The heartbeat
   *  response echoes the value for the device's own mode and the offline
   *  sweep derives each device's threshold from the same map. */
  modeHeartbeatSeconds: { usb: number; lan: number; cloud: number; adminOnly: number };
  /** UPI ID used to auto-generate the payment QR on public/dealer pages. */
  paymentUpiId?: string;
  /** Payee name embedded in the UPI QR payload. */
  paymentPayeeName?: string;
  /** Free-text bank details (account, IFSC, GST) shown alongside the QR. */
  paymentBankDetails?: string;
  /** Free-text payment steps shown to customers/dealers. */
  paymentInstructions?: string;
  createdAt: Date;
  updatedAt: Date;
}

const GlobalConfigSchema = new Schema<IGlobalConfig>(
  {
    monthlyUploadLimitGB: { type: Number, default: 2 },
    singleUploadLimitMB: { type: Number, default: 500 },
    storageLimitGB: { type: Number, default: 1 },
    monthlyUploadOpsLimit: { type: Number, default: 100 },
    monthlyAssignOpsLimit: { type: Number, default: 15 },
    maxDevicesPerUser: { type: Number, default: 4 },
    archivedMediaRetentionDays: { type: Number, default: 30 },
    apkVersion: { type: String, default: '1.0.0' },
    apkUrl: { type: String },
    apkMinVersion: { type: String, trim: true },
    apkForceUpdate: { type: Boolean, default: false },
    apkRolloutPercent: { type: Number, default: 100, min: 0, max: 100 },
    logoUrl: { type: String, trim: true },
    logoText: { type: String, trim: true },
    supportPhone: { type: String, trim: true },
    supportEmail: { type: String, trim: true },
    maintenanceMode: { type: Boolean, default: false },
    maintenanceMessage: { type: String, trim: true },
    announcementText: { type: String, trim: true },
    announcementType: { type: String, enum: ['info', 'warning', 'critical'], default: 'info' },
    loginMaxAttempts: { type: Number, default: 5, min: 1 },
    loginLockoutMinutes: { type: Number, default: 15, min: 1 },
    sessionTimeoutHours: { type: Number, default: 168, min: 1 },
    sessionIdleMinutes: { type: Number, default: 30, min: 0 },
    modeExpiryDays: {
      lan: { type: Number, default: 365, min: 0 },
      cloud: { type: Number, default: 365, min: 0 },
      usb: { type: Number, default: 0, min: 0 },
      adminOnly: { type: Number, default: 0, min: 0 },
    },
    tierThresholds: {
      silver: { type: Number, default: 10, min: 0 },
      gold: { type: Number, default: 25, min: 0 },
      platinum: { type: Number, default: 50, min: 0 },
    },
    refundDeductionPct: { type: Number, default: 30, min: 0, max: 100 },
    defaultGraceDays: { type: Number, default: 3, min: 0, max: 365 },
    maxGraceDays: { type: Number, default: 30, min: 1, max: 365 },
    deviceHeartbeatSeconds: { type: Number, default: 900, min: 60, max: 3600 },
    modeHeartbeatSeconds: {
      usb: { type: Number, default: 86400, min: 60, max: 259200 },
      lan: { type: Number, default: 43200, min: 60, max: 259200 },
      cloud: { type: Number, default: 900, min: 60, max: 259200 },
      adminOnly: { type: Number, default: 900, min: 60, max: 259200 },
    },
    // Payment details shown on the public activation page and the dealer
    // buy-licenses page. paymentUpiId + paymentPayeeName feed the auto-
    // generated UPI QR; bankDetails/instructions are free text.
    paymentUpiId: { type: String, trim: true, default: 'patel.madhabhai79@kotak' },
    paymentPayeeName: { type: String, trim: true, default: '3 VIEW TRADE LLP' },
    paymentBankDetails: {
      type: String,
      trim: true,
      default: 'Bank Name: Kotak Mahendra Bank\nBank A/c. No. : 7246181470\nRTGS/IFSC Code : KKBK0000825\nGST No. : 24AADFZ0725E1ZI',
    },
    paymentInstructions: {
      type: String,
      trim: true,
      default: '1. Scan the QR with any UPI app (GPay/PhonePe/Paytm) or pay via net banking using the bank details.\n2. Pay the exact order amount.\n3. Copy the UPI Transaction ID / payment reference.\n4. Paste it in the payment reference field and submit.\n5. Your order activates once the admin verifies the payment.',
    },
  },
  { timestamps: true }
);

// Singleton pattern - only one document should exist.
// 30s in-memory cache: getConfig() runs on every quota check, upload and
// config read — caching avoids a Mongo round-trip per call. The cached doc
// is the same mongoose instance callers mutate+save, so writes stay
// consistent; worst case a failed save leaves unsaved values visible for
// ≤30s (admin-only write path, acceptable).
let configCache: any = null;
let configCacheAt = 0;
const CONFIG_CACHE_TTL_MS = 30 * 1000;

GlobalConfigSchema.statics.getConfig = async function() {
  if (configCache && Date.now() - configCacheAt < CONFIG_CACHE_TTL_MS) {
    return configCache;
  }
  let config = await this.findOne();
  if (!config) {
    config = await this.create({});
  }
  configCache = config;
  configCacheAt = Date.now();
  return config;
};

/** Drop the cached singleton — call after any write that bypasses getConfig()
 *  (e.g. findOneAndUpdate), otherwise readers see stale values for ≤30s. */
export function invalidateConfigCache(): void {
  configCache = null;
  configCacheAt = 0;
}

export default mongoose.model<IGlobalConfig>('GlobalConfig', GlobalConfigSchema);
