import AuditLog from '../models/AuditLog';
import User from '../models/User';
import { cacheGet, cacheSet, cacheIncr } from '../config/redis';
import { getSocketInstance } from '../socket/socket';

/**
 * Suspicious-activity detection for dealer accounts.
 *
 * Tracks device create/delete bursts per dealer in a sliding Redis window.
 * Crossing the threshold emits a real-time `admin:alert` socket event to all
 * connected admins AND writes an AuditLog entry (90-day retention) so the
 * activity is reviewable later. One alert per dealer per cooldown window —
 * a dealer churning devices does not spam admins.
 */

const WINDOW_SECONDS = 10 * 60; // 10 minutes
const CREATE_THRESHOLD = 10;
const DELETE_THRESHOLD = 10;
const ALERT_COOLDOWN_SECONDS = 30 * 60; // at most one alert per 30 min per dealer

export type SuspiciousKind = 'create' | 'delete';

const kindLabel = (kind: SuspiciousKind): string => (kind === 'create' ? 'created' : 'deleted');

export const trackDealerDeviceActivity = async (
  dealerId: string,
  kind: SuspiciousKind,
  detail?: { deviceId?: string; deviceName?: string },
): Promise<void> => {
  try {
    const counterKey = `susp:${dealerId}:${kind}`;
    const count = await cacheIncr(counterKey, WINDOW_SECONDS);
    const threshold = kind === 'create' ? CREATE_THRESHOLD : DELETE_THRESHOLD;
    if (count < threshold) return;

    // Cooldown — only alert once per window per dealer.
    const cooldownKey = `susp:${dealerId}:alerted`;
    if (await cacheGet(cooldownKey)) return;
    await cacheSet(cooldownKey, '1', ALERT_COOLDOWN_SECONDS);

    const dealer = await User.findById(dealerId).select('email businessName').lean();
    const dealerLabel = (dealer as any)?.businessName || (dealer as any)?.email || dealerId;

    const payload = {
      type: 'suspicious_activity',
      severity: 'warning',
      title: 'Suspicious dealer activity',
      message: `Dealer "${dealerLabel}" ${kindLabel(kind)} ${count} devices within ${WINDOW_SECONDS / 60} minutes.`,
      dealerId,
      dealerLabel,
      kind,
      count,
      windowMinutes: WINDOW_SECONDS / 60,
      deviceId: detail?.deviceId,
      deviceName: detail?.deviceName,
      at: new Date().toISOString(),
    };

    try {
      getSocketInstance().to('admin').emit('admin:alert', payload);
    } catch {
      // Socket not initialized (tests/scripts) — AuditLog still records it.
    }

    // AuditLog requires a userId — attribute the alert to the dealer whose
    // activity triggered it; targetId is the dealer account.
    await AuditLog.create({
      userId: dealerId,
      action: 'suspicious_activity',
      targetType: 'user',
      targetId: dealerId,
      details: {
        kind,
        count,
        windowSeconds: WINDOW_SECONDS,
        threshold,
        deviceId: detail?.deviceId,
        deviceName: detail?.deviceName,
      },
    });
  } catch (error) {
    // Never let fraud detection break the actual operation.
    console.error('Suspicious activity tracking error:', error);
  }
};
