export type DeviceMode = 'lan' | 'cloud' | 'multi' | 'usb' | 'adminOnly';
export type DeviceCurrentMode = 'lan' | 'cloud';

export const DEVICE_MODES: DeviceMode[] = ['lan', 'cloud', 'multi', 'usb', 'adminOnly'];
export const DEVICE_CURRENT_MODES: DeviceCurrentMode[] = ['lan', 'cloud'];

export const isDeviceMode = (value: unknown): value is DeviceMode =>
  typeof value === 'string' && (DEVICE_MODES as string[]).includes(value);

export const isDeviceCurrentMode = (value: unknown): value is DeviceCurrentMode =>
  typeof value === 'string' && (DEVICE_CURRENT_MODES as string[]).includes(value);

/**
 * Capabilities derived from the assigned mode. Single source of truth —
 * never store these on the device document.
 *
 * - lan:      LAN player screen (embedded CMS). No cloud player.
 * - usb:      LAN player screen (USB/storage + embedded CMS). Default mode.
 * - cloud:    Cloud player screen only.
 * - multi:    Both screens; currentMode decides the default, user can switch.
 * - adminOnly: Admin-only CMS surface, no player screen.
 */
export const getDeviceCapabilities = (mode: DeviceMode) => ({
  lanPlayer: mode === 'lan' || mode === 'usb' || mode === 'multi',
  cloudPlayer: mode === 'cloud' || mode === 'multi',
  usbStorage: mode === 'lan' || mode === 'usb' || mode === 'multi',
  embeddedCms: mode === 'lan' || mode === 'usb' || mode === 'multi',
  adminOnly: mode === 'adminOnly',
  userCanSwitchMode: mode === 'multi',
});

/** Mode the APK should boot into. */
export const resolveEffectiveMode = (
  mode: DeviceMode | undefined,
  currentMode: DeviceCurrentMode | undefined
): DeviceCurrentMode => {
  const safeMode = isDeviceMode(mode) ? mode : 'usb';
  if (safeMode === 'multi') {
    return isDeviceCurrentMode(currentMode) ? currentMode : 'cloud';
  }
  // 'usb' and 'lan' both resolve to the LAN player screen; 'adminOnly' has no
  // player screen (the APK maps it from `mode`, effectiveMode is unused).
  return safeMode === 'cloud' ? 'cloud' : 'lan';
};
