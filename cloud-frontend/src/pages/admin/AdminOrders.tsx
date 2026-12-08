import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { adminLicenseAPI } from '../../services/api';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { useToast } from '../../components/ui/Toast';
import { ClipboardList, CheckCircle, RotateCcw, Search, Trash2, QrCode } from 'lucide-react';

const STATUS_META: Record<string, { label: string; color: string }> = {
  pending: { label: 'Pending', color: 'text-amber-600' },
  paid: { label: 'Paid', color: 'text-green-600' },
  refunded: { label: 'Refunded', color: 'text-gray-500' },
  cancelled: { label: 'Cancelled', color: 'text-red-500' },
};

export const AdminOrders = () => {
  const queryClient = useQueryClient();
  const { success, error: toastError } = useToast();
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [confirmTarget, setConfirmTarget] = useState<any | null>(null);
  const [refundTarget, setRefundTarget] = useState<any | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [txnRef, setTxnRef] = useState('');
  const [refundReason, setRefundReason] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['admin-orders', statusFilter, search],
    queryFn: async () => (await adminLicenseAPI.getOrders({ status: statusFilter === 'all' ? undefined : statusFilter, search: search || undefined })).data,
  });
  const orders = data?.orders || [];

  const handleConfirm = async () => {
    if (!confirmTarget) return;
    try {
      const res = await adminLicenseAPI.confirmOrder(confirmTarget._id, txnRef || undefined);
      const act = res.data?.activation;
      if (act?.activated) {
        success(`Order ${confirmTarget.orderNo} confirmed — device ${act.deviceId} activated`);
      } else if (act?.error) {
        success(`Order ${confirmTarget.orderNo} confirmed — licenses generated, but device activation failed: ${act.error}`);
      } else {
        success(`Order ${confirmTarget.orderNo} confirmed — licenses generated`);
      }
      setConfirmTarget(null);
      setTxnRef('');
      queryClient.invalidateQueries({ queryKey: ['admin-orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin-products'] });
      queryClient.invalidateQueries({ queryKey: ['admin-devices'] });
    } catch (e: any) {
      toastError(e?.response?.data?.error || 'Failed to confirm');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await adminLicenseAPI.deleteOrder(deleteTarget._id);
      success(`Order ${deleteTarget.orderNo} deleted`);
      setDeleteTarget(null);
      queryClient.invalidateQueries({ queryKey: ['admin-orders'] });
    } catch (e: any) {
      toastError(e?.response?.data?.error || 'Failed to delete order');
    }
  };

  const handleRefund = async () => {
    if (!refundTarget) return;
    try {
      await adminLicenseAPI.refundOrder(refundTarget._id, refundReason || undefined);
      success(`Order ${refundTarget.orderNo} refunded — licenses revoked`);
      setRefundTarget(null);
      setRefundReason('');
      queryClient.invalidateQueries({ queryKey: ['admin-orders'] });
    } catch (e: any) {
      toastError(e?.response?.data?.error || 'Failed to refund');
    }
  };

  return (
    <div className="p-1.5 sm:p-2 md:p-3 w-full">
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center mb-3 sm:mb-4 md:mb-6 gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl md:text-3xl font-bold text-gray-900 flex items-center gap-2">
            <ClipboardList className="w-5 h-5 sm:w-6 sm:h-6" /> Orders
          </h1>
          <p className="text-gray-600 mt-1 text-xs sm:text-sm">Verify payments and generate licenses.</p>
        </div>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full lg:w-auto">
          <form
            onSubmit={(e) => { e.preventDefault(); setSearch(searchInput.trim()); }}
            className="flex items-center gap-2 w-full sm:w-auto"
          >
            <div className="relative flex-1 sm:flex-none">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search order no, buyer, ref..."
                className="pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm w-full sm:w-64 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <Button type="submit" size="sm" variant="secondary">Search</Button>
            {search && (
              <Button type="button" size="sm" variant="secondary" onClick={() => { setSearch(''); setSearchInput(''); }}>
                Clear
              </Button>
            )}
          </form>
          <div className="flex flex-wrap gap-2">
            {['all', 'pending', 'paid', 'refunded'].map((s) => (
              <Button key={s} size="sm" variant={statusFilter === s ? 'primary' : 'secondary'} onClick={() => setStatusFilter(s)}>
                {s === 'all' ? 'All' : STATUS_META[s]?.label || s}
              </Button>
            ))}
          </div>
        </div>
      </div>

      {isLoading ? <div className="text-gray-500">Loading...</div> : (
        <Card>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm min-w-[760px]">
              <thead className="bg-gray-50 text-gray-600">
                <tr>
                  <th className="text-left px-5 py-3 font-medium">Order</th>
                  <th className="text-left px-5 py-3 font-medium">Buyer</th>
                  <th className="text-left px-5 py-3 font-medium">Items</th>
                  <th className="text-right px-5 py-3 font-medium">Total</th>
                  <th className="text-left px-5 py-3 font-medium">Status</th>
                  <th className="text-left px-5 py-3 font-medium">Date</th>
                  <th className="text-right px-5 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {orders.length === 0 ? (
                  <tr><td colSpan={7} className="px-5 py-8 text-center text-gray-500">No orders.</td></tr>
                ) : orders.map((o: any) => {
                  const meta = STATUS_META[o.status] || STATUS_META.pending;
                  return (
                    <tr key={o._id} className="hover:bg-gray-50">
                      <td className="px-5 py-3 font-mono text-xs">
                        {o.orderNo}
                        {o.isAdminGrant && <span className="ml-2 inline-block px-1.5 py-0.5 rounded text-[10px] font-medium bg-violet-100 text-violet-700 align-middle">Admin Granted</span>}
                        {o.activation?.deviceId && (
                          <span className="ml-2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-cyan-100 text-cyan-700 align-middle">
                            <QrCode className="w-3 h-3" /> QR Activation
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3">
                        <div className="font-medium">{o.buyer?.businessName || o.buyer?.email || '—'}</div>
                        <div className="text-[11px] text-gray-400">{o.buyer?.role}{o.buyer?.phone ? ` · ${o.buyer.phone}` : ''}</div>
                      </td>
                      <td className="px-5 py-3 text-gray-600 text-xs">
                        {o.items.map((i: any) => `${i.productSku}×${i.qty}`).join(', ')}
                        {o.paymentRef && <div className="text-[10px] text-gray-400 mt-0.5">Ref: {o.paymentRef}</div>}
                        {o.activation?.deviceId && (
                          <div className="mt-1 text-[10px]">
                            <span className="text-gray-500">Device:</span>{' '}
                            <span className="font-mono text-gray-700">{o.activation.deviceId}</span>
                            {o.activation.mode && <span className="text-gray-400"> · {o.activation.mode}</span>}
                            {o.activationDevice ? (
                              <span className={o.activationDevice.activated ? 'text-green-600' : 'text-amber-600'}>
                                {' '}· {o.activationDevice.activated ? 'Activated' : 'Pending'}
                              </span>
                            ) : (
                              <span className="text-gray-400"> · Not registered</span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-3 text-right font-medium">₹{o.totalAmount.toLocaleString()}</td>
                      <td className="px-5 py-3"><span className={`text-xs font-medium ${meta.color}`}>{meta.label}</span></td>
                      <td className="px-5 py-3 text-gray-500 text-xs">{new Date(o.createdAt).toLocaleDateString()}</td>
                      <td className="px-5 py-3 text-right">
                        <div className="flex justify-end gap-2">
                          {o.status === 'pending' && (
                            <Button size="sm" onClick={() => setConfirmTarget(o)}>
                              <CheckCircle className="w-4 h-4 mr-1" /> Confirm
                            </Button>
                          )}
                          {o.status === 'paid' && (
                            <Button size="sm" variant="danger" onClick={() => setRefundTarget(o)}>
                              <RotateCcw className="w-4 h-4 mr-1" /> Refund
                            </Button>
                          )}
                          {o.status !== 'paid' && (
                            <Button size="sm" variant="secondary" onClick={() => setDeleteTarget(o)} title="Delete order record">
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile card list */}
          <div className="md:hidden divide-y divide-gray-100">
            {orders.length === 0 ? (
              <div className="p-8 text-center text-gray-500 text-sm">No orders.</div>
            ) : orders.map((o: any) => {
              const meta = STATUS_META[o.status] || STATUS_META.pending;
              return (
                <div key={o._id} className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono text-xs text-gray-900">
                        {o.orderNo}
                        {o.isAdminGrant && <span className="ml-2 inline-block px-1.5 py-0.5 rounded text-[10px] font-medium bg-violet-100 text-violet-700 align-middle">Admin Granted</span>}
                        {o.activation?.deviceId && (
                          <span className="ml-2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-cyan-100 text-cyan-700 align-middle">
                            <QrCode className="w-3 h-3" /> QR
                          </span>
                        )}
                      </div>
                      <div className="text-sm font-medium text-gray-900 mt-0.5 truncate">{o.buyer?.businessName || o.buyer?.email || '—'}</div>
                      <div className="text-[11px] text-gray-400">{o.buyer?.role}{o.buyer?.phone ? ` · ${o.buyer.phone}` : ''} · {new Date(o.createdAt).toLocaleDateString()}</div>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <div className="font-bold text-gray-900">₹{o.totalAmount.toLocaleString()}</div>
                      <span className={`text-xs font-medium ${meta.color}`}>{meta.label}</span>
                    </div>
                  </div>
                  <div className="mt-2 text-xs text-gray-600 break-words">
                    {o.items.map((i: any) => `${i.productSku}×${i.qty}`).join(', ')}
                    {o.paymentRef && <div className="text-[10px] text-gray-400 mt-0.5">Ref: {o.paymentRef}</div>}
                    {o.activation?.deviceId && (
                      <div className="mt-1 text-[10px]">
                        <span className="text-gray-500">Device:</span>{' '}
                        <span className="font-mono text-gray-700">{o.activation.deviceId}</span>
                        {o.activation.mode && <span className="text-gray-400"> · {o.activation.mode}</span>}
                        {o.activationDevice ? (
                          <span className={o.activationDevice.activated ? 'text-green-600' : 'text-amber-600'}>
                            {' '}· {o.activationDevice.activated ? 'Activated' : 'Pending'}
                          </span>
                        ) : (
                          <span className="text-gray-400"> · Not registered</span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="mt-3 flex gap-2">
                    {o.status === 'pending' && (
                      <Button size="sm" onClick={() => setConfirmTarget(o)} className="flex-1">
                        <CheckCircle className="w-4 h-4 mr-1" /> Confirm
                      </Button>
                    )}
                    {o.status === 'paid' && (
                      <Button size="sm" variant="danger" onClick={() => setRefundTarget(o)} className="flex-1">
                        <RotateCcw className="w-4 h-4 mr-1" /> Refund
                      </Button>
                    )}
                    {o.status !== 'paid' && (
                      <Button size="sm" variant="secondary" onClick={() => setDeleteTarget(o)} className="flex-1">
                        <Trash2 className="w-4 h-4 mr-1" /> Delete
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Confirm payment modal */}
      {confirmTarget && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-md p-4 sm:p-6">
            <h3 className="text-lg font-semibold text-gray-900 mb-2 flex items-center gap-2">
              <CheckCircle className="w-5 h-5 text-green-600" /> Confirm Payment
            </h3>
            <p className="text-sm text-gray-600 mb-4">
              Order <span className="font-mono">{confirmTarget.orderNo}</span> — ₹{confirmTarget.totalAmount.toLocaleString()}
              <br />Buyer: {confirmTarget.buyer?.businessName || confirmTarget.buyer?.email}
            </p>
            {confirmTarget.activation?.deviceId && (
              <div className="mb-4 rounded-lg bg-cyan-50 border border-cyan-200 p-3 text-xs text-cyan-800">
                <QrCode className="w-4 h-4 inline mr-1" />
                <span className="font-medium">QR Activation:</span>{' '}
                device <span className="font-mono">{confirmTarget.activation.deviceId}</span>
                {confirmTarget.activation.mode ? ` · mode ${confirmTarget.activation.mode}` : ''}
                <br />Confirming will activate this TV automatically with the generated license.
              </div>
            )}
            <Input label="Transaction Reference (optional)" value={txnRef} onChange={(e) => setTxnRef(e.target.value)} />
            <p className="text-xs text-gray-400 mt-2">Confirming generates license keys for all items in this order.</p>
            <div className="flex justify-end gap-2 mt-4">
              <Button variant="secondary" onClick={() => setConfirmTarget(null)}>Cancel</Button>
              <Button onClick={handleConfirm}>Confirm & Generate Licenses</Button>
            </div>
          </div>
        </div>
      )}

      {/* Delete order modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-md p-4 sm:p-6">
            <h3 className="text-lg font-semibold text-gray-900 mb-2 flex items-center gap-2">
              <Trash2 className="w-5 h-5 text-red-600" /> Delete Order
            </h3>
            <p className="text-sm text-gray-600 mb-2">
              Order <span className="font-mono">{deleteTarget.orderNo}</span> — ₹{deleteTarget.totalAmount.toLocaleString()}
              <br /><span className="text-xs text-gray-400">Status: {deleteTarget.status}</span>
            </p>
            <p className="text-xs text-red-600 bg-red-50 rounded p-2 mb-4">
              This permanently deletes the order record. It cannot be undone. Paid orders must be refunded first — the server will reject deletion if any live license still references this order.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setDeleteTarget(null)}>Cancel</Button>
              <Button variant="danger" onClick={handleDelete}>Delete Order</Button>
            </div>
          </div>
        </div>
      )}

      {/* Refund modal */}
      {refundTarget && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-md p-4 sm:p-6">
            <h3 className="text-lg font-semibold text-gray-900 mb-2 flex items-center gap-2">
              <RotateCcw className="w-5 h-5 text-red-600" /> Refund Order
            </h3>
            <p className="text-sm text-gray-600 mb-4">
              Order <span className="font-mono">{refundTarget.orderNo}</span> — ₹{refundTarget.totalAmount.toLocaleString()}
              <br /><span className="text-red-600 text-xs">All generated licenses will be revoked and bound devices deactivated.</span>
            </p>
            <Input label="Refund Reason" value={refundReason} onChange={(e) => setRefundReason(e.target.value)} />
            <div className="flex justify-end gap-2 mt-4">
              <Button variant="secondary" onClick={() => setRefundTarget(null)}>Cancel</Button>
              <Button variant="danger" onClick={handleRefund}>Refund & Revoke</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminOrders;
