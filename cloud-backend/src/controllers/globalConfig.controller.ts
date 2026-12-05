import { Request, Response } from 'express';
import GlobalConfig from '../models/GlobalConfig';
import AuditLog from '../models/AuditLog';
import { AuthRequest } from '../middleware/auth.middleware';

export const getConfig = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const config = await (GlobalConfig as any).getConfig();
    res.json(config);
  } catch (error) {
    console.error('Get config error:', error);
    res.status(500).json({ error: 'Failed to fetch config' });
  }
};

export const updateConfig = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { monthlyUploadLimitGB, singleUploadLimitMB, storageLimitGB, monthlyUploadOpsLimit, monthlyAssignOpsLimit, maxDevicesPerUser, archivedMediaRetentionDays, apkVersion, apkUrl, modeExpiryDays } = req.body;

    // Validate numeric quota fields: must be finite, non-negative numbers.
    const numericFields: Record<string, unknown> = {
      monthlyUploadLimitGB,
      singleUploadLimitMB,
      storageLimitGB,
      monthlyUploadOpsLimit,
      monthlyAssignOpsLimit,
      maxDevicesPerUser,
      archivedMediaRetentionDays,
    };
    for (const [field, value] of Object.entries(numericFields)) {
      if (value !== undefined) {
        const num = Number(value);
        if (!Number.isFinite(num) || num < 0) {
          res.status(400).json({ error: `${field} must be a non-negative number` });
          return;
        }
      }
    }
    if (apkVersion !== undefined && typeof apkVersion !== 'string') {
      res.status(400).json({ error: 'apkVersion must be a string' });
      return;
    }
    if (apkUrl !== undefined && apkUrl !== null && typeof apkUrl !== 'string') {
      res.status(400).json({ error: 'apkUrl must be a string' });
      return;
    }
    // Per-mode auto-expiry days: object of non-negative integers, 0 = disabled.
    if (modeExpiryDays !== undefined) {
      if (!modeExpiryDays || typeof modeExpiryDays !== 'object' || Array.isArray(modeExpiryDays)) {
        res.status(400).json({ error: 'modeExpiryDays must be an object' });
        return;
      }
      for (const [mode, days] of Object.entries(modeExpiryDays)) {
        const num = Number(days);
        if (!Number.isFinite(num) || num < 0 || !Number.isInteger(num)) {
          res.status(400).json({ error: `modeExpiryDays.${mode} must be a non-negative integer (days)` });
          return;
        }
      }
    }

    const config = await (GlobalConfig as any).getConfig();

    if (monthlyUploadLimitGB !== undefined) config.monthlyUploadLimitGB = monthlyUploadLimitGB;
    if (singleUploadLimitMB !== undefined) config.singleUploadLimitMB = singleUploadLimitMB;
    if (storageLimitGB !== undefined) config.storageLimitGB = storageLimitGB;
    if (monthlyUploadOpsLimit !== undefined) config.monthlyUploadOpsLimit = monthlyUploadOpsLimit;
    if (monthlyAssignOpsLimit !== undefined) config.monthlyAssignOpsLimit = monthlyAssignOpsLimit;
    if (maxDevicesPerUser !== undefined) config.maxDevicesPerUser = maxDevicesPerUser;
    if (archivedMediaRetentionDays !== undefined) config.archivedMediaRetentionDays = archivedMediaRetentionDays;
    if (apkVersion !== undefined) config.apkVersion = apkVersion;
    if (apkUrl !== undefined) config.apkUrl = apkUrl;
    if (modeExpiryDays !== undefined) {
      config.modeExpiryDays = {
        lan: Number(modeExpiryDays.lan) || 0,
        cloud: Number(modeExpiryDays.cloud) || 0,
        cloudByos: Number(modeExpiryDays.cloudByos) || 0,
        usb: Number(modeExpiryDays.usb) || 0,
        adminOnly: Number(modeExpiryDays.adminOnly) || 0,
      };
    }

    await config.save();

    if (req.userId) {
      await AuditLog.create({
        userId: req.userId,
        action: 'config_update',
        targetType: 'config',
        targetId: 'global',
        details: {
          fieldsUpdated: Object.keys(req.body || {}).filter((k) => req.body[k] !== undefined),
          monthlyUploadLimitGB: config.monthlyUploadLimitGB,
          singleUploadLimitMB: config.singleUploadLimitMB,
          storageLimitGB: config.storageLimitGB,
          monthlyUploadOpsLimit: config.monthlyUploadOpsLimit,
          monthlyAssignOpsLimit: config.monthlyAssignOpsLimit,
          maxDevicesPerUser: config.maxDevicesPerUser,
          archivedMediaRetentionDays: config.archivedMediaRetentionDays,
          apkVersion: config.apkVersion,
          modeExpiryDays: config.modeExpiryDays,
        },
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      }).catch((err) => console.error('Config audit log failed:', err));
    }

    res.json(config);
  } catch (error) {
    console.error('Update config error:', error);
    res.status(500).json({ error: 'Failed to update config' });
  }
};
