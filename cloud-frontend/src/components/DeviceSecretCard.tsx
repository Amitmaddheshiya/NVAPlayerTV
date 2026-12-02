import { useState } from 'react';
import { deviceAPI } from '../services/api';
import { Card, CardContent, CardHeader, CardTitle } from './ui/Card';
import { Button } from './ui/Button';
import { useToast } from './ui/Toast';
import { KeyRound, Copy, ShieldCheck, ShieldOff, Fingerprint } from 'lucide-react';

/**
 * Device secret management — shown once on the edit pages.
 * While a secret is set, the public activation endpoint only issues device
 * tokens to callers that also present the secret (entered on the TV in
 * Cloud Mode Settings). Devices without a secret keep legacy deviceId-only
 * issuance, so nothing breaks until an admin opts in per device.
 */
export const DeviceSecretCard = ({ deviceId, secretSet, fingerprintBound, onChanged }: {
  deviceId: string;
  secretSet: boolean;
  fingerprintBound?: boolean;
  onChanged?: () => void;
}) => {
  const { success, error: toastError } = useToast();
  const [busy, setBusy] = useState(false);
  const [generatedSecret, setGeneratedSecret] = useState('');
  const [copied, setCopied] = useState(false);

  const handleGenerate = async () => {
    setBusy(true);
    try {
      const res = await deviceAPI.generateDeviceSecret(deviceId);
      const secret = res.data?.secret || '';
      setGeneratedSecret(secret);
      setCopied(false);
      success('Device secret generated — copy it now, it will not be shown again');
      onChanged?.();
    } catch (e: any) {
      toastError(e?.response?.data?.error || 'Failed to generate device secret');
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async () => {
    const confirmed = typeof window !== 'undefined' ? window.confirm('Revoke this device secret? The TV will go back to deviceId-only token issuance.') : true;
    if (!confirmed) return;
    setBusy(true);
    try {
      await deviceAPI.revokeDeviceSecret(deviceId);
      setGeneratedSecret('');
      success('Device secret revoked');
      onChanged?.();
    } catch (e: any) {
      toastError(e?.response?.data?.error || 'Failed to revoke device secret');
    } finally {
      setBusy(false);
    }
  };

  const handleResetFingerprint = async () => {
    const confirmed = typeof window !== 'undefined' ? window.confirm('Reset the hardware fingerprint binding? The next activation/heartbeat from the TV will re-bind it. Use this only when the TV hardware was legitimately replaced.') : true;
    if (!confirmed) return;
    setBusy(true);
    try {
      await deviceAPI.resetFingerprint(deviceId);
      success('Fingerprint binding reset — the TV will re-bind on next contact');
      onChanged?.();
    } catch (e: any) {
      toastError(e?.response?.data?.error || 'Failed to reset fingerprint');
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    try {
      const clipboard = (navigator as any)?.clipboard;
      if (clipboard?.writeText) {
        await clipboard.writeText(generatedSecret);
      } else {
        // Fallback for non-secure contexts
        const ta = document.createElement('textarea');
        ta.value = generatedSecret;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toastError('Copy failed — select the text manually');
    }
  };

  return (
    <Card className="mb-2">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-[10px] sm:text-xs md:text-sm">
          {secretSet ? <ShieldCheck className="w-4 h-4 text-green-600" /> : <ShieldOff className="w-4 h-4 text-gray-400" />}
          Device Security
          <span className={`ml-2 text-[10px] font-normal ${secretSet ? 'text-green-600' : 'text-gray-500'}`}>
            {secretSet ? 'Secret active' : 'No secret — deviceId only'}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-[11px] text-gray-500">
          A device secret stops anyone who only knows the Device ID (visible on the TV) from
          impersonating this device. Enter the secret on the TV under <b>Cloud Mode Settings → Device Secret</b>.
          Devices without a secret keep working as before.
        </p>
        <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1.5">
          ⚠️ The secret must be typed on the TV itself — for remote fleets where nobody can
          visit the device, leave the secret unset (deviceId-only issuance) unless you have
          on-site staff.
        </p>

        {generatedSecret && (
          <div className="rounded border border-amber-300 bg-amber-50 p-2">
            <div className="text-[11px] font-medium text-amber-800 mb-1">
              New secret — shown once. Save it on the TV now:
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 break-all rounded bg-white px-2 py-1 text-xs font-mono">{generatedSecret}</code>
              <Button variant="secondary" onClick={handleCopy} className="text-xs whitespace-nowrap">
                <Copy className="w-3 h-3 mr-1" />{copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
          </div>
        )}

        <div className="rounded border border-gray-200 bg-gray-50 p-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[11px] text-gray-600">
            <Fingerprint className={`w-3.5 h-3.5 ${fingerprintBound ? 'text-green-600' : 'text-gray-400'}`} />
            <span>
              Hardware fingerprint: <b>{fingerprintBound ? 'Bound' : 'Not bound'}</b>
              <span className="text-gray-400"> — binds this device record to the TV's hardware; a cloned Device ID on different hardware is rejected.</span>
            </span>
          </div>
          {fingerprintBound && (
            <Button variant="secondary" onClick={handleResetFingerprint} disabled={busy} className="text-xs whitespace-nowrap">
              Reset Binding
            </Button>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button onClick={handleGenerate} disabled={busy} className="text-xs">
            <KeyRound className="w-3 h-3 mr-1" />
            {busy ? 'Working…' : secretSet ? 'Regenerate Secret' : 'Generate Secret'}
          </Button>
          {secretSet && (
            <Button variant="secondary" onClick={handleRevoke} disabled={busy} className="text-xs">
              Revoke Secret
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
};
