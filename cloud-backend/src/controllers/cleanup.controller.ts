import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.middleware';
import AuditLog from '../models/AuditLog';
import { scanStorage, runStorageCleanup } from '../services/storageCleanup';

/** GET /api/config/cleanup/preview — counts + sizes, deletes nothing. */
export const cleanupPreview = async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    const scan = await scanStorage();
    res.json({
      tempFiles: scan.temp.count,
      tempBytes: scan.temp.bytes,
      orphanFiles: scan.orphans.count,
      orphanBytes: scan.orphans.bytes,
      minAgeHours: 24,
      scannedAt: scan.scannedAt,
    });
  } catch (error) {
    console.error('Cleanup preview error:', error);
    res.status(500).json({ error: 'Failed to scan storage' });
  }
};

/** POST /api/config/cleanup — deletes temp + orphan files older than 24h. */
export const cleanupRun = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const result = await runStorageCleanup();

    if (req.userId) {
      await AuditLog.create({
        userId: req.userId,
        action: 'storage_cleanup',
        targetType: 'config',
        targetId: 'global',
        details: {
          deletedTemp: result.deletedTemp,
          deletedTempBytes: result.deletedTempBytes,
          deletedOrphans: result.deletedOrphans,
          deletedOrphanBytes: result.deletedOrphanBytes,
          errors: result.errors,
        },
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      }).catch((err) => console.error('Cleanup audit log failed:', err));
    }

    res.json({ success: true, ...result });
  } catch (error) {
    console.error('Storage cleanup error:', error);
    res.status(500).json({ error: 'Failed to run storage cleanup' });
  }
};
