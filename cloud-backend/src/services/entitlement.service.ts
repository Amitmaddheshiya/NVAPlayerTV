import { getDealerModeLicenseBreakdown } from '../utils/dealerModeQuota';

/**
 * Customer-slot entitlements for dealers.
 *
 * Per-mode DEVICE quotas live in utils/dealerModeQuota.ts (license-driven).
 * This service only handles the customer-account entitlement.
 *
 * Rule: only CLOUD-family licenses (cloud + cloudByos) grant customer
 * slots — 1 license = 1 customer account. LAN/USB/adminOnly devices are
 * self-managed (embedded CMS / plug-play) and stay under the dealer's own
 * account, so their licenses never create customer slots.
 */

/** Modes whose licenses earn customer accounts. */
const CUSTOMER_LICENSE_MODES = ['cloud', 'cloudByos'] as const;

/**
 * Customer slots earned from the dealer's valid cloud-family licenses
 * (1 per license, any source: purchased / granted / comp).
 */
export async function getLicenseCustomerBonus(dealerId: string | object): Promise<number> {
  const breakdowns = await Promise.all(
    CUSTOMER_LICENSE_MODES.map((mode) => getDealerModeLicenseBreakdown(String(dealerId), mode as any))
  );
  return breakdowns.reduce((sum, b) => sum + b.total, 0);
}

/**
 * Effective customer limit = valid cloud/cloudByos licenses. This is a
 * HARD cap — a dealer with 0 cloud licenses can create 0 customer accounts.
 */
export async function getEffectiveUserLimit(dealerId: string | object): Promise<number> {
  return getLicenseCustomerBonus(dealerId);
}
