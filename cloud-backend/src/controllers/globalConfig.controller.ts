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
    const { monthlyUploadLimitGB, singleUploadLimitMB, storageLimitGB, monthlyUploadOpsLimit, monthlyAssignOpsLimit, maxDevicesPerUser, archivedMediaRetentionDays, apkVersion, apkUrl, apkMinVersion, apkForceUpdate, apkRolloutPercent, logoText, maintenanceMode, maintenanceMessage, announcementText, announcementType, modeExpiryDays, loginMaxAttempts, loginLockoutMinutes, sessionTimeoutHours, sessionIdleMinutes } = req.body;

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
    if (apkMinVersion !== undefined && apkMinVersion !== null && typeof apkMinVersion !== 'string') {
      res.status(400).json({ error: 'apkMinVersion must be a string' });
      return;
    }
    if (apkForceUpdate !== undefined && typeof apkForceUpdate !== 'boolean') {
      res.status(400).json({ error: 'apkForceUpdate must be a boolean' });
      return;
    }
    if (apkRolloutPercent !== undefined) {
      const pct = Number(apkRolloutPercent);
      if (!Number.isInteger(pct) || pct < 0 || pct > 100) {
        res.status(400).json({ error: 'apkRolloutPercent must be an integer between 0 and 100' });
        return;
      }
    }
    if (logoText !== undefined && logoText !== null && typeof logoText !== 'string') {
      res.status(400).json({ error: 'logoText must be a string' });
      return;
    }
    if (maintenanceMode !== undefined && typeof maintenanceMode !== 'boolean') {
      res.status(400).json({ error: 'maintenanceMode must be a boolean' });
      return;
    }
    if (maintenanceMessage !== undefined && maintenanceMessage !== null && typeof maintenanceMessage !== 'string') {
      res.status(400).json({ error: 'maintenanceMessage must be a string' });
      return;
    }
    if (announcementText !== undefined && announcementText !== null && typeof announcementText !== 'string') {
      res.status(400).json({ error: 'announcementText must be a string' });
      return;
    }
    if (announcementType !== undefined && !['info', 'warning', 'critical'].includes(announcementType)) {
      res.status(400).json({ error: 'announcementType must be info, warning or critical' });
      return;
    }
    // Security/session fields: bounded integers. sessionIdleMinutes=0 disables idle logout.
    const securityFields: Record<string, { min: number; max: number }> = {
      loginMaxAttempts: { min: 1, max: 20 },
      loginLockoutMinutes: { min: 1, max: 1440 },
      sessionTimeoutHours: { min: 1, max: 8760 },
      sessionIdleMinutes: { min: 0, max: 1440 },
    };
    for (const [field, bounds] of Object.entries(securityFields)) {
      const value = (req.body as any)[field];
      if (value !== undefined) {
        const num = Number(value);
        if (!Number.isInteger(num) || num < bounds.min || num > bounds.max) {
          res.status(400).json({ error: `${field} must be an integer between ${bounds.min} and ${bounds.max}` });
          return;
        }
      }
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
    if (apkMinVersion !== undefined) config.apkMinVersion = typeof apkMinVersion === 'string' ? apkMinVersion.trim() : apkMinVersion;
    if (apkForceUpdate !== undefined) config.apkForceUpdate = apkForceUpdate;
    if (apkRolloutPercent !== undefined) config.apkRolloutPercent = Number(apkRolloutPercent);
    if (logoText !== undefined) config.logoText = typeof logoText === 'string' ? logoText.trim().slice(0, 12) : logoText;
    if (maintenanceMode !== undefined) config.maintenanceMode = maintenanceMode;
    if (maintenanceMessage !== undefined) config.maintenanceMessage = typeof maintenanceMessage === 'string' ? maintenanceMessage.trim() : maintenanceMessage;
    if (announcementText !== undefined) config.announcementText = typeof announcementText === 'string' ? announcementText.trim() : announcementText;
    if (announcementType !== undefined) config.announcementType = announcementType;
    if (loginMaxAttempts !== undefined) config.loginMaxAttempts = Number(loginMaxAttempts);
    if (loginLockoutMinutes !== undefined) config.loginLockoutMinutes = Number(loginLockoutMinutes);
    if (sessionTimeoutHours !== undefined) config.sessionTimeoutHours = Number(sessionTimeoutHours);
    if (sessionIdleMinutes !== undefined) config.sessionIdleMinutes = Number(sessionIdleMinutes);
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
