import mongoose, { Schema, Document } from 'mongoose';

export interface IAuditLog extends Document {
  userId: mongoose.Types.ObjectId;
  action: 'upload_media' | 'configure_device' | 'assign_device' | 'unassign_device' | 'delete_media' | 'delete_device' | 'create_device' | 'create_user' | 'update_user' | 'delete_user' | 'create_group' | 'update_group' | 'delete_group' | 'device_expired' | 'suspend_user' | 'unsuspend_user' | 'suspicious_activity' | 'reset_device_fingerprint' | 'confirm_order' | 'refund_order' | 'cancel_order' | 'delete_order' | 'license_claim' | 'license_renew' | 'license_revoke' | 'license_delete' | 'issue_comp_license' | 'dealer_limit_grant' | 'product_create' | 'product_update' | 'product_delete' | 'schedule_create' | 'schedule_update' | 'schedule_delete' | 'update_device' | 'config_update' | 'audit_purge';
  targetType: 'user' | 'device' | 'media' | 'group' | 'order' | 'license' | 'product' | 'schedule' | 'config' | 'audit';
  targetId: string;
  details: {
    deviceId?: string;
    mediaId?: string;
    folder?: string;
    config?: any;
    previousConfig?: any;
    deviceCount?: number;
    [key: string]: any;
  };
  ipAddress?: string;
  userAgent?: string;
  timestamp: Date;
}

const AuditLogSchema = new Schema<IAuditLog>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  action: {
    type: String,
    enum: ['upload_media', 'configure_device', 'assign_device', 'unassign_device', 'delete_media', 'delete_device', 'create_device', 'create_user', 'update_user', 'delete_user', 'create_group', 'update_group', 'delete_group', 'device_expired', 'suspend_user', 'unsuspend_user', 'suspicious_activity', 'reset_device_fingerprint', 'confirm_order', 'refund_order', 'cancel_order', 'delete_order', 'license_claim', 'license_renew', 'license_revoke', 'license_delete', 'issue_comp_license', 'dealer_limit_grant', 'product_create', 'product_update', 'product_delete', 'schedule_create', 'schedule_update', 'schedule_delete', 'update_device', 'config_update', 'audit_purge'],
    required: true
  },
  targetType: {
    type: String,
    enum: ['user', 'device', 'media', 'group', 'order', 'license', 'product', 'schedule', 'config', 'audit'],
    required: true
  },
  targetId: { type: String, required: true },
  details: { type: Schema.Types.Mixed, default: {} },
  ipAddress: { type: String },
  userAgent: { type: String },
  timestamp: { type: Date, default: Date.now }
});

// Indexes for efficient querying
AuditLogSchema.index({ userId: 1, timestamp: -1 });
AuditLogSchema.index({ targetType: 1, targetId: 1, timestamp: -1 });
AuditLogSchema.index({ action: 1, timestamp: -1 });
AuditLogSchema.index({ timestamp: -1 }); // For cleanup of old logs
// Auto-expire audit logs after 60 days so the collection stays bounded.
AuditLogSchema.index({ timestamp: 1 }, { expireAfterSeconds: 60 * 24 * 60 * 60 });

export default mongoose.model<IAuditLog>('AuditLog', AuditLogSchema);
