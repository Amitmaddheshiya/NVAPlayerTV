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
  /** Global CMS logo filename served via /api/branding/:file (fallback when no dealer logo). */
  logoUrl?: string;
  /** Auto-expiry defaults per device mode (days; 0 = no auto-expiry). Applied on device create/mode change when no manual expiry is set. */
  modeExpiryDays: { lan: number; cloud: number; multi: number; usb: number; adminOnly: number };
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
    logoUrl: { type: String, trim: true },
    modeExpiryDays: {
      lan: { type: Number, default: 0, min: 0 },
      cloud: { type: Number, default: 0, min: 0 },
      multi: { type: Number, default: 0, min: 0 },
      usb: { type: Number, default: 0, min: 0 },
      adminOnly: { type: Number, default: 0, min: 0 },
    },
  },
  { timestamps: true }
);

// Singleton pattern - only one document should exist
GlobalConfigSchema.statics.getConfig = async function() {
  let config = await this.findOne();
  if (!config) {
    config = await this.create({});
  }
  return config;
};

export default mongoose.model<IGlobalConfig>('GlobalConfig', GlobalConfigSchema);
