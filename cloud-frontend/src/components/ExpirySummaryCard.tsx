import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, X } from 'lucide-react';
import { deviceAPI } from '../services/api';
import { Card, CardContent } from './ui/Card';
import { DeviceExpiryBadge } from './DeviceExpiryBadge';

export interface ExpirySummaryCounts {
  total: number;
  never: number;
  ok: number;
  expiringSoon: number;
  inGrace: number;
  expired: number;
}

interface ExpirySummaryCardProps {
  expirySummary?: ExpirySummaryCounts | null;
  className?: string;
}

interface ExpiryDeviceRow {
  deviceId: string;
  name?: string;
  expiresAt?: string | null;
  graceEndsAt?: string | null;
  activated?: boolean;
  deactivatedReason?: string | null;
}

/**
 * "Device Expiry" summary box for dashboards. Shows the scoped rollup
 * (never / ok / ≤7d / grace / expired) and opens a modal listing every
 * device in the caller's scope with its expiry badge. Device list is fetched
 * on demand so the card itself stays cheap.
 */
export const ExpirySummaryCard = ({ expirySummary, className = '' }: ExpirySummaryCardProps) => {
  const [open, setOpen] = useState(false);

  const counts = expirySummary || { total: 0, never: 0, ok: 0, expiringSoon: 0, inGrace: 0, expired: 0 };
  const attention = counts.expiringSoon + counts.inGrace + counts.expired;

  const devicesQuery = useQuery({
    queryKey: ['device-expiry-all'],
    queryFn: async () => {
      const response = await deviceAPI.getDevices({ page: 1, limit: 500 });
      return (response.data?.data || []) as ExpiryDeviceRow[];
    },
    enabled: open,
    staleTime: 30 * 1000,
  });

  const devices = devicesQuery.data || [];

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`w-full text-left rounded-lg border border-gray-200 bg-white p-3 hover:border-blue-300 hover:shadow-sm transition ${className}`}
        title="View expiry of all devices"
      >
        <div className="flex items-center gap-2 mb-1">
          <CalendarClock className="w-4 h-4 text-blue-600" />
          <span className="text-xs font-semibold text-gray-800">Device Expiry</span>
        </div>
        <div className="flex items-baseline gap-1">
          <span className={`text-xl font-bold ${attention > 0 ? 'text-amber-600' : 'text-green-600'}`}>
            {counts.total - attention}/{counts.total}
          </span>
          <span className="text-xs text-gray-500">healthy</span>
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1 text-[10px] text-gray-600">
          {counts.expiringSoon > 0 && <span className="text-amber-700">{counts.expiringSoon} expiring ≤7d</span>}
          {counts.inGrace > 0 && <span className="text-red-700">{counts.inGrace} in grace</span>}
          {counts.expired > 0 && <span className="text-red-800 font-medium">{counts.expired} expired</span>}
          {attention === 0 && counts.total > 0 && <span className="text-green-700">All clear</span>}
          {counts.never > 0 && <span className="text-gray-400">{counts.never} never</span>}
        </div>
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setOpen(false)}>
          <div className="w-full max-w-2xl max-h-[80vh] overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <Card className="w-full max-h-[80vh] overflow-hidden">
              <CardContent className="p-0 flex flex-col max-h-[80vh]">
                <div className="flex items-center justify-between px-4 py-3 border-b">
                  <h3 className="text-sm font-semibold text-gray-900">Device Expiry — All Devices</h3>
                  <button type="button" onClick={() => setOpen(false)} className="p-1 rounded hover:bg-gray-100">
                    <X className="w-4 h-4 text-gray-500" />
                  </button>
                </div>
                <div className="overflow-y-auto flex-1">
                  {devicesQuery.isLoading ? (
                    <div className="p-6 text-center text-xs text-gray-500">Loading devices...</div>
                  ) : devices.length === 0 ? (
                    <div className="p-6 text-center text-xs text-gray-500">No devices found.</div>
                  ) : (
                    <table className="w-full text-xs">
                      <thead className="bg-gray-50 sticky top-0">
                        <tr>
                          <th className="px-3 py-2 text-left text-[10px] font-medium text-gray-500 uppercase">Device</th>
                          <th className="px-3 py-2 text-left text-[10px] font-medium text-gray-500 uppercase">Expiry</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {devices.map((device) => (
                          <tr key={device.deviceId} className="hover:bg-gray-50">
                            <td className="px-3 py-2">
                              <div className="font-medium text-gray-900 truncate max-w-[180px]" title={device.name}>
                                {device.name || device.deviceId}
                              </div>
                              <div className="text-[10px] text-gray-500 truncate max-w-[180px]" title={device.deviceId}>
                                {device.deviceId}
                              </div>
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              <DeviceExpiryBadge device={device} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </>
  );
};
