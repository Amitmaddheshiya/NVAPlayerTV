import Product, { IProduct, SELLABLE_PRODUCT_FILTER } from '../models/Product';
import License from '../models/License';
import User from '../models/User';
import GlobalConfig from '../models/GlobalConfig';

export type DealerTier = 'standard' | 'silver' | 'gold' | 'platinum';

/** Fallback thresholds — GlobalConfig.tierThresholds overrides these. */
export const TIER_THRESHOLDS: { tier: DealerTier; min: number; label: string }[] = [
  { tier: 'platinum', min: 50, label: 'Platinum' },
  { tier: 'gold', min: 25, label: 'Gold' },
  { tier: 'silver', min: 10, label: 'Silver' },
  { tier: 'standard', min: 0, label: 'Standard' },
];

export interface TierThresholds { silver: number; gold: number; platinum: number }

/** Admin-configured tier thresholds (GlobalConfig singleton). */
export async function getTierThresholds(): Promise<TierThresholds> {
  const cfg = await GlobalConfig.findOne().select('tierThresholds').lean();
  const t = (cfg as any)?.tierThresholds || {};
  return {
    silver: Math.max(0, Math.trunc(Number(t.silver ?? 10) || 0)),
    gold: Math.max(0, Math.trunc(Number(t.gold ?? 25) || 0)),
    platinum: Math.max(0, Math.trunc(Number(t.platinum ?? 50) || 0)),
  };
}

/** Ordered thresholds highest→lowest for tier resolution. */
async function resolvedThresholds(): Promise<{ tier: DealerTier; min: number; label: string }[]> {
  const t = await getTierThresholds();
  return [
    { tier: 'platinum' as DealerTier, min: t.platinum, label: 'Platinum' },
    { tier: 'gold' as DealerTier, min: t.gold, label: 'Gold' },
    { tier: 'silver' as DealerTier, min: t.silver, label: 'Silver' },
    { tier: 'standard' as DealerTier, min: 0, label: 'Standard' },
  ].sort((a, b) => b.min - a.min);
}

/** Count a dealer's valid purchased licenses (unused + active, not expired/revoked). */
export async function countValidLicenses(ownerId: string | object): Promise<number> {
  return License.countDocuments({
    ownerId,
    licenseSource: 'purchased',
    status: { $in: ['unused', 'active'] },
  });
}

/** Derive the dealer tier from their active purchased license count. */
export async function getDealerTier(dealerId: string | object): Promise<DealerTier> {
  const count = await countValidLicenses(dealerId);
  return getTierForCount(count);
}

/** Resolve tier for an arbitrary license count (used for cart projections). */
export async function getTierForCount(count: number): Promise<DealerTier> {
  const thresholds = await resolvedThresholds();
  for (const t of thresholds) {
    if (count >= t.min) return t.tier;
  }
  return 'standard';
}

/** Recompute and persist User.tier. Call after any license status change. */
export async function refreshDealerTier(dealerId: string | object): Promise<DealerTier> {
  const tier = await getDealerTier(dealerId);
  await User.updateOne({ _id: dealerId }, { $set: { tier } });
  return tier;
}

export interface PriceQuote {
  product: IProduct;
  qty: number;
  unitPrice: number;
  discountPct: number;
  tier: DealerTier;
  lineTotal: number;
}

/**
 * Resolve the price a buyer pays for a product.
 * Dealers get their tier discount; standard tier and non-dealers pay MRP.
 */
export function resolveUnitPrice(product: IProduct, tier: DealerTier): { unitPrice: number; discountPct: number } {
  if (tier === 'standard') return { unitPrice: product.mrp, discountPct: 0 };
  const pct = Number(product.dealerDiscounts?.[tier] || 0);
  const unitPrice = Math.round(product.mrp * (1 - pct / 100));
  return { unitPrice, discountPct: pct };
}

/**
 * Build a full price quote for a buyer's cart.
 * Returns null if any sku is unknown/inactive.
 */
export async function getPriceQuote(
  buyerId: string | object,
  buyerRole: string,
  items: { sku: string; qty: number }[],
  _extraLicenses = 0
): Promise<{ quotes: PriceQuote[]; total: number; tier: DealerTier } | { error: string }> {
  // Tier is decided by THIS order's quantity only — licenses the dealer
  // already owns never count toward the discount tier. Bulk-buying enough
  // in a single order is what unlocks silver/gold/platinum pricing.
  const orderQty = items.reduce((sum, i) => sum + Math.max(1, Math.trunc(Number(i.qty) || 0)), 0);
  const tier: DealerTier =
    buyerRole === 'dealer'
      ? await getTierForCount(orderQty)
      : 'standard';
  const quotes: PriceQuote[] = [];
  let total = 0;

  for (const item of items) {
    const qty = Math.max(1, Math.trunc(Number(item.qty) || 0));
    const product = await Product.findOne({
      ...SELLABLE_PRODUCT_FILTER,
      sku: String(item.sku).toUpperCase(),
      isActive: true,
    });
    if (!product) return { error: `Unknown or inactive product: ${item.sku}` };
    const { unitPrice, discountPct } = resolveUnitPrice(product, tier);
    const lineTotal = unitPrice * qty;
    total += lineTotal;
    quotes.push({ product, qty, unitPrice, discountPct, tier, lineTotal });
  }

  return { quotes, total, tier };
}

/** Progress info for the Buy page tier badge. */
export async function getTierProgress(dealerId: string | object): Promise<{
  tier: DealerTier;
  licenseCount: number;
  nextTier: { tier: DealerTier; label: string; needed: number } | null;
}> {
  const licenseCount = await countValidLicenses(dealerId);
  const thresholds = await resolvedThresholds();
  let tier: DealerTier = 'standard';
  for (const t of thresholds) {
    if (licenseCount >= t.min) { tier = t.tier; break; }
  }
  // Next tier = the lowest threshold strictly above current count.
  const next = [...thresholds].reverse().find((t) => t.min > licenseCount) || null;
  return {
    tier,
    licenseCount,
    nextTier: next ? { tier: next.tier, label: next.label, needed: next.min - licenseCount } : null,
  };
}
