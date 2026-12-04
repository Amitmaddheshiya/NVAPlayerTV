export type DeviceMode = 'lan' | 'cloud' | 'cloudByos' | 'usb' | 'adminOnly';
export type DeviceCurrentMode = 'lan' | 'cloud';

export const DEVICE_MODES: DeviceMode[] = ['lan', 'cloud', 'cloudByos', 'usb', 'adminOnly'];
export const DEVICE_CURRENT_MODES: DeviceCurrentMode[] = ['lan', 'cloud'];

export const isDeviceMode = (value: unknown): value is DeviceMode =>
  typeof value === 'string' && (DEVICE_MODES as string[]).includes(value);

export const isDeviceCurrentMode = (value: unknown): value is DeviceCurrentMode =>
  typeof value === 'string' && (DEVICE_CURRENT_MODES as string[]).includes(value);

/** Modes that play through the cloud player screen (managed or BYOS). */
export const isCloudFamilyMode = (mode: DeviceMode | string | undefined): boolean =>
  mode === 'cloud' || mode === 'cloudByos';

/**
 * Capabilities derived from the assigned mode. Single source of truth —
 * never store these on the device document.
 *
 * - lan:       LAN player screen (embedded CMS) + USB/storage playback with
 *              priority (local hybrid). No cloud player.
 * - usb:       LAN player screen (USB/storage only). Default mode.
 * - cloud:     Cloud player screen only (managed cloud).
 * - cloudByos: Cloud player screen only — routes to the customer's own
 *              server via device.cloudServerUrl.
 * - adminOnly: Admin-only CMS surface, no player screen.
 */
export const getDeviceCapabilities = (mode: DeviceMode) => ({
  lanPlayer: mode === 'lan' || mode === 'usb',
  cloudPlayer: isCloudFamilyMode(mode),
  // nvsign/section1-3 playback: usb always; lan as local-hybrid priority.
  // The APK enforces the same rule via isUsbPlaybackAllowed — keep in sync.
  usbStorage: mode === 'usb' || mode === 'lan',
  // The embedded LAN CMS is served only by lan devices; usb-mode devices
  // are storage-only and must not expose it to the network.
  embeddedCms: mode === 'lan',
  adminOnly: mode === 'adminOnly',
  userCanSwitchMode: false,
});

/** Mode the APK should boot into. */
export const resolveEffectiveMode = (
  mode: DeviceMode | undefined,
  _currentMode?: DeviceCurrentMode | undefined
): DeviceCurrentMode => {
  const safeMode = isDeviceMode(mode) ? mode : 'usb';
  // 'usb' and 'lan' both resolve to the LAN player screen; cloud family
  // resolves to the cloud player; 'adminOnly' has no player screen (the APK
  // maps it from `mode`, effectiveMode is unused).
  return isCloudFamilyMode(safeMode) ? 'cloud' : 'lan';
};
