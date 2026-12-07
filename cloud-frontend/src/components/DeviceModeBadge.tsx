export type DeviceMode = 'lan' | 'cloud' | 'usb' | 'adminOnly';

export const DEVICE_MODE_OPTIONS: { value: DeviceMode; label: string; hint: string }[] = [
  { value: 'usb', label: 'USB Mode', hint: 'USB / Storage playback only (default)' },
  { value: 'lan', label: 'LAN Mode', hint: 'Local hybrid — USB/Storage priority + LAN CMS' },
  { value: 'cloud', label: 'Cloud Mode', hint: 'Managed cloud CMS playback only' },
  { value: 'adminOnly', label: 'Admin Only', hint: 'Admin CMS only — no player screen' },
];

export const DEVICE_MODE_FILTER_OPTIONS = [
  { value: 'all', label: 'All Modes' },
  ...DEVICE_MODE_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
];

export const MODE_LABELS: Record<DeviceMode, string> = {
  lan: 'LAN',
  cloud: 'Cloud',
  usb: 'USB',
  adminOnly: 'Admin',
};

const MODE_STYLES: Record<DeviceMode, string> = {
  lan: 'bg-emerald-100 text-emerald-700',
  cloud: 'bg-sky-100 text-sky-700',
  usb: 'bg-amber-100 text-amber-700',
  adminOnly: 'bg-rose-100 text-rose-700',
};

// Lifetime-plan devices share the 'lan' mode — the bound license's product
// sku is what distinguishes them, so the badge shows "LAN Lifetime".
const LIFETIME_SKU_BADGES: Record<string, { label: string; style: string }> = {
  'LAN-LIFETIME': { label: 'LAN Lifetime', style: 'bg-teal-100 text-teal-700' },
};

export const DeviceModeBadge = ({ mode, licenseSku }: { mode?: string; licenseSku?: string | null }) => {
  const safeMode = (mode === 'lan' || mode === 'cloud' || mode === 'usb' || mode === 'adminOnly' ? mode : 'usb') as DeviceMode;
  const lifetimeBadge = safeMode === 'lan' && licenseSku ? LIFETIME_SKU_BADGES[licenseSku] : undefined;
  if (lifetimeBadge) {
    return (
      <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium ${lifetimeBadge.style}`}>
        {lifetimeBadge.label}
      </span>
    );
  }
  return (
    <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium ${MODE_STYLES[safeMode]}`}>
      {MODE_LABELS[safeMode]}
    </span>
  );
};
