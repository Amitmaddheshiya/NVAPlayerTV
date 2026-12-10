import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { dealerLicenseAPI } from '../../services/api';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';
import { ClipboardList, Key, CheckCircle, XCircle, Clock } from 'lucide-react';
import { PaymentInfoBox } from '../../components/PaymentInfoBox';

const STATUS_META: Record<string, { label: string; icon: any; color: string }> = {
  pending: { label: 'Pending', icon: Clock, color: 'text-amber-600' },
  paid: { label: 'Paid', icon: CheckCircle, color: 'text-green-600' },
  refunded: { label: 'Refunded', icon: XCircle, color: 'text-gray-500' },
  cancelled: { label: 'Cancelled', icon: XCircle, color: 'text-red-500' },
};

export const DealerOrders = () => {
  const queryClient = useQueryClient();
  const { success, error: toastError } = useToast();
  const [showLicenses, setShowLicenses] = useState(false);
  const [licenseStatus, setLicenseStatus] = useState('all');
  const [licensePage, setLicensePage] = useState(1);

  const ordersQuery = useQuery({
    queryKey: ['dealer-orders'],
    queryFn: async () => (await dealerLicenseAPI.getOrders({})).data,
  });

  const licensesQuery = useQuery({
    queryKey: ['dealer-licenses', licenseStatus, licensePage],
    queryFn: async () => (await dealerLicenseAPI.getLicenses({
      status: licenseStatus === 'all' ? undefined : licenseStatus,
      page: licensePage,
      limit: 50,
    })).data,
    enabled: showLicenses,
  });

  const orders = ordersQuery.data?.orders || [];
  const hasPendingOrders = orders.some((o: any) => o.status === 'pending');
  const licenses = licensesQuery.data?.licenses || [];
  const statusCounts = licensesQuery.data?.statusCounts || {};

  const handleCancel = async (id: string) => {
    try {
      await dealerLicenseAPI.cancelOrder(id);
      success('Order cancelled');
      queryClient.invalidateQueries({ queryKey: ['dealer-orders'] });
    } catch (e: any) {
      toastError(e?.response?.data?.error || 'Failed to cancel');
    }
  };

  return (
    <div className="p-2 sm:p-4 w-full">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-4 sm:mb-6 gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl md:text-3xl font-bold text-gray-900 flex items-center gap-2">
            <ClipboardList className="w-5 h-5 sm:w-6 sm:h-6" /> Orders & Licenses
          </h1>
          <p className="text-gray-600 mt-1 text-xs sm:text-sm">Track your license purchases and claim keys to devices.</p>
        </div>
        <Button variant={showLicenses ? 'primary' : 'secondary'} onClick={() => setShowLicenses(!showLicenses)} className="w-full sm:w-auto text-xs sm:text-sm">
          <Key className="w-3 h-3 sm:w-4 sm:h-4 mr-1 sm:mr-2" /> {showLicenses ? 'Show Orders' : 'Show Licenses'}
        </Button>
      </div>

      {!showLicenses ? (
        <div>
        {/* Pending orders need payment — show UPI QR + bank details again */}
        {hasPendingOrders && (
          <div className="mb-4">
            <PaymentInfoBox compact />
          </div>
        )}
        <Card>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm min-w-[640px]">
              <thead className="bg-gray-50 text-gray-600">
                <tr>
                  <th className="text-left px-5 py-3 font-medium">Order</th>
                  <th className="text-left px-5 py-3 font-medium">Items</th>
                  <th className="text-left px-5 py-3 font-medium">Total</th>
                  <th className="text-left px-5 py-3 font-medium">Status</th>
                  <th className="text-left px-5 py-3 font-medium">Date</th>
                  <th className="text-right px-5 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {orders.length === 0 ? (
                  <tr><td colSpan={6} className="px-5 py-8 text-center text-gray-500">No orders yet. Buy licenses to get started.</td></tr>
                ) : orders.map((o: any) => {
                  const meta = STATUS_META[o.status] || STATUS_META.pending;
                  const Icon = meta.icon;
                  return (
                    <tr key={o._id} className="hover:bg-gray-50">
                      <td className="px-5 py-3 font-mono text-xs">
                        {o.orderNo}
                        {o.isAdminGrant && <span className="ml-2 inline-block px-1.5 py-0.5 rounded text-[10px] font-medium bg-violet-100 text-violet-700 align-middle">Admin Granted</span>}
                        {o.paymentRef && <div className="text-[10px] text-gray-400 font-sans mt-0.5">Ref: {o.paymentRef}</div>}
                      </td>
                      <td className="px-5 py-3 text-gray-600">
                        {o.items.map((i: any) => `${i.productSku}×${i.qty}`).join(', ')}
                      </td>
                      <td className="px-5 py-3 font-medium">₹{o.totalAmount.toLocaleString()}</td>
                      <td className="px-5 py-3">
                        <span className={`inline-flex items-center gap-1 text-xs font-medium ${meta.color}`}>
                          <Icon className="w-3.5 h-3.5" /> {meta.label}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-gray-500 text-xs">{new Date(o.createdAt).toLocaleDateString()}</td>
                      <td className="px-5 py-3 text-right">
                        {o.status === 'pending' && (
                          <Button size="sm" variant="danger" onClick={() => handleCancel(o._id)}>Cancel</Button>
                        )}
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
              <div className="p-8 text-center text-gray-500 text-sm">No orders yet. Buy licenses to get started.</div>
            ) : orders.map((o: any) => {
              const meta = STATUS_META[o.status] || STATUS_META.pending;
              const Icon = meta.icon;
              return (
                <div key={o._id} className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono text-xs text-gray-900">
                        {o.orderNo}
                        {o.isAdminGrant && <span className="ml-2 inline-block px-1.5 py-0.5 rounded text-[10px] font-medium bg-violet-100 text-violet-700 align-middle">Admin Granted</span>}
                        {o.paymentRef && <div className="text-[10px] text-gray-400 font-sans mt-0.5">Ref: {o.paymentRef}</div>}
                      </div>
                      <div className="text-xs text-gray-600 mt-1 break-words">{o.items.map((i: any) => `${i.productSku}×${i.qty}`).join(', ')}</div>
                      <div className="text-[11px] text-gray-400 mt-0.5">{new Date(o.createdAt).toLocaleDateString()}</div>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <div className="font-bold text-gray-900">₹{o.totalAmount.toLocaleString()}</div>
                      <span className={`inline-flex items-center gap-1 text-xs font-medium ${meta.color}`}>
                        <Icon className="w-3.5 h-3.5" /> {meta.label}
                      </span>
                    </div>
                  </div>
                  {o.status === 'pending' && (
                    <Button size="sm" variant="danger" onClick={() => handleCancel(o._id)} className="mt-3 w-full">Cancel Order</Button>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
        </div>
      ) : (
        <div>
          <div className="flex flex-wrap items-center gap-3 sm:gap-4 mb-4 text-xs sm:text-sm">
            {['all', 'unused', 'active', 'expired', 'revoked'].map((s) => (
              <button
                key={s}
                onClick={() => { setLicenseStatus(s); setLicensePage(1); }}
                className={`font-medium ${licenseStatus === s ? 'text-blue-600 underline' : 'text-gray-600 hover:text-gray-900'}`}
              >
                {s === 'all' ? 'All' : s}
                {s !== 'all' && statusCounts[s] !== undefined ? ` (${statusCounts[s]})` : ''}
              </button>
            ))}
          </div>
          <Card>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm min-w-[640px]">
                <thead className="bg-gray-50 text-gray-600">
                  <tr>
                    <th className="text-left px-5 py-3 font-medium">License Key</th>
                    <th className="text-left px-5 py-3 font-medium">Product</th>
                    <th className="text-left px-5 py-3 font-medium">Source</th>
                    <th className="text-left px-5 py-3 font-medium">Status</th>
                    <th className="text-left px-5 py-3 font-medium">Expires</th>
                    <th className="text-left px-5 py-3 font-medium">Device</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {licenses.length === 0 ? (
                    <tr><td colSpan={6} className="px-5 py-8 text-center text-gray-500">No licenses yet.</td></tr>
                  ) : licenses.map((l: any) => (
                    <tr key={l._id} className="hover:bg-gray-50">
                      <td className="px-5 py-3 font-mono text-xs">{l.licenseKey}</td>
                      <td className="px-5 py-3 text-gray-600">{l.productSku}</td>
                      <td className="px-5 py-3 text-gray-500 text-xs">{l.licenseSource || 'purchased'}</td>
                      <td className="px-5 py-3">
                        <span className={`text-xs font-medium ${l.status === 'active' ? 'text-green-600' : l.status === 'unused' ? 'text-blue-600' : 'text-gray-500'}`}>
                          {l.status}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-gray-500 text-xs">
                        {l.expiresAt ? new Date(l.expiresAt).toLocaleDateString() : 'Lifetime'}
                        {l.graceEndsAt && l.status === 'active' ? ` (grace ${new Date(l.graceEndsAt).toLocaleDateString()})` : ''}
                      </td>
                      <td className="px-5 py-3 text-gray-500 text-xs font-mono">
                        {l.boundDeviceId ? String(l.boundDeviceId).slice(-8) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {(licensesQuery.data?.totalPages || 0) > 1 && (
              <div className="flex items-center justify-between px-5 py-3 border-t border-gray-100 text-xs text-gray-600">
                <span>Page {licensePage} of {licensesQuery.data.totalPages} ({licensesQuery.data.total} licenses)</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" disabled={licensePage <= 1} onClick={() => setLicensePage((p) => p - 1)}>Prev</Button>
                  <Button size="sm" variant="secondary" disabled={licensePage >= (licensesQuery.data?.totalPages || 1)} onClick={() => setLicensePage((p) => p + 1)}>Next</Button>
                </div>
              </div>
            )}

            {/* Mobile card list */}
            <div className="md:hidden divide-y divide-gray-100">
              {licenses.length === 0 ? (
                <div className="p-8 text-center text-gray-500 text-sm">No licenses yet.</div>
              ) : licenses.map((l: any) => (
                <div key={l._id} className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono text-xs text-gray-900 break-all">{l.licenseKey}</div>
                      <div className="text-xs text-gray-600 mt-1">{l.productSku}</div>
                    </div>
                    <span className={`text-xs font-medium flex-shrink-0 ${l.status === 'active' ? 'text-green-600' : l.status === 'unused' ? 'text-blue-600' : 'text-gray-500'}`}>
                      {l.status}
                    </span>
                  </div>
                  <div className="mt-1.5 flex gap-4 text-[11px] text-gray-500">
                    <span>Source: {l.licenseSource || 'purchased'}</span>
                    <span>Expires: {l.expiresAt ? new Date(l.expiresAt).toLocaleDateString() : 'Lifetime'}</span>
                    {l.boundDeviceId && <span className="font-mono">Device: {String(l.boundDeviceId).slice(-8)}</span>}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
};

export default DealerOrders;
