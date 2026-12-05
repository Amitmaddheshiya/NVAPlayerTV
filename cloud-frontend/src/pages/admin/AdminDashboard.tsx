import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { deviceAPI, userAPI, mediaAPI, adminLicenseAPI } from '../../services/api';
import api from '../../services/api';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { Users, Monitor, Wifi, HardDrive, Upload, TrendingUp, Store, BarChart3, FileText, Ban, KeyRound } from 'lucide-react';
import { subscribeToDeviceUpdates } from '../../services/socket';
import { SkeletonStats, SkeletonCard } from '../../components/ui/Skeleton';
import { ExpirySummaryCard } from '../../components/ExpirySummaryCard';

export const AdminDashboard = () => {
  const queryClient = useQueryClient();

  const statsQuery = useQuery({
    queryKey: ['admin-dashboard-stats'],
    queryFn: async () => {
      const [deviceStatsRes, usersRes, mediaStatsRes, recentMediaRes] = await Promise.all([
        deviceAPI.getDeviceStats(),
        userAPI.getUsers({ page: 1, limit: 1 }),
        mediaAPI.getStats(),
        mediaAPI.getMedia({ page: 1, limit: 5 }),
      ]);

      const totalUsers = usersRes.data.total || 0;
      const totalDevices = deviceStatsRes.data.totalDevices || 0;
      const onlineDevices = deviceStatsRes.data.onlineDevices || 0;
      const offlineDevices = deviceStatsRes.data.offlineDevices || 0;
      const totalStorage = mediaStatsRes.data.totalStorage || 0;
      const media = recentMediaRes.data.data || recentMediaRes.data;

      return {
        totalUsers,
        totalDevices,
        onlineDevices,
        offlineDevices,
        totalStorage,
        recentUploads: media.slice(0, 5),
      };
    },
  });

  // Expiry rollup — same scoped filter as the devices list (all devices for admin).
  const expiryQuery = useQuery({
    queryKey: ['admin-expiry-summary'],
    queryFn: async () => {
      const response = await deviceAPI.getDevices({ page: 1, limit: 1 });
      return response.data?.expirySummary || null;
    },
    staleTime: 60 * 1000,
  });

  // Dealer plan-usage rollup (per-mode device caps across each tree).
  const dealersUsageQuery = useQuery({
    queryKey: ['admin-dealers-usage'],
    queryFn: async () => (await userAPI.getDealersUsage()).data,
    staleTime: 60 * 1000,
  });

  // Platform-wide device distribution per mode (admin dashboard chart).
  const modeDistQuery = useQuery({
    queryKey: ['admin-mode-distribution'],
    queryFn: async () => (await deviceAPI.getModeDistribution()).data,
    staleTime: 60 * 1000,
  });

  // Real API/DB health — replaces the old hardcoded "Operational" card.
  const healthQuery = useQuery({
    queryKey: ['admin-system-health'],
    queryFn: async () => (await api.get('/health')).data,
    refetchInterval: 60 * 1000,
    retry: 1,
  });

  // Pending orders awaiting payment confirmation + suspended accounts.
  const pendingOrdersQuery = useQuery({
    queryKey: ['admin-pending-orders'],
    queryFn: async () => (await adminLicenseAPI.getOrders({ status: 'pending', limit: 1 })).data,
    staleTime: 30 * 1000,
  });
  const suspendedUsersQuery = useQuery({
    queryKey: ['admin-suspended-users'],
    queryFn: async () => (await userAPI.getUsers({ suspended: 'true', page: 1, limit: 1 })).data,
    staleTime: 60 * 1000,
  });
  // License pool status counts (unused/active/expired/revoked).
  const licenseStatsQuery = useQuery({
    queryKey: ['admin-license-stats'],
    queryFn: async () => (await adminLicenseAPI.getLicenses({ limit: 1 })).data,
    staleTime: 60 * 1000,
  });

  const stats = statsQuery.data || {
    totalUsers: 0,
    totalDevices: 0,
    onlineDevices: 0,
    offlineDevices: 0,
    totalStorage: 0,
    recentUploads: [] as any[],
  };
  const loading = statsQuery.isLoading;

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = subscribeToDeviceUpdates(() => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        void queryClient.invalidateQueries({ queryKey: ['admin-dashboard-stats'] });
      }, 5000);
    });
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [queryClient]);

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
  };

  if (loading) {
    return (
      <div className="p-1 sm:p-1.5 md:p-2 w-full">
        <SkeletonStats count={4} />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 mt-3">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      </div>
    );
  }

  return (
    <div className="p-1 sm:p-1.5 md:p-2 w-full">
      <h1 className="text-lg sm:text-xl md:text-2xl font-bold text-gray-900 mb-2 sm:mb-3">Admin Dashboard</h1>

        {/* Stats Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 sm:gap-3 mb-3 sm:mb-4">
          <Card>
            <CardContent className="p-3 sm:p-4 md:p-6">
              <div className="flex items-center gap-2 sm:gap-3 md:gap-4">
                <Users className="w-6 h-6 sm:w-7 sm:h-7 md:w-8 md:h-8 text-blue-600" />
                <div>
                  <p className="text-xs sm:text-sm text-gray-600">Total Users</p>
                  <p className="text-lg sm:text-xl md:text-2xl font-bold">{stats.totalUsers}</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-3 sm:p-4 md:p-6">
              <div className="flex items-center gap-2 sm:gap-3 md:gap-4">
                <Monitor className="w-6 h-6 sm:w-7 sm:h-7 md:w-8 md:h-8 text-purple-600" />
                <div>
                  <p className="text-xs sm:text-sm text-gray-600">Total Devices</p>
                  <p className="text-lg sm:text-xl md:text-2xl font-bold">{stats.totalDevices}</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-3 sm:p-4 md:p-6">
              <div className="flex items-center gap-2 sm:gap-3 md:gap-4">
                <Wifi className="w-6 h-6 sm:w-7 sm:h-7 md:w-8 md:h-8 text-green-600" />
                <div>
                  <p className="text-xs sm:text-sm text-gray-600">Online Devices</p>
                  <p className="text-lg sm:text-xl md:text-2xl font-bold">{stats.onlineDevices}</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <div className="cursor-pointer hover:shadow-md transition-shadow" onClick={() => window.location.href = '/admin/storage'}>
            <Card>
              <CardContent className="p-3 sm:p-4 md:p-6">
                <div className="flex items-center gap-2 sm:gap-3 md:gap-4">
                  <HardDrive className="w-6 h-6 sm:w-7 sm:h-7 md:w-8 md:h-8 text-orange-600" />
                  <div>
                    <p className="text-xs sm:text-sm text-gray-600">Total Storage</p>
                    <p className="text-lg sm:text-xl md:text-2xl font-bold">{formatBytes(stats.totalStorage)}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="cursor-pointer hover:shadow-md transition-shadow" onClick={() => window.location.href = '/admin/orders'}>
            <Card>
              <CardContent className="p-3 sm:p-4 md:p-6">
                <div className="flex items-center gap-2 sm:gap-3 md:gap-4">
                  <FileText className={`w-6 h-6 sm:w-7 sm:h-7 md:w-8 md:h-8 ${(pendingOrdersQuery.data?.total || 0) > 0 ? 'text-amber-600' : 'text-gray-400'}`} />
                  <div>
                    <p className="text-xs sm:text-sm text-gray-600">Pending Orders</p>
                    <p className={`text-lg sm:text-xl md:text-2xl font-bold ${(pendingOrdersQuery.data?.total || 0) > 0 ? 'text-amber-600' : ''}`}>{pendingOrdersQuery.data?.total ?? '—'}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="cursor-pointer hover:shadow-md transition-shadow" onClick={() => window.location.href = '/admin/users'}>
            <Card>
              <CardContent className="p-3 sm:p-4 md:p-6">
                <div className="flex items-center gap-2 sm:gap-3 md:gap-4">
                  <Ban className={`w-6 h-6 sm:w-7 sm:h-7 md:w-8 md:h-8 ${(suspendedUsersQuery.data?.total || 0) > 0 ? 'text-red-600' : 'text-gray-400'}`} />
                  <div>
                    <p className="text-xs sm:text-sm text-gray-600">Suspended</p>
                    <p className={`text-lg sm:text-xl md:text-2xl font-bold ${(suspendedUsersQuery.data?.total || 0) > 0 ? 'text-red-600' : ''}`}>{suspendedUsersQuery.data?.total ?? '—'}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>

        {/* Additional Stats */}
        <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-4 gap-3 mb-3 sm:mb-4">
          <ExpirySummaryCard expirySummary={expiryQuery.data} />
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm sm:text-base">
                <TrendingUp className="w-4 h-4 sm:w-5 sm:h-5" />
                Device Status
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3 sm:space-y-4">
                <div className="flex justify-between items-center text-xs sm:text-sm">
                  <span className="text-gray-600">Online</span>
                  <span className="font-bold text-green-600">{stats.onlineDevices}</span>
                </div>
                <div className="w-full bg-gray-200 rounded-full h-1.5 sm:h-2">
                  <div
                    className="bg-green-600 h-1.5 sm:h-2 rounded-full"
                    style={{ width: `${(stats.onlineDevices / stats.totalDevices) * 100}%` }}
                  />
                </div>
                <div className="flex justify-between items-center text-xs sm:text-sm">
                  <span className="text-gray-600">Offline</span>
                  <span className="font-bold text-red-600">{stats.offlineDevices}</span>
                </div>
                <div className="w-full bg-gray-200 rounded-full h-1.5 sm:h-2">
                  <div
                    className="bg-red-600 h-1.5 sm:h-2 rounded-full"
                    style={{ width: `${(stats.offlineDevices / stats.totalDevices) * 100}%` }}
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm sm:text-base">
                <Upload className="w-4 h-4 sm:w-5 sm:h-5" />
                Recent Uploads
              </CardTitle>
            </CardHeader>
            <CardContent>
              {stats.recentUploads.length === 0 ? (
                <div className="text-center py-3 sm:py-4 text-gray-500 text-xs sm:text-sm">No recent uploads</div>
              ) : (
                <div className="space-y-2 sm:space-y-3">
                  {stats.recentUploads.map((media) => (
                    <div key={media._id} className="flex items-center justify-between text-xs sm:text-sm">
                      <div className="truncate flex-1">{media.originalName}</div>
                      <div className="text-gray-500 ml-2">{formatBytes(media.size)}</div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm sm:text-base">
                <KeyRound className="w-4 h-4 sm:w-5 sm:h-5" />
                License Pool
              </CardTitle>
            </CardHeader>
            <CardContent>
              {licenseStatsQuery.data ? (
                <div className="space-y-2 text-xs sm:text-sm">
                  <div className="flex justify-between"><span className="text-gray-600">Total</span><span className="font-bold">{licenseStatsQuery.data.total}</span></div>
                  <div className="flex justify-between"><span className="text-gray-600">Unused</span><span className="font-bold text-blue-600">{licenseStatsQuery.data.statusCounts?.unused || 0}</span></div>
                  <div className="flex justify-between"><span className="text-gray-600">Active</span><span className="font-bold text-green-600">{licenseStatsQuery.data.statusCounts?.active || 0}</span></div>
                  <div className="flex justify-between"><span className="text-gray-600">Expired / Revoked</span><span className="font-bold text-gray-500">{(licenseStatsQuery.data.statusCounts?.expired || 0) + (licenseStatsQuery.data.statusCounts?.revoked || 0)}</span></div>
                </div>
              ) : (
                <div className="text-center py-3 text-gray-500 text-xs sm:text-sm">Loading…</div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Mode-wise Device Distribution + Dealers Overview — side by side on wide screens */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 mb-3 sm:mb-4 items-start">
        <Card className={`${(dealersUsageQuery.data?.data || []).length === 0 ? 'xl:col-span-2' : ''} mb-0`}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm sm:text-base">
              <BarChart3 className="w-4 h-4 sm:w-5 sm:h-5" />
              Device Distribution by Mode
              {modeDistQuery.data?.total > 0 && (
                <span className="ml-auto text-[10px] sm:text-xs font-normal text-gray-400">{modeDistQuery.data.total} total</span>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {(() => {
              const dist: any[] = modeDistQuery.data?.distribution || [];
              const maxTotal = Math.max(1, ...dist.map((d) => d.total));
              const MODE_COLORS: Record<string, string> = {
                lan: 'bg-sky-500', cloud: 'bg-indigo-500', cloudByos: 'bg-cyan-500', usb: 'bg-amber-500', adminOnly: 'bg-rose-500',
              };
              return dist.every((d) => d.total === 0) ? (
                <div className="text-center py-4 text-gray-500 text-sm">No devices yet</div>
              ) : (
                <div className="space-y-2.5">
                  {dist.map((d) => (
                    <div key={d.mode} className="flex items-center gap-3">
                      <div className="w-16 sm:w-20 text-xs sm:text-sm font-medium text-gray-700 shrink-0">
                        {d.mode === 'adminOnly' ? 'Admin' : d.mode === 'cloudByos' ? 'BYOS' : d.mode.toUpperCase()}
                      </div>
                      <div className="flex-1 bg-gray-100 rounded-full h-5 sm:h-6 overflow-hidden relative">
                        <div
                          className={`h-full rounded-full ${MODE_COLORS[d.mode] || 'bg-gray-400'} transition-all`}
                          style={{ width: `${(d.total / maxTotal) * 100}%` }}
                        />
                        <span className="absolute inset-0 flex items-center px-2 text-[10px] sm:text-xs font-semibold text-white drop-shadow">
                          {d.total > 0 ? `${d.total} (${Math.round((d.total / (modeDistQuery.data?.total || 1)) * 100)}%)` : ''}
                        </span>
                      </div>
                      <div className="text-[9px] sm:text-[10px] text-gray-400 shrink-0 w-20 sm:w-24 text-right leading-tight">
                        {d.online} on · {d.activated} act
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}
          </CardContent>
        </Card>

        {/* Dealers Overview */}
        {(dealersUsageQuery.data?.data || []).length > 0 && (
          <Card className="mb-0">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm sm:text-base">
                <Store className="w-4 h-4 sm:w-5 sm:h-5" />
                Dealers Overview
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[540px] text-xs sm:text-sm">
                  <thead className="text-gray-500 border-b">
                    <tr>
                      <th className="text-left py-2 pr-3 font-medium">Dealer</th>
                      <th className="text-left py-2 pr-3 font-medium">Customers</th>
                      <th className="text-left py-2 pr-3 font-medium">Devices</th>
                      <th className="text-left py-2 font-medium">Mode Usage (used/limit)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {dealersUsageQuery.data.data.map((d: any) => (
                      <tr key={d.id}>
                        <td className="py-2 pr-3">
                          <div className="font-medium text-gray-900">{d.businessName || d.email}</div>
                          <div className="text-gray-400 text-[10px] sm:text-xs">{d.email}</div>
                        </td>
                        <td className="py-2 pr-3 text-gray-700">{d.customers.used}/{d.customers.limit || '∞'}</td>
                        <td className="py-2 pr-3 text-gray-700">{d.devices.used}/{d.devices.limit || '∞'}</td>
                        <td className="py-2">
                          <div className="flex flex-wrap gap-1">
                            {d.modes.map((m: any) => (
                              <span
                                key={m.mode}
                                className={`px-1.5 py-0.5 rounded text-[10px] sm:text-xs font-mono ${
                                  m.limit > 0 && m.used >= m.limit
                                    ? 'bg-red-100 text-red-700'
                                    : m.limit > 0 && m.used >= m.limit * 0.8
                                      ? 'bg-amber-100 text-amber-700'
                                      : 'bg-gray-100 text-gray-600'
                                }`}
                                title={`${m.mode}: ${m.used}/${m.limit}`}
                              >
                                {m.mode}:{m.used}/{m.limit}
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}
        </div>

        {/* System Health — live /api/health probe (DB readyState), not hardcoded */}
        <Card>
          <CardHeader>
            <CardTitle className="text-sm sm:text-base">System Health</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
              <div className={`p-3 sm:p-4 rounded-lg ${healthQuery.data?.status === 'ok' ? 'bg-green-50' : healthQuery.isError ? 'bg-red-50' : 'bg-gray-50'}`}>
                <div className={`text-xs sm:text-sm font-medium ${healthQuery.data?.status === 'ok' ? 'text-green-800' : healthQuery.isError ? 'text-red-800' : 'text-gray-600'}`}>API Status</div>
                <div className={`text-[10px] sm:text-sm ${healthQuery.data?.status === 'ok' ? 'text-green-600' : healthQuery.isError ? 'text-red-600' : 'text-gray-500'}`}>
                  {healthQuery.isLoading ? 'Checking…' : healthQuery.isError ? 'Unreachable' : healthQuery.data?.status === 'ok' ? 'Operational' : 'Degraded'}
                </div>
              </div>
              <div className={`p-3 sm:p-4 rounded-lg ${healthQuery.data?.db === 'connected' ? 'bg-green-50' : healthQuery.data ? 'bg-red-50' : 'bg-gray-50'}`}>
                <div className={`text-xs sm:text-sm font-medium ${healthQuery.data?.db === 'connected' ? 'text-green-800' : healthQuery.data ? 'text-red-800' : 'text-gray-600'}`}>Database</div>
                <div className={`text-[10px] sm:text-sm ${healthQuery.data?.db === 'connected' ? 'text-green-600' : healthQuery.data ? 'text-red-600' : 'text-gray-500'}`}>
                  {healthQuery.isLoading ? 'Checking…' : healthQuery.data?.db === 'connected' ? 'Connected' : healthQuery.data ? 'Disconnected' : 'Unknown'}
                </div>
              </div>
              <div className="p-3 sm:p-4 bg-green-50 rounded-lg">
                <div className="text-xs sm:text-sm text-green-800 font-medium">Storage</div>
                <div className="text-green-600 text-[10px] sm:text-sm">{formatBytes(stats.totalStorage)} Used</div>
              </div>
            </div>
            {healthQuery.data?.uptimeSeconds != null && (
              <p className="text-[10px] text-gray-400 mt-2">API uptime: {Math.floor(healthQuery.data.uptimeSeconds / 3600)}h {Math.floor((healthQuery.data.uptimeSeconds % 3600) / 60)}m</p>
            )}
          </CardContent>
        </Card>
      </div>
  );
};
