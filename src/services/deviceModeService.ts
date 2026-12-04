import AsyncStorage from "@react-native-async-storage/async-storage";
import { NativeModules } from "react-native";
import { DEFAULT_TEST_CLOUD_API_URL } from "./cloudRuntimeConfig";

export type DeviceMode = "lan" | "cloud" | "cloudByos" | "usb" | "adminOnly";
export type DeviceCurrentMode = "lan" | "cloud";
export type AppModeTarget = "tvMode" | "cloudMode" | "adminOnlyMode";

export interface DeviceModeInfo {
  activated: boolean;
  exists: boolean;
  mode: DeviceMode;
  effectiveMode: DeviceCurrentMode;
  /** BYOS devices: customer's own server URL (null for managed cloud). */
  cloudServerUrl?: string | null;
  capabilities: {
    lanPlayer: boolean;
    cloudPlayer: boolean;
    usbStorage: boolean;
    embeddedCms: boolean;
    adminOnly: boolean;
    userCanSwitchMode: boolean;
  };
}

const MODE_KEY = "@device_mode_info_v1";
const MODE_UPDATED_AT_KEY = "@device_mode_updated_at";

const isDeviceMode = (v: unknown): v is DeviceMode =>
  v === "lan" || v === "cloud" || v === "cloudByos" || v === "usb" || v === "adminOnly";
const isCurrentMode = (v: unknown): v is DeviceCurrentMode => v === "lan" || v === "cloud";
const isCloudFamilyMode = (v: unknown): boolean => v === "cloud" || v === "cloudByos";

const normalize = (raw: any): DeviceModeInfo | null => {
  if (!raw || typeof raw !== "object") return null;
  const mode = isDeviceMode(raw.mode) ? raw.mode : "usb";
  const effectiveMode = isCurrentMode(raw.effectiveMode)
    ? raw.effectiveMode
    : isCloudFamilyMode(mode)
      ? "cloud"
      : "lan";
  const caps = raw.capabilities && typeof raw.capabilities === "object" ? raw.capabilities : {};
  return {
    activated: !!raw.activated,
    exists: raw.exists !== false,
    mode,
    effectiveMode,
    cloudServerUrl: typeof raw.cloudServerUrl === "string" && raw.cloudServerUrl ? raw.cloudServerUrl : null,
    capabilities: {
      lanPlayer: !!caps.lanPlayer,
      cloudPlayer: !!caps.cloudPlayer,
      usbStorage: !!caps.usbStorage,
      embeddedCms: !!caps.embeddedCms,
      adminOnly: !!caps.adminOnly,
      userCanSwitchMode: !!caps.userCanSwitchMode,
    },
  };
};

export async function getCachedDeviceModeInfo(): Promise<DeviceModeInfo | null> {
  try {
    const raw = await AsyncStorage.getItem(MODE_KEY);
    return raw ? normalize(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export async function saveDeviceModeInfo(info: DeviceModeInfo | null): Promise<void> {
  try {
    if (!info) {
      await AsyncStorage.multiRemove([MODE_KEY, MODE_UPDATED_AT_KEY]);
      return;
    }
    await AsyncStorage.multiSet([
      [MODE_KEY, JSON.stringify(info)],
      [MODE_UPDATED_AT_KEY, String(Date.now())],
    ]);
  } catch {
    // Mode cache is best-effort; the next heartbeat/activation refreshes it.
  }
}

async function getCloudApiUrl(): Promise<string> {
  try {
    // The compiled-in URL is the canonical server. Stored values are legacy
    // leftovers from older builds/networks — trusting them can silently point
    // the TV at a dead address and leave it stuck on the lock page forever.
    return DEFAULT_TEST_CLOUD_API_URL.replace(/\/+$/, "");
  } catch {
    return DEFAULT_TEST_CLOUD_API_URL;
  }
}

/**
 * Fetch the authoritative device mode record. Uses the public activation
 * endpoint (no device token required) so it works before cloud auth exists.
 */
export async function fetchDeviceModeInfo(timeoutMs = 8000): Promise<DeviceModeInfo | null> {
  try {
    const deviceId = String((NativeModules as any)?.DeviceIdModule?.getDeviceId?.() || "").trim();
    if (!deviceId) return null;
    const apiUrl = await getCloudApiUrl();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${apiUrl}/api/devices/${deviceId}/activation`, {
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const data = await res.json();
      const info = normalize({ ...data, activated: !!data.activated, exists: data.exists !== false });
      if (info) await saveDeviceModeInfo(info);
      return info;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

/** Apply a mode payload received via socket or heartbeat. */
export async function applyDeviceModePayload(payload: any): Promise<DeviceModeInfo | null> {
  if (!payload || typeof payload !== "object") return null;
  const mode = isDeviceMode(payload.mode) ? payload.mode : undefined;
  if (!mode) return null;
  const cached = await getCachedDeviceModeInfo();
  const next: DeviceModeInfo = {
    activated: cached?.activated ?? true,
    exists: cached?.exists ?? true,
    mode,
    effectiveMode: isCloudFamilyMode(mode) ? "cloud" : "lan",
    cloudServerUrl: typeof payload.cloudServerUrl === "string" && payload.cloudServerUrl
      ? payload.cloudServerUrl
      : cached?.cloudServerUrl ?? null,
    capabilities: {
      lanPlayer: mode === "lan" || mode === "usb",
      cloudPlayer: isCloudFamilyMode(mode),
      // nvsign playback: usb always; lan as local-hybrid priority.
      // The embedded LAN CMS is served by lan devices only.
      usbStorage: mode === "usb" || mode === "lan",
      embeddedCms: mode === "lan",
      adminOnly: mode === "adminOnly",
      userCanSwitchMode: false,
    },
  };
  // Heartbeats carry the mode fields every minute — skip the state update
  // (and the AsyncStorage write) when nothing actually changed, otherwise
  // every heartbeat re-renders mode-dependent effects for no reason.
  if (
    cached &&
    cached.mode === next.mode &&
    cached.effectiveMode === next.effectiveMode &&
    cached.cloudServerUrl === next.cloudServerUrl &&
    cached.activated === next.activated &&
    cached.exists === next.exists
  ) {
    return null;
  }
  await saveDeviceModeInfo(next);
  return next;
}

/**
 * True only for admin-assigned USB-mode devices. Legacy devices normalize
 * to mode 'usb' too, so `exists === false` must be excluded explicitly.
 */
export function isUsbModeDevice(info: DeviceModeInfo | null | undefined): boolean {
  return !!info && info.exists !== false && info.mode === "usb";
}

/**
 * Whether USB/storage playback (nvsign sections, Ads, legacy folders) is
 * allowed for this device. Single source of truth — keep in sync with the
 * backend capabilities and the App.tsx USB gate.
 *
 * - usb:      USB only — always allowed.
 * - lan:      local hybrid — USB/storage plays with priority, LAN CMS is the
 *             fallback (and the cmsOnly toggle can force CMS-only).
 * - cloud / cloudByos / adminOnly: never.
 * - legacy (null info or exists === false): unmanaged device — keep the
 *   historical combined USB+CMS behaviour.
 */
export function isUsbPlaybackAllowed(info: DeviceModeInfo | null | undefined): boolean {
  if (!info || info.exists === false) return true;
  if (info.mode === "usb" || info.mode === "lan") return true;
  return false;
}

/**
 * Whether the device may serve the embedded LAN CMS. Only lan-mode devices
 * expose it; usb/cloud/cloudByos/adminOnly keep it locked. Legacy devices
 * (no CMS record) are unmanaged and keep CMS access.
 */
export function isEmbeddedCmsAllowed(info: DeviceModeInfo | null | undefined): boolean {
  if (!info || info.exists === false) return true;
  return info.mode === "lan";
}

/** Map the cloud effective mode onto the APK's local AppMode. */
export function effectiveModeToAppMode(effective: DeviceCurrentMode | undefined): "tvMode" | "cloudMode" {
  return effective === "lan" ? "tvMode" : "cloudMode";
}

/**
 * Full mapping from the device mode record to the APK screen. 'adminOnly'
 * devices open the admin CMS surface; 'usb'/'lan' open the LAN player;
 * 'cloud'/'cloudByos' open the cloud player.
 */
export function deviceModeInfoToAppMode(info: DeviceModeInfo): AppModeTarget {
  if (info.mode === "adminOnly") return "adminOnlyMode";
  return effectiveModeToAppMode(info.effectiveMode);
}

