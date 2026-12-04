import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { configAPI, brandingAPI } from '../../services/api';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Alert } from '../../components/ui/Alert';
import { Save, Package, AlertCircle, Image as ImageIcon, Upload, Trash2 } from 'lucide-react';
import { invalidateBrandingCache } from '../../components/BrandLogo';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000/api';

export const AdminConfig = () => {
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [logoUploading, setLogoUploading] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [config, setConfig] = useState({
    monthlyUploadLimitGB: 2,
    singleUploadLimitMB: 500,
    storageLimitGB: 1,
    monthlyUploadOpsLimit: 100,
    monthlyAssignOpsLimit: 15,
    maxDevicesPerUser: 4,
    archivedMediaRetentionDays: 30,
    apkVersion: '1.0.0',
    apkUrl: '',
    logoUrl: '',
    modeExpiryDays: { lan: 0, cloud: 0, cloudByos: 0, usb: 0, adminOnly: 0 },
  });
  const [alertState, setAlertState] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    type: 'success' | 'error' | 'warning' | 'info';
  }>({
    isOpen: false,
    title: '',
    message: '',
    type: 'info',
  });

  const configQuery = useQuery({
    queryKey: ['admin-config'],
    queryFn: async () => {
      const response = await configAPI.getConfig();
      return response.data;
    },
  });

  const loading = configQuery.isLoading;

  // Sync fetched config into editable local state
  useEffect(() => {
    if (configQuery.data) {
      setConfig(configQuery.data);
    }
  }, [configQuery.data]);

  const handleSave = async () => {
    setSaving(true);
    try {
      await configAPI.updateConfig(config);
      queryClient.invalidateQueries({ queryKey: ['admin-config'] });
      setAlertState({
        isOpen: true,
        title: 'Success',
        message: 'Configuration saved successfully',
        type: 'success',
      });
    } catch (error) {
      setAlertState({
        isOpen: true,
        title: 'Save Failed',
        message: 'Failed to save configuration. Please try again.',
        type: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLogoUploading(true);
    try {
      await brandingAPI.uploadGlobalLogo(file);
      invalidateBrandingCache();
      queryClient.invalidateQueries({ queryKey: ['admin-config'] });
      setAlertState({ isOpen: true, title: 'Success', message: 'Global logo updated', type: 'success' });
    } catch (error: any) {
      setAlertState({ isOpen: true, title: 'Upload Failed', message: error?.response?.data?.error || 'Failed to upload logo', type: 'error' });
    } finally {
      setLogoUploading(false);
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  };

  const handleLogoDelete = async () => {
    setLogoUploading(true);
    try {
      await brandingAPI.deleteGlobalLogo();
      invalidateBrandingCache();
      queryClient.invalidateQueries({ queryKey: ['admin-config'] });
      setAlertState({ isOpen: true, title: 'Success', message: 'Global logo removed', type: 'success' });
    } catch (error: any) {
      setAlertState({ isOpen: true, title: 'Failed', message: error?.response?.data?.error || 'Failed to remove logo', type: 'error' });
    } finally {
      setLogoUploading(false);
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

  return (
    <>
      <div className="p-1 sm:p-1.5 md:p-2 w-full">
      <h1 className="text-lg sm:text-xl md:text-2xl font-bold text-gray-900 mb-2 sm:mb-3">Admin Settings</h1>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2 sm:gap-3 md:gap-4">
          {/* APK Management */}
          <Card className="h-fit">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[10px] sm:text-xs md:text-sm">
                <Package className="w-3 h-3 sm:w-4 sm:h-4 md:w-5 md:h-5" />
                APK Management
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 sm:space-y-3">
              <div>
                <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                  Current Version
                </label>
                <Input
                  value={config.apkVersion}
                  onChange={(e) => setConfig({ ...config, apkVersion: e.target.value })}
                  placeholder="1.0.0"
                  className="text-xs sm:text-sm"
                />
              </div>

              <div>
                <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                  APK URL
                </label>
                <Input
                  value={config.apkUrl}
                  onChange={(e) => setConfig({ ...config, apkUrl: e.target.value })}
                  placeholder="https://example.com/app.apk"
                  className="text-xs sm:text-sm"
                />
              </div>

              <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-2 sm:p-3">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-3 h-3 sm:w-4 sm:h-4 text-yellow-600 mt-0.5" />
                  <div className="text-xs sm:text-sm text-yellow-800">
                    <p className="font-medium">Important</p>
                    <p className="text-yellow-700">
                      APK updates will be pushed to all devices. Make sure to test thoroughly before deploying.
                    </p>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Branding */}
          <Card className="h-fit">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[10px] sm:text-xs md:text-sm">
                <ImageIcon className="w-3 h-3 sm:w-4 sm:h-4 md:w-5 md:h-5" />
                Branding (Global Logo)
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 sm:space-y-3">
              <p className="text-[10px] sm:text-xs text-gray-500">
                Shown on Admin/User/Dealer CMS sidebars for accounts without their own dealer logo.
              </p>
              {config.logoUrl ? (
                <div className="p-3 border border-gray-200 rounded-lg inline-block bg-white">
                  <img src={`${API_URL}/branding/${config.logoUrl}`} alt="Global logo" className="h-14 object-contain" />
                </div>
              ) : (
                <p className="text-xs text-gray-400">No global logo set — "Admin CMS"/"User CMS" text is shown.</p>
              )}
              <div className="flex items-center gap-2">
                <input ref={logoInputRef} type="file" accept="image/*" className="hidden" onChange={handleLogoUpload} />
                <Button variant="secondary" size="sm" onClick={() => logoInputRef.current?.click()} disabled={logoUploading}>
                  <Upload className="w-3 h-3 sm:w-4 sm:h-4 mr-1" />
                  {logoUploading ? 'Uploading...' : config.logoUrl ? 'Replace' : 'Upload Logo'}
                </Button>
                {config.logoUrl && (
                  <Button variant="danger" size="sm" onClick={handleLogoDelete} disabled={logoUploading}>
                    <Trash2 className="w-3 h-3 sm:w-4 sm:h-4 mr-1" /> Remove
                  </Button>
                )}
              </div>
              <p className="text-[10px] sm:text-xs text-gray-400">PNG, JPG, WEBP, GIF, SVG or ICO — max 2 MB.</p>
            </CardContent>
          </Card>

          {/* Global Configuration */}
          <Card className="lg:col-span-2">
            <CardHeader className="pb-1 sm:pb-2">
              <CardTitle className="flex items-center gap-2 text-[10px] sm:text-xs md:text-sm">
                <Save className="w-3 h-3 sm:w-4 sm:h-4 md:w-5 md:h-5" />
                Global Configuration
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-2 py-1.5 text-[10px] sm:text-xs text-amber-800">
                <span className="font-semibold">Recommended (20 users / 40 devices):</span>{' '}2 GB/mo upload · 500 MB/file · 1 GB library · 100 uploads · 15 assigns · 4 TVs · 30d retention — balanced for ~₹1,500-2,000/mo AWS cost.
              </div>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
              <div>
                <label className="block text-[10px] sm:text-xs font-medium text-gray-700 mb-1">
                  Monthly Upload (GB)
                </label>
                <Input
                  type="number"
                  value={config.monthlyUploadLimitGB}
                  onChange={(e) =>
                    setConfig({ ...config, monthlyUploadLimitGB: parseInt(e.target.value) || 0 })
                  }
                  placeholder="2"
                  className="text-xs sm:text-sm"
                />
                <p className="text-[10px] text-gray-400 mt-0.5">
                  Total upload per user / month
                </p>
              </div>

              <div>
                <label className="block text-[10px] sm:text-xs font-medium text-gray-700 mb-1">
                  Single File (MB)
                </label>
                <Input
                  type="number"
                  value={config.singleUploadLimitMB}
                  onChange={(e) =>
                    setConfig({ ...config, singleUploadLimitMB: parseInt(e.target.value) || 0 })
                  }
                  placeholder="500"
                  className="text-xs sm:text-sm"
                />
                <p className="text-[10px] text-gray-400 mt-0.5">
                  Max size per file
                </p>
              </div>

              <div>
                <label className="block text-[10px] sm:text-xs font-medium text-gray-700 mb-1">
                  Library Storage (GB)
                </label>
                <Input
                  type="number"
                  step="0.1"
                  value={config.storageLimitGB}
                  onChange={(e) =>
                    setConfig({ ...config, storageLimitGB: parseFloat(e.target.value) || 0 })
                  }
                  placeholder="1"
                  className="text-xs sm:text-sm"
                />
                <p className="text-[10px] text-gray-400 mt-0.5">
                  Total library per user
                </p>
              </div>

              <div>
                <label className="block text-[10px] sm:text-xs font-medium text-gray-700 mb-1">
                  Uploads / Month
                </label>
                <Input
                  type="number"
                  value={config.monthlyUploadOpsLimit}
                  onChange={(e) =>
                    setConfig({ ...config, monthlyUploadOpsLimit: parseInt(e.target.value) || 0 })
                  }
                  placeholder="100"
                  className="text-xs sm:text-sm"
                />
                <p className="text-[10px] text-gray-400 mt-0.5">
                  File uploads allowed / month
                </p>
              </div>

              <div>
                <label className="block text-[10px] sm:text-xs font-medium text-gray-700 mb-1">
                  Assigns / Month
                </label>
                <Input
                  type="number"
                  value={config.monthlyAssignOpsLimit}
                  onChange={(e) =>
                    setConfig({ ...config, monthlyAssignOpsLimit: parseInt(e.target.value) || 0 })
                  }
                  placeholder="15"
                  className="text-xs sm:text-sm"
                />
                <p className="text-[10px] text-gray-400 mt-0.5">
                  Assign/config ops / month
                </p>
              </div>

              <div>
                <label className="block text-[10px] sm:text-xs font-medium text-gray-700 mb-1">
                  TVs / Account
                </label>
                <Input
                  type="number"
                  value={config.maxDevicesPerUser}
                  onChange={(e) =>
                    setConfig({ ...config, maxDevicesPerUser: parseInt(e.target.value) || 0 })
                  }
                  placeholder="4"
                  className="text-xs sm:text-sm"
                />
                <p className="text-[10px] text-gray-400 mt-0.5">
                  Max devices per user
                </p>
              </div>

              <div>
                <label className="block text-[10px] sm:text-xs font-medium text-gray-700 mb-1">
                  Archive Retention (days)
                </label>
                <Input
                  type="number"
                  value={config.archivedMediaRetentionDays}
                  onChange={(e) =>
                    setConfig({ ...config, archivedMediaRetentionDays: parseInt(e.target.value) || 0 })
                  }
                  placeholder="30"
                  className="text-xs sm:text-sm"
                />
                <p className="text-[10px] text-gray-400 mt-0.5">
                  Purge deleted-in-use files after N days
                </p>
              </div>
              </div>

              {/* Per-mode auto-expiry — applied on device create/mode change when no manual expiry is set */}
              <div className="pt-2 border-t">
                <label className="block text-[10px] sm:text-xs font-medium text-gray-700 mb-1">
                  Device Auto-Expiry (days per mode, 0 = never)
                </label>
                <div className="grid grid-cols-5 gap-2">
                  {(['lan', 'cloud', 'cloudByos', 'usb', 'adminOnly'] as const).map((m) => (
                    <div key={m}>
                      <label className="block text-[10px] text-gray-500 mb-0.5 capitalize">{m === 'adminOnly' ? 'Admin Only' : m === 'cloudByos' ? 'Cloud BYOS' : m}</label>
                      <Input
                        type="number"
                        min={0}
                        value={config.modeExpiryDays?.[m] ?? 0}
                        onChange={(e) =>
                          setConfig({
                            ...config,
                            modeExpiryDays: { ...(config.modeExpiryDays || { lan: 0, cloud: 0, cloudByos: 0, usb: 0, adminOnly: 0 }), [m]: parseInt(e.target.value) || 0 },
                          })
                        }
                        className="text-xs sm:text-sm"
                      />
                    </div>
                  ))}
                </div>
                <p className="text-[10px] text-gray-400 mt-0.5">
                  Devices created or switched into a mode without a manual expiry get expiresAt = today + N days.
                </p>
              </div>

              <div className="pt-2 border-t flex items-center gap-2">
                <Button onClick={handleSave} disabled={saving} size="sm" className="text-xs">
                  <Save className="w-3 h-3 mr-1" />
                  {saving ? 'Saving...' : 'Save Configuration'}
                </Button>
                <span className="text-[10px] text-gray-400">Applies globally to all users, effective immediately.</span>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Current Settings Summary */}
        <Card className="mt-2 sm:mt-3">
          <CardContent className="pt-3 sm:pt-4">
            <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5 sm:gap-2">
              <div className="px-2 py-1.5 bg-gray-50 rounded-md text-center">
                <div className="text-[9px] sm:text-[10px] text-gray-500 leading-tight">Upload/mo</div>
                <div className="text-xs sm:text-sm font-bold">{config.monthlyUploadLimitGB} GB</div>
              </div>
              <div className="px-2 py-1.5 bg-gray-50 rounded-md text-center">
                <div className="text-[9px] sm:text-[10px] text-gray-500 leading-tight">File max</div>
                <div className="text-xs sm:text-sm font-bold">{config.singleUploadLimitMB} MB</div>
              </div>
              <div className="px-2 py-1.5 bg-gray-50 rounded-md text-center">
                <div className="text-[9px] sm:text-[10px] text-gray-500 leading-tight">Library</div>
                <div className="text-xs sm:text-sm font-bold">{config.storageLimitGB} GB</div>
              </div>
              <div className="px-2 py-1.5 bg-gray-50 rounded-md text-center">
                <div className="text-[9px] sm:text-[10px] text-gray-500 leading-tight">Uploads</div>
                <div className="text-xs sm:text-sm font-bold">{config.monthlyUploadOpsLimit}</div>
              </div>
              <div className="px-2 py-1.5 bg-gray-50 rounded-md text-center">
                <div className="text-[9px] sm:text-[10px] text-gray-500 leading-tight">Assigns</div>
                <div className="text-xs sm:text-sm font-bold">{config.monthlyAssignOpsLimit}</div>
              </div>
              <div className="px-2 py-1.5 bg-gray-50 rounded-md text-center">
                <div className="text-[9px] sm:text-[10px] text-gray-500 leading-tight">TVs</div>
                <div className="text-xs sm:text-sm font-bold">{config.maxDevicesPerUser}</div>
              </div>
              <div className="px-2 py-1.5 bg-gray-50 rounded-md text-center">
                <div className="text-[9px] sm:text-[10px] text-gray-500 leading-tight">Retention</div>
                <div className="text-xs sm:text-sm font-bold">{config.archivedMediaRetentionDays}d</div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Alert
        isOpen={alertState.isOpen}
        onClose={() => setAlertState({ ...alertState, isOpen: false })}
        title={alertState.title}
        message={alertState.message}
        type={alertState.type}
      />
  </>
  );
};
