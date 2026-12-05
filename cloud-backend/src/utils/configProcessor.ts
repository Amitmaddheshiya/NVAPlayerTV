import Media from '../models/Media';
import env from '../config/env';
import { getMediaPathFromUrl } from './mediaUrl';

export interface ProcessedConfigResult {
  config?: any;
  mediaDocs: any[];
  mediaPaths: string[];
  error?: string;
  status?: number;
}

/**
 * Validates media ownership/existence and converts a submitted cloud config into
 * the stored device config shape: absolute media URLs, per-section mediaItems
 * metadata, cleaned irrelevant fields and the legacy top-level mediaUrls.
 * Shared by device config saves, group config saves and schedule templates.
 */
export const processConfigForStorage = async (
  submittedConfig: any,
  ownerId?: string | string[]
): Promise<ProcessedConfigResult> => {
  const config = JSON.parse(JSON.stringify(submittedConfig || {}));

  const configuredMediaUrls: string[] = (Array.isArray(config.sections) ? config.sections : [])
    .flatMap((section: any) => section?.contentType === 'multimedia' && Array.isArray(section.mediaUrls) ? section.mediaUrls : [])
    .map((value: any) => getMediaPathFromUrl(String(value ?? '')))
    .filter((path: string | null): path is string => !!path);
  const uniqueMediaPaths: string[] = [...new Set(configuredMediaUrls)];
  const mediaDocs = uniqueMediaPaths.length
    ? await Media.find({ path: { $in: uniqueMediaPaths } }).select('path originalName filename mimeType size hash updatedAt createdAt uploadedBy').lean()
    : [];
  if (mediaDocs.length !== uniqueMediaPaths.length) {
    return { mediaDocs: [], mediaPaths: uniqueMediaPaths, error: 'Configuration contains a media file that no longer exists', status: 400 };
  }
  const ownerIds = Array.isArray(ownerId) ? ownerId.map(String) : (ownerId ? [String(ownerId)] : []);
  if (ownerIds.length && mediaDocs.some((media: any) => !ownerIds.includes(String(media.uploadedBy || '')))) {
    return { mediaDocs: [], mediaPaths: uniqueMediaPaths, error: 'Configuration can only use media uploaded to your account', status: 403 };
  }
  const mediaByPath = new Map(mediaDocs.map((media: any) => [String(media.path), media]));

  if (config.sections && Array.isArray(config.sections)) {
    config.sections = config.sections.map((section: any) => {
      const cleaned = { ...section };

      if (cleaned.contentType === 'multimedia') {
        cleaned.webUrl = '';
        cleaned.youtubeUrl = '';
        if (cleaned.mediaUrls && Array.isArray(cleaned.mediaUrls)) {
          // Normalize EVERY media URL (relative or absolute, any historical
          // host) to the current SERVER_URL so a LAN IP change never leaves
          // stale hosts baked into stored configs.
          const absoluteUrls = cleaned.mediaUrls.map((url: string) => {
            const mediaPath = getMediaPathFromUrl(String(url ?? ''));
            return mediaPath ? `${env.SERVER_URL}/api/media/file/${mediaPath}` : String(url ?? '');
          });
          cleaned.mediaUrls = absoluteUrls;
          cleaned.mediaItems = absoluteUrls.map((url: string) => {
            const mediaPath = getMediaPathFromUrl(url);
            const media: any = mediaPath ? mediaByPath.get(mediaPath) : null;
            return media ? {
              url,
              name: media.filename || media.originalName,
              originalName: media.originalName,
              type: media.mimeType,
              size: Number(media.size || 0),
              hash: media.hash,
              mtimeMs: Number(media.updatedAt?.getTime?.() || media.createdAt?.getTime?.() || 0),
            } : { url };
          });
        }
      } else if (cleaned.contentType === 'web') {
        cleaned.mediaUrls = [];
        cleaned.youtubeUrl = '';
      } else if (cleaned.contentType === 'youtube') {
        cleaned.mediaUrls = [];
        cleaned.webUrl = '';
      }

      return cleaned;
    });

    // Legacy top-level config.mediaUrls is no longer written — it duplicated
    // sections[0].mediaUrls for fullscreen layouts. The APK only reads it as a
    // fallback when sections is absent, and sections is always produced here.
    // Existing docs keep their value until the next save (or the boot
    // migration unsets it on docs that have sections).
    delete config.mediaUrls;
  }
  // NOTE: when config.sections is absent (legacy section-less submit) the
  // top-level mediaUrls is left untouched — the APK needs it as its only
  // media source in that case.

  if (config.grid2Layout) {
    config.grid2Layout = config.grid2Layout;
  }

  return { config, mediaDocs, mediaPaths: uniqueMediaPaths };
};

/**
 * Rewrites every media URL inside a config (base playlist, sections,
 * mediaItems and schedule profiles) to the CURRENT SERVER_URL host.
 * Stored configs may carry an old host after a LAN IP change; this makes
 * device delivery and CMS previews work without requiring a re-save.
 * Returns a deep clone — never mutates the stored document.
 */
export const rewriteConfigMediaUrlsForDelivery = (config: any): any => {
  if (!config || typeof config !== 'object') return config;
  const clone = JSON.parse(JSON.stringify(config));
  const rewriteUrl = (url: any): any => {
    const value = String(url || '');
    const mediaPath = getMediaPathFromUrl(value);
    return mediaPath ? `${env.SERVER_URL}/api/media/file/${mediaPath}` : value;
  };
  const walk = (cfg: any) => {
    if (!cfg || typeof cfg !== 'object') return;
    if (Array.isArray(cfg.mediaUrls)) cfg.mediaUrls = cfg.mediaUrls.map(rewriteUrl);
    for (const section of Array.isArray(cfg.sections) ? cfg.sections : []) {
      if (!section || typeof section !== 'object') continue;
      if (Array.isArray(section.mediaUrls)) section.mediaUrls = section.mediaUrls.map(rewriteUrl);
      if (Array.isArray(section.mediaItems)) {
        section.mediaItems = section.mediaItems.map((item: any) =>
          item && typeof item === 'object' ? { ...item, url: rewriteUrl(item.url) } : item);
      }
    }
    for (const profile of Array.isArray(cfg.schedule?.profiles) ? cfg.schedule.profiles : []) {
      walk(profile?.config);
    }
  };
  walk(clone);
  return clone;
};
