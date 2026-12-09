import { useMemo, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { adminLicenseAPI } from '../../services/api';
import { Card, CardContent } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { useToast } from '../../components/ui/Toast';
import { ArrowLeft, RotateCcw, CheckCircle, Clock, Ban } from 'lucide-react';

const STATUS_META: Record<string, { label: string; cls: string }> = {
  unused: { label: 'Unused', cls: 'bg-green-100 text-green-700' },
  active: { label: 'In Use', cls: 'bg-blue-100 text-blue-700' },
  expired: { label: 'Expired', cls: 'bg-gray-200 text-gray-600' },
  revoked: { label: 'Revoked', cls: 'bg-red-100 text-red-600' },
  suspended: { label: 'Suspended', cls: 'bg-amber-100 text-amber-700' },
};

const TIER_BADGE: Record<string, string> = {
  standard: 'bg-gray-100 text-gray-600',
  silver: 'bg-slate-100 text-slate-600',
  gold: 'bg-amber-100 text-amber-700',
  platinum: 'bg-purple-100 text-purple-700',
};

export const AdminOrderRefund = () => {
  const { orderId } = useParams<{ orderId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { success, error: toastError } = useToast();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['order-refund-preview', orderId],
    queryFn: async () => (await adminLicenseAPI.getRefundPreview(orderId!)).data,
    enabled: !!orderId,
  });

  const order = data?.order;
  const licenses: any[] = data?.licenses || [];
  const deductionPct: number = data?.deductionPct ?? 30;
  const windowOpen: boolean = !!order?.refundWindowOpen;

  const selectedLicenses = useMemo(
    () => licenses.filter((l) => selected.has(l.licenseId)),
    [licenses, selected]
  );
  const selectedTotal = selectedLicenses.reduce((s, l) => s + (l.refundAmount || 0), 0);

  const toggle = (licenseId: string, refundable: boolean) => {
    if (!refundable) return;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(licenseId)) next.delete(licenseId);
      else next.add(licenseId);
      return next;
    });
  };

  const toggleAll = () => {
    const refundableIds = licenses.filter((l) => l.refundable).map((l) => l.licenseId);
    const allSelected = refundableIds.every((id) => selected.has(id));
    setSelected(allSelected ? new Set() : new Set(refundableIds));
  };

  const handleRefund = async () => {
    if (!orderId || !selected.size) return;
    setSubmitting(true);
    try {
      const res = await adminLicenseAPI.refundOrderLicenses(orderId, [...selected], reason || undefined);
      success(`Refunded ${res.data?.refundedCount ?? selected.size} license(s) — ₹${res.data?.amount ?? selectedTotal}`);
      queryClient.invalidateQueries({ queryKey: ['admin-orders'] });
      queryClient.invalidateQueries({ queryKey: ['order-refund-preview', orderId] });
      navigate('/admin/orders');
    } catch (e: any) {
      toastError(e?.response?.data?.error || 'Failed to refund');
      queryClient.invalidateQueries({ queryKey: ['order-refund-preview', orderId] });
    } finally {
      setSubmitting(false);
    }
  };

  const refundableCount = licenses.filter((l) => l.refundable).length;
  const allRefundableSelected = refundableCount > 0 && licenses.filter((l) => l.refundable).every((l) => selected.has(l.licenseId));

  return (
    <div className="p-2 sm:p-4 w-full max-w-6xl">
      <button
        onClick={() => navigate('/admin/orders')}
        className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-800 mb-3"
      >
        <ArrowLeft className="w-4 h-4" /> Back to Orders
      </button>

      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-4 gap-2">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-gray-900 flex items-center gap-2">
            <RotateCcw className="w-5 h-5 text-red-600" /> Refund Licenses
          </h1>
          {order && (
            <p className="text-sm text-gray-500 mt-1">
              Order <span className="font-mono">{order.orderNo}</span> · ₹{order.totalAmount?.toLocaleString()} · Paid{' '}
              {order.paidAt ? new Date(order.paidAt).toLocaleDateString() : '—'}
              {order.refundedAmount > 0 && (
                <span className="text-amber-600"> · Already refunded ₹{order.refundedAmount.toLocaleString()}</span>
              )}
            </p>
          )}
        </div>
        {order && (
          <div className={`flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full ${
            windowOpen ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-600'
          }`}>
            {windowOpen ? <Clock className="w-3.5 h-3.5" /> : <Ban className="w-3.5 h-3.5" />}
            {windowOpen
              ? `Refund window open until ${order.refundWindowEndsAt ? new Date(order.refundWindowEndsAt).toLocaleDateString() : '—'}`
              : 'Refund window closed (7 days)'}
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="text-gray-500">Loading licenses...</div>
      ) : isError || !data ? (
        <Card><CardContent className="p-8 text-center text-gray-500">Failed to load refund preview.</CardContent></Card>
      ) : (
        <>
          {/* Summary strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
            <Card><CardContent className="p-3 text-center">
              <div className="text-2xl font-bold text-gray-900">{licenses.length}</div>
              <div className="text-[11px] text-gray-500">Total Licenses</div>
            </CardContent></Card>
            <Card><CardContent className="p-3 text-center">
              <div className="text-2xl font-bold text-green-600">{refundableCount}</div>
              <div className="text-[11px] text-gray-500">Refundable (Unused)</div>
            </CardContent></Card>
            <Card><CardContent className="p-3 text-center">
              <div className="text-2xl font-bold text-blue-600">{licenses.filter((l) => l.status === 'active').length}</div>
              <div className="text-[11px] text-gray-500">In Use</div>
            </CardContent></Card>
            <Card><CardContent className="p-3 text-center">
              <div className="text-2xl font-bold text-purple-600">−{deductionPct}%</div>
              <div className="text-[11px] text-gray-500">Refund Deduction</div>
            </CardContent></Card>
          </div>

          <Card className="mb-4">
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm min-w-[860px]">
                <thead className="bg-gray-50 text-gray-600">
                  <tr>
                    <th className="px-4 py-3 text-left">
                      <input
                        type="checkbox"
                        checked={allRefundableSelected}
                        onChange={toggleAll}
                        disabled={!windowOpen || refundableCount === 0}
                        className="w-4 h-4 accent-purple-600"
                      />
                    </th>
                    <th className="text-left px-4 py-3 font-medium">License</th>
                    <th className="text-left px-4 py-3 font-medium">Product</th>
                    <th className="text-left px-4 py-3 font-medium">Tier</th>
                    <th className="text-left px-4 py-3 font-medium">Status</th>
                    <th className="text-right px-4 py-3 font-medium">Paid</th>
                    <th className="text-right px-4 py-3 font-medium">Refund</th>
                    <th className="text-left px-4 py-3 font-medium">Claimed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {licenses.map((l) => {
                    const meta = STATUS_META[l.status] || STATUS_META.unused;
                    const isSelected = selected.has(l.licenseId);
                    return (
                      <tr
                        key={l.licenseId}
                        onClick={() => toggle(l.licenseId, l.refundable)}
                        className={`cursor-pointer ${l.refundable ? 'hover:bg-gray-50' : 'opacity-50 cursor-not-allowed'} ${isSelected ? 'bg-purple-50/60' : ''}`}
                      >
                        <td className="px-4 py-3">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            disabled={!l.refundable}
                            onChange={() => toggle(l.licenseId, l.refundable)}
                            onClick={(e) => e.stopPropagation()}
                            className="w-4 h-4 accent-purple-600"
                          />
                        </td>
                        <td className="px-4 py-3 font-mono text-xs">{l.licenseKey}</td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-gray-900">{l.productName}</div>
                          <div className="text-[11px] text-gray-400">{l.sku}{l.mode ? ` · ${l.mode}` : ''}</div>
                        </td>
                        <td className="px-4 py-3">
                          {l.tierAtPurchase && l.tierAtPurchase !== 'standard' ? (
                            <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${TIER_BADGE[l.tierAtPurchase] || TIER_BADGE.standard}`}>
                              {l.tierAtPurchase}
                            </span>
                          ) : (
                            <span className="text-[11px] text-gray-400">standard</span>
                          )}
                        </td>
                        <td className="px-4 py-3"><span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${meta.cls}`}>{meta.label}</span></td>
                        <td className="px-4 py-3 text-right font-medium">₹{l.pricePaid?.toLocaleString()}</td>
                        <td className="px-4 py-3 text-right font-bold text-green-700">
                          {l.refundable ? `₹${l.refundAmount?.toLocaleString()}` : '—'}
                        </td>
                        <td className="px-4 py-3 text-gray-500 text-xs">
                          {l.createdAt ? new Date(l.createdAt).toLocaleDateString() : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile list */}
            <div className="md:hidden divide-y divide-gray-100">
              {licenses.map((l) => {
                const meta = STATUS_META[l.status] || STATUS_META.unused;
                const isSelected = selected.has(l.licenseId);
                return (
                  <div
                    key={l.licenseId}
                    onClick={() => toggle(l.licenseId, l.refundable)}
                    className={`p-3 flex items-start gap-3 ${l.refundable ? 'cursor-pointer' : 'opacity-50'} ${isSelected ? 'bg-purple-50' : ''}`}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      disabled={!l.refundable}
                      onChange={() => toggle(l.licenseId, l.refundable)}
                      onClick={(e) => e.stopPropagation()}
                      className="w-4 h-4 mt-1 accent-purple-600"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs text-gray-900 truncate">{l.licenseKey}</span>
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full flex-shrink-0 ${meta.cls}`}>{meta.label}</span>
                      </div>
                      <div className="text-sm font-medium text-gray-800 mt-0.5">{l.productName}</div>
                      <div className="text-[11px] text-gray-400">{l.sku}{l.mode ? ` · ${l.mode}` : ''}{l.tierAtPurchase && l.tierAtPurchase !== 'standard' ? ` · ${l.tierAtPurchase}` : ''}</div>
                      <div className="flex items-center justify-between mt-1.5">
                        <span className="text-xs text-gray-500">Paid ₹{l.pricePaid?.toLocaleString()}</span>
                        <span className="text-sm font-bold text-green-700">{l.refundable ? `Refund ₹${l.refundAmount?.toLocaleString()}` : 'Not refundable'}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          {/* Refund summary + confirm */}
          <Card>
            <CardContent className="p-4 sm:p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <div>
                  <div className="text-sm text-gray-600">
                    Selected <span className="font-bold text-gray-900">{selected.size}</span> of {refundableCount} refundable license(s)
                  </div>
                  <div className="text-xs text-gray-400 mt-0.5">
                    Each refund = purchase price − {deductionPct}% deduction
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] text-gray-500">Total Refund</div>
                  <div className="text-2xl font-extrabold text-green-700">₹{selectedTotal.toLocaleString()}</div>
                </div>
              </div>
              <Input
                label="Refund Reason (optional)"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Customer returned unused keys"
              />
              <div className="flex flex-col sm:flex-row justify-end gap-2 mt-4">
                <Button variant="secondary" onClick={() => navigate('/admin/orders')}>Cancel</Button>
                <Button
                  variant="danger"
                  onClick={handleRefund}
                  disabled={submitting || !windowOpen || selected.size === 0}
                >
                  {submitting ? 'Processing...' : `Refund ₹${selectedTotal.toLocaleString()}`}
                </Button>
              </div>
              {!windowOpen && (
                <p className="text-xs text-red-600 mt-2 flex items-center gap-1">
                  <Ban className="w-3.5 h-3.5" /> Refund window closed — this order was paid more than 7 days ago.
                </p>
              )}
              {windowOpen && refundableCount === 0 && (
                <p className="text-xs text-gray-500 mt-2 flex items-center gap-1">
                  <CheckCircle className="w-3.5 h-3.5" /> No refundable licenses — all are in use or already refunded.
                </p>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
};

export default AdminOrderRefund;
