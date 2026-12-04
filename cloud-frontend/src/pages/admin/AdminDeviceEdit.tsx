import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { deviceAPI, userAPI, mediaAPI, adminLicenseAPI } from '../../services/api';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { useToast } from '../../components/ui/Toast';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { ArrowLeft, Save, Wifi, WifiOff, Monitor } from 'lucide-react';
import { DEVICE_MODE_OPTIONS } from '../../components/DeviceModeBadge';
import { DeviceExpiryBadge } from '../../components/DeviceExpiryBadge';
import { DeviceSecretCard } from '../../components/DeviceSecretCard';
import { DeviceLicenseCard } from '../../components/DeviceLicenseCard';

export const AdminDeviceEdit = () => {
  const { deviceId } = useParams<{ deviceId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const { success, error: toastError } = useToast();

  const [formData, setFormData] = useState({
    name: '',
    contactName: '',
    mobileNo: '',
    assignedUserId: '',
    location: '',
    mode: 'usb' as 'lan' | 'cloud' | 'cloudByos' | 'usb' | 'adminOnly',
    cloudServerUrl: '',
    planSku: '',
    activated: false,
  });

  const deviceQuery = useQuery({
    queryKey: ['admin-device', deviceId],
    queryFn: async () => {
      const response = await deviceAPI.getDevice(deviceId!);
      return response.data;
    },
    enabled: !!deviceId,
  });

  const usersQuery = useQuery({
    queryKey: ['admin-device-edit-users'],
    queryFn: async () => {
      const response = await userAPI.getUsers({ page: 1, limit: 1000 });
      const usersData = response.data.data || response.data;
      return usersData.filter((user: any) => user.role !== 'sub-user' && !user.parentId);
    },
    staleTime: 5 * 60 * 1000,
  });

  const mediaQuery = useQuery({
    queryKey: ['admin-device-media', deviceId],
    queryFn: async () => {
      const response = await mediaAPI.getMedia({ deviceId });
      return response.data.data || response.data;
    },
    enabled: !!deviceId,
  });

  // Product catalog drives mode options + the comp-plan select.
  const productsQuery = useQuery({
    queryKey: ['admin-products-catalog'],
    queryFn: async () => (await adminLicenseAPI.getProducts()).data.products || [],
    staleTime: 60 * 1000,
  });
  const catalogProducts: any[] = productsQuery.data || [];
  const catalogModes = new Set(catalogProducts.map((p: any) => p.mode));
  const modeOptions = DEVICE_MODE_OPTIONS.filter((o) => catalogModes.size === 0 || catalogModes.has(o.value));
  const planOptions = catalogProducts
    .filter((p: any) => p.mode === formData.mode && p.mode !== 'adminOnly')
    .map((p: any) => ({
      value: p.sku,
      label: `${p.name} — ${Number(p.validityDays) > 0 ? `${p.validityDays} days` : 'Lifetime'}`,
    }));

  const device = deviceQuery.data;
  const users = usersQuery.data || [];
  const mediaList = mediaQuery.data || [];
  const loading = deviceQuery.isLoading;

  // Sync fetched device into editable form state
  useEffect(() => {
    if (device) {
      setFormData({
        name: device.name,
        contactName: device.contactName || '',
        mobileNo: device.mobileNo || '',
        assignedUserId: device.assignedUserId || '',
        location: device.location || '',
        mode: (device.mode === 'lan' || device.mode === 'cloud' || device.mode === 'cloudByos' || device.mode === 'usb' || device.mode === 'adminOnly' ? device.mode : 'usb') as 'lan' | 'cloud' | 'cloudByos' | 'usb' | 'adminOnly',
        cloudServerUrl: device.cloudServerUrl || '',
        planSku: '',
        activated: !!device.activated,
      });
    }
  }, [device]);

  const loadDevice = () => queryClient.invalidateQueries({ queryKey: ['admin-device', deviceId] });

  const handleSave = async () => {
    if (!deviceId) return;

    const trimmedName = formData.name.trim();
    if (!trimmedName) {
      toastError('Device name is required');
      return;
    }
    if (trimmedName.length > 100) {
      toastError('Device name must be 100 characters or less');
      return;
    }

    setSaving(true);
    try {
      // planSku is only sent when the admin explicitly picked a plan —
      // empty means "keep the current license/plan untouched".
      const payload: any = { ...formData, name: trimmedName };
      if (!formData.planSku) delete payload.planSku;
      await deviceAPI.updateDevice(deviceId, payload);
      success('Device updated successfully');
      loadDevice();
    } catch (error: any) {
      const errorMessage = error.response?.data?.error || 'Failed to update device';
      toastError(errorMessage);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="p-1 sm:p-1.5 md:p-2 w-full space-y-3">
        <SkeletonCard />
        <SkeletonCard />
      </div>
    );
  }

  if (!device) {
    return <div className="flex items-center justify-center h-screen">Device not found</div>;
  }

  return (
    <div className="p-1 sm:p-1.5 md:p-2 w-full">
      {/* Alert Dialog removed — toasts via useToast */}

      <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 mb-2 sm:mb-3">
        <Button variant="secondary" onClick={() => navigate('/admin/devices')} className="text-xs sm:text-sm">
          <ArrowLeft className="w-3 h-3 sm:w-4 sm:h-4 mr-1 sm:mr-2" />
          <span className="hidden sm:inline">Back to Devices</span>
          <span className="sm:hidden">←</span>
        </Button>
        <h1 className="text-lg sm:text-xl md:text-2xl font-bold text-gray-900 truncate">Edit Device: {device.name}</h1>
      </div>

      {/* Device Info Card */}
      <Card className="mb-2">
        <CardHeader>
          <CardTitle className="text-[10px] sm:text-xs md:text-sm">Device Information</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          <div>
            <div className="text-xs sm:text-sm text-gray-600">Device ID</div>
            <div className="text-xs sm:text-sm font-medium">{device.deviceId}</div>
          </div>
          <div>
            <div className="text-xs sm:text-sm text-gray-600">Status</div>
            <div className="flex items-center gap-2">
              {device.status === 'online' ? (
                <Wifi className="w-3 h-3 sm:w-4 sm:h-4 text-green-600" />
              ) : (
                <WifiOff className="w-3 h-3 sm:w-4 sm:h-4 text-red-600" />
              )}
              <span className={`text-xs sm:text-sm ${device.status === 'online' ? 'text-green-600' : 'text-red-600'}`}>
                {device.status}
              </span>
            </div>
          </div>
          <div>
            <div className="text-xs sm:text-sm text-gray-600">App Version</div>
            <div className="text-xs sm:text-sm font-medium">{device.appVersion || '-'}</div>
          </div>
          <div>
            <div className="text-xs sm:text-sm text-gray-600">Storage Used</div>
            <div className="text-xs sm:text-sm font-medium">
              {device.storage ? ((device.storage.used / device.storage.total) * 100).toFixed(1) + '%' : '-'}
            </div>
          </div>
          <div>
            <div className="text-xs sm:text-sm text-gray-600">Last Seen</div>
            <div className="text-xs sm:text-sm font-medium">{new Date(device.lastSeen).toLocaleString()}</div>
          </div>
          <div>
            <div className="text-xs sm:text-sm text-gray-600">Group</div>
            <div className="text-xs sm:text-sm font-medium">{device.group || 'None'}</div>
          </div>
        </CardContent>
      </Card>

      {/* Edit Form */}
      <Card className="mb-2">
        <CardHeader>
          <CardTitle className="text-[10px] sm:text-xs md:text-sm">Edit Device Details</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3">
            <div>
              <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">Device Name</label>
              <Input
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                className="text-xs sm:text-sm"
              />
            </div>
            <div>
              <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">Customer Business Name</label>
              <Input
                value={formData.contactName}
                onChange={(e) => setFormData({ ...formData, contactName: e.target.value })}
                className="text-xs sm:text-sm"
              />
            </div>
            <div>
              <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">Mobile Number</label>
              <Input
                value={formData.mobileNo}
                onChange={(e) => setFormData({ ...formData, mobileNo: e.target.value })}
                className="text-xs sm:text-sm"
              />
            </div>
            <div>
              <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">Location</label>
              <Input
                value={formData.location}
                onChange={(e) => setFormData({ ...formData, location: e.target.value })}
                className="text-xs sm:text-sm"
              />
            </div>
            <div>
              <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">Playback Mode</label>
              <Select
                options={modeOptions.map((o) => ({ value: o.value, label: `${o.label} — ${o.hint}` }))}
                value={formData.mode}
                onChange={(e) => setFormData({ ...formData, mode: e.target.value as 'lan' | 'cloud' | 'cloudByos' | 'usb' | 'adminOnly', planSku: '' })}
              />
              <p className="mt-1 text-[11px] text-gray-500">
                {formData.mode === 'cloud'
                  ? 'TV plays managed cloud CMS content only.'
                  : formData.mode === 'cloudByos'
                    ? 'TV plays cloud content from the customer\'s own server (BYOS).'
                    : formData.mode === 'adminOnly'
                      ? 'TV opens the admin CMS surface only — no player screen.'
                      : formData.mode === 'usb'
                        ? 'TV plays USB / Storage content only — no CMS.'
                        : 'TV plays the local hybrid player — USB/Storage priority with LAN CMS fallback.'}
              </p>
            </div>
            {formData.mode === 'cloudByos' && (
              <div>
                <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">BYOS Server URL</label>
                <Input
                  type="text"
                  placeholder="https://customer-server.example.com"
                  value={formData.cloudServerUrl}
                  onChange={(e) => setFormData({ ...formData, cloudServerUrl: e.target.value })}
                  className="text-xs sm:text-sm"
                />
                <p className="mt-1 text-[11px] text-gray-500">The customer's own CMS/cloud server. The TV routes all cloud traffic here.</p>
              </div>
            )}
            {formData.mode !== 'adminOnly' && (
              <div>
                <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">License Plan</label>
                <Select
                  options={[
                    { value: '', label: '— Keep current plan —' },
                    ...planOptions,
                  ]}
                  value={formData.planSku}
                  onChange={(e) => setFormData({ ...formData, planSku: e.target.value })}
                />
                <div className="mt-1 flex items-center gap-2">
                  <DeviceExpiryBadge device={device} />
                  {device?.expiresAt && <span className="text-[11px] text-gray-500">Expires {new Date(device.expiresAt).toLocaleDateString()}</span>}
                </div>
                <p className="mt-1 text-[11px] text-gray-500">
                  Picking a plan issues a comp license with that plan's validity. Devices with a purchased/granted license must renew via license key instead.
                </p>
              </div>
            )}
            <div>
              <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">Assign to User</label>
              <Select
                options={[
                  { value: '', label: 'Unassigned' },
                  ...users.map((u) => ({ value: u._id, label: u.email })),
                ]}
                value={formData.assignedUserId}
                onChange={(e) => setFormData({ ...formData, assignedUserId: e.target.value })}
              />
              {device?.assignedUserId && formData.assignedUserId && String(device.assignedUserId) !== String(formData.assignedUserId) && (
                <p className="mt-2 text-xs text-amber-700">
                  This device is currently assigned to another user. It must be unassigned first before assigning to a different user.
                </p>
              )}
            </div>
            <div className="flex items-end pb-1">
              <label className="flex items-center gap-2 text-xs sm:text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={formData.activated}
                  onChange={(e) => setFormData({ ...formData, activated: e.target.checked })}
                  className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                />
                Activated{formData.mode !== 'adminOnly' && !device?.licenseId ? ' (requires a plan)' : ''}
              </label>
            </div>
          </div>
          <div className="flex justify-end mt-3 sm:mt-4">
            <Button onClick={handleSave} disabled={saving} className="text-xs sm:text-sm">
              <Save className="w-3 h-3 sm:w-4 sm:h-4 mr-1 sm:mr-2" />
              {saving ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Device Security — optional secret that gates device token issuance */}
      <DeviceSecretCard
        deviceId={deviceId!}
        secretSet={!!(device as any)?.deviceSecretSet}
        fingerprintBound={!!(device as any)?.fingerprintBound}
        onChanged={loadDevice}
      />
      {/* Purchased license claim — binds an NV-… key to this device */}
      <DeviceLicenseCard deviceId={deviceId!} device={device} onChanged={loadDevice} />

      {/* Device Media */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm sm:text-base">
            <Monitor className="w-4 h-4 sm:w-5 sm:h-5" />
            Media on this Device ({mediaList.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {mediaList.length === 0 ? (
            <div className="text-center py-6 text-gray-500 text-xs sm:text-sm">No media assigned to this device</div>
          ) : (
            <>
              {/* Mobile: card list */}
              <div className="lg:hidden divide-y divide-gray-200">
                {mediaList.map((media) => (
                  <div key={media._id} className="py-2 space-y-1">
                    <div className="text-xs font-medium text-gray-900 truncate" title={media.originalName}>{media.originalName}</div>
                    <div className="grid grid-cols-3 gap-2 text-[11px] text-gray-600">
                      <div>{(media.size / 1024 / 1024).toFixed(2)} MB</div>
                      <div>Section {media.section}</div>
                      <div className="truncate">{new Date(media.createdAt).toLocaleDateString()}</div>
                    </div>
                  </div>
                ))}
              </div>
              {/* Desktop: compact table */}
              <div className="hidden lg:block">
                <table className="w-full table-fixed text-[11px]">
                  <colgroup>
                    <col className="w-[40%]" />
                    <col className="w-[15%]" />
                    <col className="w-[15%]" />
                    <col className="w-[30%]" />
                  </colgroup>
                  <thead className="bg-gray-50 border-b">
                    <tr>
                      <th className="px-2 py-2 text-left text-[10px] font-medium text-gray-500 uppercase tracking-wider">File Name</th>
                      <th className="px-2 py-2 text-left text-[10px] font-medium text-gray-500 uppercase tracking-wider">Size</th>
                      <th className="px-2 py-2 text-left text-[10px] font-medium text-gray-500 uppercase tracking-wider">Section</th>
                      <th className="px-2 py-2 text-left text-[10px] font-medium text-gray-500 uppercase tracking-wider">Uploaded</th>
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-200">
                    {mediaList.map((media) => (
                      <tr key={media._id} className="hover:bg-gray-50">
                        <td className="px-2 py-2 whitespace-nowrap text-xs text-gray-900 truncate" title={media.originalName}>{media.originalName}</td>
                        <td className="px-2 py-2 whitespace-nowrap text-xs text-gray-900">{(media.size / 1024 / 1024).toFixed(2)} MB</td>
                        <td className="px-2 py-2 whitespace-nowrap text-xs text-gray-900">Section {media.section}</td>
                        <td className="px-2 py-2 whitespace-nowrap text-xs text-gray-500 truncate" title={new Date(media.createdAt).toLocaleString()}>{new Date(media.createdAt).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
