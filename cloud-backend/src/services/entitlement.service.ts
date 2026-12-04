import License from '../models/License';

/**
 * Customer-slot entitlements for dealers.
 *
 * Per-mode DEVICE quotas live in utils/dealerModeQuota.ts (license-driven).
 * This service only handles the customer-account entitlement: every valid
 * license (unused + active, ANY mode, ANY source) grants customer slots.
 * There is NO manual customer limit — licenses are the only lever.
 */

export const CUSTOMERS_PER_LICENSE = 2;

/** Customer slots earned from the dealer's valid licenses (2 per license). */
export async function getLicenseCustomerBonus(dealerId: string | object): Promise<number> {
  const count = await License.countDocuments({
    ownerId: dealerId,
    status: { $in: ['unused', 'active'] },
  });
  return count * CUSTOMERS_PER_LICENSE;
}

/**
 * Effective customer limit = 2 × valid licenses. This is a HARD cap —
 * a dealer with 0 licenses can create 0 customer accounts.
 */
export async function getEffectiveUserLimit(dealerId: string | object): Promise<number> {
  return getLicenseCustomerBonus(dealerId);
}
