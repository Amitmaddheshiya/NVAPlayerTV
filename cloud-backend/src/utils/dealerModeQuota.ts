import mongoose from 'mongoose';
import Device from '../models/Device';
import License from '../models/License';
import Product from '../models/Product';
import { DEVICE_MODES, DeviceMode } from './deviceMode';
import { cacheGet, cacheSet, cacheDelPattern } from '../config/redis';

/**
 * Dealer per-mode device quotas.
 *
 * The effective limit is purely license-driven: every device slot a dealer
 * can run must be backed by a valid license (purchased, admin-granted or
 * comp). Legacy User.modeLimits are materialized into grant licenses by
 * adminLicense endpoints — they are never read here anymore.
 *
 * Counts are cached for 30s per dealer+mode (`dq:` keys) so quota checks
 * stay O(1)-ish at scale; every device write and every scope change calls
 * invalidateDealerQuota(). A delete frees quota within the TTL at worst.
 */

const QUOTA_CACHE_TTL_SECONDS = 30;

/** Drop cached per-mode counts. Call after ANY device create/update/delete,
 *  assignment change, mode change, or dealer-scope change. */
export const invalidateDealerQuota = async (dealerId?: string | null): Promise<void> => {
  await cacheDelPattern(dealerId ? `dq:${dealerId}:*` : 'dq:*');
};

export const MODE_LIMIT_KEYS = DEVICE_MODES;

/**
 * Validate/sanitize a modeLimits payload from admin input.
 * Returns undefined when the field was not provided, null when invalid,
 * otherwise the sanitized limits object. Missing keys default to 0.
 */
export const sanitizeModeLimits = (input: unknown): Record<DeviceMode, number> | null | undefined => {
  if (input === undefined) return undefined;
  if (input === null) return undefined;
  if (typeof input !== 'object' || Array.isArray(input)) return null;
  const src = input as Record<string, unknown>;
  const out = {} as Record<DeviceMode, number>;
  for (const key of MODE_LIMIT_KEYS) {
    const raw = src[key];
    if (raw === undefined || raw === null || raw === '') {
      out[key] = 0;
      continue;
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) return null;
    out[key] = n;
  }
  return out;
};

export const getModeLimit = (dealer: any, mode: DeviceMode): number => {
  const v = dealer?.modeLimits?.[mode];
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

/** SKUs that license a given device mode (active products only). */
const skusForMode = async (mode: DeviceMode): Promise<string[]> => {
  const products = await Product.find({ mode, isActive: true }).select('sku').lean();
  return products.map((p: any) => p.sku);
};

/** Per-source license counts for a dealer+mode (cached 30s). */
export interface ModeLicenseBreakdown {
  purchased: number;
  granted: number; // admin-granted (order-backed) free slots
  comp: number;    // admin comp licenses issued onto devices
  total: number;
}

export const getDealerModeLicenseBreakdown = async (
  dealerId: string,
  mode: DeviceMode
): Promise<ModeLicenseBreakdown> => {
  const cacheKey = `dq:${dealerId}:licbd:${mode}`;
  const cached = await cacheGet(cacheKey);
  if (cached !== null) {
    try {
      const parsed = JSON.parse(cached);
      if (parsed && typeof parsed.total === 'number') return parsed;
    } catch { /* fall through to DB */ }
  }
  const skus = await skusForMode(mode);
  const empty: ModeLicenseBreakdown = { purchased: 0, granted: 0, comp: 0, total: 0 };
  if (!skus.length) {
    await cacheSet(cacheKey, JSON.stringify(empty), QUOTA_CACHE_TTL_SECONDS);
    return empty;
  }
  const rows = await License.aggregate([
    {
      $match: {
        ownerId: new mongoose.Types.ObjectId(dealerId),
        productSku: { $in: skus },
        status: { $in: ['unused', 'active'] },
      },
    },
    { $group: { _id: '$licenseSource', n: { $sum: 1 } } },
  ]);
  const out: ModeLicenseBreakdown = { ...empty };
  for (const r of rows) {
    const src = String(r._id || 'purchased');
    if (src === 'grant') out.granted += r.n;
    else if (src === 'comp') out.comp += r.n;
    else out.purchased += r.n;
  }
  out.total = out.purchased + out.granted + out.comp;
  await cacheSet(cacheKey, JSON.stringify(out), QUOTA_CACHE_TTL_SECONDS);
  return out;
};

/** Effective limit = all valid licenses (purchased + grant + comp). */
export const getEffectiveModeLimit = async (dealerId: string, mode: DeviceMode): Promise<number> => {
  return (await getDealerModeLicenseBreakdown(dealerId, mode)).total;
};

/**
 * Count devices of `mode` inside a dealer's tree.
 * scopeUserIds = dealer + customer ids (from getDealerScopeUserIds).
 */
export const countDealerModeDevices = async (
  dealerId: string,
  scopeUserIds: string[],
  mode: DeviceMode
): Promise<number> => {
  const cacheKey = `dq:${dealerId}:${mode}`;
  const cached = await cacheGet(cacheKey);
  if (cached !== null) {
    const n = parseInt(cached, 10);
    if (Number.isFinite(n)) return n;
  }
  const scopeIds = scopeUserIds.map(String);
  // Quota counts only UNEXPIRED devices: once graceEndsAt passes the device
  // is auto-deactivated by the sweep and its slot frees automatically —
  // dealers never need delete rights to reclaim quota. Deactivated-but-
  // unexpired devices still count, so deactivate→add→reactivate cannot
  // exceed the plan limit.
  const now = new Date();
  const count = await Device.countDocuments({
    mode,
    $and: [
      { $or: [{ graceEndsAt: null }, { graceEndsAt: { $gt: now } }] },
      {
        $or: [
          { assignedUserId: { $in: scopeUserIds } },
          {
            createdBy: new mongoose.Types.ObjectId(dealerId),
            assignedUserId: { $in: [...scopeIds, null] },
          },
        ],
      },
    ],
  });
  await cacheSet(cacheKey, String(count), QUOTA_CACHE_TTL_SECONDS);
  return count;
};

export interface ModeQuotaCheck {
  ok: boolean;
  error?: string;
  limit?: number;
  current?: number;
}

/**
 * Check whether a dealer may add `addingCount` devices of `mode`.
 * Pass the dealer doc (or null → treated as no limits = deny for dealers;
 * callers only invoke this for dealer role).
 */
export const checkDealerModeQuota = async (
  dealer: any,
  dealerId: string,
  scopeUserIds: string[],
  mode: DeviceMode,
  addingCount = 1
): Promise<ModeQuotaCheck> => {
  const limit = await getEffectiveModeLimit(dealerId, mode);
  if (limit <= 0) {
    return {
      ok: false,
      limit: 0,
      current: 0,
      error: `Your plan does not include ${mode} mode devices. Purchase licenses or contact your administrator.`,
    };
  }
  const current = await countDealerModeDevices(dealerId, scopeUserIds, mode);
  if (current + addingCount > limit) {
    return {
      ok: false,
      limit,
      current,
      error: `${mode} mode limit reached. You can run ${limit} ${mode} TV(s); you currently have ${current}. Buy more licenses or remove a device.`,
    };
  }
  return { ok: true, limit, current };
};

/** Per-mode usage snapshot for dealer/admin dashboards. */
export const getDealerModeUsage = async (
  dealerId: string,
  scopeUserIds: string[]
): Promise<Record<DeviceMode, { used: number; limit: number; purchased: number; granted: number; comp: number }>> => {
  const out = {} as Record<DeviceMode, { used: number; limit: number; purchased: number; granted: number; comp: number }>;
  await Promise.all(
    MODE_LIMIT_KEYS.map(async (mode) => {
      const [used, bd] = await Promise.all([
        countDealerModeDevices(dealerId, scopeUserIds, mode),
        getDealerModeLicenseBreakdown(dealerId, mode),
      ]);
      out[mode] = { used, limit: bd.total, purchased: bd.purchased, granted: bd.granted, comp: bd.comp };
    })
  );
  return out;
};
