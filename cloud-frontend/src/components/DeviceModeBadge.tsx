export type DeviceMode = 'lan' | 'cloud' | 'cloudByos' | 'usb' | 'adminOnly';

export const DEVICE_MODE_OPTIONS: { value: DeviceMode; label: string; hint: string }[] = [
  { value: 'usb', label: 'USB Mode', hint: 'USB / Storage playback only (default)' },
  { value: 'lan', label: 'LAN Mode', hint: 'Local hybrid — USB/Storage priority + LAN CMS' },
  { value: 'cloud', label: 'Cloud Mode', hint: 'Managed cloud CMS playback only' },
  { value: 'cloudByos', label: 'Cloud BYOS', hint: "Cloud playback via customer's own server" },
  { value: 'adminOnly', label: 'Admin Only', hint: 'Admin CMS only — no player screen' },
];

export const DEVICE_MODE_FILTER_OPTIONS = [
  { value: 'all', label: 'All Modes' },
  ...DEVICE_MODE_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
];

export const MODE_LABELS: Record<DeviceMode, string> = {
  lan: 'LAN',
  cloud: 'Cloud',
  cloudByos: 'BYOS',
  usb: 'USB',
  adminOnly: 'Admin',
};

const MODE_STYLES: Record<DeviceMode, string> = {
  lan: 'bg-emerald-100 text-emerald-700',
  cloud: 'bg-sky-100 text-sky-700',
  cloudByos: 'bg-cyan-100 text-cyan-700',
  usb: 'bg-amber-100 text-amber-700',
  adminOnly: 'bg-rose-100 text-rose-700',
};

export const DeviceModeBadge = ({ mode }: { mode?: string }) => {
  const safeMode = (mode === 'lan' || mode === 'cloud' || mode === 'cloudByos' || mode === 'usb' || mode === 'adminOnly' ? mode : 'usb') as DeviceMode;
  return (
    <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium ${MODE_STYLES[safeMode]}`}>
      {MODE_LABELS[safeMode]}
    </span>
  );
};
