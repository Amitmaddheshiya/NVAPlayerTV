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

/**
 * GET /config/public — anonymous-safe subset. The APK, login page and public
 * activation flow only need update/branding/announcement/quota-display
 * fields; internal economics (tier thresholds, refund deduction) and
 * security/session tuning are NEVER exposed publicly.
 */
export const getPublicConfig = async (req: Request, res: Response): Promise<void> => {
  try {
    const config: any = await (GlobalConfig as any).getConfig();
    res.json({
      apkVersion: config.apkVersion,
      apkUrl: config.apkUrl || null,
      apkMinVersion: config.apkMinVersion || null,
      apkForceUpdate: !!config.apkForceUpdate,
      apkRolloutPercent: config.apkRolloutPercent ?? 100,
      logoUrl: config.logoUrl || null,
      logoText: config.logoText || null,
      supportPhone: config.supportPhone || null,
      supportEmail: config.supportEmail || null,
      announcementText: config.announcementText || null,
      announcementType: config.announcementType || 'info',
      maintenanceMode: !!config.maintenanceMode,
      maintenanceMessage: config.maintenanceMessage || null,
      storageLimitGB: config.storageLimitGB,
      monthlyUploadLimitGB: config.monthlyUploadLimitGB,
      singleUploadLimitMB: config.singleUploadLimitMB,
      maxDevicesPerUser: config.maxDevicesPerUser,
      monthlyUploadOpsLimit: config.monthlyUploadOpsLimit,
      monthlyAssignOpsLimit: config.monthlyAssignOpsLimit,
      deviceHeartbeatSeconds: config.deviceHeartbeatSeconds ?? 900,
      paymentUpiId: config.paymentUpiId || null,
      paymentPayeeName: config.paymentPayeeName || null,
      paymentBankDetails: config.paymentBankDetails || null,
      paymentInstructions: config.paymentInstructions || null,
    });
  } catch (error) {
    console.error('Get public config error:', error);
    res.status(500).json({ error: 'Failed to fetch config' });
  }
};

export const updateConfig = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { monthlyUploadLimitGB, singleUploadLimitMB, storageLimitGB, monthlyUploadOpsLimit, monthlyAssignOpsLimit, maxDevicesPerUser, archivedMediaRetentionDays, apkVersion, apkUrl, apkMinVersion, apkForceUpdate, apkRolloutPercent, logoText, supportPhone, supportEmail, maintenanceMode, maintenanceMessage, announcementText, announcementType, modeExpiryDays, modeHeartbeatSeconds, loginMaxAttempts, loginLockoutMinutes, sessionTimeoutHours, sessionIdleMinutes, defaultGraceDays, maxGraceDays, deviceHeartbeatSeconds, paymentUpiId, paymentPayeeName, paymentBankDetails, paymentInstructions } = req.body;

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
    if (supportPhone !== undefined && supportPhone !== null && typeof supportPhone !== 'string') {
      res.status(400).json({ error: 'supportPhone must be a string' });
      return;
    }
    if (supportEmail !== undefined && supportEmail !== null && typeof supportEmail !== 'string') {
      res.status(400).json({ error: 'supportEmail must be a string' });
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

    // Grace/heartbeat tuning: bounded integers. maxGraceDays must stay >=
    // defaultGraceDays or every default would clamp below itself.
    const timingFields: Record<string, { min: number; max: number }> = {
      defaultGraceDays: { min: 0, max: 365 },
      maxGraceDays: { min: 1, max: 365 },
      deviceHeartbeatSeconds: { min: 60, max: 3600 },
    };
    for (const [field, bounds] of Object.entries(timingFields)) {
      const value = (req.body as any)[field];
      if (value !== undefined) {
        const num = Number(value);
        if (!Number.isInteger(num) || num < bounds.min || num > bounds.max) {
          res.status(400).json({ error: `${field} must be an integer between ${bounds.min} and ${bounds.max}` });
          return;
        }
      }
    }
    // Cross-check against STORED values too — sending only one of the pair
    // must not silently invert the invariant against the other.
    const storedForCheck: any = await (GlobalConfig as any).getConfig();
    const effectiveDefaultGrace = defaultGraceDays !== undefined ? Number(defaultGraceDays) : Number(storedForCheck?.defaultGraceDays ?? 3);
    const effectiveMaxGrace = maxGraceDays !== undefined ? Number(maxGraceDays) : Number(storedForCheck?.maxGraceDays ?? 30);
    if (effectiveMaxGrace < effectiveDefaultGrace) {
      res.status(400).json({ error: 'maxGraceDays must be greater than or equal to defaultGraceDays' });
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

    // Per-mode heartbeat cadence: object of integers in seconds (60s–72h).
    // Partial updates merge per-mode — sending only {usb: 43200} keeps the
    // other modes' stored values.
    if (modeHeartbeatSeconds !== undefined) {
      if (!modeHeartbeatSeconds || typeof modeHeartbeatSeconds !== 'object' || Array.isArray(modeHeartbeatSeconds)) {
        res.status(400).json({ error: 'modeHeartbeatSeconds must be an object' });
        return;
      }
      for (const [mode, seconds] of Object.entries(modeHeartbeatSeconds)) {
        if (!['usb', 'lan', 'cloud', 'adminOnly'].includes(mode)) {
          res.status(400).json({ error: `modeHeartbeatSeconds.${mode} is not a valid mode` });
          return;
        }
        const num = Number(seconds);
        if (!Number.isInteger(num) || num < 60 || num > 259200) {
          res.status(400).json({ error: `modeHeartbeatSeconds.${mode} must be an integer between 60 and 259200 seconds` });
          return;
        }
      }
    }

    // Payment details — free text shown on the public activation page and
    // dealer buy-licenses page. Capped lengths; empty string clears.
    const paymentLimits: Record<string, number> = {
      paymentUpiId: 100,
      paymentPayeeName: 120,
      paymentBankDetails: 1000,
      paymentInstructions: 2000,
    };
    for (const [field, maxLen] of Object.entries(paymentLimits)) {
      const value = (req.body as any)[field];
      if (value === undefined) continue;
      if (value !== null && typeof value !== 'string') {
        res.status(400).json({ error: `${field} must be a string` });
        return;
      }
      if (typeof value === 'string' && value.trim().length > maxLen) {
        res.status(400).json({ error: `${field} must be at most ${maxLen} characters` });
        return;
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
    if (supportPhone !== undefined) config.supportPhone = typeof supportPhone === 'string' ? supportPhone.trim().slice(0, 30) : supportPhone;
    if (supportEmail !== undefined) config.supportEmail = typeof supportEmail === 'string' ? supportEmail.trim().slice(0, 120) : supportEmail;
    if (maintenanceMode !== undefined) config.maintenanceMode = maintenanceMode;
    if (maintenanceMessage !== undefined) config.maintenanceMessage = typeof maintenanceMessage === 'string' ? maintenanceMessage.trim() : maintenanceMessage;
    if (announcementText !== undefined) config.announcementText = typeof announcementText === 'string' ? announcementText.trim() : announcementText;
    if (announcementType !== undefined) config.announcementType = announcementType;
    if (loginMaxAttempts !== undefined) config.loginMaxAttempts = Number(loginMaxAttempts);
    if (loginLockoutMinutes !== undefined) config.loginLockoutMinutes = Number(loginLockoutMinutes);
    if (sessionTimeoutHours !== undefined) config.sessionTimeoutHours = Number(sessionTimeoutHours);
    if (sessionIdleMinutes !== undefined) config.sessionIdleMinutes = Number(sessionIdleMinutes);
    if (defaultGraceDays !== undefined) config.defaultGraceDays = Number(defaultGraceDays);
    if (maxGraceDays !== undefined) config.maxGraceDays = Number(maxGraceDays);
    if (deviceHeartbeatSeconds !== undefined) config.deviceHeartbeatSeconds = Number(deviceHeartbeatSeconds);
    if (paymentUpiId !== undefined) config.paymentUpiId = typeof paymentUpiId === 'string' ? paymentUpiId.trim() : '';
    if (paymentPayeeName !== undefined) config.paymentPayeeName = typeof paymentPayeeName === 'string' ? paymentPayeeName.trim() : '';
    if (paymentBankDetails !== undefined) config.paymentBankDetails = typeof paymentBankDetails === 'string' ? paymentBankDetails.trim() : '';
    if (paymentInstructions !== undefined) config.paymentInstructions = typeof paymentInstructions === 'string' ? paymentInstructions.trim() : '';
    if (modeExpiryDays !== undefined) {
      config.modeExpiryDays = {
        lan: Number(modeExpiryDays.lan) || 0,
        cloud: Number(modeExpiryDays.cloud) || 0,
        usb: Number(modeExpiryDays.usb) || 0,
        adminOnly: Number(modeExpiryDays.adminOnly) || 0,
      };
    }
    if (modeHeartbeatSeconds !== undefined) {
      const current: any = config.modeHeartbeatSeconds || {};
      config.modeHeartbeatSeconds = {
        usb: modeHeartbeatSeconds.usb !== undefined ? Number(modeHeartbeatSeconds.usb) : Number(current.usb) || 86400,
        lan: modeHeartbeatSeconds.lan !== undefined ? Number(modeHeartbeatSeconds.lan) : Number(current.lan) || 43200,
        cloud: modeHeartbeatSeconds.cloud !== undefined ? Number(modeHeartbeatSeconds.cloud) : Number(current.cloud) || 900,
        adminOnly: modeHeartbeatSeconds.adminOnly !== undefined ? Number(modeHeartbeatSeconds.adminOnly) : Number(current.adminOnly) || 900,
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
