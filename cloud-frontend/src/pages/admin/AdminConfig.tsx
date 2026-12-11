import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { configAPI, brandingAPI } from '../../services/api';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Alert } from '../../components/ui/Alert';
import { Save, Package, AlertCircle, Image as ImageIcon, Upload, Trash2, Megaphone, Wrench, Shield, LifeBuoy, Timer, Banknote } from 'lucide-react';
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
    apkMinVersion: '',
    apkForceUpdate: false,
    apkRolloutPercent: 100,
    logoUrl: '',
    logoText: '',
    supportPhone: '',
    supportEmail: '',
    defaultGraceDays: 3,
    maxGraceDays: 30,
    deviceHeartbeatSeconds: 900,
    modeHeartbeatSeconds: { usb: 86400, lan: 43200, cloud: 900, adminOnly: 900 },
    modeExpiryDays: { lan: 365, cloud: 365, usb: 0, adminOnly: 0 },
    paymentUpiId: '',
    paymentPayeeName: '',
    paymentBankDetails: '',
    paymentInstructions: '',
    maintenanceMode: false,
    maintenanceMessage: '',
    announcementText: '',
    announcementType: 'info',
    loginMaxAttempts: 5,
    loginLockoutMinutes: 15,
    sessionTimeoutHours: 168,
    sessionIdleMinutes: 30,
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
  const [cleanupPreview, setCleanupPreview] = useState<any | null>(null);
  const [cleanupScanning, setCleanupScanning] = useState(false);
  const [cleanupRunning, setCleanupRunning] = useState(false);
  const [cleanupResult, setCleanupResult] = useState<any | null>(null);

  const configQuery = useQuery({
    queryKey: ['admin-config'],
    queryFn: async () => {
      const response = await configAPI.getAdminConfig();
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
      // logoText/announcement live in the branding payload — drop the
      // module cache + react-query cache so every layout picks them up now.
      invalidateBrandingCache();
      queryClient.invalidateQueries({ queryKey: ['branding-announcement'] });
      queryClient.invalidateQueries({ queryKey: ['branding-support'] });
      queryClient.invalidateQueries({ queryKey: ['branding-support-public'] });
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

  const handleCleanupPreview = async () => {
    setCleanupScanning(true);
    setCleanupResult(null);
    try {
      const res = await configAPI.cleanupPreview();
      setCleanupPreview(res.data);
    } catch {
      setAlertState({ isOpen: true, title: 'Scan Failed', message: 'Failed to scan storage. Please try again.', type: 'error' });
    } finally {
      setCleanupScanning(false);
    }
  };

  const handleCleanupRun = async () => {
    if (!cleanupPreview) return;
    const total = cleanupPreview.tempFiles + cleanupPreview.orphanFiles;
    if (total === 0) return;
    const mb = ((cleanupPreview.tempBytes + cleanupPreview.orphanBytes) / (1024 * 1024)).toFixed(1);
    if (!window.confirm(`Delete ${total} unnecessary file(s) (~${mb} MB)?\n\nOnly temp uploads and orphaned files older than 24 hours are removed. No user library files are touched.`)) return;
    setCleanupRunning(true);
    try {
      const res = await configAPI.runCleanup();
      setCleanupResult(res.data);
      setCleanupPreview(null);
      setAlertState({ isOpen: true, title: 'Cleanup Done', message: `Deleted ${res.data.deletedTemp + res.data.deletedOrphans} file(s).`, type: 'success' });
    } catch {
      setAlertState({ isOpen: true, title: 'Cleanup Failed', message: 'Failed to run storage cleanup. Please try again.', type: 'error' });
    } finally {
      setCleanupRunning(false);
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

              <div>
                <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                  Min Supported Version
                </label>
                <Input
                  value={config.apkMinVersion || ''}
                  onChange={(e) => setConfig({ ...config, apkMinVersion: e.target.value })}
                  placeholder="1.0.0 (blank = no minimum)"
                  className="text-xs sm:text-sm"
                />
                <p className="text-[10px] text-gray-400 mt-1">Devices below this version get a forced update prompt.</p>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                    Rollout %
                  </label>
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    value={config.apkRolloutPercent ?? 100}
                    onChange={(e) => setConfig({ ...config, apkRolloutPercent: Math.min(100, Math.max(0, parseInt(e.target.value) || 0)) })}
                    className="text-xs sm:text-sm"
                  />
                  <p className="text-[10px] text-gray-400 mt-1">Staged rollout — % of devices that see the update.</p>
                </div>
                <div className="flex items-end pb-1">
                  <label className="flex items-center gap-2 text-xs sm:text-sm text-gray-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!config.apkForceUpdate}
                      onChange={(e) => setConfig({ ...config, apkForceUpdate: e.target.checked })}
                      className="w-4 h-4"
                    />
                    Force update (non-dismissible)
                  </label>
                </div>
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
              <div>
                <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                  Logo Text
                </label>
                <Input
                  value={config.logoText || ''}
                  onChange={(e) => setConfig({ ...config, logoText: e.target.value })}
                  placeholder="e.g. NVA Player (blank = per-page text)"
                  maxLength={12}
                  className="text-xs sm:text-sm"
                />
                <p className="text-[10px] text-gray-400 mt-1">Animated text in the sidebar logo — max 12 characters. Overrides "Admin CMS"/"User CMS" everywhere.</p>
              </div>
              <p className="text-[10px] sm:text-xs text-gray-400">PNG, JPG, WEBP, GIF, SVG or ICO — max 2 MB.</p>
            </CardContent>
          </Card>

          {/* Support Contact */}
          <Card className="h-fit">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[10px] sm:text-xs md:text-sm">
                <LifeBuoy className="w-3 h-3 sm:w-4 sm:h-4 md:w-5 md:h-5" />
                Support Contact
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 sm:space-y-3">
              <div>
                <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                  Support Phone
                </label>
                <Input
                  value={config.supportPhone || ''}
                  onChange={(e) => setConfig({ ...config, supportPhone: e.target.value })}
                  placeholder="e.g. +91 98765 43210"
                  className="text-xs sm:text-sm"
                />
              </div>
              <div>
                <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                  Support Email
                </label>
                <Input
                  value={config.supportEmail || ''}
                  onChange={(e) => setConfig({ ...config, supportEmail: e.target.value })}
                  placeholder="e.g. support@example.com"
                  className="text-xs sm:text-sm"
                />
              </div>
              <p className="text-[10px] sm:text-xs text-gray-400">Shown in every CMS sidebar and on the login page as tap-to-call / tap-to-mail links. Leave both empty to hide.</p>
            </CardContent>
          </Card>

          {/* Device Timing & Grace */}
          <Card className="h-fit">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[10px] sm:text-xs md:text-sm">
                <Timer className="w-3 h-3 sm:w-4 sm:h-4 md:w-5 md:h-5" />
                Device Timing &amp; Grace
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 sm:space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                    Default Grace (days)
                  </label>
                  <Input
                    type="number"
                    min={0}
                    max={365}
                    value={config.defaultGraceDays ?? 3}
                    onChange={(e) => setConfig({ ...config, defaultGraceDays: Math.min(365, Math.max(0, parseInt(e.target.value) || 0)) })}
                    placeholder="e.g. 3"
                    className="text-xs sm:text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                    Max Grace (days)
                  </label>
                  <Input
                    type="number"
                    min={1}
                    max={365}
                    value={config.maxGraceDays ?? 30}
                    onChange={(e) => setConfig({ ...config, maxGraceDays: Math.min(365, Math.max(1, parseInt(e.target.value) || 1)) })}
                    placeholder="e.g. 30"
                    className="text-xs sm:text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                    Heartbeat (sec)
                  </label>
                  <Input
                    type="number"
                    min={60}
                    max={3600}
                    value={config.deviceHeartbeatSeconds ?? 900}
                    onChange={(e) => setConfig({ ...config, deviceHeartbeatSeconds: Math.min(3600, Math.max(60, parseInt(e.target.value) || 60)) })}
                    placeholder="e.g. 900"
                    className="text-xs sm:text-sm"
                  />
                </div>
              </div>
              <p className="text-[10px] sm:text-xs text-gray-400">
                Grace days = extra days a device keeps playing after expiry before auto-deactivation. Heartbeat = how often each TV checks in; the APK adopts this live and the offline threshold auto-adjusts (2 missed beats + 2 min).
              </p>
              <div>
                <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                  Auto-Expiry Days per Mode
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(['lan', 'cloud', 'usb', 'adminOnly'] as const).map((m) => (
                    <div key={m}>
                      <label className="block text-[10px] sm:text-xs text-gray-500 mb-1 capitalize">{m === 'adminOnly' ? 'Admin Only' : m}</label>
                      <Input
                        type="number"
                        min={0}
                        value={config.modeExpiryDays?.[m] ?? 0}
                        onChange={(e) => setConfig({
                          ...config,
                          modeExpiryDays: { ...(config.modeExpiryDays || { lan: 0, cloud: 0, usb: 0, adminOnly: 0 }), [m]: Math.max(0, parseInt(e.target.value) || 0) },
                        })}
                        placeholder="0 = never"
                        className="text-xs sm:text-sm"
                      />
                    </div>
                  ))}
                </div>
                <p className="text-[10px] text-gray-400 mt-1">Days until a device in that mode auto-expires when no manual expiry is set. 0 = never expires. Licensed devices use their product's validity days instead.</p>
              </div>
              <div>
                <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                  Heartbeat per Mode (seconds)
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(['usb', 'lan', 'cloud', 'adminOnly'] as const).map((m) => (
                    <div key={m}>
                      <label className="block text-[10px] sm:text-xs text-gray-500 mb-1 capitalize">{m === 'adminOnly' ? 'Admin Only' : m}</label>
                      <Input
                        type="number"
                        min={60}
                        max={259200}
                        value={config.modeHeartbeatSeconds?.[m] ?? (m === 'usb' ? 86400 : m === 'lan' ? 43200 : 900)}
                        onChange={(e) => setConfig({
                          ...config,
                          modeHeartbeatSeconds: {
                            usb: 86400, lan: 43200, cloud: 900, adminOnly: 900,
                            ...(config.modeHeartbeatSeconds || {}),
                            [m]: Math.min(259200, Math.max(60, parseInt(e.target.value) || 60)),
                          },
                        })}
                        placeholder={m === 'usb' ? '86400' : m === 'lan' ? '43200' : '900'}
                        className="text-xs sm:text-sm"
                      />
                    </div>
                  ))}
                </div>
                <p className="text-[10px] text-gray-400 mt-1">
                  How often each TV checks in, by mode. USB/LAN play offline so they check in rarely; Cloud stays frequent for real-time control. Offline status flips after 2 missed beats (+2 min). The APK adopts the new cadence on its next heartbeat — no app update needed.
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Payment Instructions */}
          <Card className="h-fit">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[10px] sm:text-xs md:text-sm">
                <Banknote className="w-3 h-3 sm:w-4 sm:h-4 md:w-5 md:h-5" />
                Payment Instructions
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 sm:space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">UPI ID</label>
                  <Input
                    value={config.paymentUpiId || ''}
                    onChange={(e) => setConfig({ ...config, paymentUpiId: e.target.value })}
                    placeholder="e.g. patel.madhabhai79@kotak"
                    className="text-xs sm:text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">Payee / Business Name</label>
                  <Input
                    value={config.paymentPayeeName || ''}
                    onChange={(e) => setConfig({ ...config, paymentPayeeName: e.target.value })}
                    placeholder="e.g. 3 VIEW TRADE LLP"
                    className="text-xs sm:text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">Bank Details</label>
                <textarea
                  value={config.paymentBankDetails || ''}
                  onChange={(e) => setConfig({ ...config, paymentBankDetails: e.target.value })}
                  placeholder={'Bank Name: ...\nA/c No: ...\nIFSC: ...\nGST No: ...'}
                  rows={4}
                  className="w-full px-3 py-2 rounded-lg border border-gray-300 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">Payment Instructions</label>
                <textarea
                  value={config.paymentInstructions || ''}
                  onChange={(e) => setConfig({ ...config, paymentInstructions: e.target.value })}
                  placeholder={'1. Scan QR / pay via UPI or net banking\n2. Copy the transaction ID\n3. Paste it in payment reference and submit'}
                  rows={5}
                  className="w-full px-3 py-2 rounded-lg border border-gray-300 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <p className="text-[10px] sm:text-xs text-gray-400">
                UPI ID + Payee name auto-generate the QR shown on the public activation page and dealer buy-licenses page. Bank details and instructions are free text. Leave UPI ID empty to hide the QR.
              </p>
            </CardContent>
          </Card>

          {/* Maintenance Mode */}
          <Card className="h-fit">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[10px] sm:text-xs md:text-sm">
                <Wrench className="w-3 h-3 sm:w-4 sm:h-4 md:w-5 md:h-5" />
                Maintenance Mode
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 sm:space-y-3">
              <label className="flex items-center gap-2 text-xs sm:text-sm text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={!!config.maintenanceMode}
                  onChange={(e) => setConfig({ ...config, maintenanceMode: e.target.checked })}
                  className="w-4 h-4"
                />
                Enable maintenance mode
              </label>
              <div>
                <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                  Maintenance Message
                </label>
                <Input
                  value={config.maintenanceMessage || ''}
                  onChange={(e) => setConfig({ ...config, maintenanceMessage: e.target.value })}
                  placeholder="System is under maintenance. Please try again later."
                  className="text-xs sm:text-sm"
                />
              </div>
              <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-2 sm:p-3">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-3 h-3 sm:w-4 sm:h-4 text-yellow-600 mt-0.5" />
                  <div className="text-xs sm:text-sm text-yellow-800">
                    <p className="font-medium">What happens when ON</p>
                    <p className="text-yellow-700">
                      Non-admin logins are rejected, all non-admin changes (uploads, assigns, config) return 503, and devices show a maintenance screen. Admins keep full access. GET requests and device traffic are unaffected.
                    </p>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Announcement Banner */}
          <Card className="h-fit">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[10px] sm:text-xs md:text-sm">
                <Megaphone className="w-3 h-3 sm:w-4 sm:h-4 md:w-5 md:h-5" />
                Announcement Banner
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 sm:space-y-3">
              <div>
                <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                  Message
                </label>
                <textarea
                  value={config.announcementText || ''}
                  onChange={(e) => setConfig({ ...config, announcementText: e.target.value })}
                  placeholder="e.g. Scheduled maintenance Sunday 2-4 AM IST"
                  rows={2}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <p className="text-[10px] text-gray-400 mt-1">Shown at the top of every CMS dashboard. Leave empty to hide.</p>
              </div>
              <div>
                <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                  Type
                </label>
                <select
                  value={config.announcementType || 'info'}
                  onChange={(e) => setConfig({ ...config, announcementType: e.target.value as any })}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                >
                  <option value="info">Info (blue)</option>
                  <option value="warning">Warning (amber)</option>
                  <option value="critical">Critical (red)</option>
                </select>
              </div>
            </CardContent>
          </Card>

          {/* Security & Session */}
          <Card className="h-fit">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[10px] sm:text-xs md:text-sm">
                <Shield className="w-3 h-3 sm:w-4 sm:h-4 md:w-5 md:h-5" />
                Security &amp; Session
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 sm:space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                    Max Login Attempts
                  </label>
                  <Input
                    type="number"
                    min={1}
                    max={20}
                    value={config.loginMaxAttempts ?? 5}
                    onChange={(e) => setConfig({ ...config, loginMaxAttempts: Math.min(20, Math.max(1, parseInt(e.target.value) || 1)) })}
                    className="text-xs sm:text-sm"
                  />
                  <p className="text-[10px] text-gray-400 mt-1">Failed logins before account lock (per account).</p>
                </div>
                <div>
                  <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                    Lockout (minutes)
                  </label>
                  <Input
                    type="number"
                    min={1}
                    max={1440}
                    value={config.loginLockoutMinutes ?? 15}
                    onChange={(e) => setConfig({ ...config, loginLockoutMinutes: Math.min(1440, Math.max(1, parseInt(e.target.value) || 1)) })}
                    className="text-xs sm:text-sm"
                  />
                  <p className="text-[10px] text-gray-400 mt-1">How long a locked account stays frozen.</p>
                </div>
                <div>
                  <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                    Session Timeout (hours)
                  </label>
                  <Input
                    type="number"
                    min={1}
                    max={8760}
                    value={config.sessionTimeoutHours ?? 168}
                    onChange={(e) => setConfig({ ...config, sessionTimeoutHours: Math.min(8760, Math.max(1, parseInt(e.target.value) || 1)) })}
                    className="text-xs sm:text-sm"
                  />
                  <p className="text-[10px] text-gray-400 mt-1">JWT lifetime — applies to new logins only.</p>
                </div>
                <div>
                  <label className="block text-xs sm:text-sm font-medium text-gray-700 mb-2">
                    Idle Logout (minutes)
                  </label>
                  <Input
                    type="number"
                    min={0}
                    max={1440}
                    value={config.sessionIdleMinutes ?? 30}
                    onChange={(e) => setConfig({ ...config, sessionIdleMinutes: Math.min(1440, Math.max(0, parseInt(e.target.value) || 0)) })}
                    className="text-xs sm:text-sm"
                  />
                  <p className="text-[10px] text-gray-400 mt-1">Auto-logout after inactivity. 0 = disabled.</p>
                </div>
              </div>
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-2 sm:p-3">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-3 h-3 sm:w-4 sm:h-4 text-blue-600 mt-0.5" />
                  <div className="text-xs sm:text-sm text-blue-800">
                    <p className="font-medium">Notes</p>
                    <p className="text-blue-700">
                      Password policy (6-15 chars, uppercase + number + symbol) applies to every account role. Admin/dealer password resets unlock locked accounts automatically.
                    </p>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Storage Cleanup */}
          <Card className="h-fit">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[10px] sm:text-xs md:text-sm">
                <Trash2 className="w-3 h-3 sm:w-4 sm:h-4 md:w-5 md:h-5" />
                Storage Cleanup
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 sm:space-y-3">
              <p className="text-xs sm:text-sm text-gray-600">
                Removes leftover temp uploads and orphaned files older than 24 hours. Files in any user's library are never touched.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" onClick={handleCleanupPreview} disabled={cleanupScanning || cleanupRunning}>
                  {cleanupScanning ? 'Scanning...' : 'Preview Cleanup'}
                </Button>
                {cleanupPreview && (cleanupPreview.tempFiles + cleanupPreview.orphanFiles) > 0 && (
                  <Button variant="danger" size="sm" onClick={handleCleanupRun} disabled={cleanupRunning}>
                    {cleanupRunning ? 'Deleting...' : 'Delete Now'}
                  </Button>
                )}
              </div>
              {cleanupPreview && (
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-2 sm:p-3 text-xs sm:text-sm">
                  <div className="flex justify-between py-0.5"><span className="text-gray-600">Temp upload files</span><span className="font-medium">{cleanupPreview.tempFiles} ({((cleanupPreview.tempBytes || 0) / 1048576).toFixed(1)} MB)</span></div>
                  <div className="flex justify-between py-0.5"><span className="text-gray-600">Orphaned media files</span><span className="font-medium">{cleanupPreview.orphanFiles} ({((cleanupPreview.orphanBytes || 0) / 1048576).toFixed(1)} MB)</span></div>
                  {cleanupPreview.tempFiles + cleanupPreview.orphanFiles === 0 && (
                    <p className="text-green-700 font-medium pt-1">Nothing to clean — storage is tidy.</p>
                  )}
                </div>
              )}
              {cleanupResult && (
                <div className="rounded-lg border border-green-200 bg-green-50 p-2 sm:p-3 text-xs sm:text-sm text-green-800">
                  Deleted {cleanupResult.deletedTemp + cleanupResult.deletedOrphans} file(s)
                  {cleanupResult.errors > 0 && <span className="text-amber-700"> ({cleanupResult.errors} error(s))</span>}
                </div>
              )}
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
