import { Request, Response } from 'express';
import Media from '../models/Media';
import { getStorageService } from '../config/storage';
import { AuthRequest } from '../middleware/auth.middleware';
import User from '../models/User';
import GlobalConfig from '../models/GlobalConfig';
import AuditLog from '../models/AuditLog';
import { cacheGet, cacheSet, cacheDelPattern } from '../config/redis';
import Device from '../models/Device';
import ScheduleTemplate from '../models/Schedule';
import { getSocketInstance } from '../socket/socket';
import { getMediaPathFromUrl, normalizeUserFolder } from '../utils/mediaUrl';
import { escapeRegExp } from '../utils/regex';
import { createHash } from 'crypto';
import mongoose from 'mongoose';
import { createReadStream } from 'fs';
import path from 'path';
import { invalidateMediaAuth } from '../utils/fileAccessCache';
import { checkUploadQuota, recordUpload, checkAssignQuota, recordAssign } from '../utils/quota';
import { canAccessOwnedResource, ownerScopeFilter } from '../middleware/auth.middleware';
import env from '../config/env';

/**
 * Regex matching any stored config URL whose /api/media/file/ path equals the
 * given storage path, regardless of host. Configs saved before a SERVER_URL
 * (LAN IP) change still reference the old host, so exact-URL matching would
 * miss them and media could be deleted while still in use.
 */
const mediaPathPattern = (mediaPath: string): RegExp | null => {
  const path = String(mediaPath || '').trim();
  if (!path) return null;
  return new RegExp(`${escapeRegExp(`/api/media/file/${path}`)}($|[?#])`);
};

/** $or clauses that find configs referencing a media file by path (host-proof). */
const mediaReferenceClauses = (media: { path?: string; url?: string }, fields: string[]): any[] => {
  const pattern = mediaPathPattern(String(media.path || ''));
  if (pattern) return fields.map((field) => ({ [field]: pattern }));
  return fields.map((field) => ({ [field]: media.url }));
};

async function getFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const input = createReadStream(filePath);
    input.on('error', reject);
    input.on('data', (chunk) => hash.update(chunk));
    input.on('end', () => resolve(hash.digest('hex')));
  });
}

export const uploadMedia = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No file uploaded' });
      return;
    }

    const { section, deviceId, folder } = req.body;
    const storage = getStorageService();

    const ownerId = req.effectiveUserId || req.userId;
    if (deviceId && req.userRole !== 'admin') {
      const assignedDevice = await Device.findOne({ deviceId, assignedUserId: ownerScopeFilter(req) }).select('_id');
      if (!assignedDevice) {
        res.status(403).json({ error: 'Media can only be uploaded to a device assigned to your account' });
        return;
      }
    }

    // Validation
    if (section && (isNaN(section) || parseInt(section) < 1)) {
      res.status(400).json({ error: 'Section must be a positive number' });
      return;
    }

    if (folder && typeof folder !== 'string') {
      res.status(400).json({ error: 'Folder must be a string' });
      return;
    }
    const normalizedFolder = normalizeUserFolder(folder);
    if (!normalizedFolder) {
      res.status(400).json({ error: 'Folder path is invalid' });
      return;
    }

    // Get global config for upload limits
    const config = await (GlobalConfig as any).getConfig();
    const singleUploadLimitBytes = config.singleUploadLimitMB * 1024 * 1024;

    // Check single upload limit
    if (req.file.size > singleUploadLimitBytes) {
      res.status(400).json({ error: `File size exceeds limit of ${config.singleUploadLimitMB}MB` });
      return;
    }

    // Per-account quotas: storage cap, monthly bytes, monthly upload ops.
    // Admin uploads are unmetered (internal/testing use).
    if (req.userRole !== 'admin' && ownerId) {
      const quota = await checkUploadQuota(ownerId, req.file.size);
      if (!quota.ok) {
        res.status(quota.status || 400).json({ error: quota.error });
        return;
      }
    }

    const safeOriginalName = path.basename(String(req.file.originalname || 'media'))
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
      .replace(/[. ]+$/g, '')
      .slice(0, 180) || 'media';
    const filename = `${Date.now()}-${safeOriginalName}`;
    // NEW STRUCTURE: users/{userId}/{folder}/filename or users/{userId}/general/filename
    const userId = ownerId || 'admin';
    const folderName = normalizedFolder;
    const mediaPath = `users/${userId}/${folderName}/${filename}`;

    const sha256 = await getFileSha256(req.file.path);
    await storage.upload(req.file, mediaPath);
    const url = storage.getUrl(mediaPath);

    const media = new Media({
      filename,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
      hash: sha256,
      url,
      storageType: process.env.STORAGE_TYPE === 's3' ? 's3' : 'local',
      path: mediaPath,
      uploadedBy: ownerId,
      assignedDevices: deviceId ? [deviceId] : [],
      section: parseInt(section) || 1,
      folder: folderName,
    });

    await media.save();

    // Update user storage and monthly counters (sub-user uploads count toward parent account)
    if (req.userRole !== 'admin' && ownerId) {
      await recordUpload(ownerId, req.file.size);
    }

    // Audit log
    if (req.userId) {
      await AuditLog.create({
        userId: req.userId,
        action: 'upload_media',
        targetType: 'media',
        targetId: media._id.toString(),
        details: {
          filename: media.originalName,
          size: media.size,
          folder: folderName,
          deviceId: deviceId || null,
        },
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
    }

    // Invalidate media cache on upload
    await cacheDelPattern('media:*');

    res.status(201).json(media);
  } catch (error) {
    console.error('Upload media error:', error);
    res.status(500).json({ error: 'Failed to upload media' });
  }
};

export const getMedia = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { section, deviceId, page = '1', limit = '10', search, folder, type, uploadedBy, sortBy, sortOrder } = req.query;
    const filter: any = { deletedFromLibrary: { $ne: true } };

    if (section) filter.section = parseInt(section as string);
    if (deviceId) filter.assignedDevices = deviceId;
    if (folder) filter.folder = folder;

    // Search filter - search in filename
    if (search) {
      const searchRegex = new RegExp(escapeRegExp(String(search)), 'i');
      filter.filename = searchRegex;
    }

    // Type filter - image, video, audio, document. Media has no `type` field;
    // match on the mimeType prefix so the filter actually returns results.
    if (type) {
      filter.mimeType = new RegExp(`^${escapeRegExp(String(type))}/`, 'i');
    }

    // Non-admin users can only see their own uploaded media
    // But for the library page, they should see all their media regardless of device assignment
    // Sub-users share the parent account's library.
    if (req.userRole !== 'admin' && req.userId) {
      // Dealers may drill into one customer account's library via uploadedBy,
      // but only when that account is inside their tree.
      if (req.userRole === 'dealer' && uploadedBy) {
        const scope = (req.scopeUserIds || []).map(String);
        filter.uploadedBy = scope.includes(String(uploadedBy)) ? uploadedBy : ownerScopeFilter(req);
      } else {
        filter.uploadedBy = ownerScopeFilter(req);
      }
    } else if (req.userRole === 'admin' && uploadedBy) {
      // Admin-only: view a specific user's library (e.g. admin user media page).
      filter.uploadedBy = uploadedBy;
    }

    // Parse pagination parameters
    const pageNum = parseInt(page as string);
    const limitNum = parseInt(limit as string);
    const skip = (pageNum - 1) * limitNum;

    // Create cache key from raw query params — JSON.stringify(filter) cannot
    // serialize RegExp (becomes {}), which made every search share one entry.
    const cacheKey = `media:${req.userRole}:${req.userId || 'admin'}:${section || ''}:${deviceId || ''}:${folder || ''}:${type || ''}:${uploadedBy || ''}:${search || ''}:sort:${sortBy || ''}:${sortOrder || ''}:page:${pageNum}:limit:${limitNum}`;

    // Try to get from cache first
    const cached = await cacheGet(cacheKey);
    if (cached) {
      console.log('[Cache HIT] Media from cache');
      res.json(JSON.parse(cached));
      return;
    }

    // Get total count
    const total = await Media.countDocuments(filter);

    // Whitelist sortable fields to prevent arbitrary field injection
    const SORTABLE_FIELDS: Record<string, 1 | -1> = {
      filename: 1, mimeType: 1, size: 1, createdAt: 1, updatedAt: 1, folder: 1,
    };
    const sortField = (sortBy && SORTABLE_FIELDS[sortBy as string]) ? (sortBy as string) : 'createdAt';
    const sortDir = sortOrder === 'asc' ? 1 : -1;

    // Get paginated media
    const mediaList = await Media.find(filter)
      .sort({ [sortField]: sortDir })
      .skip(skip)
      .limit(limitNum);

    const totalPages = Math.ceil(total / limitNum);

    console.log('Get media:', { userRole: req.userRole, userId: req.userId, filter, count: mediaList.length, total, page: pageNum, totalPages });

    // Rewrite the served URL to the CURRENT SERVER_URL — stored media.url may
    // carry an old host after a LAN IP change.
    const servedList = mediaList.map((media: any) => {
      const obj = typeof media.toObject === 'function' ? media.toObject() : { ...media };
      if (obj.path) obj.url = `${env.SERVER_URL}/api/media/file/${obj.path}`;
      return obj;
    });

    // Cache the result (TTL: 30 seconds)
    await cacheSet(cacheKey, JSON.stringify({
      data: servedList,
      total,
      page: pageNum,
      limit: limitNum,
      totalPages
    }), 30);

    res.json({
      data: servedList,
      total,
      page: pageNum,
      limit: limitNum,
      totalPages
    });
  } catch (error) {
    console.error('Get media error:', error);
    res.status(500).json({ error: 'Failed to fetch media' });
  }
};

export const getMediaFolders = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { uploadedBy } = req.query;
    const filter: any = { deletedFromLibrary: { $ne: true } };
    // Mirror getMedia ownership: non-admin users only see their own uploads.
    // NOTE: aggregation pipelines do NOT apply schema casting, so uploadedBy
    // (ObjectId) must be cast manually or the match returns zero documents.
    if (req.userRole !== 'admin' && req.userId) {
      // Dealers may filter folders by a customer inside their tree.
      if (req.userRole === 'dealer' && uploadedBy) {
        const scope = (req.scopeUserIds || []).map(String);
        const ownerId = String(uploadedBy);
        if (scope.includes(ownerId)) {
          filter.uploadedBy = mongoose.Types.ObjectId.isValid(ownerId)
            ? new mongoose.Types.ObjectId(ownerId)
            : ownerId;
        } else {
          const scopeFilter = ownerScopeFilter(req);
          filter.uploadedBy = Array.isArray((scopeFilter as any)?.$in)
            ? (scopeFilter as any).$in
            : scopeFilter;
        }
      } else {
        const scope = ownerScopeFilter(req);
        const toObjectId = (v: any) => mongoose.Types.ObjectId.isValid(String(v)) ? new mongoose.Types.ObjectId(String(v)) : v;
        filter.uploadedBy = Array.isArray(scope?.$in) ? scope.$in.map(toObjectId) : toObjectId(scope);
      }
    } else if (req.userRole === 'admin' && uploadedBy) {
      const ownerId = String(uploadedBy);
      filter.uploadedBy = mongoose.Types.ObjectId.isValid(ownerId)
        ? new mongoose.Types.ObjectId(ownerId)
        : ownerId;
    }
    const folders = await Media.aggregate([
      { $match: filter },
      { $group: { _id: { $ifNull: ['$folder', 'general'] }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]);
    res.json({
      data: folders.map((folder: any) => ({ name: String(folder._id || 'general'), count: Number(folder.count || 0) })),
    });
  } catch (error) {
    console.error('Get media folders error:', error);
    res.status(500).json({ error: 'Failed to fetch folders' });
  }
};

export const getMediaStats = async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    const [totalMedia, storage] = await Promise.all([
      Media.countDocuments(),
      Media.aggregate([{ $group: { _id: null, totalBytes: { $sum: '$size' } } }]),
    ]);
    res.json({ totalMedia, totalStorage: Number(storage[0]?.totalBytes || 0) });
  } catch (error) {
    console.error('Get media stats error:', error);
    res.status(500).json({ error: 'Failed to fetch media statistics' });
  }
};

export const getMediaList = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const deviceId = req.deviceId;
    if (!deviceId) {
      res.status(401).json({ error: 'Authenticated device required' });
      return;
    }
    const device = await Device.findOne({ deviceId, activated: true }).select('config');
    if (!device) {
      res.status(403).json({ error: 'Device is inactive or not registered' });
      return;
    }
    const configuredPaths = [...new Set(
      [
        ...(Array.isArray(device.config?.mediaUrls) ? device.config.mediaUrls : []),
        ...(Array.isArray(device.config?.sections) ? device.config.sections.flatMap((section: any) =>
          section?.contentType === 'multimedia' && Array.isArray(section.mediaUrls) ? section.mediaUrls : []
        ) : []),
      ]
        .map((url: any) => getMediaPathFromUrl(String(url || '')))
        .filter((path: string | null): path is string => !!path)
    )];
    const mediaList = await Media.find({ path: { $in: configuredPaths } }).sort({ createdAt: -1 });

    // Transform to format expected by TV app — URL host is always the current
    // SERVER_URL so devices never receive a stale LAN IP.
    const transformed = mediaList.map((media) => ({
      url: media.path ? `${env.SERVER_URL}/api/media/file/${media.path}` : media.url,
      filename: media.filename,
      name: media.filename,
      originalName: media.originalName,
      type: media.mimeType,
      size: media.size,
      hash: media.hash,
      section: media.section || 1,
      mtimeMs: (media as any).updatedAt?.getTime() || media.createdAt.getTime(),
    }));

    res.json(transformed);
  } catch (error) {
    console.error('Get media list error:', error);
    res.status(500).json({ error: 'Failed to fetch media list' });
  }
};

export const deleteMedia = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const media = await Media.findById(req.params.id);
    if (!media) {
      res.status(404).json({ error: 'Media not found' });
      return;
    }

    // Non-admin users can only delete their own media (dealers: whole customer tree)
    if (req.userRole !== 'admin' && !canAccessOwnedResource(req, media.uploadedBy)) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    // Check persisted configurations before removing the backing file. A media
    // asset selected by a saved Cloud playlist must remain recoverable by TV.
    // Schedule profiles live under config.schedule.profiles[].config — cover
    // both their legacy mediaUrls and multimedia section mediaUrls too.
    const configuredDevices = await Device.find({
      $or: [
        ...mediaReferenceClauses(media, [
          'config.mediaUrls',
          'config.sections.mediaUrls',
          'config.schedule.profiles.config.mediaUrls',
          'config.schedule.profiles.config.sections.mediaUrls',
        ]),
        ...(media.assignedDevices?.length ? [{ deviceId: { $in: media.assignedDevices } }] : []),
      ],
    }).select('deviceId');
    // Schedule templates reference media directly (not via a device config
    // until applied) — treat template usage as in-use as well.
    const templateInUse = configuredDevices.length === 0
      ? await ScheduleTemplate.findOne({
          $or: mediaReferenceClauses(media, [
            'config.mediaUrls',
            'config.sections.mediaUrls',
          ]),
        }).select('_id').lean()
      : null;
    if (configuredDevices.length > 0 || templateInUse) {
      // A configured cloud playlist is a durable assignment. Hide the asset
      // from the user's library, but keep its file and DB metadata available
      // so assigned TVs can recover or re-cache it after restart/offline use.
      media.deletedFromLibrary = true;
      await media.save();
      await cacheDelPattern('media:*');
      if (req.userId) {
        await AuditLog.create({
          userId: req.userId,
          action: 'delete_media',
          targetType: 'media',
          targetId: media._id.toString(),
          details: {
            filename: media.originalName,
            size: media.size,
            folder: media.folder,
            retainedForConfiguredDevices: configuredDevices.map((device) => device.deviceId),
            retainedForScheduleTemplate: templateInUse ? String((templateInUse as any)._id) : undefined,
          },
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        });
      }
      res.json({
        success: true,
        archived: true,
        retainedDeviceCount: configuredDevices.length,
        message: `Removed from library; retained for ${configuredDevices.length} saved device configuration(s)`,
      });
      return;
    }

    // No saved device config references the media, so it is safe to remove the
    // stored file and record permanently. Use the record's own storageType so
    // mixed local/S3 libraries delete from the right backend.
    const storage = getStorageService(media.storageType);
    await storage.delete(media.path);
    await Media.findByIdAndDelete(req.params.id);
    await invalidateMediaAuth(media.path);

    // Invalidate media cache on delete
    await cacheDelPattern('media:*');

    // Update user storage - only subtract from storageUsed, not currentMonthUpload
    // currentMonthUpload should show total activity (upload + delete)
    if (media.uploadedBy) {
      await User.findByIdAndUpdate(media.uploadedBy, {
        $inc: {
          storageUsed: -media.size,
        },
      });
    }

    // Audit log
    if (req.userId) {
      await AuditLog.create({
        userId: req.userId,
        action: 'delete_media',
        targetType: 'media',
        targetId: media._id.toString(),
        details: {
          filename: media.originalName,
          size: media.size,
          folder: media.folder,
        },
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
    }

    res.json({ success: true });
  } catch (error) {
    console.error('Delete media error:', error);
    res.status(500).json({ error: 'Failed to delete media' });
  }
};

export const assignMedia = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { deviceIds, section } = req.body;

    const media = await Media.findById(req.params.id);
    if (!media) {
      res.status(404).json({ error: 'Media not found' });
      return;
    }

    // Non-admin users can only assign their own media (dealers: whole customer tree)
    if (req.userRole !== 'admin' && !canAccessOwnedResource(req, media.uploadedBy)) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    if (!Array.isArray(deviceIds)) {
      res.status(400).json({ error: 'deviceIds must be an array' });
      return;
    }
    if (req.userRole !== 'admin' && deviceIds.length) {
      const ownedDevices = await Device.find({ deviceId: { $in: deviceIds }, assignedUserId: ownerScopeFilter(req) }).select('deviceId').lean();
      if (ownedDevices.length !== new Set(deviceIds.map(String)).size) {
        res.status(403).json({ error: 'Media can only be assigned to devices in your account' });
        return;
      }
    }

    // Monthly assignment-operation quota (1 API call = 1 op, regardless of
    // how many devices are in deviceIds).
    const assignOwnerId = req.effectiveUserId || req.userId;
    if (req.userRole !== 'admin' && assignOwnerId) {
      const assignQuota = await checkAssignQuota(assignOwnerId);
      if (!assignQuota.ok) {
        res.status(assignQuota.status || 429).json({ error: assignQuota.error });
        return;
      }
    }

    media.assignedDevices = deviceIds || [];
    if (section) media.section = section;

    await media.save();

    if (req.userRole !== 'admin' && assignOwnerId) {
      await recordAssign(assignOwnerId);
    }

    res.json({ success: true, media });
  } catch (error) {
    console.error('Assign media error:', error);
    res.status(500).json({ error: 'Failed to assign media' });
  }
};

export const updateMedia = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { folder } = req.body;

    const media = await Media.findById(req.params.id);
    if (!media) {
      res.status(404).json({ error: 'Media not found' });
      return;
    }

    // Non-admin users can only update their own media (dealers: whole customer tree)
    if (req.userRole !== 'admin' && !canAccessOwnedResource(req, media.uploadedBy)) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const storage = getStorageService(media.storageType);
    const oldFolder = media.folder || 'general';
    const newFolder = normalizeUserFolder(folder === undefined ? oldFolder : folder);
    if (!newFolder) {
      res.status(400).json({ error: 'Folder path is invalid' });
      return;
    }

    // Update folder if provided and different from current
    if (folder !== undefined && folder !== media.folder) {
      const userId = media.uploadedBy?.toString() || 'admin';
      const oldPath = media.path || `users/${userId}/${oldFolder}/${media.filename}`;
      const newPath = `users/${userId}/${newFolder}/${media.filename}`;

      // Move file via the storage backend (fs.rename locally, copy+delete on S3)
      if (storage.move) {
        await storage.move(oldPath, newPath);
      } else {
        const fs = require('fs').promises;
        const fullOldPath = `${process.env.UPLOAD_DIR || './uploads'}/${oldPath}`;
        const fullNewPath = `${process.env.UPLOAD_DIR || './uploads'}/${newPath}`;
        const newDir = fullNewPath.substring(0, fullNewPath.lastIndexOf('/'));
        await fs.mkdir(newDir, { recursive: true });
        await fs.rename(fullOldPath, fullNewPath);
      }

      // Update media record
      media.path = newPath;
      media.url = storage.getUrl(newPath);
      media.folder = newFolder;

      // File-access auth cache is keyed by path — drop both old and new keys.
      await invalidateMediaAuth(oldPath);
      await invalidateMediaAuth(newPath);
    }

    await media.save();

    // Invalidate media cache on update
    await cacheDelPattern('media:*');

    res.json({ success: true, media });
  } catch (error) {
    console.error('Update media error:', error);
    res.status(500).json({ error: 'Failed to update media' });
  }
};

/**
 * Background purge: permanently delete archived media (deletedFromLibrary)
 * older than the retention window — but ONLY if no device config or schedule
 * template still references it. TVs keep playing retained files until their
 * config changes; purging an in-use file would break playback.
 *
 * Called daily from index.ts. Returns counts for logging.
 */
export const purgeArchivedMedia = async (): Promise<{ purged: number; skipped: number; errors: number }> => {
  const result = { purged: 0, skipped: 0, errors: 0 };
  try {
    const config = await (GlobalConfig as any).getConfig();
    const retentionDays = Number(config.archivedMediaRetentionDays || 30);
    const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);

    const candidates = await Media.find({
      deletedFromLibrary: true,
      updatedAt: { $lt: cutoff },
    }).select('_id path url uploadedBy size originalName assignedDevices storageType').lean();
    for (const media of candidates) {
      try {
        // Re-check references — config may have changed since archiving.
        // Path-regex matching is host-proof (old SERVER_URL hosts still match).
        const stillUsed = await Device.exists({
          $or: [
            ...mediaReferenceClauses(media, [
              'config.mediaUrls',
              'config.sections.mediaUrls',
              'config.sections.mediaItems.url',
              'config.schedule.profiles.config.mediaUrls',
              'config.schedule.profiles.config.sections.mediaUrls',
              'config.schedule.profiles.config.sections.mediaItems.url',
            ]),
            ...(media.assignedDevices?.length ? [{ deviceId: { $in: media.assignedDevices } }] : []),
          ],
        }) || await ScheduleTemplate.exists({
          $or: mediaReferenceClauses(media, [
            'config.mediaUrls',
            'config.sections.mediaUrls',
            'config.sections.mediaItems.url',
          ]),
        });
        if (stillUsed) {
          result.skipped += 1;
          continue;
        }

        await getStorageService((media as any).storageType).delete(media.path);
        await Media.findByIdAndDelete(media._id);
        await invalidateMediaAuth(media.path);
        if (media.uploadedBy) {
          await User.findByIdAndUpdate(media.uploadedBy, { $inc: { storageUsed: -Number(media.size || 0) } });
        }
        result.purged += 1;
      } catch (err) {
        result.errors += 1;
        console.error(`Purge archived media ${media._id} failed:`, err);
      }
    }
    if (result.purged || result.skipped || result.errors) {
      console.log(`[MediaPurge] purged=${result.purged} skipped(in-use)=${result.skipped} errors=${result.errors}`);
    }
  } catch (error) {
    console.error('Purge archived media error:', error);
    result.errors += 1;
  }
  return result;
};
