import crypto from 'crypto';

/**
 * Device fingerprint binding.
 *
 * The APK sends a raw fingerprint string (`<ANDROID_ID>|<Build.FINGERPRINT>`)
 * on token issuance and heartbeats. We store only its SHA-256 hash on the
 * Device doc. Once bound, a different fingerprint means the deviceId was
 * cloned onto different hardware — token issuance is denied and heartbeats
 * deactivate the device.
 *
 * Raw fingerprints are never persisted or logged.
 */

export const hashDeviceFingerprint = (raw: string): string =>
  crypto.createHash('sha256').update(String(raw || '').trim().toLowerCase()).digest('hex');

export const MAX_FINGERPRINT_LENGTH = 512;

/** Normalize + validate an incoming fingerprint param. Returns '' when absent/invalid. */
export const sanitizeFingerprint = (raw: unknown): string => {
  const s = String(raw || '').trim();
  if (!s || s.length > MAX_FINGERPRINT_LENGTH) return '';
  // Allow only printable chars — blocks header/log injection via the param.
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(s)) return '';
  return s;
};
