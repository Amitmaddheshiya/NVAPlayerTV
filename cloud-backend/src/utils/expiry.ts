// Device subscription expiry helpers.
// expiryPlan -> duration in days. 'never' (or missing) => no expiry.
// All dates are computed server-side from Date.now() — client clocks are
// never trusted for enforcement.

export const EXPIRY_PLANS = ['7d', '30d', '3m', '6m', '1y', 'never'] as const;
export type ExpiryPlan = (typeof EXPIRY_PLANS)[number];

const PLAN_DAYS: Record<Exclude<ExpiryPlan, 'never'>, number> = {
  '7d': 7,
  '30d': 30,
  '3m': 90,
  '6m': 180,
  '1y': 365,
};

export const DEFAULT_GRACE_DAYS = 3;
export const MAX_GRACE_DAYS = 30;

export function isExpiryPlan(value: unknown): value is ExpiryPlan {
  return typeof value === 'string' && (EXPIRY_PLANS as readonly string[]).includes(value);
}

export function clampGraceDays(
  value: unknown,
  bounds?: { defaultDays?: number; maxDays?: number }
): number {
  const fallback = Number.isFinite(bounds?.defaultDays) ? Number(bounds?.defaultDays) : DEFAULT_GRACE_DAYS;
  const max = Number.isFinite(bounds?.maxDays) ? Number(bounds?.maxDays) : MAX_GRACE_DAYS;
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(max, n));
}

/**
 * Compute expiresAt / graceEndsAt for a plan.
 * Returns nulls for 'never'. graceDays defaults to DEFAULT_GRACE_DAYS.
 */
export function computeExpiryDates(
  plan: ExpiryPlan,
  graceDays: number = DEFAULT_GRACE_DAYS,
  from: Date = new Date()
): { expiresAt: Date | null; graceEndsAt: Date | null } {
  if (plan === 'never') return { expiresAt: null, graceEndsAt: null };
  const days = PLAN_DAYS[plan];
  const expiresAt = new Date(from.getTime() + days * 86400000);
  const graceEndsAt = new Date(expiresAt.getTime() + graceDays * 86400000);
  return { expiresAt, graceEndsAt };
}

/**
 * Compute expiresAt / graceEndsAt for an arbitrary day count (per-mode
 * auto-expiry). Returns nulls when days <= 0.
 */
export function computeExpiryFromDays(
  days: number,
  graceDays: number = DEFAULT_GRACE_DAYS,
  from: Date = new Date()
): { expiresAt: Date | null; graceEndsAt: Date | null } {
  if (!Number.isFinite(days) || days <= 0) return { expiresAt: null, graceEndsAt: null };
  const expiresAt = new Date(from.getTime() + Math.trunc(days) * 86400000);
  const graceEndsAt = new Date(expiresAt.getTime() + graceDays * 86400000);
  return { expiresAt, graceEndsAt };
}

/** Days until expiry (negative = already expired). null when never. */
export function daysUntilExpiry(expiresAt?: Date | null, now: Date = new Date()): number | null {
  if (!expiresAt) return null;
  return (new Date(expiresAt).getTime() - now.getTime()) / 86400000;
}

export interface ExpirySummary {
  total: number;
  never: number;
  ok: number;          // expires in > 7 days
  expiringSoon: number; // expires in <= 7 days
  inGrace: number;      // past expiresAt but still inside graceEndsAt
  expired: number;      // deactivated (deactivatedReason === 'expired')
}

/**
 * Aggregate expiry states across a device set (same scope as the device list).
 * Mirrors the DeviceExpiryBadge / expiryState virtual logic.
 */
export function summarizeDeviceExpiry(
  devices: Array<{ expiresAt?: Date | null; graceEndsAt?: Date | null; activated?: boolean; deactivatedReason?: string | null }>,
  now: Date = new Date()
): ExpirySummary {
  const summary: ExpirySummary = { total: devices.length, never: 0, ok: 0, expiringSoon: 0, inGrace: 0, expired: 0 };
  const nowMs = now.getTime();
  for (const d of devices) {
    if (!d.expiresAt) { summary.never++; continue; }
    if (d.activated === false && d.deactivatedReason === 'expired') { summary.expired++; continue; }
    const expires = new Date(d.expiresAt).getTime();
    if (nowMs > expires) { summary.inGrace++; continue; }
    if ((expires - nowMs) / 86400000 <= 7) summary.expiringSoon++;
    else summary.ok++;
  }
  return summary;
}
