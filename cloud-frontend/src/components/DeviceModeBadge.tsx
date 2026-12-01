export type DeviceMode = 'lan' | 'cloud' | 'multi' | 'usb' | 'adminOnly';
export type DeviceCurrentMode = 'lan' | 'cloud';

export const DEVICE_MODE_OPTIONS: { value: DeviceMode; label: string; hint: string }[] = [
  { value: 'usb', label: 'USB Mode', hint: 'USB / Storage playback only (default)' },
  { value: 'lan', label: 'LAN Mode', hint: 'Local hybrid — USB/Storage priority + LAN CMS' },
  { value: 'cloud', label: 'Cloud Mode', hint: 'Cloud CMS playback only' },
  { value: 'multi', label: 'Multi Mode', hint: 'LAN + Cloud screens — user can switch' },
  { value: 'adminOnly', label: 'Admin Only', hint: 'Admin CMS only — no player screen' },
];

export const DEVICE_MODE_FILTER_OPTIONS = [
  { value: 'all', label: 'All Modes' },
  ...DEVICE_MODE_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
];

export const MODE_LABELS: Record<DeviceMode, string> = {
  lan: 'LAN',
  cloud: 'Cloud',
  multi: 'Multi',
  usb: 'USB',
  adminOnly: 'Admin',
};

const MODE_STYLES: Record<DeviceMode, string> = {
  lan: 'bg-emerald-100 text-emerald-700',
  cloud: 'bg-sky-100 text-sky-700',
  multi: 'bg-violet-100 text-violet-700',
  usb: 'bg-amber-100 text-amber-700',
  adminOnly: 'bg-rose-100 text-rose-700',
};

export const DeviceModeBadge = ({ mode, currentMode }: { mode?: string; currentMode?: string }) => {
  const safeMode = (mode === 'lan' || mode === 'cloud' || mode === 'multi' || mode === 'usb' || mode === 'adminOnly' ? mode : 'usb') as DeviceMode;
  const label = safeMode === 'multi' && currentMode
    ? `Multi (${currentMode === 'lan' ? 'LAN' : 'Cloud'})`
    : MODE_LABELS[safeMode];
  return (
    <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium ${MODE_STYLES[safeMode]}`}>
      {label}
    </span>
  );
};
