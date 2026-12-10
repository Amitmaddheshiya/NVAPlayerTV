import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { MonitorSmartphone, CheckCircle2, AlertTriangle, Loader2, Tv } from 'lucide-react';
import { publicActivationAPI } from '../services/api';
import { PaymentInfoBox } from '../components/PaymentInfoBox';

interface ActivationProduct {
  sku: string;
  name: string;
  mode: 'usb' | 'lan' | 'cloud' | 'adminOnly';
  billingType: string;
  price: number;
  validityDays: number;
  graceDays: number;
  isLifetime: boolean;
}

// Pseudo-mode grouping — mirrors the CMS device form: 'lan-lifetime' is a
// UI-only option; the real device mode is always 'lan'.
type PseudoMode = 'usb' | 'lan' | 'lan-lifetime';

const MODE_META: Record<PseudoMode, { label: string; hint: string }> = {
  usb: { label: 'USB Mode', hint: 'USB / Storage playback only' },
  lan: { label: 'LAN Mode', hint: 'Local hybrid — USB priority + LAN CMS (yearly)' },
  'lan-lifetime': { label: 'LAN Lifetime', hint: 'LAN mode — pay once, never expires' },
};

const inr = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

const validityLabel = (p: ActivationProduct) =>
  p.isLifetime ? 'Lifetime' : p.validityDays > 0 ? `${p.validityDays} days` : '—';

export function ActivateDevice() {
  const [searchParams] = useSearchParams();
  const qrDeviceId = (searchParams.get('d') || '').trim();

  const [products, setProducts] = useState<ActivationProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [deviceStatus, setDeviceStatus] = useState<{ exists: boolean; activated: boolean; name?: string } | null>(null);

  const [form, setForm] = useState({
    deviceId: qrDeviceId,
    deviceName: '',
    businessName: '',
    mobile: '',
    location: '',
    mode: 'usb' as PseudoMode,
    productSku: '',
    paymentRef: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [orderNo, setOrderNo] = useState('');

  // ---- load products + device status ----
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [prodRes, devRes] = await Promise.all([
          publicActivationAPI.getProducts(),
          qrDeviceId ? publicActivationAPI.getDevice(qrDeviceId).catch(() => null) : Promise.resolve(null),
        ]);
        if (!mounted) return;
        const list: ActivationProduct[] = prodRes.data?.products || [];
        setProducts(list);
        if (devRes?.data) setDeviceStatus(devRes.data);
        // Default mode = first pseudo-mode that has products.
        const firstMode: PseudoMode = list.some((p) => p.mode === 'usb') ? 'usb'
          : list.some((p) => p.mode === 'lan' && !p.isLifetime) ? 'lan'
          : list.some((p) => p.mode === 'lan' && p.isLifetime) ? 'lan-lifetime' : 'usb';
        setForm((f) => ({ ...f, mode: firstMode }));
      } catch {
        if (mounted) setLoadError('Could not load plans. Please check your connection and retry.');
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- mode → product filtering ----
  const effectiveMode: 'usb' | 'lan' = form.mode === 'lan-lifetime' ? 'lan' : form.mode;
  const modeProducts = useMemo(
    () => products.filter((p) =>
      p.mode === effectiveMode &&
      (form.mode !== 'lan-lifetime' || p.isLifetime) &&
      (form.mode !== 'lan' || !p.isLifetime)
    ),
    [products, effectiveMode, form.mode]
  );

  // Keep productSku valid when mode changes.
  useEffect(() => {
    if (!modeProducts.some((p) => p.sku === form.productSku)) {
      setForm((f) => ({ ...f, productSku: modeProducts[0]?.sku || '' }));
    }
  }, [modeProducts, form.productSku]);

  const selectedProduct = modeProducts.find((p) => p.sku === form.productSku) || null;

  // Header price cards — one per pseudo-mode that has products.
  const modeCards = useMemo(() => {
    const cards: { mode: PseudoMode; price: number; label: string }[] = [];
    (['usb', 'lan', 'lan-lifetime'] as PseudoMode[]).forEach((m) => {
      const eff: 'usb' | 'lan' = m === 'lan-lifetime' ? 'lan' : m;
      const list = products.filter((p) =>
        p.mode === eff &&
        (m === 'lan-lifetime' ? p.isLifetime : m === 'lan' ? !p.isLifetime : true)
      );
      if (list.length) {
        const min = Math.min(...list.map((p) => p.price));
        cards.push({ mode: m, price: min, label: MODE_META[m].label });
      }
    });
    return cards;
  }, [products]);

  // ---- validation ----
  const validate = (): boolean => {
    const e: Record<string, string> = {};
    if (!form.deviceId.trim()) e.deviceId = 'Device ID is required';
    if (!form.deviceName.trim()) e.deviceName = 'Device Name is required';
    if (!form.businessName.trim()) e.businessName = 'Customer Business Name is required';
    if (!/^\d{10}$/.test(form.mobile.trim())) e.mobile = 'Enter a valid 10-digit mobile number';
    if (!form.location.trim()) e.location = 'Location is required';
    if (!form.productSku) e.productSku = 'Select a license plan';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!validate() || submitting) return;
    setSubmitting(true);
    setSubmitError('');
    try {
      const res = await publicActivationAPI.createOrder({
        deviceId: form.deviceId.trim(),
        deviceName: form.deviceName.trim(),
        businessName: form.businessName.trim(),
        mobile: form.mobile.trim(),
        location: form.location.trim(),
        mode: effectiveMode,
        productSku: form.productSku,
        paymentRef: form.paymentRef.trim() || undefined,
      });
      setOrderNo(res.data?.orderNo || '');
    } catch (err: any) {
      setSubmitError(err.response?.data?.error || 'Submission failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const inputCls = (hasError?: string) =>
    `w-full px-3 py-2.5 rounded-lg border text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${
      hasError ? 'border-red-400 bg-red-50' : 'border-gray-300'
    }`;

  // ---- success state ----
  if (orderNo) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-xl max-w-md w-full p-8 text-center">
          <CheckCircle2 className="w-16 h-16 text-green-500 mx-auto mb-4" />
          <h1 className="text-2xl font-bold text-gray-900 mb-2">Request Submitted</h1>
          <p className="text-gray-600 mb-1">Order <span className="font-mono font-semibold">{orderNo}</span></p>
          <p className="text-sm text-gray-500 mb-6">
            Your activation request is pending admin confirmation. Once confirmed,
            the TV will activate automatically — no further action needed.
          </p>
          <div className="bg-blue-50 rounded-lg p-4 text-sm text-blue-800">
            <Tv className="w-5 h-5 inline mr-2" />
            Keep this screen or the TV on — activation happens within a few minutes of confirmation.
          </div>
          <div className="mt-4">
            <PaymentInfoBox compact />
          </div>
          <p className="text-[11px] text-gray-400 mt-3">
            Haven't paid yet? Complete the payment above and share the transaction ID with support.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100">
      {/* Header */}
      <div className="bg-white shadow-sm border-b">
        <div className="max-w-2xl mx-auto px-4 py-4">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center">
              <MonitorSmartphone className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-gray-900">Activate Your TV</h1>
              <p className="text-xs text-gray-500">Scan the QR on your TV and fill this form</p>
            </div>
          </div>
          {/* Mode price cards */}
          {!loading && modeCards.length > 0 && (
            <div className="grid grid-cols-3 gap-2">
              {modeCards.map((c) => (
                <button
                  key={c.mode}
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, mode: c.mode }))}
                  className={`rounded-lg border px-2 py-2 text-center transition ${
                    form.mode === c.mode
                      ? 'border-blue-600 bg-blue-50 ring-1 ring-blue-600'
                      : 'border-gray-200 bg-white hover:border-blue-300'
                  }`}
                >
                  <div className="text-[11px] font-medium text-gray-600 leading-tight">{c.label}</div>
                  <div className="text-sm font-bold text-gray-900 mt-0.5">{inr(c.price)}</div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="max-w-2xl mx-auto px-4 py-6">
        {loading ? (
          <div className="flex items-center justify-center py-16 text-gray-500">
            <Loader2 className="w-6 h-6 animate-spin mr-2" /> Loading plans...
          </div>
        ) : loadError ? (
          <div className="bg-red-50 border border-red-200 rounded-xl p-6 text-center text-red-700">{loadError}</div>
        ) : (
          <form onSubmit={handleSubmit} className="bg-white rounded-2xl shadow-lg p-6 space-y-4">
            {/* Device already activated warning */}
            {deviceStatus?.activated && (
              <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-800">
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                <span>This device is already activated{deviceStatus.name ? ` (${deviceStatus.name})` : ''}. No new activation is needed.</span>
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Device ID <span className="text-red-500">*</span></label>
              <input
                className={`${inputCls(errors.deviceId)} font-mono`}
                value={form.deviceId}
                onChange={(e) => setForm({ ...form, deviceId: e.target.value })}
                placeholder="From the TV screen / QR code"
              />
              {errors.deviceId && <p className="text-xs text-red-600 mt-1">{errors.deviceId}</p>}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Device Name <span className="text-red-500">*</span></label>
                <input className={inputCls(errors.deviceName)} value={form.deviceName} onChange={(e) => setForm({ ...form, deviceName: e.target.value })} placeholder="e.g. Reception TV" />
                {errors.deviceName && <p className="text-xs text-red-600 mt-1">{errors.deviceName}</p>}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Customer Business Name <span className="text-red-500">*</span></label>
                <input className={inputCls(errors.businessName)} value={form.businessName} onChange={(e) => setForm({ ...form, businessName: e.target.value })} placeholder="Your business name" />
                {errors.businessName && <p className="text-xs text-red-600 mt-1">{errors.businessName}</p>}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Mobile Number <span className="text-red-500">*</span></label>
                <input className={inputCls(errors.mobile)} value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value.replace(/\D/g, '').slice(0, 10) })} placeholder="10-digit mobile" inputMode="numeric" />
                {errors.mobile && <p className="text-xs text-red-600 mt-1">{errors.mobile}</p>}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Location <span className="text-red-500">*</span></label>
                <input className={inputCls(errors.location)} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="City / area" />
                {errors.location && <p className="text-xs text-red-600 mt-1">{errors.location}</p>}
              </div>
            </div>

            {/* Playback Mode */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Playback Mode <span className="text-red-500">*</span></label>
              <div className="grid grid-cols-3 gap-2">
                {modeCards.map((c) => (
                  <button
                    key={c.mode}
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, mode: c.mode }))}
                    className={`rounded-lg border px-2 py-2.5 text-center transition ${
                      form.mode === c.mode
                        ? 'border-blue-600 bg-blue-50 ring-1 ring-blue-600'
                        : 'border-gray-300 bg-white hover:border-blue-300'
                    }`}
                  >
                    <div className="text-xs font-semibold text-gray-900">{MODE_META[c.mode].label}</div>
                    <div className="text-[10px] text-gray-500 mt-0.5 leading-tight">{MODE_META[c.mode].hint}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* License Plan */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">License Plan <span className="text-red-500">*</span></label>
              <select
                className={inputCls(errors.productSku)}
                value={form.productSku}
                onChange={(e) => setForm({ ...form, productSku: e.target.value })}
              >
                {modeProducts.map((p) => (
                  <option key={p.sku} value={p.sku}>
                    {p.name} — {inr(p.price)} · {validityLabel(p)}
                  </option>
                ))}
              </select>
              {errors.productSku && <p className="text-xs text-red-600 mt-1">{errors.productSku}</p>}
            </div>

            {/* Live price */}
            {selectedProduct && (
              <div className="flex items-center justify-between bg-gray-50 rounded-lg px-4 py-3">
                <span className="text-sm text-gray-600">Total payable (admin confirms payment)</span>
                <span className="text-xl font-bold text-gray-900">{inr(selectedProduct.price)}</span>
              </div>
            )}

            {/* Payment details — UPI QR + bank info from GlobalConfig */}
            <PaymentInfoBox />

            {/* Payment reference — optional UPI txn id the customer already paid with */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Payment Reference (optional)</label>
              <input
                className={inputCls()}
                value={form.paymentRef}
                onChange={(e) => setForm({ ...form, paymentRef: e.target.value })}
                placeholder="UPI Transaction ID / payment ref (if already paid)"
              />
            </div>

            {submitError && (
              <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700">{submitError}</div>
            )}

            <button
              type="submit"
              disabled={submitting || !!deviceStatus?.activated}
              className="w-full py-3 rounded-lg bg-blue-600 text-white font-semibold text-sm hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              {submitting ? 'Submitting...' : 'Submit Activation Request'}
            </button>
            <p className="text-[11px] text-gray-400 text-center">
              Your device activates automatically once the admin confirms your payment.
            </p>
          </form>
        )}
      </div>
    </div>
  );
}

export default ActivateDevice;
