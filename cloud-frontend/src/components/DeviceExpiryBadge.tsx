import { CalendarClock } from 'lucide-react';

export const EXPIRY_PLAN_OPTIONS = [
  { value: 'never', label: 'Never expires' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: '3m', label: '3 months' },
  { value: '6m', label: '6 months' },
  { value: '1y', label: '1 year' },
];

export const EXPIRY_PLAN_LABELS: Record<string, string> = Object.fromEntries(
  EXPIRY_PLAN_OPTIONS.map((o) => [o.value, o.label])
);

type ExpiryState = 'ok' | 'warning' | 'grace' | 'expired' | 'never' | string;

const STATE_STYLES: Record<string, string> = {
  ok: 'bg-gray-100 text-gray-700',
  warning: 'bg-amber-100 text-amber-800',
  grace: 'bg-red-100 text-red-800',
  expired: 'bg-red-200 text-red-900',
  never: 'bg-gray-50 text-gray-400',
};

const STATE_LABELS: Record<string, string> = {
  ok: 'Active',
  warning: 'Expiring soon',
  grace: 'Expired (grace)',
  expired: 'Expired',
  never: 'Never',
};

function daysUntil(dateStr?: string | null): number | null {
  if (!dateStr) return null;
  return Math.ceil((new Date(dateStr).getTime() - Date.now()) / 86400000);
}

/**
 * Compact expiry cell for device tables. Shows the expiry date plus a colored
 * state chip. `device` needs expiresAt, graceEndsAt, activated,
 * deactivatedReason (expiryState virtual is computed server-side but we
 * derive it here so it also works on stale cached payloads).
 */
export function DeviceExpiryBadge({ device, showDate = true }: { device: any; showDate?: boolean }) {
  const expiresAt = device?.expiresAt;
  if (!expiresAt) {
    return (
      <span className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-medium ${STATE_STYLES.never}`}>
        Never
      </span>
    );
  }

  const now = Date.now();
  const expires = new Date(expiresAt).getTime();
  const graceEnd = device?.graceEndsAt ? new Date(device.graceEndsAt).getTime() : expires;
  const deactivated = device?.activated === false && device?.deactivatedReason === 'expired';

  let state: ExpiryState = 'ok';
  if (deactivated) state = 'expired';
  else if (now > expires) state = 'grace';
  else if ((expires - now) / 86400000 <= 7) state = 'warning';

  const days = daysUntil(expiresAt);
  const dateText = new Date(expiresAt).toLocaleDateString();

  return (
    <div className="flex flex-col gap-0.5">
      {showDate && <span className="text-[10px] text-gray-600 whitespace-nowrap">{dateText}</span>}
      <span
        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-medium whitespace-nowrap ${STATE_STYLES[state] || STATE_STYLES.ok}`}
        title={state === 'grace' ? `Expired — deactivates ${graceEnd ? new Date(graceEnd).toLocaleDateString() : ''}` : undefined}
      >
        <CalendarClock className="w-2.5 h-2.5" />
        {state === 'warning' && days !== null ? `Expires in ${Math.max(0, days)}d` : STATE_LABELS[state] || 'Active'}
      </span>
    </div>
  );
}
