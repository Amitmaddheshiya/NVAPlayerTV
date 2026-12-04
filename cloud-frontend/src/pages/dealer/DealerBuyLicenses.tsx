import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { dealerLicenseAPI } from '../../services/api';
import { Card, CardContent } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { useToast } from '../../components/ui/Toast';
import { ShoppingCart, Package, Crown, Medal, Award, Sparkles, BadgePercent, Usb, Wifi, Cloud, CloudCog } from 'lucide-react';

const TIER_META: Record<string, { label: string; icon: any; text: string; badge: string }> = {
  standard: { label: 'Standard', icon: Package, text: 'text-gray-600', badge: 'bg-gray-100 text-gray-600' },
  silver: { label: 'Silver', icon: Medal, text: 'text-slate-500', badge: 'bg-slate-100 text-slate-600' },
  gold: { label: 'Gold', icon: Award, text: 'text-amber-600', badge: 'bg-amber-100 text-amber-700' },
  platinum: { label: 'Platinum', icon: Crown, text: 'text-purple-600', badge: 'bg-purple-100 text-purple-700' },
};

const MODE_META: Record<string, { label: string; icon: any; gradient: string; desc: string }> = {
  usb: {
    label: 'USB Standalone',
    icon: Usb,
    gradient: 'from-emerald-500 via-teal-500 to-cyan-600',
    desc: 'Offline playback — no internet needed',
  },
  lan: {
    label: 'LAN On-Prem',
    icon: Wifi,
    gradient: 'from-blue-500 via-indigo-500 to-violet-600',
    desc: 'Local network CMS — your own server',
  },
  cloud: {
    label: 'Cloud Managed',
    icon: Cloud,
    gradient: 'from-violet-500 via-purple-500 to-fuchsia-600',
    desc: 'Fully managed cloud — update from anywhere',
  },
  cloudByos: {
    label: 'Cloud BYOS',
    icon: CloudCog,
    gradient: 'from-amber-500 via-orange-500 to-rose-500',
    desc: 'Your own cloud server — full data control',
  },
};

const TIER_ORDER = ['standard', 'silver', 'gold', 'platinum'] as const;

export const DealerBuyLicenses = () => {
  const queryClient = useQueryClient();
  const { success, error: toastError } = useToast();
  const [cart, setCart] = useState<Record<string, number>>({});
  const [paymentRef, setPaymentRef] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const productsQuery = useQuery({
    queryKey: ['dealer-products'],
    queryFn: async () => (await dealerLicenseAPI.getProducts()).data,
  });

  const products = productsQuery.data?.products || [];
  const tier = productsQuery.data?.tier || 'standard';
  const progress = productsQuery.data?.progress;
  const thresholds = productsQuery.data?.thresholds || { silver: 10, gold: 25, platinum: 50 };
  const TierIcon = TIER_META[tier]?.icon || Package;

  const cartItems = Object.entries(cart)
    .filter(([, qty]) => qty > 0)
    .map(([sku, qty]) => ({ sku, qty }));
  const cartTotalQty = cartItems.reduce((s, i) => s + i.qty, 0);

  // Prospective tier: current valid licenses + licenses in this cart.
  // Mirrors backend getPriceQuote(extraLicenses) so UI == charged price.
  const licenseCount = Number(progress?.licenseCount ?? 0);
  const prospectiveCount = licenseCount + cartTotalQty;
  const tierForCount = (count: number): string => {
    const list = [
      { t: 'platinum', min: Number(thresholds.platinum || 0) },
      { t: 'gold', min: Number(thresholds.gold || 0) },
      { t: 'silver', min: Number(thresholds.silver || 0) },
    ].sort((a, b) => b.min - a.min);
    for (const x of list) if (count >= x.min) return x.t;
    return 'standard';
  };
  const prospectiveTier = cartTotalQty > 0 ? tierForCount(prospectiveCount) : tier;
  const priceAt = (p: any, t: string) =>
    t === 'standard' ? p.mrp : Math.round(p.mrp * (1 - Number(p.tierDiscounts?.[t] || 0) / 100));

  const cartTotal = cartItems.reduce((sum, item) => {
    const p = products.find((x: any) => x.sku === item.sku);
    return sum + (p ? priceAt(p, prospectiveTier) * item.qty : 0);
  }, 0);
  const cartMrpTotal = cartItems.reduce((sum, item) => {
    const p = products.find((x: any) => x.sku === item.sku);
    return sum + (p ? p.mrp * item.qty : 0);
  }, 0);
  const cartSavings = cartMrpTotal - cartTotal;
  const cartDiscountPct = cartMrpTotal > 0 ? Math.round((cartSavings / cartMrpTotal) * 1000) / 10 : 0;
  const tierUpgraded = prospectiveTier !== tier;

  const setQty = (sku: string, qty: number) => {
    setCart((prev) => {
      const next = { ...prev };
      if (qty <= 0) delete next[sku];
      else next[sku] = qty;
      return next;
    });
  };

  const handleOrder = async () => {
    if (!cartItems.length) return;
    setSubmitting(true);
    try {
      await dealerLicenseAPI.createOrder(cartItems, paymentRef || undefined);
      success('Order placed! Admin will confirm payment and generate your licenses.');
      setCart({});
      setPaymentRef('');
      queryClient.invalidateQueries({ queryKey: ['dealer-orders'] });
      queryClient.invalidateQueries({ queryKey: ['dealer-products'] });
    } catch (e: any) {
      toastError(e?.response?.data?.error || 'Failed to place order');
    } finally {
      setSubmitting(false);
    }
  };

  const tierThresholdLabel = (t: string) =>
    t === 'standard' ? '0+ licenses' : `${thresholds[t as keyof typeof thresholds] ?? 0}+ licenses`;

  return (
    <div className="p-2 sm:p-4 w-full">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-4 sm:mb-6 gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl md:text-3xl font-bold text-gray-900 flex items-center gap-2">
            <ShoppingCart className="w-5 h-5 sm:w-6 sm:h-6" /> Buy Licenses
          </h1>
          <p className="text-gray-600 mt-1 text-xs sm:text-sm">Purchase device licenses. Discounts apply automatically based on your tier.</p>
        </div>
        <div className="flex items-center gap-2">
          <TierIcon className={`w-5 h-5 sm:w-6 sm:h-6 ${TIER_META[tier]?.text}`} />
          <div className="text-right">
            <div className={`text-xs sm:text-sm font-bold px-2 py-0.5 rounded-full inline-block ${TIER_META[tier]?.badge}`}>
              {TIER_META[tier]?.label} Tier
            </div>
            {progress?.nextTier && (
              <div className="text-[11px] text-gray-500 mt-1">
                {progress.nextTier.needed} more license{progress.nextTier.needed > 1 ? 's' : ''} → {progress.nextTier.label}
              </div>
            )}
          </div>
        </div>
      </div>

      {productsQuery.isLoading ? (
        <div className="text-gray-500">Loading products...</div>
      ) : products.length === 0 ? (
        <Card><CardContent className="p-8 text-center text-gray-500">No products available yet.</CardContent></Card>
      ) : (
        <>
          {/* Mode cards — colorful premium gradients */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
            {products.map((p: any) => {
              const meta = MODE_META[p.mode] || MODE_META.usb;
              const Icon = meta.icon;
              return (
                <div
                  key={p.sku}
                  className={`relative overflow-hidden rounded-2xl bg-gradient-to-br ${meta.gradient} text-white shadow-lg hover:shadow-xl transition-shadow`}
                >
                  {/* decorative glow */}
                  <div className="absolute -top-10 -right-10 w-40 h-40 rounded-full bg-white/10 blur-2xl" />
                  <div className="absolute -bottom-12 -left-8 w-44 h-44 rounded-full bg-black/10 blur-2xl" />
                  <div className="relative p-5">
                    <div className="flex items-start justify-between mb-3">
                      <div className="flex items-center gap-3">
                        <div className="w-11 h-11 rounded-xl bg-white/20 backdrop-blur flex items-center justify-center">
                          <Icon className="w-6 h-6" />
                        </div>
                        <div>
                          <h3 className="font-bold text-lg leading-tight">{p.name}</h3>
                          <p className="text-[11px] text-white/80">{meta.label} · {p.billingType === 'one_time' ? 'Lifetime' : p.billingType === 'annual' ? 'Annual' : 'Yearly'}</p>
                        </div>
                      </div>
                      {(() => {
                        const projPct = prospectiveTier === 'standard' ? 0 : Number(p.tierDiscounts?.[prospectiveTier] || 0);
                        return projPct > 0 ? (
                          <span className="text-[10px] px-2 py-1 rounded-full bg-white/25 backdrop-blur font-bold flex items-center gap-1 discount-pop">
                            <BadgePercent className="w-3 h-3" />-{projPct}%
                          </span>
                        ) : null;
                      })()}
                    </div>
                    <p className="text-[11px] text-white/75 mb-3">{meta.desc}</p>
                    <div className="flex items-end justify-between flex-wrap gap-y-2">
                      <div className="flex items-baseline gap-2 flex-wrap">
                        <span className="text-2xl font-extrabold discount-pop">₹{priceAt(p, prospectiveTier).toLocaleString()}</span>
                        {priceAt(p, prospectiveTier) < p.mrp && <span className="text-sm text-white/60 line-through">₹{p.mrp.toLocaleString()}</span>}
                        <span className="text-[11px] text-white/70">/ device</span>
                      </div>
                      <span className="text-[10px] px-2 py-0.5 rounded-full border border-white/30 bg-white/10">
                        {p.validityDays > 0 ? `${p.validityDays}d validity` : 'Lifetime'}
                      </span>
                    </div>
                    {/* Live tier price preview — what each tier pays per device */}
                    <div className="mt-3 grid grid-cols-3 gap-1.5">
                      {(['silver', 'gold', 'platinum'] as const).map((t) => {
                        const pct = Number(p.tierDiscounts?.[t] || 0);
                        const price = Math.round(p.mrp * (1 - pct / 100));
                        const isCurrent = t === prospectiveTier;
                        return (
                          <div
                            key={t}
                            className={`rounded-lg px-2 py-1.5 text-center border transition-all ${
                              isCurrent
                                ? 'bg-white/25 border-white/60 shadow-sm'
                                : 'bg-white/10 border-white/20'
                            }`}
                          >
                            <div className="text-[9px] font-bold uppercase tracking-wide text-white/80">
                              {TIER_META[t].label}{isCurrent ? ' •' : ''}
                            </div>
                            <div className="text-[13px] font-extrabold leading-tight">
                              ₹{price.toLocaleString()}
                            </div>
                            <div className={`text-[9px] font-semibold ${pct > 0 ? 'text-green-200' : 'text-white/50'}`}>
                              {pct > 0 ? `-${pct}%` : 'MRP'}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    {(() => {
                      const projPrice = priceAt(p, prospectiveTier);
                      const projPct = prospectiveTier === 'standard' ? 0 : Number(p.tierDiscounts?.[prospectiveTier] || 0);
                      if (projPct <= 0) return null;
                      return (
                        <div className="mt-2 text-[11px] font-medium bg-white/15 rounded-lg px-2 py-1 inline-flex items-center gap-1">
                          <Sparkles className="w-3 h-3" />
                          {TIER_META[prospectiveTier]?.label} tier price — you save ₹{(p.mrp - projPrice).toLocaleString()} per device
                        </div>
                      );
                    })()}
                    <div className="flex items-center gap-2 mt-3">
                      <Button size="sm" variant="secondary" onClick={() => setQty(p.sku, (cart[p.sku] || 0) - 1)} disabled={!cart[p.sku]}>−</Button>
                      <span className="w-8 text-center font-bold text-gray-900 bg-white rounded-lg py-1">{cart[p.sku] || 0}</span>
                      <Button size="sm" variant="secondary" onClick={() => setQty(p.sku, (cart[p.sku] || 0) + 1)}>+</Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Tier discount table — kitne licenses par kitna % off */}
          <Card className="mb-6">
            <CardContent className="p-4 sm:p-5">
              <h3 className="font-semibold text-gray-900 flex items-center gap-2 mb-1">
                <BadgePercent className="w-4 h-4 text-purple-600" /> Tier-wise Discounts
              </h3>
              <p className="text-xs text-gray-500 mb-4">Buy more licenses to unlock bigger discounts automatically.</p>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm min-w-[560px]">
                  <thead>
                    <tr className="text-left text-gray-500 border-b">
                      <th className="py-2 pr-4 font-medium">Product</th>
                      {TIER_ORDER.map((t) => (
                        <th key={t} className="py-2 px-3 font-medium text-center">
                          <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold ${TIER_META[t].badge}`}>
                            {TIER_META[t].label}
                          </span>
                          <div className="text-[10px] font-normal text-gray-400 mt-0.5">{tierThresholdLabel(t)}</div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {products.map((p: any) => (
                      <tr key={p.sku} className="border-b last:border-0">
                        <td className="py-2.5 pr-4">
                          <div className="font-medium text-gray-900">{p.name}</div>
                          <div className="text-[11px] text-gray-400">MRP ₹{p.mrp.toLocaleString()}</div>
                        </td>
                        {TIER_ORDER.map((t) => {
                          const pct = t === 'standard' ? 0 : Number(p.tierDiscounts?.[t] || 0);
                          const price = Math.round(p.mrp * (1 - pct / 100));
                          const isCurrent = t === tier;
                          return (
                            <td key={t} className={`py-2.5 px-3 text-center ${isCurrent ? 'bg-purple-50/60 rounded-lg' : ''}`}>
                              <div className={`font-semibold ${pct > 0 ? 'text-green-600' : 'text-gray-400'}`}>
                                {pct > 0 ? `-${pct}%` : '—'}
                              </div>
                              <div className="text-[11px] text-gray-500">₹{price.toLocaleString()}</div>
                              {isCurrent && <div className="text-[9px] text-purple-600 font-semibold mt-0.5">YOUR TIER</div>}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile: per-product tier price cards */}
              <div className="md:hidden space-y-3">
                {products.map((p: any) => (
                  <div key={p.sku} className="rounded-xl border border-gray-200 p-3">
                    <div className="flex items-center justify-between mb-2">
                      <div>
                        <div className="font-medium text-gray-900 text-sm">{p.name}</div>
                        <div className="text-[11px] text-gray-400">MRP ₹{p.mrp.toLocaleString()}</div>
                      </div>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {TIER_ORDER.map((t) => {
                        const pct = t === 'standard' ? 0 : Number(p.tierDiscounts?.[t] || 0);
                        const price = Math.round(p.mrp * (1 - pct / 100));
                        const isCurrent = t === tier;
                        return (
                          <div key={t} className={`rounded-lg px-1.5 py-2 text-center border ${isCurrent ? 'border-purple-300 bg-purple-50' : 'border-gray-200 bg-gray-50'}`}>
                            <div className={`text-[9px] font-bold uppercase ${isCurrent ? 'text-purple-600' : 'text-gray-500'}`}>
                              {TIER_META[t].label}{isCurrent ? ' •' : ''}
                            </div>
                            <div className={`text-xs font-extrabold ${pct > 0 ? 'text-green-600' : 'text-gray-500'}`}>{pct > 0 ? `-${pct}%` : '—'}</div>
                            <div className="text-[11px] font-semibold text-gray-800">₹{price.toLocaleString()}</div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </>
      )}

      {cartItems.length > 0 && (
        <Card className="sticky bottom-2 sm:bottom-4">
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-gray-900">Order Summary</h3>
              <div className="text-right">
                <span className="text-xl font-bold text-gray-900">₹{cartTotal.toLocaleString()}</span>
                <div className="text-[10px] text-gray-400">total payable</div>
              </div>
            </div>
            <div className="space-y-1 mb-3">
              {cartItems.map((item) => {
                const p = products.find((x: any) => x.sku === item.sku);
                return (
                  <div key={item.sku} className="flex justify-between text-sm text-gray-600">
                    <span>{p?.name} × {item.qty}</span>
                    <span>₹{(p ? priceAt(p, prospectiveTier) : 0) * item.qty}</span>
                  </div>
                );
              })}
            </div>
            {tierUpgraded && (
              <div className="mb-3 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs font-semibold text-amber-800 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                This order unlocks {TIER_META[prospectiveTier]?.label} pricing — {prospectiveCount} licenses total
              </div>
            )}
            {/* Live price breakdown — MRP, discount %, amount off, payable */}
            <div className="rounded-xl bg-gray-50 border border-gray-200 p-3 mb-3 space-y-1.5 text-sm">
              <div className="flex justify-between text-gray-600">
                <span>MRP Total</span>
                <span className="line-through decoration-gray-400">₹{cartMrpTotal.toLocaleString()}</span>
              </div>
              {cartSavings > 0 && (
                <div className="flex justify-between items-center">
                  <span className="text-green-700 font-medium flex items-center gap-1.5">
                    <BadgePercent className="w-4 h-4 text-green-600 discount-pop" />
                    {TIER_META[prospectiveTier]?.label} Discount
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-md bg-green-100 text-green-700 discount-pop">
                      {cartDiscountPct}% OFF
                    </span>
                    <span className="text-green-700 font-semibold">−₹{cartSavings.toLocaleString()}</span>
                  </span>
                </div>
              )}
              <div className="flex justify-between items-center pt-1.5 border-t border-gray-200">
                <span className="font-semibold text-gray-900">You Pay</span>
                <span className="text-lg font-extrabold text-purple-700">₹{cartTotal.toLocaleString()}</span>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <Input
                placeholder="Payment reference (UPI/txn ID, optional)"
                value={paymentRef}
                onChange={(e) => setPaymentRef(e.target.value)}
                className="flex-1"
              />
              <Button onClick={handleOrder} disabled={submitting} className="w-full sm:w-auto">
                {submitting ? 'Placing...' : 'Place Order'}
              </Button>
            </div>
            <p className="text-[11px] text-gray-400 mt-2">Admin will verify payment and generate your license keys. You'll see them in Orders → Licenses.</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
};

export default DealerBuyLicenses;
