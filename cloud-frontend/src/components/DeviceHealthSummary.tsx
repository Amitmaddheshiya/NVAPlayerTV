import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, X } from 'lucide-react';
import { deviceAPI } from '../services/api';
import { Card, CardContent } from './ui/Card';
import { DeviceHealthChip, type DeviceHealthStatus } from './DeviceHealthChip';

export interface DeviceHealthCounts {
  healthy: number;
  pending: number;
  failed: number;
  offline: number;
  unknown: number;
}

interface DeviceHealthSummaryProps {
  healthSummary?: DeviceHealthCounts | null;
  totalDevices?: number;
  className?: string;
}

interface HealthDeviceRow {
  deviceId: string;
  name?: string;
  healthStatus?: DeviceHealthStatus | null;
}

/**
 * "X/Y Healthy" summary box. Clicking opens a modal that lists every device
 * in the caller's scope with its health chip and status message. The device
 * list is fetched on demand so the summary itself stays cheap.
 */
export const DeviceHealthSummary = ({ healthSummary, totalDevices, className = '' }: DeviceHealthSummaryProps) => {
  const [open, setOpen] = useState(false);

  const counts = healthSummary || { healthy: 0, pending: 0, failed: 0, offline: 0, unknown: 0 };
  const total = totalDevices ?? (counts.healthy + counts.pending + counts.failed + counts.offline + counts.unknown);
  const healthy = counts.healthy;

  const devicesQuery = useQuery({
    queryKey: ['device-health-all'],
    queryFn: async () => {
      const response = await deviceAPI.getDevices({ page: 1, limit: 500 });
      return (response.data?.data || []) as HealthDeviceRow[];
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
        title="View health of all devices"
      >
        <div className="flex items-center gap-2 mb-1">
          <Activity className="w-4 h-4 text-blue-600" />
          <span className="text-xs font-semibold text-gray-800">Device Health</span>
        </div>
        <div className="flex items-baseline gap-1">
          <span className={`text-xl font-bold ${healthy === total && total > 0 ? 'text-green-600' : 'text-amber-600'}`}>
            {healthy}/{total}
          </span>
          <span className="text-xs text-gray-500">healthy</span>
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1 text-[10px] text-gray-600">
          {counts.pending > 0 && <span className="text-amber-700">{counts.pending} syncing</span>}
          {(counts.failed + counts.offline) > 0 && (
            <span className="text-red-700">{counts.failed + counts.offline} need attention</span>
          )}
          {counts.pending === 0 && counts.failed === 0 && counts.offline === 0 && total > 0 && (
            <span className="text-green-700">All clear</span>
          )}
        </div>
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setOpen(false)}>
          <div className="w-full max-w-2xl max-h-[80vh] overflow-hidden" onClick={(e) => e.stopPropagation()}>
          <Card className="w-full max-h-[80vh] overflow-hidden">
            <CardContent className="p-0 flex flex-col max-h-[80vh]">
              <div className="flex items-center justify-between px-4 py-3 border-b">
                <h3 className="text-sm font-semibold text-gray-900">Device Health — All Devices</h3>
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
                        <th className="px-3 py-2 text-left text-[10px] font-medium text-gray-500 uppercase">Status</th>
                        <th className="px-3 py-2 text-left text-[10px] font-medium text-gray-500 uppercase">Message</th>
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
                            <DeviceHealthChip healthStatus={device.healthStatus} />
                          </td>
                          <td className="px-3 py-2 text-[10px] text-gray-600 max-w-[280px]">
                            {device.healthStatus?.messages?.[0] || '—'}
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
