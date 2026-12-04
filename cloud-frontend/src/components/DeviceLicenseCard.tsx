import { useEffect, useState } from 'react';
import { deviceLicenseAPI } from '../services/api';
import { Card, CardContent, CardHeader, CardTitle } from './ui/Card';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { useToast } from './ui/Toast';
import { KeyRound, ShieldCheck, ShieldOff } from 'lucide-react';

/**
 * License claim card — bind a purchased license key (NV-XXXX-…) to this
 * device. Works for admin (on behalf), dealer (customer tree) and user
 * (own devices); the backend enforces owner scope + mode match.
 */
export const DeviceLicenseCard = ({ deviceId, device, onChanged }: {
  deviceId: string;
  device?: any;
  onChanged?: () => void;
}) => {
  const { success, error: toastError } = useToast();
  const [licenseKey, setLicenseKey] = useState('');
  const [renewKey, setRenewKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [renewBusy, setRenewBusy] = useState(false);
  const [licenseDetails, setLicenseDetails] = useState<any>(null);

  const hasLicense = !!device?.licenseId;

  // Fetch full license details (key, product, order, validity) when bound.
  useEffect(() => {
    if (!hasLicense) { setLicenseDetails(null); return; }
    let cancelled = false;
    deviceLicenseAPI.get(deviceId)
      .then((res) => { if (!cancelled) setLicenseDetails(res.data?.license || null); })
      .catch(() => { if (!cancelled) setLicenseDetails(null); });
    return () => { cancelled = true; };
  }, [deviceId, hasLicense, device?.licenseId]);
  const expiresAt = device?.expiresAt ? new Date(device.expiresAt) : null;
  const graceEndsAt = device?.graceEndsAt ? new Date(device.graceEndsAt) : null;

  const handleClaim = async () => {
    const key = String(licenseKey || '').trim().toUpperCase();
    if (!key) {
      toastError('Enter a license key first');
      return;
    }
    setBusy(true);
    try {
      const res = await deviceLicenseAPI.claim(deviceId, key);
      const lic = res.data?.license;
      success(`License claimed${lic?.expiresAt ? ` — valid until ${new Date(lic.expiresAt).toLocaleDateString()}` : ' (lifetime)'}`);
      setLicenseKey('');
      onChanged?.();
    } catch (e: any) {
      toastError(e?.response?.data?.error || 'Failed to claim license');
    } finally {
      setBusy(false);
    }
  };

  const handleRenew = async () => {
    const key = String(renewKey || '').trim().toUpperCase();
    if (!key) {
      toastError('Enter a license key first');
      return;
    }
    setRenewBusy(true);
    try {
      const res = await deviceLicenseAPI.renew(deviceId, key);
      const lic = res.data?.license;
      success(`License renewed${lic?.expiresAt ? ` — valid until ${new Date(lic.expiresAt).toLocaleDateString()}` : ' (lifetime)'}`);
      setRenewKey('');
      onChanged?.();
    } catch (e: any) {
      toastError(e?.response?.data?.error || 'Failed to renew license');
    } finally {
      setRenewBusy(false);
    }
  };

  return (
    <Card className="mb-2">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-[10px] sm:text-xs md:text-sm">
          {hasLicense ? <ShieldCheck className="w-4 h-4 text-green-600" /> : <ShieldOff className="w-4 h-4 text-gray-400" />}
          License
          <span className={`ml-2 text-[10px] font-normal ${hasLicense ? 'text-green-600' : 'text-gray-500'}`}>
            {hasLicense ? 'Active' : 'No license'}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {hasLicense ? (
          <>
            <div className="rounded border border-gray-200 bg-gray-50 p-2 text-[11px] text-gray-600 space-y-1">
              {licenseDetails?.licenseKey && (
                <div>Key: <b className="font-mono">{licenseDetails.licenseKey}</b></div>
              )}
              <div>Product: <b>{licenseDetails?.productSku || device?.licenseSource || '—'}</b></div>
              <div>Source: <b>{licenseDetails?.licenseSource || device?.licenseSource || 'purchased'}</b>{licenseDetails?.status ? ` · ${licenseDetails.status}` : ''}</div>
              {licenseDetails?.startsAt && <div>Started: <b>{new Date(licenseDetails.startsAt).toLocaleDateString()}</b></div>}
              {expiresAt && <div>Expires: <b>{expiresAt.toLocaleDateString()}</b>{graceEndsAt ? ` (grace till ${graceEndsAt.toLocaleDateString()})` : ''}</div>}
              {!expiresAt && <div>Validity: <b>Lifetime</b></div>}
              {licenseDetails?.orderId && <div>Order: <b className="font-mono">{String(licenseDetails.orderId).slice(-8)}</b></div>}
            </div>
            <p className="text-[11px] text-gray-500">
              To extend validity, enter a new unused license key — remaining time carries forward automatically.
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <Input
                value={renewKey}
                onChange={(e) => setRenewKey(e.target.value.toUpperCase())}
                placeholder="NV-XXXX-XXXX-XXXX-XXXX"
                className="flex-1 font-mono text-xs"
                maxLength={24}
              />
              <Button onClick={handleRenew} disabled={renewBusy} className="text-xs whitespace-nowrap">
                <KeyRound className="w-3 h-3 mr-1" />
                {renewBusy ? 'Renewing…' : 'Renew License'}
              </Button>
            </div>
          </>
        ) : (
          <p className="text-[11px] text-gray-500">
            Enter a purchased license key (NV-XXXX-XXXX-XXXX-XXXX) to activate this device.
            The key must match the device's playback mode and belong to your account tree.
          </p>
        )}
        {!hasLicense && (
          <div className="flex flex-col sm:flex-row gap-2">
            <Input
              value={licenseKey}
              onChange={(e) => setLicenseKey(e.target.value.toUpperCase())}
              placeholder="NV-XXXX-XXXX-XXXX-XXXX"
              className="flex-1 font-mono text-xs"
              maxLength={24}
            />
            <Button onClick={handleClaim} disabled={busy} className="text-xs whitespace-nowrap">
              <KeyRound className="w-3 h-3 mr-1" />
              {busy ? 'Claiming…' : 'Claim License'}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default DeviceLicenseCard;
