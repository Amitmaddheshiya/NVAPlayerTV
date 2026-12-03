import mongoose from 'mongoose';
import User from '../models/User';
import Device from '../models/Device';
import { DEVICE_MODES, DeviceMode } from './deviceMode';
import { cacheGet, cacheSet, cacheDelPattern } from '../config/redis';

/**
 * Dealer per-mode device quotas.
 *
 * `modeLimits` lives on the dealer's User doc. Every mode is a plain number —
 * 0 (or missing) means the dealer may not add/assign/switch ANY device into
 * that mode. There is intentionally no "unlimited" value: admins sell fixed
 * per-mode allowances.
 *
 * Counting is over the dealer's whole tree — customers' assigned devices
 * plus dealer-created unassigned ones. Counts are cached for 30s per
 * dealer+mode (`dq:` keys) so quota checks stay O(1)-ish at scale; every
 * device write and every scope change calls invalidateDealerQuota(). A
 * delete frees quota within the TTL at worst — acceptable vs. a count query
 * per create/assign/mode-switch.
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
  const limit = getModeLimit(dealer, mode);
  if (limit <= 0) {
    return {
      ok: false,
      limit: 0,
      current: 0,
      error: `Your plan does not include ${mode} mode devices. Contact your administrator to enable this mode.`,
    };
  }
  const current = await countDealerModeDevices(dealerId, scopeUserIds, mode);
  if (current + addingCount > limit) {
    return {
      ok: false,
      limit,
      current,
      error: `${mode} mode limit reached. Your plan allows ${limit} ${mode} TV(s); you currently have ${current}. Remove a device or contact your administrator.`,
    };
  }
  return { ok: true, limit, current };
};

/** Per-mode usage snapshot for dealer/admin dashboards. */
export const getDealerModeUsage = async (
  dealerId: string,
  scopeUserIds: string[]
): Promise<Record<DeviceMode, { used: number; limit: number }>> => {
  const dealer = await User.findById(dealerId).select('modeLimits').lean();
  const out = {} as Record<DeviceMode, { used: number; limit: number }>;
  await Promise.all(
    MODE_LIMIT_KEYS.map(async (mode) => {
      const [used] = await Promise.all([countDealerModeDevices(dealerId, scopeUserIds, mode)]);
      out[mode] = { used, limit: getModeLimit(dealer, mode) };
    })
  );
  return out;
};
