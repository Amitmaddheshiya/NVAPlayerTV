import mongoose, { Document, Schema } from 'mongoose';

/**
 * Plan template — a named, reusable dealer entitlement preset.
 *
 * Admins define plans (e.g. Basic / Pro / Enterprise) and assign one to a
 * dealer; assigning copies the plan's limits onto the dealer's User doc
 * (deviceLimit, userLimit, modeLimits) and stores planId for reference.
 * Plans are templates, not live bindings — editing a plan does NOT retro-
 * actively change dealers already assigned; re-assign to apply updates.
 */
export interface IPlan extends Document {
  name: string;
  description?: string;
  /** Max devices across the dealer's whole customer tree. 0 = unlimited. */
  deviceLimit: number;
  /** Max customer accounts the dealer may create. 0 = unlimited. */
  userLimit: number;
  /** Per-mode device caps across the customer tree. 0 = none allowed. */
  modeLimits: {
    lan: number;
    cloud: number;
    multi: number;
    usb: number;
    adminOnly: number;
  };
  isActive: boolean;
  createdBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const PlanSchema = new Schema<IPlan>(
  {
    name: { type: String, required: true, unique: true, trim: true },
    description: { type: String, trim: true, default: '' },
    deviceLimit: { type: Number, default: 0, min: 0 },
    userLimit: { type: Number, default: 0, min: 0 },
    modeLimits: {
      lan: { type: Number, default: 0, min: 0 },
      cloud: { type: Number, default: 0, min: 0 },
      multi: { type: Number, default: 0, min: 0 },
      usb: { type: Number, default: 0, min: 0 },
      adminOnly: { type: Number, default: 0, min: 0 },
    },
    isActive: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

PlanSchema.index({ isActive: 1, name: 1 });

export default mongoose.model<IPlan>('Plan', PlanSchema);
