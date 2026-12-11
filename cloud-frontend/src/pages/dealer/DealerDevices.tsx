import { useEffect, useState } from 'react';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { deviceAPI, dealerAPI, dealerLicenseAPI } from '../../services/api';
import { Card, CardContent } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Plus, Search, CheckCircle, XCircle, KeyRound } from 'lucide-react';
import { subscribeToDeviceUpdates } from '../../services/socket';
import { DeviceStatusBadge } from '../../components/admin/DeviceStatusBadge';
import { Pagination } from '../../components/admin/Pagination';
import { useToast } from '../../components/ui/Toast';
import { SkeletonTable } from '../../components/ui/Skeleton';
import { useUrlParam, useUrlNumberParam, useSortParam } from '../../hooks/useUrlParam';
import { SortableTh } from '../../components/admin/SortableTh';
import { DEVICE_MODE_OPTIONS, DEVICE_MODE_FILTER_OPTIONS, DeviceModeBadge } from '../../components/DeviceModeBadge';
import { DeviceHealthChip } from '../../components/DeviceHealthChip';
import { DeviceHealthSummary } from '../../components/DeviceHealthSummary';
import { DeviceExpiryBadge } from '../../components/DeviceExpiryBadge';
import { DeviceLicenseCard } from '../../components/DeviceLicenseCard';

export const DealerDevices = () => {
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [searchTerm, setSearchTerm] = useUrlParam('q');
  const [searchInput, setSearchInput] = useState(searchTerm);
  const [statusFilter, setStatusFilter] = useUrlParam('status', 'all');
  const [modeFilter, setModeFilter] = useUrlParam('mode', 'all');
  const [userFilter, setUserFilter] = useUrlParam('user', 'all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkAssignUser, setBulkAssignUser] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [licenseDevice, setLicenseDevice] = useState<any>(null);
  const { success, error: toastError } = useToast();
  const [currentPage, setCurrentPage] = useUrlNumberParam('page', 1);
  const { sortBy, sortOrder, toggleSort } = useSortParam('createdAt', 'desc');
  const devicesPerPage = 15;

  const devicesQuery = useQuery({
    queryKey: ['dealer-devices', currentPage, searchTerm, statusFilter, modeFilter, userFilter, sortBy, sortOrder],
    queryFn: async () => {
      const params: any = { page: currentPage, limit: devicesPerPage };
      if (statusFilter && statusFilter !== 'all') params.status = statusFilter;
      if (modeFilter && modeFilter !== 'all') params.mode = modeFilter;
      if (userFilter && userFilter !== 'all') params.assignedUserId = userFilter;
      if (searchTerm) params.search = searchTerm;
      if (sortBy) { params.sortBy = sortBy; params.sortOrder = sortOrder; }
      const response = await deviceAPI.getDevices(params);
      return response.data;
    },
    placeholderData: keepPreviousData,
  });

  // Dealer's customer accounts — the only assignable users.
  const customersQuery = useQuery({
    queryKey: ['dealer-customers-list'],
    queryFn: async () => {
      const response = await dealerAPI.getCustomers({ page: 1, limit: 100 });
      return response.data.data || [];
    },
    staleTime: 5 * 60 * 1000,
  });

  // Dealer limits for the usage banner.
  const dashboardQuery = useQuery({
    queryKey: ['dealer-dashboard'],
    queryFn: async () => (await dealerAPI.getDashboard()).data,
    staleTime: 60 * 1000,
  });

  const filteredDevices = devicesQuery.data?.data || [];
  const customers = customersQuery.data || [];
  const loading = devicesQuery.isLoading;
  const totalDevices = devicesQuery.data?.total || 0;
  const totalPages = devicesQuery.data?.totalPages || 0;
  const healthSummary = devicesQuery.data?.healthSummary || null;
  const loadDevices = () => {
    queryClient.invalidateQueries({ queryKey: ['dealer-devices'] });
    queryClient.invalidateQueries({ queryKey: ['dealer-dashboard'] });
  };

  const deviceLimit = Number(dashboardQuery.data?.dealer?.deviceLimit || 0);
  const devicesUsed = Number(dashboardQuery.data?.devices?.total || 0);
  const limitReached = deviceLimit > 0 && devicesUsed >= deviceLimit;

  const [formData, setFormData] = useState({
    deviceId: '',
    name: '',
    contactName: '',
    mobileNo: '',
    location: '',
    assignedUserId: '',
    activated: false,
    mode: 'usb' as 'lan' | 'cloud' | 'usb' | 'adminOnly' | 'lan-lifetime',
    licenseKey: '',
  });

  // Unused license keys for the picker — filtered client-side by the
  // selected playback mode (product.mode must match the device mode).
  const licenseOptionsQuery = useQuery({
    queryKey: ['dealer-license-options'],
    queryFn: async () => {
      const [licRes, prodRes] = await Promise.all([
        dealerLicenseAPI.getLicenses({ status: 'unused', limit: 100 }),
        dealerLicenseAPI.getProducts(),
      ]);
      return {
        licenses: licRes.data.licenses || [],
        products: prodRes.data.products || [],
      };
    },
    enabled: showForm,
    staleTime: 30 * 1000,
  });
  // 'lan-lifetime' is a pseudo-mode: the device still runs mode 'lan', but
  // the license picker is restricted to lifetime (one_time, validityDays=0)
  // lan products so only LAN-LIFETIME keys are offered.
  const isLifetimeLanProduct = (p: any) =>
    p.mode === 'lan' && p.billingType === 'one_time' && Number(p.validityDays) === 0 && !p.isSystemGrant;
  const effectiveMode = formData.mode === 'lan-lifetime' ? 'lan' : formData.mode;
  const modeSkus = new Set(
    (licenseOptionsQuery.data?.products || [])
      .filter((p: any) => p.mode === effectiveMode && (formData.mode !== 'lan-lifetime' || isLifetimeLanProduct(p)))
      .map((p: any) => p.sku)
  );
  const availableLicenses = (licenseOptionsQuery.data?.licenses || [])
    .filter((l: any) => l.status === 'unused' && modeSkus.has(l.productSku));

  // Mode options are product-driven — a mode only appears when the dealer
  // can actually buy a license for it (adminOnly never reaches dealers).
  const dealerProducts: any[] = licenseOptionsQuery.data?.products || [];
  const dealerModes = new Set(dealerProducts.map((p: any) => p.mode));
  // Order matches the product catalog (sortOrder): usb, lan, lan-lifetime,
  // cloud — so the dropdown reads like the Buy Licenses page.
  const baseModes = DEVICE_MODE_OPTIONS.filter((o) => dealerModes.size === 0 || dealerModes.has(o.value));
  const modeOptions: { value: string; label: string; hint: string }[] = [
    ...baseModes.filter((o) => o.value === 'usb' || o.value === 'lan'),
    ...(dealerProducts.some(isLifetimeLanProduct)
      ? [{ value: 'lan-lifetime', label: 'LAN Lifetime', hint: 'LAN mode — pay once, never expires' }]
      : []),
    ...baseModes.filter((o) => o.value === 'cloud' || o.value === 'adminOnly'),
  ];

  // Debounce search input -> URL param (400ms)
  useEffect(() => {
    setSearchInput(searchTerm);
  }, [searchTerm]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput !== searchTerm) setSearchTerm(searchInput);
    }, 400);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Reset to page 1 when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, statusFilter, modeFilter, userFilter, sortBy, sortOrder]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = subscribeToDeviceUpdates(() => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        void queryClient.invalidateQueries({ queryKey: ['dealer-devices'] });
      }, 5000);
    });
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [queryClient]);

  const paginatedDevices = filteredDevices;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const trimmedId = formData.deviceId.trim();
    const trimmedName = formData.name.trim();
    if (!trimmedId) {
      toastError('Device ID is required');
      return;
    }
    if (!trimmedName) {
      toastError('Device name is required');
      return;
    }
    if (limitReached) {
      toastError(`Device limit reached (${deviceLimit}). Remove a device or contact your administrator.`);
      return;
    }

    try {
      const res = await deviceAPI.createDevice({
        ...formData,
        // 'lan-lifetime' is a UI pseudo-mode — the device always runs 'lan'.
        mode: formData.mode === 'lan-lifetime' ? 'lan' : formData.mode,
        deviceId: trimmedId,
        name: trimmedName,
        licenseKey: formData.licenseKey.trim() || undefined,
      });
      setShowForm(false);
      setFormData({ deviceId: '', name: '', contactName: '', mobileNo: '', location: '', assignedUserId: '', activated: false, mode: 'cloud', licenseKey: '' });
      loadDevices();
      if (res.data?.licenseError) {
        toastError(`Device created, but license claim failed: ${res.data.licenseError}`);
      } else {
        success(formData.licenseKey.trim() ? 'Device created and activated with license' : 'Device created successfully');
      }
    } catch (error: any) {
      const errorMessage = error.response?.data?.error || 'Failed to create device';
      toastError(errorMessage);
    }
  };

  // Clear selection when the visible page changes
  useEffect(() => {
    setSelectedIds(new Set());
  }, [currentPage]);

  const toggleSelect = (deviceId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(deviceId)) next.delete(deviceId);
      else next.add(deviceId);
      return next;
    });
  };

  const allPageSelected = paginatedDevices.length > 0 && paginatedDevices.every((d) => selectedIds.has(d.deviceId));
  const toggleSelectAll = () => {
    setSelectedIds((prev) => {
      if (allPageSelected) {
        const next = new Set(prev);
        paginatedDevices.forEach((d) => next.delete(d.deviceId));
        return next;
      }
      const next = new Set(prev);
      paginatedDevices.forEach((d) => next.add(d.deviceId));
      return next;
    });
  };

  const handleBulkAssign = async () => {
    if (selectedIds.size === 0 || !bulkAssignUser) return;
    setBulkBusy(true);
    let ok = 0;
    const failures: string[] = [];
    await Promise.all(
      Array.from(selectedIds).map(async (id) => {
        try {
          await deviceAPI.updateDevice(id, { assignedUserId: bulkAssignUser });
          ok++;
        } catch (error: any) {
          const reason = error?.response?.data?.error || 'failed';
          failures.push(`${id}: ${reason}`);
        }
      })
    );
    setBulkBusy(false);
    setBulkAssignUser('');
    setSelectedIds(new Set());
    loadDevices();
    if (failures.length === 0) success(`${ok} device(s) assigned`);
    else toastError(`Assigned ${ok}, failed ${failures.length}. ${failures.slice(0, 3).join(' | ')}`);
  };

  const toggleActivation = async (deviceId: string, currentStatus: boolean) => {
    try {
      await deviceAPI.updateDevice(deviceId, { activated: !currentStatus });
      success(`Device ${!currentStatus ? 'activated' : 'deactivated'} successfully`);
      loadDevices();
    } catch (error: any) {
      toastError(error?.response?.data?.error || 'Failed to update device activation');
    }
  };

  const getUserName = (userId: string) => {
    const user = customers.find((u: any) => String(u._id) === String(userId));
    return user ? (user.businessName || user.email) : 'Unassigned';
  };

  const renderStatusBadge = (device: any) => (
    <div className="flex items-center gap-1">
      <DeviceStatusBadge displayStatus={device.displayStatus} />
      <DeviceHealthChip healthStatus={device.healthStatus} />
    </div>
  );

  const renderActivationButton = (device: any) => (
    <Button
      size="sm"
      variant={device.activated ? 'success' : 'danger'}
      onClick={() => toggleActivation(device.deviceId, device.activated || false)}
      className="text-[10px] px-2 py-1 whitespace-nowrap"
    >
      {device.activated ? (
        <>
          <CheckCircle className="w-2.5 h-2.5 mr-1" />
          Active
        </>
      ) : (
        <>
          <XCircle className="w-2.5 h-2.5 mr-1" />
          Activate
        </>
      )}
    </Button>
  );

  const renderLicenseButton = (device: any) => (
    <Button
      size="sm"
      variant="secondary"
      onClick={() => setLicenseDevice(device)}
      className="text-[10px] px-2 py-1 whitespace-nowrap"
    >
      <KeyRound className="w-2.5 h-2.5 mr-1" />
      {device.licenseId ? 'License' : 'Claim'}
    </Button>
  );

  if (loading) {
    return (
      <div className="p-1 sm:p-1.5 md:p-2 w-full">
        <SkeletonTable rows={10} cols={6} />
      </div>
    );
  }

  return (
    <div className="p-1 sm:p-1.5 md:p-2 w-full">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-2 sm:mb-3 gap-2">
        <div>
          <h1 className="text-lg sm:text-xl md:text-2xl font-bold text-gray-900">Devices</h1>
          {deviceLimit > 0 && (
            <p className={`text-xs mt-0.5 ${limitReached ? 'text-red-600 font-medium' : 'text-gray-500'}`}>
              {devicesUsed} / {deviceLimit} devices used{limitReached ? ' — limit reached' : ''}
            </p>
          )}
        </div>
        <Button onClick={() => setShowForm(!showForm)} className="text-xs sm:text-sm w-full sm:w-auto">
          <Plus className="w-3 h-3 sm:w-4 sm:h-4 mr-1 sm:mr-2" />
          Add Device
        </Button>
      </div>

      {/* Search and Filter */}
      <Card className="mb-2">
        <CardContent className="p-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-gray-400" />
              <Input
                label="Search"
                placeholder="Search devices..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="pl-10 text-xs sm:text-sm"
              />
            </div>
            <Select
              label="Filter by Status"
              options={[
                { value: 'all', label: 'All Status' },
                { value: 'online', label: 'Online' },
                { value: 'offline', label: 'Offline' },
                { value: '30D+', label: '30D+ Offline' },
              ]}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            />
            <Select
              label="Filter by Mode"
              options={DEVICE_MODE_FILTER_OPTIONS}
              value={modeFilter}
              onChange={(e) => setModeFilter(e.target.value)}
            />
            <Select
              label="Filter by Customer"
              options={[
                { value: 'all', label: 'All Customers' },
                ...customers.map((u: any) => ({ value: u._id, label: u.businessName || u.email })),
              ]}
              value={userFilter}
              onChange={(e) => setUserFilter(e.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      {showForm && (
        <Card className="mb-2">
          <CardContent className="p-3">
            <form onSubmit={handleSubmit} className="space-y-2 sm:space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3">
                <Input
                  label="Device ID"
                  value={formData.deviceId}
                  onChange={(e) => setFormData({ ...formData, deviceId: e.target.value })}
                  required
                  className="text-xs sm:text-sm"
                />
                <Input
                  label="Device Name"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  required
                  className="text-xs sm:text-sm"
                />
                <Input
                  label="Customer Business Name"
                  value={formData.contactName}
                  onChange={(e) => setFormData({ ...formData, contactName: e.target.value })}
                  className="text-xs sm:text-sm"
                />
                <Input
                  label="Mobile Number"
                  value={formData.mobileNo}
                  onChange={(e) => setFormData({ ...formData, mobileNo: e.target.value })}
                  className="text-xs sm:text-sm"
                />
                <Input
                  label="Location"
                  value={formData.location}
                  onChange={(e) => setFormData({ ...formData, location: e.target.value })}
                  className="text-xs sm:text-sm"
                />
                <Select
                  label="Assign to Customer"
                  options={[
                    { value: '', label: 'Unassigned (assign later)' },
                    ...customers.map((u: any) => ({ value: u._id, label: u.businessName || u.email })),
                  ]}
                  value={formData.assignedUserId}
                  onChange={(e) => setFormData({ ...formData, assignedUserId: e.target.value })}
                />
                <Select
                  label="Playback Mode"
                  options={modeOptions.map((o) => ({ value: o.value, label: `${o.label} — ${o.hint}` }))}
                  value={formData.mode}
                  onChange={(e) => setFormData({ ...formData, mode: e.target.value as 'lan' | 'cloud' | 'usb' | 'adminOnly' | 'lan-lifetime', licenseKey: '' })}
                />
                {formData.mode !== 'adminOnly' && (
                  <Select
                    label="License Key (optional — claims & activates)"
                    value={formData.licenseKey}
                    onChange={(e) => setFormData({ ...formData, licenseKey: e.target.value })}
                    options={[
                      { value: '', label: availableLicenses.length ? '— No license (claim later) —' : 'No unused licenses available' },
                      ...availableLicenses.map((l: any) => ({
                        value: l.licenseKey,
                        label: `${l.licenseKey} (${l.productSku})`,
                      })),
                    ]}
                  />
                )}
              </div>
              <div className="flex gap-2">
                <Button type="submit" className="text-xs sm:text-sm" disabled={limitReached}>Create</Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setShowForm(false)}
                  className="text-xs sm:text-sm"
                >
                  Cancel
                </Button>
              </div>
              {limitReached && (
                <p className="text-xs text-red-600">Device limit reached ({deviceLimit}). Remove a device or contact your administrator.</p>
              )}
            </form>
          </CardContent>
        </Card>
      )}

      {/* Bulk actions bar */}
      {selectedIds.size > 0 && (
        <Card className="mb-2 border-blue-200 bg-blue-50">
          <CardContent className="p-2 flex flex-wrap items-center gap-2">
            <span className="text-xs sm:text-sm font-medium text-blue-800">
              {selectedIds.size} selected
            </span>
            <Select
              options={[
                { value: '', label: 'Assign to customer...' },
                ...customers.map((u: any) => ({ value: u._id, label: u.businessName || u.email })),
              ]}
              value={bulkAssignUser}
              onChange={(e) => setBulkAssignUser(e.target.value)}
              className="w-40 text-xs sm:text-sm"
            />
            <Button
              size="sm"
              onClick={handleBulkAssign}
              disabled={!bulkAssignUser || bulkBusy}
              className="text-xs sm:text-sm"
            >
              Assign
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setSelectedIds(new Set())}
              disabled={bulkBusy}
              className="text-xs sm:text-sm"
            >
              Clear
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Device Health Summary */}
      <Card className="mb-2">
        <CardContent className="p-2">
          <DeviceHealthSummary healthSummary={healthSummary} totalDevices={totalDevices} />
        </CardContent>
      </Card>

      {/* Devices Table */}
      <Card>
        <CardContent className="p-0">
          {/* Mobile / tablet: card list — no horizontal scroll */}
          <div className="lg:hidden divide-y divide-gray-200">
            {paginatedDevices.map((device) => (
              <div key={device.deviceId} className="p-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(device.deviceId)}
                      onChange={() => toggleSelect(device.deviceId)}
                      className="mt-1 w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-gray-900 truncate" title={device.name}>{device.name}</div>
                      <div className="text-[11px] text-gray-500 truncate flex items-center gap-1" title={device.deviceId}>
                        {device.deviceId}
                        <DeviceModeBadge mode={device.mode} licenseSku={device.licenseProductSku} />
                      </div>
                      {(device.contactName || device.mobileNo) && (
                        <div className="text-[10px] text-gray-400 truncate" title={[device.contactName, device.mobileNo].filter(Boolean).join(' · ')}>
                          {[device.contactName, device.mobileNo].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </div>
                  </div>
                  {renderStatusBadge(device)}
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-gray-700">
                  <div className="truncate"><span className="text-gray-500">Location:</span> {device.location || '—'}</div>
                  <div className="truncate"><span className="text-gray-500">Assigned:</span> {getUserName(device.assignedUserId)}</div>
                  <div><span className="text-gray-500">Version:</span> {device.appVersion || '—'}</div>
                  <div className="truncate"><span className="text-gray-500">Last Seen:</span> {device.lastSeen ? new Date(device.lastSeen).toLocaleString() : '—'}</div>
                  <div><span className="text-gray-500">Expiry:</span> <DeviceExpiryBadge device={device} showDate={false} /></div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {renderActivationButton(device)}
                    {renderLicenseButton(device)}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop: compact full-width table — all columns visible, no horizontal scroll */}
          <div className="hidden lg:block">
            <table className="w-full table-fixed text-[11px]">
              <colgroup>
                <col className="w-[4%]" />
                <col className="w-[18%]" />
                <col className="w-[9%]" />
                <col className="w-[11%]" />
                <col className="w-[13%]" />
                <col className="w-[14%]" />
                <col className="w-[8%]" />
                <col className="w-[9%]" />
                <col className="w-[9%]" />
              </colgroup>
              <thead className="bg-gray-50 border-b">
                <tr>
                  <th className="px-2 py-2 text-left">
                    <input
                      type="checkbox"
                      checked={allPageSelected}
                      onChange={toggleSelectAll}
                      className="w-3.5 h-3.5 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                    />
                  </th>
                  <SortableTh label="Device" field="name" sortBy={sortBy} sortOrder={sortOrder} onSort={toggleSort} className="px-2 py-2 text-left text-[10px] font-medium text-gray-500 uppercase tracking-wider" />
                  <SortableTh label="Status" field="status" sortBy={sortBy} sortOrder={sortOrder} onSort={toggleSort} className="px-2 py-2 text-left text-[10px] font-medium text-gray-500 uppercase tracking-wider" />
                  <th className="px-2 py-2 text-left text-[10px] font-medium text-gray-500 uppercase tracking-wider">Activation</th>
                  <SortableTh label="Location" field="location" sortBy={sortBy} sortOrder={sortOrder} onSort={toggleSort} className="px-2 py-2 text-left text-[10px] font-medium text-gray-500 uppercase tracking-wider" />
                  <th className="px-2 py-2 text-left text-[10px] font-medium text-gray-500 uppercase tracking-wider">Assigned To</th>
                  <th className="px-2 py-2 text-left text-[10px] font-medium text-gray-500 uppercase tracking-wider">Version</th>
                  <SortableTh label="Last Seen" field="lastSeen" sortBy={sortBy} sortOrder={sortOrder} onSort={toggleSort} className="px-2 py-2 text-left text-[10px] font-medium text-gray-500 uppercase tracking-wider" />
                  <SortableTh label="Expiry" field="expiresAt" sortBy={sortBy} sortOrder={sortOrder} onSort={toggleSort} className="px-2 py-2 text-left text-[10px] font-medium text-gray-500 uppercase tracking-wider" />
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {paginatedDevices.map((device) => (
                  <tr key={device.deviceId} className="hover:bg-gray-50">
                    <td className="px-2 py-2 whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(device.deviceId)}
                        onChange={() => toggleSelect(device.deviceId)}
                        className="w-3.5 h-3.5 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                      />
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap">
                      <div className="text-xs font-medium text-gray-900 truncate" title={device.name}>{device.name}</div>
                      <div className="text-[10px] text-gray-500 truncate flex items-center gap-1" title={device.deviceId}>
                        {device.deviceId}
                        <DeviceModeBadge mode={device.mode} licenseSku={device.licenseProductSku} />
                      </div>
                      {(device.contactName || device.mobileNo) && (
                        <div className="text-[10px] text-gray-400 truncate" title={[device.contactName, device.mobileNo].filter(Boolean).join(' · ')}>
                          {[device.contactName, device.mobileNo].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap">{renderStatusBadge(device)}</td>
                    <td className="px-2 py-2 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        {renderActivationButton(device)}
                        {renderLicenseButton(device)}
                      </div>
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap text-gray-900 truncate" title={device.location || ''}>{device.location || '—'}</td>
                    <td className="px-2 py-2 whitespace-nowrap text-gray-900 truncate" title={getUserName(device.assignedUserId)}>{getUserName(device.assignedUserId)}</td>
                    <td className="px-2 py-2 whitespace-nowrap text-gray-900 truncate" title={device.appVersion || ''}>{device.appVersion || '—'}</td>
                    <td className="px-2 py-2 whitespace-nowrap text-gray-500 truncate" title={device.lastSeen ? new Date(device.lastSeen).toLocaleString() : ''}>
                      {device.lastSeen ? new Date(device.lastSeen).toLocaleString() : '—'}
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap"><DeviceExpiryBadge device={device} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filteredDevices.length === 0 && (
            <div className="text-center py-8 sm:py-12 text-gray-500 text-xs sm:text-sm">
              No devices found.
            </div>
          )}
          <Pagination
            currentPage={currentPage}
            totalPages={totalPages}
            total={totalDevices}
            perPage={devicesPerPage}
            onPageChange={setCurrentPage}
            itemLabel="devices"
          />
        </CardContent>
      </Card>

      {/* License claim modal — bind a purchased NV-… key to the device */}
      {licenseDevice && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-md p-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-gray-900 truncate">
                License — {licenseDevice.name || licenseDevice.deviceId}
              </h3>
              <button
                type="button"
                onClick={() => setLicenseDevice(null)}
                className="text-gray-400 hover:text-gray-600 text-lg leading-none px-1"
                aria-label="Close"
              >
                ×
              </button>
            </div>
            <DeviceLicenseCard
              deviceId={licenseDevice.deviceId}
              device={licenseDevice}
              onChanged={() => {
                setLicenseDevice(null);
                loadDevices();
              }}
            />
          </div>
        </div>
      )}

    </div>
  );
};
