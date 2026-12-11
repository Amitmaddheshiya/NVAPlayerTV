import React, { useCallback, useEffect, useState, useRef } from 'react';
import {
  AppState,
  BackHandler,
  Dimensions,
  NativeEventEmitter,
  NativeModules,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  Alert,
} from "react-native";
import Immersive from "react-native-immersive";
import AsyncStorage from "@react-native-async-storage/async-storage";
import RNFS from "react-native-fs";
import { io, Socket } from "socket.io-client";
import AdminButton from "../admin/AdminButton";
import AdminOnlyScreen from "../admin/AdminOnlyScreen";
import AdminCmsPanel from "../admin/AdminCmsPanel";
import UsbSettingsPanel from "../admin/UsbSettingsPanel";
import PlayerScreen from "../player/PlayerScreen";
import CloudPlayerScreen from "../player/CloudPlayerScreen";
import ModeSelectionScreen from "../setup/ModeSelectionScreen";
import DeviceActivationScreen, { isDeviceActivated, setDeviceActivated } from "../setup/DeviceActivationScreen";
import { UpdatePopup } from "../components/UpdatePopup";
import ExpiryBadge from "../components/ExpiryBadge";
import OfflineGuard from "../components/OfflineGuard";
import SplashScreen from "../components/SplashScreen";
import { loadConfig, reportCloudConfigSync } from "../services/configService";
import { addCloudDeviceAccess } from "../services/cloudMediaUrl";
import { writeConfig } from "../utils/fileSystem";
import { resolveScheduledConfig } from "../services/scheduleService";
import {
  clearEmbeddedCmsState,
  mergeEmbeddedRuntimeInfo,
  setLicenseActivated,
  setEmbeddedRuntimeInfo,
  startEmbeddedCmsServer,
} from "../services/embeddedCmsService";
// [DEPRECATED] Legacy Vercel license flow — retired; activation is owned by
// the cloud CMS device record. Kept for reference, not used.
// import {
//   activateDeviceWithKey,
//   hasLocalActivationForDevice,
//   readStoredLicense,
// } from "../services/licenseService";
import {
  getCacheSummary,
  clearPlaybackOverride,
  setPlaybackOverride,
  hasCachedMedia,
  pruneCacheIfLow,
  resetMediaRuntimeState,
  setDownloadConcurrencyOverride,
  setNonPriorityThrottleMs,
  setPrioritySection,
  setMediaCacheMode,
  setCloudCacheGeneration,
  pruneCloudCacheGenerations,
  CLOUD_ACTIVE_CACHE_GENERATION_KEY,
  getActiveMediaCachePaths,
  prefetchMediaItems,
  verifyCachedMediaItems,
  setCloudConfigMediaUrls,
  syncMedia,
} from "../services/mediaService";
import { DEFAULT_TEST_CLOUD_API_URL } from "../services/cloudRuntimeConfig";
import { PlaybackController } from "../services/playbackController";
import { findCMS, getServer, restoreServerFromStorage } from "../services/serverService";
import { SourceManager, type SourceSnapshot } from "../services/sourceManager";
import {
  clearUsbPlaybackCache,
  getUsbStateForPlayback,
  warmUsbPlaybackCache,
} from "../services/usbPlaybackCacheService";
import {
  isUsbModuleAvailable,
  refreshUsbState,
  subscribeDocumentConversionProgress,
  subscribeUsbState,
} from "../services/usbManagerModule";
import {
  getSpecialAppPermissionStatus,
  ensureUsbMediaReadPermissions,
  openOverlayPermissionSettings,
  openNextMissingSpecialPermission,
} from "../services/storagePermissionService";
import { getAppMode, resetAppMode, saveAppMode, type AppMode } from "../services/setupService";
import {
  applyDeviceModePayload,
  deviceModeInfoToAppMode,
  fetchDeviceModeInfo,
  getCachedDeviceModeInfo,
  isEmbeddedCmsAllowed,
  isUsbModeDevice,
  isUsbPlaybackAllowed,
  type DeviceModeInfo,
} from "../services/deviceModeService";
import cloudService from "../services/cloudService";
import socketService from "../services/socketService";
import offlineService from "../services/offlineService";
import mediaCacheService from "../services/mediaCacheService";
import eventEmitter from "../utils/EventEmitter";

let socket: Socket | null = null;
const USE_EMBEDDED_CMS = true;
const WATCHDOG_INTERVAL_MS = 5000;
const WATCHDOG_STALL_MS = 180000;
const NETWORK_RECOVERY_INTERVAL_MS = 10000;
const NETWORK_QUALITY_CHECK_INTERVAL_MS = 15000;
const NETWORK_QUALITY_SLOW_MS = 1800;
const NETWORK_QUALITY_VERY_SLOW_MS = 3500;
const SELF_HEAL_SYNC_INTERVAL_MS = 120000;
const RECONNECT_RETRY_INTERVAL_MS = 10000;
const ENABLE_AUTO_WIFI_RECOVERY = false;
const ENABLE_NETWORK_RECOVERY_LOOP = false;
const OFFLINE_NOTICE_POLL_MS = 3000;
const AUTO_CLEAR_BOOT_MARKER_KEY = "auto_clear_boot_marker_v1";
const AUTO_CLEAR_BOOT_LOOP_GUARD_MS = 20000;
const ENABLE_AUTO_CLEAR_ON_BOOT = false;
const INIT_RETRY_DELAY_MS = 5000;
const MEDIA_UPDATE_DEBOUNCE_MS = 120;
const LICENSE_INIT_RETRY_COUNT = 5;
const LICENSE_INIT_RETRY_DELAY_MS = 1200;
const APK_UPDATE_PENDING_KEY = "apk_update_pending_v1";
const APK_UPDATE_PENDING_MAX_AGE_MS = 1000 * 60 * 60;
const SPECIAL_PERMISSION_FLOW_KEY = "special_permission_flow_handled_v1";
const CMS_ONLY_PLAYBACK_KEY = "cms_only_playback_v1";
const CMS_ONLY_MANUAL_KEY = "cms_only_manual_v1";
// Remote DOWN-key screen rotation — persisted OUTSIDE config.json because the
// embedded CMS server config is re-fetched on every boot and would overwrite
// a locally saved orientation. tvMode (USB/LAN) devices only.
const SCREEN_ORIENTATION_KEY = "screen_orientation_override_v1";
const SCREEN_ORIENTATIONS = ["horizontal", "vertical", "reverse-horizontal", "reverse-vertical"] as const;
type ScreenOrientation = (typeof SCREEN_ORIENTATIONS)[number];
const isScreenOrientation = (value: any): value is ScreenOrientation =>
  typeof value === "string" && (SCREEN_ORIENTATIONS as readonly string[]).includes(value);
const CACHE_GUARD_INTERVAL_MS = 120000;
const CACHE_MIN_FREE_BYTES = 1024 * 1024 * 1024;
const SMALL_CACHE_BLOCK_BYTES = 30 * 1024 * 1024;
const STARTUP_DEFER_MS = 2500;
const MAX_DIAGNOSTIC_EVENTS = 24;
// Directory-size scans can be expensive on entry-level TV storage. Health data
// does not need byte-perfect values every few seconds, so reuse it briefly.
const DEVICE_META_CACHE_MS = 120000;
const PATH_SIZE_SCAN_CONCURRENCY = 4;
const TV_BACK_DOUBLE_PRESS_MS = 1300;
const QR_BACK_AUTO_CLOSE_MS = 15000;
const INITIAL_SOURCE_SNAPSHOT: SourceSnapshot = {
  activeSource: "CMS_OFFLINE",
  usbMounted: false,
  usbHasPlayableMedia: false,
  usbPlaylist: [],
  usbMountPath: "",
  usbSuppressed: false,
  usbSourceType: "usb",
  cmsOnlyMode: true,
};

type RuntimeErrorInfo = {
  message: string;
  detail?: string;
  source?: string;
  time: string;
  silent?: boolean;
};

class PlayerErrorBoundary extends React.Component<
  { onError?: (error: Error) => void; children: React.ReactNode },
  { hasError: boolean; errorMessage: string }
> {
  constructor(props: any) {
    super(props);
    this.state = { hasError: false, errorMessage: "" };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, errorMessage: String(error?.message || error) };
  }

  componentDidCatch(error: Error) {
    if (this.props.onError) {
      this.props.onError(error);
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <View style={styles.errorBoundaryWrap}>
          <Text style={styles.errorBoundaryTitle}>Playback Error</Text>
          <Text style={styles.errorBoundaryText}>
            {this.state.errorMessage || "Unexpected error. Please check logs."}
          </Text>
        </View>
      );
    }
    return this.props.children as any;
  }
}

function wait(ms: number) {
  return new Promise<void>((resolve) => setTimeout(() => resolve(), ms));
}

async function getPathSizeSafe(targetPath: string): Promise<number> {
  try {
    const exists = await RNFS.exists(targetPath);
    if (!exists) return 0;
    // Do not create one Promise per file/folder. A large media cache previously
    // made all recursive reads run together, which can stall lower-memory TVs.
    const pending = [targetPath];
    let total = 0;
    const worker = async () => {
      while (pending.length) {
        const currentPath = pending.pop();
        if (!currentPath) continue;
        try {
          const stat = await RNFS.stat(currentPath);
          if (!stat.isDirectory()) {
            total += Math.max(0, Number(stat.size || 0));
            continue;
          }
          const entries = await RNFS.readDir(currentPath);
          entries.forEach((entry) => pending.push(entry.path));
        } catch {
          // A file may disappear while media/cache cleanup is running.
        }
      }
    };
    await Promise.all(
      Array.from({ length: PATH_SIZE_SCAN_CONCURRENCY }, () => worker())
    );
    return total;
  } catch {
    return 0;
  }
}

async function unlinkPathIfExists(targetPath: string) {
  try {
    if (targetPath && (await RNFS.exists(targetPath))) {
      await RNFS.unlink(targetPath);
    }
  } catch {
    // ignore cleanup errors
  }
}

function decorateCloudSectionForPlayback(section: any, deviceId: string) {
  const mediaUrls = Array.isArray(section?.mediaUrls) ? section.mediaUrls : [];
  const sourceItems = Array.isArray(section?.mediaItems) ? section.mediaItems : [];
  return {
    ...section,
    mediaUrls: mediaUrls.map((url: string) => addCloudDeviceAccess(url, deviceId)),
    mediaItems: mediaUrls.map((url: string) => {
      const metadata = sourceItems.find((item: any) => String(item?.url || '').split('?')[0] === String(url || '').split('?')[0]);
      return {
        ...metadata,
        url,
        streamUrl: undefined,
      };
    }),
  };
}

function decorateCloudConfigForPlayback(source: any, deviceId: string) {
  const decorateSections = (sections: any) =>
    Array.isArray(sections) ? sections.map((section: any) => decorateCloudSectionForPlayback(section, deviceId)) : sections;
  const schedule = source?.schedule && typeof source.schedule === 'object'
    ? {
        ...source.schedule,
        profiles: Array.isArray(source.schedule.profiles)
          ? source.schedule.profiles.map((profile: any) => ({
              ...profile,
              config: profile?.config && typeof profile.config === 'object'
                ? {
                    ...profile.config,
                    clock: profile.config.widgets?.clock ?? profile.config.clock,
                    weather: profile.config.widgets?.weather ?? profile.config.weather,
                    sections: decorateSections(profile.config.sections),
                  }
                : profile?.config,
            }))
          : source.schedule.profiles,
      }
    : source?.schedule;
  return {
    ...source,
    clock: source?.widgets?.clock ?? source?.clock,
    weather: source?.widgets?.weather ?? source?.weather,
    sections: decorateSections(source?.sections),
    schedule,
  };
}

function getSectionMediaUrls(source: any): string[] {
  if (!Array.isArray(source?.sections)) return [];
  return source.sections.flatMap((section: any) =>
    section?.contentType === 'multimedia' && Array.isArray(section.mediaUrls)
      ? section.mediaUrls.map((url: unknown) => String(url || '')).filter(Boolean)
      : []
  );
}

function getCloudConfigMediaUrls(source: any): string[] {
  const urls = Array.isArray(source?.sections)
    ? getSectionMediaUrls(source)
    : Array.isArray(source?.mediaUrls)
      ? source.mediaUrls.map((url: unknown) => String(url || '')).filter(Boolean)
      : [];
  const profiles = Array.isArray(source?.schedule?.profiles) ? source.schedule.profiles : [];
  profiles.forEach((profile: any) => {
    const profileUrls = Array.isArray(profile?.config?.sections)
      ? getSectionMediaUrls(profile.config)
      : Array.isArray(profile?.config?.mediaUrls)
        ? profile.config.mediaUrls.map((url: unknown) => String(url || '')).filter(Boolean)
        : [];
    urls.push(...profileUrls);
  });
  return urls;
}

function collectCloudConfigMediaItems(config: any): any[] {
  const mediaItems: any[] = [];
  const collectFromSections = (sections: any) => {
    if (!Array.isArray(sections)) return;
    sections.forEach((section: any, index: number) => {
      if (section.contentType === 'multimedia' && section.mediaUrls) {
        section.mediaUrls.forEach((url: string, urlIndex: number) => {
          const metadata = Array.isArray(section.mediaItems)
            ? section.mediaItems.find((item: any) => String(item?.url || '').split('?')[0] === String(url).split('?')[0])
            : null;
          mediaItems.push({
            ...metadata,
            url: url,
            streamUrl: undefined,
            remoteUrl: url,
            name: metadata?.name || url.split('/').pop() || `media_${urlIndex}`,
            originalName: metadata?.originalName || url.split('/').pop() || `media_${urlIndex}`,
            type: metadata?.type || (url.match(/\.(mp4|m4v|mov|mkv|webm|avi|3gp|mpg|mpeg)(\?|$)/i) ? 'video/mp4' : 'image/jpeg'),
            size: Number(metadata?.size || 0),
            section: index + 1,
          });
        });
      }
    });
  };
  const collectFromConfig = (source: any) => {
    if (Array.isArray(source?.sections)) {
      collectFromSections(source.sections);
    } else if (Array.isArray(source?.mediaUrls)) {
      collectFromSections([{ contentType: 'multimedia', mediaUrls: source.mediaUrls, mediaItems: source.mediaItems }]);
    }
  };
  collectFromConfig(config);
  const profiles = Array.isArray(config?.schedule?.profiles) ? config.schedule.profiles : [];
  profiles.forEach((profile: any) => collectFromConfig(profile?.config));
  return mediaItems;
}

const PRESERVED_ASYNC_KEYS = new Set([
  "license_key_v1",
  "license_device_id_v1",
  // Keep the first-run choice with the licence identity when CMS deep-clear
  // removes playback/configuration data.
  "@app_mode",
  "@app_setup_completed",
  "tvCmsActiveGroupId",
]);
const CLOUD_APPLIED_CONFIG_KEY = '@cloud_applied_config';
const CLOUD_APPLIED_VERSION_KEY = '@cloud_applied_config_version';
const CLOUD_PENDING_CONFIG_KEY = '@cloud_pending_config';
const CLOUD_PENDING_VERSION_KEY = '@cloud_pending_config_version';
const CLOUD_EMERGENCY_ALERT_KEY = '@cloud_emergency_alert';
const CLOUD_EMERGENCY_ALERT_DISMISSED_KEY = '@cloud_emergency_alert_dismissed';
const cloudPlaybackErrorReportAt = new Map<string, number>();
const cloudPlaybackErrorCounts = new Map<string, number>();
const cloudPlaybackOkReportAt = new Map<string, number>();

function reportCloudPlaybackError(payload: any): void {
  const section = Math.max(0, Math.min(3, Math.trunc(Number(payload?.section || 0))));
  const identity = `${section}|${String(payload?.name || '')}|${String(payload?.mediaType || '')}`;
  // Require two consecutive failures before reporting: a single transient
  // failure (slow first load, watchdog timeout) self-heals on the next loop
  // and must not raise a sticky CMS health error.
  const failures = Number(cloudPlaybackErrorCounts.get(identity) || 0) + 1;
  cloudPlaybackErrorCounts.set(identity, failures);
  if (failures < 2) return;
  const now = Date.now();
  if (now - Number(cloudPlaybackErrorReportAt.get(identity) || 0) <= 30_000) return;
  cloudPlaybackErrorReportAt.set(identity, now);
  void cloudService.reportPlaybackError({
    section,
    name: payload?.name,
    mediaType: payload?.mediaType,
    message: String(payload?.message || 'Cloud media could not be played'),
  });
}

function reportCloudPlaybackOk(payload: any): void {
  const section = Math.max(0, Math.min(3, Math.trunc(Number(payload?.section || 0))));
  const identity = `${section}|${String(payload?.name || '')}|${String(payload?.mediaType || '')}`;
  cloudPlaybackErrorCounts.delete(identity);
  const now = Date.now();
  if (now - Number(cloudPlaybackOkReportAt.get(identity) || 0) <= 60_000) return;
  cloudPlaybackOkReportAt.set(identity, now);
  void cloudService.reportPlaybackOk({
    section,
    name: payload?.name,
    mediaType: payload?.mediaType,
  });
}

export default function App() {
  const [bootReady, setBootReady] = useState(false);
  const [setupReady, setSetupReady] = useState(false);
  const [appMode, setAppMode] = useState<AppMode | null>(null);
  const [showAdmin, setShowAdmin] = useState(false);
  const [showUsbSettings, setShowUsbSettings] = useState(false);
  const [showModeSelection, setShowModeSelection] = useState(false);
  // True while the device-secret input inside the mode panel has focus —
  // pauses the panel's 8s auto-close so remote typing is not cut off.
  const [secretInputFocused, setSecretInputFocused] = useState(false);
  const [adminInitialView, setAdminInitialView] = useState<"access" | "cms" | "adminCms">("access");
  const [ready, setReady] = useState(false);
  const [config, setConfig] = useState<any>(null);
  const [cmsOnlyPlayback, setCmsOnlyPlayback] = useState(true);
  const [scheduleClockTick, setScheduleClockTick] = useState(() => Date.now());
  const [mediaVersion, setMediaVersion] = useState(0);
  const [connectSubtitleText, setConnectSubtitleText] = useState(
    "Preparing network scan..."
  );
  const [connectStatusText, setConnectStatusText] = useState(
    "Auto reconnect active"
  );
  const [updatePopup, setUpdatePopup] = useState<{
    visible: boolean;
    latestVersion: string;
    apkUrl: string;
    forceUpdate: boolean;
  }>({ visible: false, latestVersion: '', apkUrl: '', forceUpdate: false });
  const [maintenanceInfo, setMaintenanceInfo] = useState<{ visible: boolean; message: string }>({ visible: false, message: '' });
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const deviceIdRef = useRef("unknown");
  const resettingModeRef = useRef(false);
  const lastAppliedCloudConfigRef = useRef<{ version: number; signature: string } | null>(null);
  const cloudConfigApplyQueueRef = useRef<Promise<void>>(Promise.resolve());
  const cloudConfigQueuedVersionRef = useRef(0);
  const [deviceActivated, setDeviceActivatedState] = useState<boolean | null>(null);
  // Why the lock page is showing — drives the reason-specific message so a
  // customer in Mumbai never sees a confusing "activation required" screen
  // for an expired/suspended device in Delhi.
  const [deviceLockReason, setDeviceLockReason] = useState<string | null>(null);
  const [deviceExpiryInfo, setDeviceExpiryInfo] = useState<{ expiresAt: string | null; graceEndsAt: string | null; serverTime: string } | null>(null);
  const [deviceModeInfo, setDeviceModeInfo] = useState<DeviceModeInfo | null>(null);
  const deviceModeInfoRef = useRef<DeviceModeInfo | null>(null);
  // USB-mode devices are storage-only: CMS slides never play and the
  // CMS-only preference is ignored. Legacy devices (no mode record) keep
  // the combined USB+CMS behaviour — isUsbModeDevice excludes them.
  const usbOnlyMode = isUsbModeDevice(deviceModeInfo);
  const [deviceModeResolved, setDeviceModeResolved] = useState(false);
  const [licenseReady, setLicenseReady] = useState(false);
  const [licensed, setLicensed] = useState(false);
  const [licenseDeviceId, setLicenseDeviceId] = useState("");
  const [licenseInput, setLicenseInput] = useState("");
  const [licenseStatus, setLicenseStatus] = useState("Checking activation...");
  const [licenseBusy, setLicenseBusy] = useState(false);
  const [licenseInputFocused, setLicenseInputFocused] = useState(false);
  const [licenseButtonFocused, setLicenseButtonFocused] = useState(false);
  const [modeBackFocused, setModeBackFocused] = useState(false);
  const licenseInputRef = useRef<TextInput>(null);
  const [lastError, setLastError] = useState<RuntimeErrorInfo | null>(null);
  const [sourceSnapshot, setSourceSnapshot] = useState<SourceSnapshot>(INITIAL_SOURCE_SNAPSHOT);
  const [offlineNotice, setOfflineNotice] = useState("");
  const [uploadProcessingBySection, setUploadProcessingBySection] = useState<
    Record<number, string>
  >({});
  const [uploadCountsBySection, setUploadCountsBySection] = useState<
    Record<number, { uploaded: number; total: number }>
  >({});
  const [playlistSyncAt, setPlaylistSyncAt] = useState(0);
  const [contentResetVersion, setContentResetVersion] = useState(0);
  const [sectionMediaVersion, setSectionMediaVersion] = useState<Record<number, number>>({
    1: 0,
    2: 0,
    3: 0,
  });
  const [sectionPlaybackTimeline, setSectionPlaybackTimeline] = useState<Record<number, any>>({});
  const [emergencyAlert, setEmergencyAlert] = useState<{
    active: boolean;
    kind?: 'message' | 'media';
    type: string;
    title: string;
    message: string;
    mediaUrl?: string;
    mediaType?: string;
    sound: boolean;
    triggeredAt?: string;
  }>({
    active: false,
    kind: 'message',
    type: "FIRE",
    title: "EMERGENCY ALERT",
    message: "PLEASE EVACUATE IMMEDIATELY!",
    sound: false,
    triggeredAt: "",
  });
  // Transient only: this is intentionally reset whenever the app reloads.
  const [playerPaused, setPlayerPaused] = useState(false);
  // Remote DOWN-key rotation override (tvMode only). null = follow config.
  const [orientationOverride, setOrientationOverride] = useState<ScreenOrientation | null>(null);
  // Gate for the DOWN-key rotate: true only while the player screen itself is
  // rendered — every overlay/lock/boot screen keeps it false.
  const playerScreenActiveRef = useRef(false);
  playerScreenActiveRef.current = false;
  const screenOrientationRef = useRef<ScreenOrientation>("horizontal");
  const lastRemoteRotateAtRef = useRef(0);
  const [apkUpdateState, setApkUpdateState] = useState<{
    status: string;
    message: string;
    percent: number;
    visible: boolean;
  }>({
    status: "",
    message: "",
    percent: 0,
    visible: false,
  });
  const [documentConversionState, setDocumentConversionState] = useState({
    visible: false,
    percent: 0,
    message: "Converting PDF...",
  });
  const socketUrlRef = useRef("");
  const playbackBySectionRef = useRef<Record<number, any>>({});
  const lastMetaRef = useRef<any | null>(null);
  const sourceSnapshotRef = useRef<SourceSnapshot>(INITIAL_SOURCE_SNAPSHOT);
  const lastConfigSyncAtRef = useRef("");
  const lastMediaSyncAtRef = useRef("");
  const pendingApkUpdateSuccessRef = useRef<any | null>(null);
  const documentConversionHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!config?.schedule?.enabled) return;
    // Re-evaluate after config changes, app resume, and each local minute
    // boundary so changed templates cannot wait on a stale clock snapshot.
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastResolution = '';
    const refreshScheduleClock = (reason: string) => {
      const now = Date.now();
      const resolved = resolveScheduledConfig(config, new Date(now));
      const state = [
        String(resolved.activeEntry?.id || ''),
        String(resolved.profile?.id || ''),
        String(resolved.config?.layout || ''),
      ].join('|');
      if (state !== lastResolution || reason !== 'minute') {
        console.log(`[SCHEDULE_RUNTIME] reason=${reason} now=${new Date(now).toString()} entries=${config.schedule.entries?.length || 0} active=${resolved.activeEntry?.id || 'none'} profile=${resolved.profile?.id || 'none'} layout=${resolved.config?.layout || 'unknown'}`);
        lastResolution = state;
      }
      setScheduleClockTick(now);
    };
    const scheduleNextMinute = () => {
      const delay = 60000 - (Date.now() % 60000) + 40;
      timer = setTimeout(() => {
        refreshScheduleClock('minute');
        scheduleNextMinute();
      }, delay);
    };
    refreshScheduleClock('config');
    scheduleNextMinute();
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshScheduleClock('resume');
    });
    return () => {
      if (timer) clearTimeout(timer);
      appStateSub.remove();
    };
  }, [config?.schedule]);

  const errorClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const offlineNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const offlineNoticeRef = useRef("");
  const offlineNoticeDismissedRef = useRef(false);
  const lastPlaybackHealthEmitAtRef = useRef(0);
  const networkQualityRef = useRef("unknown");
  const playbackStatsRef = useRef({
    playbackChanges: 0,
    playbackErrors: 0,
    lastTitle: "",
    lastSection: 0,
    lastUpdatedAt: "",
  });
  const sectionRefreshTimersRef = useRef<Record<number, ReturnType<typeof setTimeout> | null>>({
    1: null,
    2: null,
    3: null,
  });
  const diagnosticEventsRef = useRef<Array<{ time: string; type: string; message: string }>>([]);
  const deviceMetaCacheRef = useRef<{
    at: number;
    mediaBytes: number;
    configBytes: number;
    cacheBytes: number;
  }>({
    at: 0,
    mediaBytes: 0,
    configBytes: 0,
    cacheBytes: 0,
  });
  const deviceMetaScanRef = useRef<Promise<void> | null>(null);
  const lastTvBackPressAtRef = useRef(0);
  const adminOpenedByBackRef = useRef(false);
  const sourceManagerRef = useRef(new SourceManager());
  const playbackControllerRef = useRef(new PlaybackController());
  const specialPermissionPromptInFlightRef = useRef(false);
  const specialPermissionHandledRef = useRef({
    manageAllFiles: false,
    overlay: false,
  });
  const specialPermissionActivePromptRef = useRef<"" | "manageAllFiles" | "overlay">("");
  const cmsOnlyPlaybackRef = useRef(true);
  const cmsOnlyManualRef = useRef(false);

  useEffect(() => {
    let mounted = true;
    AsyncStorage.getItem(CMS_ONLY_PLAYBACK_KEY)
      .then((value) => {
        if (mounted && value === "false") {
          cmsOnlyPlaybackRef.current = false;
          setCmsOnlyPlayback(false);
        }
      })
      .catch(() => {
        // CMS Only stays enabled by default when local settings cannot be read.
      });
    AsyncStorage.getItem(CMS_ONLY_MANUAL_KEY)
      .then((value) => {
        if (mounted && value === "true") {
          cmsOnlyManualRef.current = true;
        }
      })
      .catch(() => {
      });
    AsyncStorage.getItem(SCREEN_ORIENTATION_KEY)
      .then((value) => {
        if (mounted && isScreenOrientation(value)) {
          setOrientationOverride(value);
        }
      })
      .catch(() => {
      });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    cmsOnlyPlaybackRef.current = cmsOnlyPlayback;
    // USB-mode devices are storage-only — CMS playback is never allowed,
    // so the CMS-only flag is forced off regardless of stored preference.
    sourceManagerRef.current.setCmsOnlyMode(usbOnlyMode ? false : cmsOnlyPlayback);
  }, [cmsOnlyPlayback, usbOnlyMode]);

  const normalizeEmergencyAlert = useCallback(async (alert: any) => {
    if (!alert || typeof alert !== 'object') return null;
    const triggeredAt = String(alert.triggeredAt || alert.triggered_at || '');
    try {
      const dismissedAt = await AsyncStorage.getItem(CLOUD_EMERGENCY_ALERT_DISMISSED_KEY);
      if (dismissedAt && triggeredAt && dismissedAt === triggeredAt) return null;
    } catch {}
    let mediaUrl = String(alert.mediaUrl || alert.media_url || '');
    if (mediaUrl) {
      try {
        const deviceToken = await cloudService.ensureDeviceAuthToken();
        mediaUrl = addCloudDeviceAccess(mediaUrl, cloudService.getDeviceId(), deviceToken || undefined);
      } catch {}
    }
    return {
      active: true,
      kind: ((alert.kind === 'media' || mediaUrl) ? 'media' : 'message') as 'media' | 'message',
      type: String(alert.type || 'GENERAL'),
      title: String(alert.title || 'EMERGENCY ALERT'),
      message: String(alert.message || ''),
      mediaUrl,
      mediaType: String(alert.mediaType || alert.media_type || ''),
      sound: Boolean(alert.sound),
      triggeredAt,
    };
  }, []);

  const applyEmergencyAlert = useCallback(async (alert: any) => {
    const normalized = await normalizeEmergencyAlert(alert);
    if (!normalized) return;
    setEmergencyAlert(normalized);
    try {
      await AsyncStorage.setItem(CLOUD_EMERGENCY_ALERT_KEY, JSON.stringify(alert));
    } catch {}
  }, [normalizeEmergencyAlert]);

  const clearEmergencyAlertState = useCallback((notifySocket = false) => {
    setEmergencyAlert((prev) => {
      const triggeredAt = String(prev?.triggeredAt || '');
      if (triggeredAt) {
        void AsyncStorage.setItem(CLOUD_EMERGENCY_ALERT_DISMISSED_KEY, triggeredAt).catch(() => {});
      }
      return { ...prev, active: false };
    });
    void AsyncStorage.removeItem(CLOUD_EMERGENCY_ALERT_KEY).catch(() => {});
    if (notifySocket) socketService.emitEmergencyDismissed();
  }, []);

  useEffect(() => {
    // Set up event listeners for socket events
    const cleanups: Array<() => void> = [];
    const on = (event: string, listener: (...args: any[]) => void) => {
      eventEmitter.on(event, listener);
      cleanups.push(() => {
        try { eventEmitter.off(event, listener); } catch { /* ignore */ }
      });
    };
    const setupEventListeners = () => {
      console.log('=== APP: Setting up config:update event listener ===');
      on('config:update', (incomingConfig: any) => {
        const queuedVersion = Number(incomingConfig?.configVersion || 0);
        if (queuedVersion > 0 && queuedVersion <= cloudConfigQueuedVersionRef.current) return;
        if (queuedVersion > 0) cloudConfigQueuedVersionRef.current = queuedVersion;
        cloudConfigApplyQueueRef.current = cloudConfigApplyQueueRef.current.then(async () => {
        if (!incomingConfig || typeof incomingConfig !== 'object') return;
        const appModeNow = await getAppMode();
        if (appModeNow !== 'cloudMode') { console.log('=== CLOUD CONFIG: skipped, appMode =', appModeNow); return; }
        const incomingVersion = Number(incomingConfig.configVersion || 0);
        const sourceConfig = incomingConfig.config && typeof incomingConfig.config === 'object'
          ? incomingConfig.config
          : incomingConfig;
        if (!sourceConfig || typeof sourceConfig !== 'object') return;
        const deviceId = cloudService.getDeviceId();
        const config = decorateCloudConfigForPlayback(sourceConfig, deviceId);
        const serializedConfig = JSON.stringify(config);
        const lastApplied = lastAppliedCloudConfigRef.current;
        if (lastApplied && incomingVersion > 0 && incomingVersion < lastApplied.version) { console.log('=== CLOUD CONFIG: skipped, older than lastApplied', incomingVersion, lastApplied.version); return; }
        const [storedAppliedVersionText, activeGeneration] = await Promise.all([
          AsyncStorage.getItem(CLOUD_APPLIED_VERSION_KEY),
          AsyncStorage.getItem(CLOUD_ACTIVE_CACHE_GENERATION_KEY),
        ]);
        const storedAppliedVersion = Number(storedAppliedVersionText || 0);
        if (incomingVersion > 0 && incomingVersion < storedAppliedVersion) { console.log('=== CLOUD CONFIG: skipped, older than storedApplied', incomingVersion, storedAppliedVersion); return; }
        console.log('=== CLOUD CONFIG: processing v' + incomingVersion + ' (storedApplied=' + storedAppliedVersion + ')');
        const mediaItems = collectCloudConfigMediaItems(config);
        if (incomingVersion > 0 && incomingVersion === storedAppliedVersion) {
          const alreadyCached = await verifyCachedMediaItems(mediaItems, activeGeneration || undefined);
          if (alreadyCached.failed === 0) {
            if (!lastApplied || lastApplied.version !== incomingVersion) {
              await setCloudCacheGeneration(activeGeneration || undefined);
              setPlaybackOverride('cloud-config', mediaItems);
              setCloudConfigMediaUrls(getCloudConfigMediaUrls(sourceConfig));
              setConfig(config);
              setSectionPlaybackTimeline(normalizePlaybackTimeline(sourceConfig?.playbackTimeline));
              setMediaVersion((version) => version + 1);
              lastAppliedCloudConfigRef.current = { version: incomingVersion, signature: serializedConfig };
            }
            const readyReported = await reportCloudConfigSync({
              configVersion: incomingVersion,
              status: 'ready',
              mediaTotal: alreadyCached.total,
              mediaCached: alreadyCached.cached,
              message: 'Configuration is applied from the verified offline cache',
            });
            if (readyReported) await AsyncStorage.multiRemove([CLOUD_PENDING_CONFIG_KEY, CLOUD_PENDING_VERSION_KEY, '@cloud_pending_cache_generation']);
          } else {
            console.log('=== CLOUD CONFIG: same version but cache incomplete, failed=' + alreadyCached.failed + '/' + alreadyCached.total);
          }
          return;
        }
        // Stage first. The previous applied config stays on screen and on disk
        // until every selected asset is verified in the Cloud cache.
        const [pendingConfigText, pendingVersionText, pendingGeneration] = await Promise.all([
          AsyncStorage.getItem(CLOUD_PENDING_CONFIG_KEY),
          AsyncStorage.getItem(CLOUD_PENDING_VERSION_KEY),
          AsyncStorage.getItem('@cloud_pending_cache_generation'),
        ]);
        const generation = pendingConfigText === JSON.stringify(sourceConfig) &&
          Number(pendingVersionText || -1) === incomingVersion && pendingGeneration
          ? pendingGeneration
          : `v${incomingVersion || 'legacy'}_${Date.now()}`;
        await AsyncStorage.multiSet([
          [CLOUD_PENDING_CONFIG_KEY, JSON.stringify(sourceConfig)],
          [CLOUD_PENDING_VERSION_KEY, String(incomingVersion)],
          ['@cloud_pending_cache_generation', generation],
        ]);
        const previousAppliedConfig = await AsyncStorage.getItem(CLOUD_APPLIED_CONFIG_KEY);
        let previousSourceConfig: any = null;
        try {
          previousSourceConfig = previousAppliedConfig ? JSON.parse(previousAppliedConfig) : null;
        } catch {
          previousSourceConfig = null;
        }
        const pendingReported = await reportCloudConfigSync({
          configVersion: incomingVersion,
          status: 'pending',
          mediaTotal: mediaItems.length,
          mediaCached: 0,
          message: 'Downloading the saved playlist to the device',
        });
        console.log('=== CLOUD CONFIG: pending report sent, ok=' + pendingReported + ' media=' + mediaItems.length);
        // Download into an isolated generation. Playback and its manifest stay
        // on the previous committed generation until verification succeeds.
        let progressReportQueue: Promise<unknown> = Promise.resolve();
        let lastProgressReportAt = 0;
        const downloadResult = await prefetchMediaItems(mediaItems, async (progress) => {
          const completed = progress.cached + progress.failed;
          const now = Date.now();
          // Throttle: at most one progress POST per 5s; completion always reports.
          if ((completed % 5 === 0 || completed === progress.total) && (now - lastProgressReportAt >= 5000 || completed === progress.total)) {
            lastProgressReportAt = now;
            progressReportQueue = progressReportQueue.then(() => reportCloudConfigSync({
              configVersion: incomingVersion,
              status: 'pending',
              mediaTotal: progress.total,
              mediaCached: progress.cached,
              message: `Caching media ${completed}/${progress.total}`,
            }));
            await progressReportQueue;
          }
        }, generation);
        console.log('=== CLOUD CONFIG: prefetch done, cached=' + downloadResult.cached + ' failed=' + downloadResult.failed + ' total=' + downloadResult.total + ' storageBlock=' + !!downloadResult.storageBlock);
        if (downloadResult.storageBlock) {
          const { freeBytes, requiredBytes, reserveBytes } = downloadResult.storageBlock;
          const formatStorage = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
          await reportCloudConfigSync({
            configVersion: incomingVersion,
            status: 'failed',
            mediaTotal: downloadResult.total,
            mediaCached: downloadResult.cached,
            requiredStorageBytes: requiredBytes + reserveBytes,
            availableStorageBytes: freeBytes,
            storageReserveBytes: reserveBytes,
            message: `Not enough TV storage to safely cache this update. Free: ${formatStorage(freeBytes)}; needed: ${formatStorage(requiredBytes)} plus ${formatStorage(reserveBytes)} safety space. Free storage on the TV and tap Retry sync. The previous cached playlist remains active.`,
          });
          await pruneCloudCacheGenerations([activeGeneration]);
          return;
        }
        // A successful HTTP transfer is not enough to call the TV offline-ready.
        // Recheck every placement against its expected size/hash in the manifest.
        const cacheResult = await verifyCachedMediaItems(mediaItems, generation);
        console.log('=== CLOUD CONFIG: verify done, cached=' + cacheResult.cached + ' failed=' + cacheResult.failed + ' total=' + cacheResult.total);
        if (downloadResult.failed > 0 && cacheResult.failed === 0) {
          console.warn('Cloud download reported failures but all assets passed final cache verification');
        }
        if (cacheResult.failed > 0) {
          await reportCloudConfigSync({
            configVersion: incomingVersion,
            status: 'failed',
            mediaTotal: cacheResult.total,
            mediaCached: cacheResult.cached,
            message: previousSourceConfig
              ? `${cacheResult.failed} media file(s) could not be cached; the previous playlist remains active`
              : `${cacheResult.failed} media file(s) could not be cached; Cloud playback is waiting for a complete offline cache`,
          });
          await pruneCloudCacheGenerations([activeGeneration]);
          return;
        }
        const latestVersion = Number(await AsyncStorage.getItem(CLOUD_PENDING_VERSION_KEY) || incomingVersion);
        if ((incomingVersion > 0 && latestVersion > incomingVersion) || cloudConfigQueuedVersionRef.current > incomingVersion) { console.log('=== CLOUD CONFIG: aborted before commit, latestVersion=' + latestVersion + ' queuedRef=' + cloudConfigQueuedVersionRef.current + ' incoming=' + incomingVersion); return; }

        // Commit config, applied version, and generation together before asking
        // React/player to switch. On restart this snapshot selects the same cache.
        await AsyncStorage.multiSet([
          ['@cloud_device_config', JSON.stringify(sourceConfig)],
          [CLOUD_APPLIED_CONFIG_KEY, JSON.stringify(sourceConfig)],
          [CLOUD_APPLIED_VERSION_KEY, String(incomingVersion)],
          ['@cloud_config_version', String(incomingVersion)],
          [CLOUD_ACTIVE_CACHE_GENERATION_KEY, generation],
        ]);
        await setCloudCacheGeneration(generation);

        console.log(`Applying cloud config v${incomingVersion || 'legacy'} with ${mediaItems.length} cached media items`);
        setPlaybackOverride('cloud-config', mediaItems);
        setCloudConfigMediaUrls(getCloudConfigMediaUrls(sourceConfig));
        setConfig(config);
        setSectionPlaybackTimeline(normalizePlaybackTimeline(sourceConfig?.playbackTimeline));
        setMediaVersion((version) => version + 1);
        if (mediaItems.length === 0) {
          setContentResetVersion((version) => version + 1);
          setSectionMediaVersion({ 1: 0, 2: 0, 3: 0 });
        }
        lastAppliedCloudConfigRef.current = {
          version: Math.max(incomingVersion, lastApplied?.version || 0),
          signature: serializedConfig,
        };

        // Set cloud config flag to prevent embedded CMS from overwriting
        await AsyncStorage.setItem('@cloud_config_active', 'true');

        const readyReported = await reportCloudConfigSync({
          configVersion: incomingVersion,
          status: 'ready',
          mediaTotal: cacheResult.total,
          mediaCached: cacheResult.cached,
          message: 'Configuration applied and all selected media is cached',
        });
        if (readyReported) {
          await AsyncStorage.multiRemove([CLOUD_PENDING_CONFIG_KEY, CLOUD_PENDING_VERSION_KEY, '@cloud_pending_cache_generation']);
        }
        void pruneCloudCacheGenerations([generation, activeGeneration]).catch(() => undefined);

        // Also trigger source refresh to force player to reload media
        sourceManagerRef.current?.onCmsUpdate();
        }).catch((error) => {
          console.error('Cloud config apply failed:', error);
        }).finally(() => {
          if (queuedVersion > 0 && cloudConfigQueuedVersionRef.current === queuedVersion) {
            cloudConfigQueuedVersionRef.current = 0;
          }
        });
      });

      // Handle device not registered event from cloud service
      on('device:not_registered', () => {
        console.log('=== APP: Device not registered, showing activation screen ===');
        setDeviceLockReason('not_registered');
        setDeviceActivatedState(false);
        // Mark the mode record unregistered too so every managed mode
        // (usb/lan/cloud/adminOnly) falls back to the lock page, not just
        // cloudMode's own activation gate.
        setDeviceModeInfo((prev) => (prev ? { ...prev, exists: false, activated: false } : prev));
      });

      on('device:deactivated', async (payload: any) => {
        await setDeviceActivated(false);
        setDeviceLockReason(String(payload?.deactivatedReason || 'deactivated'));
        setDeviceActivatedState(false);
        setDeviceModeInfo((prev) => (prev ? { ...prev, activated: false } : prev));
      });

      // Admin/CMS mode changes (socket push). Heartbeat carries the same
      // fields as a fallback for missed pushes.
      on('device:mode_changed', async (payload: any) => {
        const info = await applyDeviceModePayload(payload);
        if (!info) return;
        setDeviceModeInfo(info);
        // Follow the CMS-assigned screen: single modes enforce their screen,
        // adminOnly opens the admin surface.
        const target = deviceModeInfoToAppMode(info);
        const current = await getAppMode();
        if (current !== target) await selectAppMode(target, false);
        // Mode switched to one that forbids USB/storage playback (e.g. multi
        // LAN→cloud, or admin assigned cloud/adminOnly) — drop the USB source
        // immediately instead of waiting for the next USB scan event.
        if (!isUsbPlaybackAllowed(info)) {
          sourceManagerRef.current.onUsbState({
            mounted: false,
            usbMounted: false,
            hasPlayableMedia: false,
            mountPath: "",
            mountPaths: [],
            playlist: [],
          });
        }
      });

      on('command:received', (command: string) => {
        console.log('Command received in App:', command);
        switch (command) {
          case 'restart':
            // Restart the app
            console.log('Restarting app...');
            break;
          case 'sync':
            // Trigger media sync
            console.log('Triggering media sync...');
            setMediaVersion(prev => prev + 1);
            break;
          case 'clear-cache':
            // Clear media cache
            console.log('Clearing cache...');
            mediaCacheService.clearCache();
            break;
        }
      });

      on('emergency:alert', (alert: any) => {
        console.log('Emergency alert received in App:', alert);
        void applyEmergencyAlert(alert);
      });

      on('emergency:alert:clear', () => {
        console.log('Emergency alert cleared remotely in App');
        clearEmergencyAlertState(false);
      });

      // Subscription expiry meta from heartbeat/activation responses. The TV
      // badge uses serverTime so a wrong device clock cannot hide expiry.
      on('device:expiry', (info: any) => {
        setDeviceExpiryInfo(info || null);
      });
      on('device:reactivated', async () => {
        // Renewal cleared the deactivated flag — restore playback immediately
        // instead of leaving the lock page up until the next poll.
        await setDeviceActivated(true);
        setDeviceActivatedState(true);
        setDeviceLockReason(null);
        setDeviceModeInfo((prev) => (prev ? { ...prev, activated: true } : prev));
        // Refresh expiry meta on next beat.
        setDeviceExpiryInfo(cloudService.getExpiryInfo());
      });
    };

    setupEventListeners();
    return () => {
      cleanups.forEach((cleanup) => cleanup());
    };
  }, []);

  useEffect(() => {
    // Every CMS-activated managed device keeps cloud connectivity (heartbeat +
    // socket) so the CMS shows it online and mode/emergency pushes arrive live —
    // regardless of which player screen is active.
    const managedActive = !!deviceModeInfo && deviceModeInfo.exists && deviceModeInfo.activated;
    const cloudServicesWanted = appMode === 'cloudMode' || managedActive;
    if (!cloudServicesWanted) return;
    // Cloud screen still waits for device activation; managed devices on other
    // screens are already gated by the device mode record itself.
    if (appMode === 'cloudMode' && deviceActivated !== true && !managedActive) return;
    let active = true;

    const connectCloud = async () => {
      try {
        await cloudService.initialize();
        if (!active || !cloudService.isEnabled()) return;
        const deviceToken = await cloudService.ensureDeviceAuthToken();
        if (!active || !deviceToken) return;
        socketService.connect();
        offlineService.initialize();
        // Reconcile the TV with its latest backend config after process restart.
        cloudService.startHeartbeat();
      } catch (error) {
        console.error('Failed to initialize cloud services:', error);
      }
    };

    connectCloud();
    return () => {
      active = false;
      cloudService.cleanup();
      socketService.disconnect();
      offlineService.cleanup();
    };
    // Depend on mode PRIMITIVES, not the deviceModeInfo object: every
    // heartbeat applies the mode payload and setDeviceModeInfo() creates a
    // new object, which used to re-run this effect → disconnect/reconnect
    // loop every ~100ms (socket + heartbeat storm).
  }, [appMode, deviceActivated, deviceModeInfo?.mode, deviceModeInfo?.activated, deviceModeInfo?.exists]);

  useEffect(() => {
    if (appMode !== 'cloudMode' || deviceActivated !== true) return;
    let mounted = true;
    (async () => {
      try {
        const stored = await AsyncStorage.getItem(CLOUD_EMERGENCY_ALERT_KEY);
        if (!stored || !mounted) return;
        const alert = JSON.parse(stored);
        if (alert?.active) await applyEmergencyAlert(alert);
      } catch {}
    })();
    return () => { mounted = false; };
  }, [appMode, deviceActivated, applyEmergencyAlert]);

  useEffect(() => {
    if (appMode !== 'cloudMode' || deviceActivated !== true) return;
    const retryPendingCloudConfig = async () => {
      try {
        const [pendingConfig, pendingVersion] = await Promise.all([
          AsyncStorage.getItem(CLOUD_PENDING_CONFIG_KEY),
          AsyncStorage.getItem(CLOUD_PENDING_VERSION_KEY),
        ]);
        if (!pendingConfig || !pendingVersion) return;
        eventEmitter.emit('config:update', {
          config: JSON.parse(pendingConfig),
          configVersion: Number(pendingVersion),
        });
      } catch {
        // A malformed pending snapshot cannot replace the last applied config.
      }
    };
    void retryPendingCloudConfig();
    const timer = setInterval(retryPendingCloudConfig, 30_000);
    return () => clearInterval(timer);
  }, [appMode, deviceActivated]);

  useEffect(() => {
    let mounted = true;
    getAppMode()
      .then((mode) => {
        if (mounted) setAppMode(mode);
      })
      .catch(() => {
        if (mounted) setAppMode(null);
      })
      .finally(() => {
        if (mounted) setSetupReady(true);
      });
    return () => { mounted = false; };
  }, []);

  // Resolve the admin-assigned device mode. Cached record wins for instant
  // boot; a network refresh then corrects drift (admin changed mode while the
  // TV was offline). Devices unknown to the cloud keep legacy local behavior.
  useEffect(() => {
    if (!setupReady) return;
    let mounted = true;
    (async () => {
      const cached = await getCachedDeviceModeInfo();
      if (!mounted) return;
      if (cached) {
        setDeviceModeInfo(cached);
        // Enforce the assigned screen even when the persisted appMode drifted
        // (e.g. admin switched lan -> cloud while the TV was off).
        const target = deviceModeInfoToAppMode(cached);
        const current = await getAppMode();
        if (current !== target) {
          await selectAppMode(target, false);
        }
        if (!isUsbPlaybackAllowed(cached)) {
          sourceManagerRef.current.onUsbState({
            mounted: false, usbMounted: false, hasPlayableMedia: false,
            mountPath: "", mountPaths: [], playlist: [],
          });
        }
      }
      const fresh = await fetchDeviceModeInfo();
      if (!mounted) return;
      setDeviceModeResolved(true);
      if (!fresh) {
        // Offline / unreachable with no cache: fall back to the cloud player.
        // Previously-activated devices keep playing (empty sections offline);
        // unknown devices land on the activation lock page via cloudMode.
        if (!cached) {
          const current = await getAppMode();
          if (!current) await selectAppMode('cloudMode', false);
        }
        return;
      }
      setDeviceModeInfo(fresh);
      if (!fresh.exists) return; // legacy device — keep local mode selection
      if (!fresh.activated) return; // lock page handles this below
      const target = deviceModeInfoToAppMode(fresh);
      const current = await getAppMode();
      if (current !== target) await selectAppMode(target, false);
      if (!isUsbPlaybackAllowed(fresh)) {
        sourceManagerRef.current.onUsbState({
          mounted: false, usbMounted: false, hasPlayableMedia: false,
          mountPath: "", mountPaths: [], playlist: [],
        });
      }
    })().catch(() => {
      if (mounted) setDeviceModeResolved(true);
    });
    return () => { mounted = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setupReady]);

  // While the lock page is showing (unregistered or not-yet-activated), poll
  // the activation endpoint so an admin activating the device in the CMS
  // brings the TV online without a reboot.
  useEffect(() => {
    if (!deviceModeInfo || (deviceModeInfo.exists && deviceModeInfo.activated)) return;
    let mounted = true;
    const timer = setInterval(() => {
      void fetchDeviceModeInfo().then(async (info) => {
        if (!mounted || !info) return;
        setDeviceModeInfo(info);
        if (info.exists && info.activated) {
          const target = deviceModeInfoToAppMode(info);
          const current = await getAppMode();
          if (current !== target) await selectAppMode(target, false);
        }
      });
    }, 10000);
    return () => { mounted = false; clearInterval(timer); };
  }, [deviceModeInfo?.exists, deviceModeInfo?.activated]);

  // Once the device mode record resolves, cloud-managed activated devices are
  // licensed — covers first boot when the mode cache was still empty during
  // the license init pass.
  useEffect(() => {
    if (deviceModeInfo?.exists && deviceModeInfo.activated) {
      setLicensed(true);
      setLicenseActivated(true);
    }
  }, [deviceModeInfo]);

  // Keep the native embedded-CMS lock flag in sync with the device mode.
  // Only lan devices (and unmanaged legacy devices) expose the LAN
  // CMS; usb/cloud/adminOnly devices must not serve it to the LAN. The
  // flag flips the HTTP gate and LAN discovery instantly.
  useEffect(() => {
    deviceModeInfoRef.current = deviceModeInfo;
    // Until the mode record resolves, keep the persisted native flag —
    // overwriting it with a default could briefly unlock a locked device.
    if (!deviceModeInfo) return;
    const mode = deviceModeInfo.mode || "";
    mergeEmbeddedRuntimeInfo({ mode, cmsLocked: !isEmbeddedCmsAllowed(deviceModeInfo) });
  }, [deviceModeInfo]);

  // Check device activation for cloud mode
  useEffect(() => {
    if (appMode !== 'cloudMode') {
      setDeviceActivatedState(null);
      return;
    }

    // Cloud-managed devices activated in the CMS skip the activation poll —
    // the device record already proves activation.
    if (deviceModeInfo?.exists && deviceModeInfo.activated) {
      setDeviceActivatedState(true);
      return;
    }

    let effectActive = true;
    let checkInProgress = false;
    let activationRequestController: AbortController | null = null;
    void isDeviceActivated().then((locallyActivated) => {
      // A previously activated TV should enter its cached Cloud player at once
      // when offline; a first-time TV can show its Device ID while polling.
      if (effectActive) setDeviceActivatedState(locallyActivated);
    });
    const checkActivation = async () => {
      if (!effectActive || checkInProgress) return;
      checkInProgress = true;
      try {
        const deviceId = (NativeModules as any)?.DeviceIdModule?.getDeviceId?.();
        if (!deviceId) {
          if (effectActive) setDeviceActivatedState(false);
          return;
        }

        const apiUrl = DEFAULT_TEST_CLOUD_API_URL.replace(/\/+$/, '');
        const [cachedToken, cachedExpiryText] = await Promise.all([
          AsyncStorage.getItem('@signage_device_token'),
          AsyncStorage.getItem('@signage_device_token_expiry'),
        ]);
        const requestToken = !cachedToken || Number(cachedExpiryText || 0) <= Date.now() + 5 * 60 * 1000;

        // Check cloud API first (most authoritative)
        const controller = new AbortController();
        activationRequestController = controller;
        const timeout = setTimeout(() => controller.abort(), 8000);
        let response: Response;
        try {
          response = await fetch(`${apiUrl}/api/devices/${deviceId}/activation?issueToken=${requestToken}`, {
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timeout);
          if (activationRequestController === controller) activationRequestController = null;
        }
        if (!effectActive) return;
        if (!response.ok) throw new Error(`activation-http-${response.status}`);
        const data = await response.json();

        console.log('=== Activation check response:', {
          activated: !!data.activated,
          exists: !!data.exists,
          tokenIssued: !!data.deviceToken,
        });

        // The activation endpoint also returns the CMS-assigned mode. Apply
        // it here so a device that booted offline (cloudMode fallback, empty
        // cache) still opens the correct assigned screen once the backend is
        // reachable — without waiting for a reboot.
        const modeInfo = await applyDeviceModePayload(data);
        if (modeInfo && effectActive) {
          setDeviceModeInfo(modeInfo);
          if (modeInfo.exists && modeInfo.activated) {
            const target = deviceModeInfoToAppMode(modeInfo);
            const current = await getAppMode();
            if (current !== target) await selectAppMode(target, false);
          }
        }

        if (data.activated) {
          if (data.deviceToken) {
            const [currentToken, currentExpiryText] = await Promise.all([
              AsyncStorage.getItem('@signage_device_token'),
              AsyncStorage.getItem('@signage_device_token_expiry'),
            ]);
            const currentExpiry = Number(currentExpiryText || 0);
            // Refresh the device token for authenticated media downloads.
            if (!currentToken || currentExpiry <= Date.now() + 5 * 60 * 1000) {
              await AsyncStorage.setItem('@signage_device_token', data.deviceToken);
              await AsyncStorage.setItem('@signage_device_token_expiry', String(Date.now() + Number(data.deviceTokenExpiresIn || 3600) * 1000));
            }
          }
          // Device is activated in cloud - save to local storage
          if (!effectActive) return;
          await setDeviceActivated(true);
          if (effectActive) {
            setDeviceActivatedState(true);
            setDeviceLockReason(null);
          }
          console.log('=== Device activated, setting state to true ===');
        } else {
          if (!effectActive) return;
          await AsyncStorage.removeItem('@signage_device_token');
          await AsyncStorage.removeItem('@signage_device_token_expiry');
          // Device not activated in cloud (admin may have deleted it) - clear local storage
          await setDeviceActivated(false);
          if (effectActive) {
            setDeviceActivatedState(false);
            setDeviceLockReason(String(data?.deactivatedReason || 'not_activated'));
          }
          console.log('=== Device not activated, setting state to false ===');
        }
      } catch (error) {
        console.error('Failed to check device activation from cloud:', error);
        // If cloud check fails, fall back to local storage (offline mode).
        // A provisioned device (cached mode record says activated) must NOT
        // fall back to the legacy local flag — that flag is only written by
        // the cloudMode path and is false for LAN/USB-managed devices, which
        // produced false lock screens on offline boots.
        const provisioned = deviceModeInfoRef.current?.exists === true && deviceModeInfoRef.current?.activated === true;
        if (provisioned) {
          if (effectActive) {
            setDeviceActivatedState(true);
            setDeviceLockReason(null);
          }
          return;
        }
        const locallyActivated = await isDeviceActivated();
        if (effectActive) setDeviceActivatedState(locallyActivated);
      } finally {
        checkInProgress = false;
      }
    };

    // Check immediately
    checkActivation();

    // The activation screen has no authenticated socket, so poll it quickly
    // after an admin activates the device. Active players get a socket event
    // for deactivation; the poll is only a fallback for socket drops, so a
    // 5-minute cadence is enough (was 60s — ~667 DB reads/sec at 40k devices).
    const interval = setInterval(checkActivation, deviceActivated ? 300000 : 5000);

    return () => {
      effectActive = false;
      activationRequestController?.abort();
      clearInterval(interval);
    };
  }, [appMode, deviceActivated, deviceModeInfo?.exists, deviceModeInfo?.activated]);

  // APK Update Check — runs for every cloud-connected device (cloudMode or any
  // CMS-activated managed mode) so LAN/USB/Admin devices also get updates.
  useEffect(() => {
    const managedActive = !!deviceModeInfo && deviceModeInfo.exists && deviceModeInfo.activated;
    if (appMode !== 'cloudMode' && !managedActive) return;

    const checkForUpdates = async () => {
      try {
        const cloudService = (await import('../services/cloudService')).default;
        const updateInfo = await cloudService.checkForUpdate();

        if (updateInfo?.maintenance) {
          setMaintenanceInfo({ visible: updateInfo.maintenance.enabled, message: updateInfo.maintenance.message });
        }

        if (updateInfo && updateInfo.hasUpdate && updateInfo.apkUrl) {
          console.log('=== Update available ===', updateInfo);
          setUpdatePopup({
            visible: true,
            latestVersion: updateInfo.latestVersion,
            apkUrl: updateInfo.apkUrl,
            forceUpdate: !!updateInfo.forceUpdate,
          });
        }
      } catch (error) {
        console.error('Failed to check for updates:', error);
      }
    };

    // Check immediately on mount
    checkForUpdates();

    // Check every 5 minutes
    const interval = setInterval(checkForUpdates, 5 * 60 * 1000);

    return () => clearInterval(interval);
  }, [appMode, deviceModeInfo]);

  const handleUpdate = async () => {
    if (!updatePopup.apkUrl) return;

    setDownloading(true);
    setDownloadProgress(0);

    try {
      const apkPath = `${RNFS.DownloadDirectoryPath}/update.apk`;
      const downloadOptions = {
        fromUrl: updatePopup.apkUrl,
        toFile: apkPath,
        progress: (res: any) => {
          const progress = (res.bytesWritten / res.contentLength) * 100;
          setDownloadProgress(progress);
        },
        progressDivider: 1,
      };

      await RNFS.downloadFile(downloadOptions).promise;

      console.log('=== APK downloaded successfully ===');

      // Install the APK
      const { InstallApk } = NativeModules;
      if (InstallApk) {
        await InstallApk.install(apkPath);
        console.log('=== APK installation started ===');
      } else {
        Alert.alert('Error', 'Install module not available');
      }
    } catch (error) {
      console.error('Failed to download/install APK:', error);
      Alert.alert('Error', 'Failed to download update. Please try again.');
      setDownloading(false);
    }
  };

  const handleCancelUpdate = () => {
    // Force updates are non-dismissible — the device must update to continue.
    if (updatePopup.forceUpdate) return;
    setUpdatePopup({ visible: false, latestVersion: '', apkUrl: '', forceUpdate: false });
    setDownloading(false);
    setDownloadProgress(0);
  };

  const selectAppMode = async (mode: AppMode, isManualChange = true) => {
    resettingModeRef.current = false;
    // Manual screen switches are disabled for every CMS-managed device —
    // the assigned mode decides the screen. Only legacy devices without a
    // CMS mode record may switch freely. Enforcement calls
    // (isManualChange=false) always pass through. Initial setup (appMode
    // still null) is exempt so first-time mode selection keeps working.
    if (isManualChange && appMode) {
      const info = deviceModeInfoRef.current;
      if (!info) return; // assignment unknown — do not switch blindly
      if (info.exists !== false) return;
    }
    try {
      await saveAppMode(mode);
    } catch (error) {
      // Native mode storage is written before AsyncStorage, so keep this
      // session moving if the JS storage layer temporarily fails.
      console.warn('Could not persist app mode in AsyncStorage:', error);
    }
    setAppMode(mode);
    setConfig(null);
    if (mode !== 'cloudMode') {
      clearPlaybackOverride('cloud-config');
    }
    setMediaVersion((version) => version + 1);
    // Player initialization follows appMode and performs cache/config setup;
    // changing modes itself should not wait for network or storage work.
    // Heartbeat keeps running in every managed mode so the CMS always knows
    // the device is alive.
  };

  const returnToModeSelection = useCallback(async () => {
    if (resettingModeRef.current) return;
    resettingModeRef.current = true;
    try {
      await resetAppMode();
    } catch (error) {
      console.warn("Could not clear saved mode before returning to setup:", error);
    } finally {
      clearPlaybackOverride("cloud-config");
      setShowModeSelection(false);
      setConfig(null);
      setDeviceActivatedState(null);
      setLicenseInput("");
      setLicenseStatus("License required. Enter key to activate.");
      setAppMode(null);
    }
  }, []);

  const openAdminPanel = (view: "access" | "cms" | "adminCms", options: { openedByBack?: boolean } = {}) => {
    setAdminInitialView(view);
    setShowAdmin(true);
    adminOpenedByBackRef.current = !!options.openedByBack;
    if (view === "cms") {
      lastTvBackPressAtRef.current = 0;
    }
  };

  const closeAdminPanel = () => {
    setShowAdmin(false);
    adminOpenedByBackRef.current = false;
    lastTvBackPressAtRef.current = 0;
  };

  const handleTvBackAction = useCallback(() => {
    // Update popup sits above everything — Back dismisses it first so the
    // remote can cancel without needing to DPAD-focus the Cancel button.
    if (maintenanceInfo.visible) return true;
    if (updatePopup.visible) {
      if (updatePopup.forceUpdate) return true;
      setUpdatePopup({ visible: false, latestVersion: '', apkUrl: '', forceUpdate: false });
      setDownloading(false);
      setDownloadProgress(0);
      return true;
    }

    if ((appMode === "cloudMode" && deviceActivated === false) ||
      (appMode === "tvMode" && licenseReady && !licensed)) {
      returnToModeSelection().catch(() => undefined);
      return true;
    }

    // AdminOnlyScreen handles its own first Back (CMS -> URL entry) and then
    // returns to mode selection. Do not cover it with the player overlay.
    if (appMode === "adminOnlyMode") return false;

    if (showUsbSettings) {
      setShowUsbSettings(false);
      return true;
    }

    if (showAdmin) {
      closeAdminPanel();
      return true;
    }

    if (showModeSelection) {
      setShowModeSelection(false);
      return true;
    }

    // Show mode selection screen on back button press
    setShowModeSelection(true);
    return true;
  }, [appMode, deviceActivated, licenseReady, licensed, returnToModeSelection, showAdmin, showUsbSettings, showModeSelection, updatePopup.visible, updatePopup.forceUpdate, maintenanceInfo.visible]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", handleTvBackAction);
    return () => subscription.remove();
  }, [handleTvBackAction]);

  // The mode-selection overlay (opened with the TV remote BACK button) must
  // not stay on screen forever — auto-hide it after 8 seconds in every mode
  // (usb / lan / cloud) so playback is not blocked accidentally.
  useEffect(() => {
    if (!showModeSelection) {
      // Panel unmounts without a blur event — reset so the next open
      // gets a fresh 8s auto-close timer.
      setSecretInputFocused(false);
      return;
    }
    if (secretInputFocused) return;
    const timer = setTimeout(() => setShowModeSelection(false), 8_000);
    return () => clearTimeout(timer);
  }, [showModeSelection, secretInputFocused]);

  useEffect(() => {
    if (!showAdmin || adminInitialView !== "access" || !adminOpenedByBackRef.current) return;
    const timer = setTimeout(() => {
      if (!adminOpenedByBackRef.current) return;
      setShowAdmin(false);
      adminOpenedByBackRef.current = false;
      lastTvBackPressAtRef.current = 0;
    }, QR_BACK_AUTO_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [adminInitialView, showAdmin]);

  useEffect(() => {
    const nativeDeviceModule = (NativeModules as any)?.DeviceIdModule;
    if (!nativeDeviceModule) return;
    const emitter = new NativeEventEmitter(nativeDeviceModule);
    const sub = emitter.addListener("tvRemoteKey", (event: any) => {
      const eventType = String(event?.eventType || "").toLowerCase();
      const keyAction = Number(event?.eventKeyAction ?? -1);
      if (keyAction !== -1 && keyAction !== 1) return;
      // USB settings must remain reachable while CMS Only is enabled, even when no
      // USB/storage media is currently active. Otherwise the user cannot turn it off.
      // Do not open USB/Storage settings while the activation screen is being
      // completed. Some TV remotes emit a directional event immediately after
      // OK/Center, which previously opened this panel just after activation.
      // Only open USB settings when on PlayerScreen (tvMode)
      // Accept multiple event types for OK button (center, enter, select, ok)
      // USB settings is a local feature, so license check not required for LAN mode
      const isOkButton = eventType === "center" || eventType === "enter" || eventType === "select" || eventType === "ok";
      // Log all events in tvMode to debug
      if (appMode === "tvMode" && !showAdmin && !showUsbSettings) {
        console.log("TV Remote Event:", { eventType, keyAction, isOkButton });
      }
      if (
        appMode === "tvMode" && licensed && ready && isOkButton &&
        !showAdmin && !showUsbSettings && !showModeSelection
      ) {
        setShowUsbSettings(true);
        return;
      }
      // DOWN key = rotate screen, but ONLY while the player itself is on
      // screen (no USB settings, admin/CMS panel, mode selection, lock or
      // boot screens) and only on tvMode (USB/LAN) devices. Cloud mode is
      // excluded because the server config owns orientation there.
      if (eventType === "down") {
        const now = Date.now();
        if (now - lastRemoteRotateAtRef.current < 400) return;
        lastRemoteRotateAtRef.current = now;
        if (appMode !== "tvMode" || !playerScreenActiveRef.current) return;
        setOrientationOverride((prev) => {
          const current = prev || screenOrientationRef.current;
          const idx = SCREEN_ORIENTATIONS.indexOf(current);
          const next = SCREEN_ORIENTATIONS[(idx + 1) % SCREEN_ORIENTATIONS.length];
          void AsyncStorage.setItem(SCREEN_ORIENTATION_KEY, next);
          // Keep the in-memory config in sync so the USB settings panel and
          // any other config.orientation readers show the rotated value.
          setConfig((currentConfig: any) =>
            currentConfig && typeof currentConfig === "object"
              ? { ...currentConfig, orientation: next }
              : currentConfig
          );
          return next;
        });
        return;
      }
      if (eventType !== "back" || appMode === "adminOnlyMode") return;
      handleTvBackAction();
    });
    return () => {
      sub.remove();
    };
  }, [handleTvBackAction, licensed, ready, showAdmin, showUsbSettings, showModeSelection, appMode]);

  useEffect(() => {
    offlineNoticeRef.current = offlineNotice;
  }, [offlineNotice]);

  useEffect(() => {
    const unsubscribe = sourceManagerRef.current.subscribe((snapshot) => {
      sourceSnapshotRef.current = snapshot;
      console.log(
        "[USB_SOURCE]",
        JSON.stringify({
          activeSource: snapshot.activeSource,
          usbMounted: snapshot.usbMounted,
          usbHasPlayableMedia: snapshot.usbHasPlayableMedia,
          usbMountPath: snapshot.usbMountPath,
          usbPlaylistSize: snapshot.usbPlaylist.length,
          usbSuppressed: snapshot.usbSuppressed,
        })
      );
      setSourceSnapshot(snapshot);
      if (snapshot.activeSource === "USB" && snapshot.usbPlaylist.length) {
        playbackControllerRef.current.playUsbPlaylist(snapshot.usbPlaylist);
        return;
      }
      playbackControllerRef.current.stopUsbPlayback();
    });
    return () => {
      unsubscribe();
      playbackControllerRef.current.stopUsbPlayback();
      clearPlaybackOverride("usb");
    };
  }, []);

  useEffect(() => {
    if (!isUsbModuleAvailable()) return;

    let mounted = true;
    const unsubscribeConversion = subscribeDocumentConversionProgress((progress) => {
      if (documentConversionHideTimerRef.current) {
        clearTimeout(documentConversionHideTimerRef.current);
        documentConversionHideTimerRef.current = null;
      }
      const percent = Math.max(0, Math.min(100, Math.round(progress.percent)));
      setDocumentConversionState({ visible: true, percent, message: progress.message });
      if (percent >= 100) {
        documentConversionHideTimerRef.current = setTimeout(() => {
          setDocumentConversionState((current) => ({ ...current, visible: false }));
          documentConversionHideTimerRef.current = null;
        }, 900);
      }
    });
    const applyUsbState = async (incomingState?: any) => {
      try {
        // USB/storage playback gate — single source of truth in
        // deviceModeService.isUsbPlaybackAllowed:
        //   usb: always; lan: local hybrid (USB priority + CMS fallback);
        //   legacy: allowed; cloud/adminOnly: never.
        if (!isUsbPlaybackAllowed(deviceModeInfoRef.current)) {
          if (!mounted) return;
          sourceManagerRef.current.onUsbState({
            mounted: false,
            usbMounted: false,
            hasPlayableMedia: false,
            mountPath: "",
            mountPaths: [],
            playlist: [],
          });
          return;
        }
        const permissionGranted = await ensureUsbMediaReadPermissions();
        console.log("[USB_PERM]", permissionGranted ? "granted" : "denied-scan-anyway");
        const state = incomingState || (await refreshUsbState());
        // Use the physical USB state, not the OEM-specific broadcast action.
        // Some Google/Smart TVs report a different action name (or only a
        // periodic scan), while usbMounted remains reliable on every scan.
        // A plugged drive enables USB playback; removal immediately restores
        // CMS-only playback, regardless of whether the drive has media yet.
        // Once the user picks CMS-only/USB-priority manually (USB settings
        // panel or embedded CMS toggle) the auto rule stops overriding it.
        const nextCmsOnlyPlayback = cmsOnlyManualRef.current ? cmsOnlyPlaybackRef.current : !state?.usbMounted;
        if (cmsOnlyPlaybackRef.current !== nextCmsOnlyPlayback) {
          cmsOnlyPlaybackRef.current = nextCmsOnlyPlayback;
          setCmsOnlyPlayback(nextCmsOnlyPlayback);
          void AsyncStorage.setItem(CMS_ONLY_PLAYBACK_KEY, String(nextCmsOnlyPlayback));
        }
        const playbackState = await getUsbStateForPlayback(state);
        console.log("[USB_REFRESH]", JSON.stringify(playbackState));
        if (!mounted) return;
        sourceManagerRef.current.onUsbState(playbackState);
        void warmUsbPlaybackCache(state).then((cachedState) => {
          if (!mounted || !cachedState) return;
          void getUsbStateForPlayback(cachedState).then((nextState) => {
            if (!mounted) return;
            sourceManagerRef.current.onUsbState(nextState);
          });
        });
      } catch {
        // ignore USB refresh errors
      }
    };

    const unsubscribeUsb = subscribeUsbState((state) => {
      void applyUsbState(state);
    });

    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void applyUsbState();
      }
    });

    void applyUsbState();

    return () => {
      mounted = false;
      unsubscribeUsb();
      unsubscribeConversion();
      if (documentConversionHideTimerRef.current) clearTimeout(documentConversionHideTimerRef.current);
      appStateSub.remove();
    };
  }, []);

  const pushDiagnosticEvent = (type: string, message: string) => {
    diagnosticEventsRef.current = [
      ...diagnosticEventsRef.current,
      {
        time: new Date().toISOString(),
        type: String(type || "runtime"),
        message: String(message || "").slice(0, 240),
      },
    ].slice(-MAX_DIAGNOSTIC_EVENTS);
  };

  const reportRuntimeError = (message: string, detail = "", source = "runtime") => {
    pushDiagnosticEvent(source, detail ? `${message} | ${detail}` : message);
    if (errorClearTimerRef.current) {
      clearTimeout(errorClearTimerRef.current);
      errorClearTimerRef.current = null;
    }
    const silent = source === "player";
    const friendlyMessage =
      source === "player"
        ? String(message || "Playback error")
        : "Something went wrong. Player will try to recover.";
    const friendlyDetail = detail ? String(detail) : "";

    if (!silent) {
      setLastError({
        message: friendlyMessage,
        detail: friendlyDetail,
        source,
        time: new Date().toISOString(),
        silent,
      });
    } else {
      setLastError((current) => (current?.source === "player" ? null : current));
    }
    if (socket?.connected) {
      socket.emit("device-error", {
        deviceId: deviceIdRef.current,
        type: source,
        message: detail ? `${message} | ${detail}` : message,
      });
    }
    if (!silent) {
      errorClearTimerRef.current = setTimeout(() => {
        setLastError(null);
        errorClearTimerRef.current = null;
      }, 20000);
    }
  };

  async function clearRuntimePlaybackData() {
    // Intentionally do not clear AsyncStorage license keys.
    const mediaPath = `${RNFS.DocumentDirectoryPath}/media`;
    const configPath = `${RNFS.DocumentDirectoryPath}/config.json`;
    if (await RNFS.exists(mediaPath)) {
      await RNFS.unlink(mediaPath);
    }
    if (await RNFS.exists(configPath)) {
      await RNFS.unlink(configPath);
    }
  }

  function clearNativeVideoCache() {
    try {
      (NativeModules as any)?.DeviceIdModule?.clearVideoCache?.();
    } catch {
      // ignore native cache cleanup errors
    }
  }

  async function clearRuntimeCacheOnly() {
    clearNativeVideoCache();
    const mediaPath = getActiveMediaCachePaths().directory;
    const cachePath = RNFS.CachesDirectoryPath;
    if (await RNFS.exists(mediaPath)) {
      await RNFS.unlink(mediaPath);
    }
    if (cachePath && (await RNFS.exists(cachePath))) {
      const entries = await RNFS.readDir(cachePath);
      await Promise.allSettled(entries.map((entry) => RNFS.unlink(entry.path)));
    }
  }

  async function clearRuntimeTransientCache() {
    const cachePath = RNFS.CachesDirectoryPath;
    if (!cachePath) return;
    if (!(await RNFS.exists(cachePath))) return;
    const entries = await RNFS.readDir(cachePath);
    await Promise.allSettled(entries.map((entry) => RNFS.unlink(entry.path)));
  }

  async function clearPersistedPlaybackState() {
    try {
      const keys = await AsyncStorage.getAllKeys();
      const playbackKeys = keys.filter((key) => String(key || "").startsWith("playback:"));
      if (playbackKeys.length) {
        await AsyncStorage.multiRemove(playbackKeys);
      }
    } catch {
      // ignore cleanup errors
    }
  }

  function resetRuntimePlaybackSnapshots() {
    playbackBySectionRef.current = {};
    playbackStatsRef.current = {
      ...playbackStatsRef.current,
      playbackChanges: 0,
      lastTitle: "",
      lastSection: 0,
      lastUpdatedAt: new Date().toISOString(),
    };
    if (socket?.connected && lastMetaRef.current) {
      socket.emit("device-health", {
        deviceId: deviceIdRef.current,
        appState: "playback-reset",
        meta: {
          ...lastMetaRef.current,
          currentPlaybackBySection: {},
        },
      });
    }
  }

  function normalizePlaybackTimeline(raw: any) {
    const sections = raw?.sections && typeof raw.sections === "object" ? raw.sections : {};
    const next: Record<number, any> = {};
    for (const [key, value] of Object.entries(sections)) {
      const section = Number(key || 0);
      if (!section) continue;
      next[section] = value;
    }
    return next;
  }

  function mergePlaybackTimeline(section: number, timeline: any) {
    if (!section || !timeline) return;
    setSectionPlaybackTimeline((current) => ({
      ...current,
      [section]: timeline,
    }));
  }

  async function clearRuntimeDeepData() {
    clearNativeVideoCache();
    await resetMediaRuntimeState({ clearListCache: true, clearPlaybackOverride: true });
    await clearUsbPlaybackCache();
    await clearPersistedPlaybackState();
    resetRuntimePlaybackSnapshots();
    setSectionPlaybackTimeline({});
    setUploadProcessingBySection({});
    setUploadCountsBySection({});
    setPlaylistSyncAt(0);
    setContentResetVersion((prev) => prev + 1);
    setSectionMediaVersion({ 1: 0, 2: 0, 3: 0 });

    try {
      const keys = await AsyncStorage.getAllKeys();
      const removeKeys = keys.filter((key) => !PRESERVED_ASYNC_KEYS.has(String(key || "")));
      if (removeKeys.length) {
        await AsyncStorage.multiRemove(removeKeys);
      }
    } catch {
      // ignore AsyncStorage cleanup errors
    }

    await Promise.allSettled([
      clearRuntimePlaybackData(),
      clearRuntimeTransientCache(),
      unlinkPathIfExists(`${RNFS.DocumentDirectoryPath}/media`),
      unlinkPathIfExists(`${RNFS.DocumentDirectoryPath}/usb-cache`),
      unlinkPathIfExists(`${RNFS.DocumentDirectoryPath}/config.json`),
      unlinkPathIfExists(`${RNFS.DocumentDirectoryPath}/manifest.json`),
      unlinkPathIfExists(`${RNFS.DocumentDirectoryPath}/list-cache.json`),
      unlinkPathIfExists(RNFS.CachesDirectoryPath),
      unlinkPathIfExists((RNFS as any).TemporaryDirectoryPath || ""),
      unlinkPathIfExists((RNFS as any).ExternalCachesDirectoryPath || ""),
    ]);

    try {
      await clearEmbeddedCmsState();
    } catch {
      // ignore native embedded CMS cleanup errors
    }
  }

  /**
   * Clears only content derived from CMS uploads. This deliberately does not
   * touch config.json, AsyncStorage, USB media/cache, or Android permissions.
   * It is used by the CMS Clear Uploaded Media command, so clearing content is
   * instant and does not require an app restart.
   */
  async function clearRuntimeUploadedMedia() {
    playbackControllerRef.current.stopInstantStream();
    await resetMediaRuntimeState({ clearListCache: true, clearPlaybackOverride: true });
    resetRuntimePlaybackSnapshots();
    setSectionPlaybackTimeline({});
    setUploadProcessingBySection({});
    setUploadCountsBySection({});
    setPlaylistSyncAt(0);
    setContentResetVersion((prev) => prev + 1);
    setSectionMediaVersion({ 1: 0, 2: 0, 3: 0 });
    await clearRuntimeCacheOnly();
  }

  function bumpSectionMediaVersion(section?: number) {
    const safeSection = Number(section || 0);
    if (!safeSection || safeSection < 1 || safeSection > 3) return;
    setSectionMediaVersion((current) => ({
      ...current,
      [safeSection]: Number(current?.[safeSection] || 0) + 1,
    }));
  }

  const refreshPlayerMediaImmediately = async (section?: number) => {
    await resetMediaRuntimeState({ clearListCache: true });
    if (section && section >= 1 && section <= 3) {
      mergePlaybackTimeline(section, {
        section,
        syncAt: Date.now(),
        cycleId: `local-${String(section)}-${Date.now()}`,
      });
      bumpSectionMediaVersion(section);
      return;
    }
    await clearPersistedPlaybackState();
    resetRuntimePlaybackSnapshots();
    setContentResetVersion((prev) => prev + 1);
    setPlaylistSyncAt(Date.now());
    setMediaVersion((prev) => prev + 1);
  };

  const finalizePlayerMediaRefresh = async (section?: number) => {
    await syncMedia({
      force: true,
      forceHard: true,
      pruneStaleNow: true,
    });
    await clearRuntimeTransientCache();
    await clearOldCachedMediaExceptActive();
    lastMediaSyncAtRef.current = new Date().toISOString();
    if (section && section >= 1 && section <= 3) {
      bumpSectionMediaVersion(section);
      return;
    }
    setMediaVersion((prev) => prev + 1);
  };

  async function clearOldCachedMediaExceptActive() {
    try {
      const cachePaths = getActiveMediaCachePaths();
      const manifestPath = cachePaths.manifest;
      const listPath = cachePaths.list;
      const keepSet = new Set<string>();

      if (await RNFS.exists(listPath)) {
        try {
          const rawList = await RNFS.readFile(listPath, "utf8");
          const list = JSON.parse(rawList || "[]");
          if (Array.isArray(list)) {
            for (const item of list) {
              if (!item || typeof item !== "object") continue;
              const localPath = String(item.localPath || "").trim();
              if (localPath) keepSet.add(localPath);
            }
          }
        } catch {
          // ignore
        }
      }

      if (await RNFS.exists(manifestPath)) {
        try {
          const raw = await RNFS.readFile(manifestPath, "utf8");
          const manifest = JSON.parse(raw || "{}");
          if (manifest && typeof manifest === "object") {
            for (const key of Object.keys(manifest)) {
              const entry = manifest[key];
              const localPath = String(entry?.localPath || "").trim();
              if (localPath) keepSet.add(localPath);
            }
          }
        } catch {
          // ignore
        }
      }

      const filesRoot = cachePaths.files;
      if (!(await RNFS.exists(filesRoot))) return;
      const entries = await RNFS.readDir(filesRoot);
      let removedCount = 0;
      let removedBytes = 0;
      await Promise.allSettled(
        entries.map(async (entry) => {
          const fullPath = String(entry?.path || "");
          if (!fullPath) return;
          if (keepSet.has(fullPath)) return;
          try {
            removedBytes += Number(entry?.size || 0);
            await RNFS.unlink(fullPath);
            removedCount += 1;
          } catch {
            // ignore
          }
        })
      );
      if (removedCount > 0) {
        console.log(
          "Cache cleanup: removed",
          removedCount,
          "file(s),",
          Math.round(removedBytes / (1024 * 1024)),
          "MB"
        );
      } else {
        console.log("Cache cleanup: no stale files to remove");
      }
    } catch {
      // ignore cleanup errors
    }
  }

  useEffect(() => {
    let mounted = true;
    if (!ENABLE_AUTO_CLEAR_ON_BOOT) {
      setBootReady(true);
      return () => {
        mounted = false;
      };
    }

    const triggerAppReload = () => {
      try {
        const rn = require("react-native");
        if (rn?.NativeModules?.DeviceIdModule?.restartApp) {
          rn.NativeModules.DeviceIdModule.restartApp();
          return true;
        }
        if (rn?.NativeModules?.RNRestart?.Restart) {
          rn.NativeModules.RNRestart.Restart();
          return true;
        }
        if (rn?.DevSettings?.reload) {
          rn.DevSettings.reload();
          return true;
        }
      } catch (_e) {
      }
      return false;
    };

    const autoClearOnBoot = async () => {
      try {
        const markerRaw = await AsyncStorage.getItem(AUTO_CLEAR_BOOT_MARKER_KEY);
        const markerTs = Number(markerRaw || 0);
        const recentMarker =
          Number.isFinite(markerTs) &&
          markerTs > 0 &&
          Date.now() - markerTs < AUTO_CLEAR_BOOT_LOOP_GUARD_MS;

        if (recentMarker) {
          await AsyncStorage.removeItem(AUTO_CLEAR_BOOT_MARKER_KEY);
          if (mounted) setBootReady(true);
          return;
        }

        await AsyncStorage.setItem(
          AUTO_CLEAR_BOOT_MARKER_KEY,
          String(Date.now())
        );

        await clearRuntimePlaybackData();

        const reloaded = triggerAppReload();
        if (!reloaded) {
          await AsyncStorage.removeItem(AUTO_CLEAR_BOOT_MARKER_KEY);
          if (mounted) setBootReady(true);
        }
      } catch (_e) {
        try {
          await AsyncStorage.removeItem(AUTO_CLEAR_BOOT_MARKER_KEY);
        } catch {
        }
        if (mounted) setBootReady(true);
      }
    };

    autoClearOnBoot();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const ErrorUtils = (globalThis as any)?.ErrorUtils;
    if (!ErrorUtils?.setGlobalHandler) return;

    const prevHandler = ErrorUtils.getGlobalHandler ? ErrorUtils.getGlobalHandler() : null;
    ErrorUtils.setGlobalHandler((error: any, isFatal?: boolean) => {
      const message = String(error?.message || error || "Unknown JS error");
      reportRuntimeError(message, isFatal ? "fatal" : "non-fatal", "js");
      if (__DEV__ && typeof prevHandler === "function") {
        prevHandler(error, isFatal);
      }
    });

    return () => {
      if (typeof prevHandler === "function") {
        ErrorUtils.setGlobalHandler(prevHandler);
      }
    };
  }, []);

  useEffect(() => {
    const nativeDeviceModule = (NativeModules as any)?.DeviceIdModule;
    if (!nativeDeviceModule) return;
    startEmbeddedCmsServer();
    // Reset the in-memory CMS command when React reloads; pause must never
    // survive a reload or app restart.
    nativeDeviceModule.resetPlayerControlSession?.();
    setPlayerPaused(false);
    const emitter = new NativeEventEmitter(nativeDeviceModule);
    const sub = emitter.addListener("apkUpdateProgress", (payload: any) => {
      const status = String(payload?.status || "").trim();
      const message = String(payload?.message || "").trim();
      const percent = Math.max(0, Math.min(100, Number(payload?.percent || 0)));
      const detail = String(payload?.detail || "").trim();
      pushDiagnosticEvent("apk-update", detail ? `${status}: ${detail}` : `${status}: ${message}`);
      setApkUpdateState({
        status,
        message: message || "Updating app...",
        percent,
        visible: status !== "hidden",
      });
      if (status === "error" && detail) {
        reportRuntimeError("APK update failed", detail, "apk-update");
      }
    });
    return () => {
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (!bootReady) return;
    let mounted = true;
    let loaded = false;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;

    const persistHandled = async () => {
      try {
        await AsyncStorage.setItem(
          SPECIAL_PERMISSION_FLOW_KEY,
          JSON.stringify(specialPermissionHandledRef.current)
        );
      } catch {
      }
    };

    const markHandledFromStatus = (returnedFrom: "" | "manageAllFiles" | "overlay" = "") => {
      const status = getSpecialAppPermissionStatus();
      let changed = false;

      // Returning from Android settings is not proof that the user granted
      // all-files access. Only persist the handled state after it is granted,
      // otherwise Main storage/TvAd remains unreadable on the next scan.
      if (status.manageAllFiles) {
        if (!specialPermissionHandledRef.current.manageAllFiles) {
          specialPermissionHandledRef.current.manageAllFiles = true;
          changed = true;
        }
      }
      if (status.overlay || returnedFrom === "overlay") {
        if (!specialPermissionHandledRef.current.overlay) {
          specialPermissionHandledRef.current.overlay = true;
          changed = true;
        }
      }

      if (changed) {
        void persistHandled();
      }

      return status;
    };

    const promptMissingSpecialPermission = () => {
      if (!loaded || !mounted) return;
      if (specialPermissionPromptInFlightRef.current) return;
      const status = markHandledFromStatus();
      if (
        (status.manageAllFiles || specialPermissionHandledRef.current.manageAllFiles) &&
        (status.overlay || specialPermissionHandledRef.current.overlay)
      ) {
        return;
      }

      specialPermissionPromptInFlightRef.current = true;
      setTimeout(() => {
        try {
          if (!status.manageAllFiles && !specialPermissionHandledRef.current.manageAllFiles) {
            specialPermissionActivePromptRef.current = "manageAllFiles";
            openNextMissingSpecialPermission(0);
          } else if (!status.overlay && !specialPermissionHandledRef.current.overlay) {
            specialPermissionActivePromptRef.current = "overlay";
            openOverlayPermissionSettings();
          } else if (mounted) {
            specialPermissionPromptInFlightRef.current = false;
          }
        } catch {
          specialPermissionPromptInFlightRef.current = false;
        }
      }, 500);
    };

    const loadHandledState = async () => {
      try {
        const raw = await AsyncStorage.getItem(SPECIAL_PERMISSION_FLOW_KEY);
        const parsed = JSON.parse(String(raw || "{}"));
        specialPermissionHandledRef.current = {
          manageAllFiles: !!parsed?.manageAllFiles,
          overlay: !!parsed?.overlay,
        };
      } catch {
      }
      loaded = true;
      markHandledFromStatus();
      promptMissingSpecialPermission();
    };

    void loadHandledState();

    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        if (settleTimer) clearTimeout(settleTimer);
        settleTimer = setTimeout(() => {
          const returnedFrom = specialPermissionActivePromptRef.current;
          specialPermissionActivePromptRef.current = "";
          specialPermissionPromptInFlightRef.current = false;
          const hadAllFilesAccess = specialPermissionHandledRef.current.manageAllFiles;
          const status = markHandledFromStatus(returnedFrom);
          promptMissingSpecialPermission();
          // All-files access just got granted: USB OTG files were SELinux-
          // blocked before, so rescan and force the player to reload its
          // playlist instead of staying on the black screen until reboot.
          if (!hadAllFilesAccess && status.manageAllFiles && isUsbPlaybackAllowed(deviceModeInfoRef.current)) {
            void (async () => {
              try {
                const raw = await refreshUsbState();
                const playbackState = await getUsbStateForPlayback(raw);
                sourceManagerRef.current.onUsbState(playbackState);
                setMediaVersion((version) => version + 1);
              } catch {
              }
            })();
          }
        }, 1200);
      }
    });

    return () => {
      mounted = false;
      if (settleTimer) clearTimeout(settleTimer);
      appStateSub.remove();
    };
  }, [bootReady]);

  useEffect(() => {
    const nativeDeviceModule = (NativeModules as any)?.DeviceIdModule;
    if (!nativeDeviceModule) return;
    const emitter = new NativeEventEmitter(nativeDeviceModule);
    const sub = emitter.addListener("embeddedCmsEvent", async (event: any) => {
      try {
        const type = String(event?.type || "").trim();
        const payload = event?.payload ? JSON.parse(String(event.payload)) : {};
        if (type === "config-updated") {
          sourceManagerRef.current.onCmsUpdate();
          // Embedded CMS sends the exact config that was just saved. Applying
          // it directly makes ticker changes immediate on every TV and avoids
          // briefly falling back to an older on-disk cache if localhost is busy.
          if (payload?.config && typeof payload.config === "object") {
            setConfig(payload.config);
            setSectionPlaybackTimeline(normalizePlaybackTimeline(payload.config?.playbackTimeline));
            lastConfigSyncAtRef.current = new Date().toISOString();
            return;
          }
          const loadedConfig = await loadConfig(setConfig);
          setSectionPlaybackTimeline(normalizePlaybackTimeline(loadedConfig?.playbackTimeline));
          lastConfigSyncAtRef.current = new Date().toISOString();
          return;
        }
        if (type === "media-updated") {
          sourceManagerRef.current.onCmsUpdate();
          playbackControllerRef.current.stopInstantStream();
          const section = Number(payload?.section || 0);
          if (section && payload?.timeline) {
            mergePlaybackTimeline(section, payload.timeline);
          }
          await refreshPlayerMediaImmediately(section);
          void finalizePlayerMediaRefresh(section);
          return;
        }
        if (type === "emergency-alert-triggered") {
          void applyEmergencyAlert(payload || {});
          return;
        }
        if (type === "emergency-alert-cleared") {
          clearEmergencyAlertState(false);
          return;
        }
        if (type === "play-now") {
          sourceManagerRef.current.onCmsUpdate();
          const section = Number(payload?.section || 1);
          const streamUrl = String(payload?.streamUrl || payload?.stream_url || "").trim();
          const localUri = String(payload?.localUri || payload?.local_uri || "").trim();
          const playbackUri = localUri || streamUrl;
          if (!playbackUri) return;
          if (!localUri) {
            void clearRuntimeCacheOnly();
          }
          setPrioritySection(section);
          playbackControllerRef.current.playInstantStream({
            name: String(payload?.name || "streaming-upload.mp4"),
            originalName: String(payload?.name || "streaming-upload.mp4"),
            section,
            url: streamUrl || playbackUri,
            remoteUrl: playbackUri,
            localPath: String(payload?.localPath || ""),
            type: "media",
            size: Number(payload?.size || 0),
            mtimeMs: Number(payload?.mtimeMs || Date.now()),
          });
          setContentResetVersion((prev) => prev + 1);
          setPlaylistSyncAt(Date.now());
          bumpSectionMediaVersion(section);
          return;
        }
        if (type === "device-command") {
          const action = String(payload?.action || "").trim();
          if (action === "set-player-paused") {
            setPlayerPaused(payload?.paused === true);
            return;
          }
          if (action === "open-usb-settings") {
            setShowUsbSettings(true);
            return;
          }
          if (action === "toggle-cms-only") {
            const cmsOnly = payload?.cmsOnly !== false;
            // Same path as the USB settings panel: persist the choice, mark
            // it manual so the USB auto-rule stops overriding it, and let the
            // cmsOnlyPlayback effect push it into the source manager.
            cmsOnlyManualRef.current = true;
            cmsOnlyPlaybackRef.current = cmsOnly;
            setCmsOnlyPlayback(cmsOnly);
            await AsyncStorage.multiSet([
              [CMS_ONLY_PLAYBACK_KEY, String(cmsOnly)],
              [CMS_ONLY_MANUAL_KEY, "true"],
            ]);
            return;
          }
          if (action === "force-sync" || action === "refresh-content" || action === "refresh") {
            sourceManagerRef.current.onCmsUpdate();
            await refreshPlayerMediaImmediately();
            void finalizePlayerMediaRefresh();
            return;
          }
          if (action === "deep-clear-data") {
            await clearRuntimeDeepData();
            if (nativeDeviceModule?.restartApp) {
              nativeDeviceModule.restartApp();
            } else {
              const { DevSettings } = require("react-native");
              DevSettings.reload();
            }
            return;
          }
          if (action === "clear-uploaded-media") {
            await clearRuntimeUploadedMedia();
            sourceManagerRef.current.onCmsUpdate();
            await refreshPlayerMediaImmediately();
            void finalizePlayerMediaRefresh();
            return;
          }
          if (action === "clear-cache-and-playback") {
            await clearRuntimeUploadedMedia();
            await clearPersistedPlaybackState();
            await clearRuntimeCacheOnly();
            sourceManagerRef.current.onCmsUpdate();
            await refreshPlayerMediaImmediately();
            void finalizePlayerMediaRefresh();
            return;
          }
          if (nativeDeviceModule?.executeDeviceCommand) {
            await nativeDeviceModule.executeDeviceCommand(
              action,
              JSON.stringify(payload || {})
            );
          }
          return;
        }
      } catch {
      }
    });
    return () => {
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (!bootReady) return;
    let mounted = true;
    const initLicense = async () => {
      try {
        const nativeDeviceModule = (NativeModules as any)?.DeviceIdModule;
        const deviceId = String(nativeDeviceModule?.getDeviceId?.() || "").trim();
        deviceIdRef.current = deviceId || "unknown";
        if (!mounted) return;
        setLicenseDeviceId(deviceId || "unknown");

        // [DEPRECATED — kept for reference, do not re-enable]
        // Legacy Vercel license-key flow (licenseService.ts →
        // nva-signageplayertv-licences.vercel.app) is retired. Activation is
        // now owned solely by the cloud CMS device record (mode + activated
        // flag, with purchased-license expiry synced onto the device).
        // Old code, disabled:
        //   let storedLicense = { deviceId: "", licenseKey: "" };
        //   let active = false;
        //   for (let attempt = 0; attempt < LICENSE_INIT_RETRY_COUNT; attempt += 1) {
        //     storedLicense = await readStoredLicense();
        //     if (storedLicense.licenseKey) setLicenseInput(storedLicense.licenseKey);
        //     active = deviceId ? await hasLocalActivationForDevice(deviceId) : false;
        //     if (active) break;
        //     const hasStoredKeyForDevice = storedLicense.deviceId === deviceId && !!storedLicense.licenseKey;
        //     if (hasStoredKeyForDevice) { active = true; break; }
        //     if (attempt < LICENSE_INIT_RETRY_COUNT - 1) await wait(LICENSE_INIT_RETRY_DELAY_MS);
        //   }

        // Cloud-managed devices (mode assigned + activated in the CMS) are
        // licensed — the device record is the license. Covers first boot when
        // the mode cache was still empty during this init pass.
        const managedModeInfo = await getCachedDeviceModeInfo();
        const active = !!(managedModeInfo?.exists && managedModeInfo.activated);

        if (!mounted) return;
        setLicensed(!!active);
        setLicenseActivated(!!active);
        setLicenseStatus(
          active
            ? "Device activated. Starting player..."
            : "License required. Enter key to activate."
        );
      } catch (_e) {
        if (!mounted) return;
        setLicensed(false);
        setLicenseStatus("Unable to read device id.");
      } finally {
        if (mounted) setLicenseReady(true);
      }
    };
    initLicense();
    return () => {
      mounted = false;
    };
  }, [bootReady]);

  useEffect(() => {
    if (!bootReady) return;
    let mounted = true;

    const inspectPendingApkUpdate = async () => {
      try {
        const raw = await AsyncStorage.getItem(APK_UPDATE_PENDING_KEY);
        if (!raw || !mounted) return;
        const pending = JSON.parse(String(raw || "{}"));
        const requestedAt = Number(pending?.requestedAt || 0);
        const previousVersion = String(pending?.previousVersion || "").trim();
        const apkUrl = String(pending?.apkUrl || "").trim();

        if (
          !requestedAt ||
          Date.now() - requestedAt > APK_UPDATE_PENDING_MAX_AGE_MS
        ) {
          await AsyncStorage.removeItem(APK_UPDATE_PENDING_KEY);
          return;
        }

        const nativeDeviceModule = (NativeModules as any)?.DeviceIdModule;
        const currentVersion = String(nativeDeviceModule?.getAppVersion?.() || "").trim();
        if (!currentVersion || !previousVersion || currentVersion === previousVersion) {
          return;
        }

        pendingApkUpdateSuccessRef.current = {
          apkUrl,
          previousVersion,
          currentVersion,
          requestedAt,
          reportedAt: new Date().toISOString(),
        };
        await AsyncStorage.removeItem(APK_UPDATE_PENDING_KEY);
      } catch (_e) {
      }
    };

    inspectPendingApkUpdate();
    return () => {
      mounted = false;
    };
  }, [bootReady]);

  // [DEPRECATED] Legacy license-key activation — no UI calls this anymore.
  // const onActivateLicense = async () => {
  //   if (licenseBusy) return;
  //   setLicenseBusy(true);
  //   const result = await activateDeviceWithKey(licenseDeviceId, licenseInput);
  //   setLicenseBusy(false);
  //   setLicenseStatus(result.message);
  //   if (result.success) {
  //     setLicenseInput(String(licenseInput || "").trim().toUpperCase());
  //     setLicenseActivated(true);
  //     setLicensed(true);
  //     setReady(false);
  //   }
  // };

  // On TV devices, focus the key field as soon as the activation view becomes
  // available. This makes typing possible without an extra navigation step.
  useEffect(() => {
    if (!licenseReady || licensed) return;
    // Google TV sometimes ignores the first focus request while RN is mounting.
    // Retry briefly so Android TV and Google TV both land on the key field.
    const timers = [120, 400, 900].map((delay) =>
      setTimeout(() => licenseInputRef.current?.focus(), delay)
    );
    return () => timers.forEach(clearTimeout);
  }, [licenseReady, licensed]);

  useEffect(() => {
    // Cloud mode has its own device activation and local config snapshot; it
    // must initialize offline playback even when this APK has no LAN license.
    // Admin Only is a management surface, not a player. It must not start
    // the LAN CMS, media sync, or license-gated playback lifecycle.
    if (!bootReady || !licenseReady || appMode === 'adminOnlyMode' || (!licensed && appMode !== 'cloudMode')) return;
    let isMounted = true;
    let watchdogTimer: ReturnType<typeof setInterval> | null = null;
    let healthTimer: ReturnType<typeof setInterval> | null = null;
    let networkRecoveryTimer: ReturnType<typeof setInterval> | null = null;
    let networkQualityTimer: ReturnType<typeof setInterval> | null = null;
    let selfHealTimer: ReturnType<typeof setInterval> | null = null;
    let cacheGuardTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setInterval> | null = null;
    let offlineNoticeTimer: ReturnType<typeof setInterval> | null = null;
    let deferredStartTimer: ReturnType<typeof setTimeout> | null = null;
    let initRetryTimer: ReturnType<typeof setTimeout> | null = null;
    let mediaUpdateTimer: ReturnType<typeof setTimeout> | null = null;
    let initInProgress = false;
    let reconnectMissCount = 0;
    let lastWatchdogTick = Date.now();
    const setConnectTexts = (subtitle: string, status: string) => {
      if (!isMounted) return;
      setConnectSubtitleText(subtitle);
      setConnectStatusText(status);
    };

    function safeRestartApp(reason: string) {
      if (socket?.connected) {
        socket.emit("device-error", {
          deviceId: deviceIdRef.current,
          type: "restart",
          message: `App restart triggered: ${reason}`,
        });
      }
      console.log("Restarting app:", reason);
      try {
        const rn = require("react-native");
        if (rn?.NativeModules?.DeviceIdModule?.restartApp) {
          rn.NativeModules.DeviceIdModule.restartApp();
          return;
        }
        if (rn?.NativeModules?.RNRestart?.Restart) {
          rn.NativeModules.RNRestart.Restart();
          return;
        }
        if (rn?.DevSettings?.reload) {
          rn.DevSettings.reload();
          return;
        }
      } catch (e) {
        console.log("Restart failed", e);
      }
    }

    const startDisconnectRecovery = (_reason: string) => {
      // Offline-first mode: do not auto-restart app on CMS disconnect.
      // Player should continue using cached config/media.
    };

    const clearDisconnectRecovery = () => {
      // no-op in offline-first mode
    };

    const startWatchdog = () => {
      if (watchdogTimer) return;
      lastWatchdogTick = Date.now();
      watchdogTimer = setInterval(() => {
        const now = Date.now();
        const delta = now - lastWatchdogTick;
        lastWatchdogTick = now;
        if (delta > WATCHDOG_INTERVAL_MS + WATCHDOG_STALL_MS) {
          safeRestartApp(`js-stall ${delta}ms`);
        }
      }, WATCHDOG_INTERVAL_MS);
    };

    const stopWatchdog = () => {
      if (!watchdogTimer) return;
      clearInterval(watchdogTimer);
      watchdogTimer = null;
    };

    const checkAndRecoverNetwork = () => {
      try {
        const nativeDeviceModule = (NativeModules as any)?.DeviceIdModule;
        if (!nativeDeviceModule?.getNetworkState) return;

        const networkState = nativeDeviceModule.getNetworkState() || {};
        const hasInternet = !!networkState?.internet;
        const connected = !!networkState?.connected;
        if (hasInternet || connected) {
          offlineNoticeDismissedRef.current = false;
          if (offlineNoticeRef.current) setOfflineNotice("");
          return;
        }

        setConnectTexts(
          "Internet OFF detected. Running offline",
          "Offline mode"
        );

        if (!offlineNoticeDismissedRef.current) {
          setOfflineNotice("Internet not connected. Running in offline mode.");
        }

        if (ENABLE_AUTO_WIFI_RECOVERY && nativeDeviceModule?.tryRecoverInternet) {
          const recovery = nativeDeviceModule.tryRecoverInternet();
          emitDeviceHealth("network-recovery", { networkState, recovery });
        } else {
          emitDeviceHealth("network-recovery", { networkState, recovery: null });
        }
      } catch (e) {
        console.log("Network recovery check failed", e);
      }
    };

    const startNetworkRecoveryLoop = () => {
      if (!ENABLE_NETWORK_RECOVERY_LOOP) return;
      if (networkRecoveryTimer) return;
      checkAndRecoverNetwork();
      networkRecoveryTimer = setInterval(() => {
        checkAndRecoverNetwork();
      }, NETWORK_RECOVERY_INTERVAL_MS);
    };

    const stopNetworkRecoveryLoop = () => {
      if (!networkRecoveryTimer) return;
      clearInterval(networkRecoveryTimer);
      networkRecoveryTimer = null;
    };

    const refreshOfflineNotice = () => {
      try {
        const nativeDeviceModule = (NativeModules as any)?.DeviceIdModule;
        if (!nativeDeviceModule?.getNetworkState) return;
        const networkState = nativeDeviceModule.getNetworkState() || {};
        const hasInternet = !!networkState?.internet;
        const connected = !!networkState?.connected;
        if (hasInternet || connected) {
          offlineNoticeDismissedRef.current = false;
          if (offlineNoticeRef.current) setOfflineNotice("");
          return;
        }
        if (!offlineNoticeDismissedRef.current) {
          setOfflineNotice("Internet not connected. Running in offline mode.");
        }
      } catch {
      }
    };

    const startOfflineNoticeLoop = () => {
      if (offlineNoticeTimer) return;
      refreshOfflineNotice();
      offlineNoticeTimer = setInterval(refreshOfflineNotice, OFFLINE_NOTICE_POLL_MS);
    };

    const stopOfflineNoticeLoop = () => {
      if (!offlineNoticeTimer) return;
      clearInterval(offlineNoticeTimer);
      offlineNoticeTimer = null;
    };

    const pingServer = async (serverUrl: string, timeoutMs: number) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const start = Date.now();
      try {
        const res = await fetch(`${serverUrl}/ping?ts=${Date.now()}`, {
          method: "GET",
          signal: controller.signal,
          headers: { "Cache-Control": "no-cache", Pragma: "no-cache" },
        });
        const latency = Date.now() - start;
        return res?.ok ? latency : null;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };

    const assessNetworkQuality = async () => {
      const server = getServer();
      if (!server) return;
      const latency = await pingServer(server, NETWORK_QUALITY_VERY_SLOW_MS + 1500);
      let quality = "good";
      if (latency === null) {
        quality = "offline";
      } else if (latency > NETWORK_QUALITY_VERY_SLOW_MS) {
        quality = "very-slow";
      } else if (latency > NETWORK_QUALITY_SLOW_MS) {
        quality = "slow";
      }

      if (quality !== networkQualityRef.current) {
        networkQualityRef.current = quality;
      }

      if (quality === "offline") {
        setDownloadConcurrencyOverride(0);
      } else if (quality === "very-slow") {
        setDownloadConcurrencyOverride(1);
      } else if (quality === "slow") {
        setDownloadConcurrencyOverride(2);
      } else {
        setDownloadConcurrencyOverride(null);
      }
    };

    const startNetworkQualityLoop = () => {
      if (networkQualityTimer) return;
      assessNetworkQuality();
      networkQualityTimer = setInterval(() => {
        assessNetworkQuality();
      }, NETWORK_QUALITY_CHECK_INTERVAL_MS);
    };

    const stopNetworkQualityLoop = () => {
      if (!networkQualityTimer) return;
      clearInterval(networkQualityTimer);
      networkQualityTimer = null;
      setDownloadConcurrencyOverride(null);
    };

    const startSelfHealSyncLoop = () => {
      if (selfHealTimer) return;
      selfHealTimer = setInterval(async () => {
        if (!socket?.connected && !USE_EMBEDDED_CMS) return;
        try {
          const configLoaded = await loadConfig(setConfig);
          if (!configLoaded) {
            emitDeviceError("self-heal-config", "Config refresh failed");
            return;
          }
          await syncMedia();
          emitDeviceHealth("self-heal-sync");
        } catch (e) {
          emitDeviceError("self-heal-sync", String((e as any)?.message || e));
        }
      }, SELF_HEAL_SYNC_INTERVAL_MS);
    };

    const stopSelfHealSyncLoop = () => {
      if (!selfHealTimer) return;
      clearInterval(selfHealTimer);
      selfHealTimer = null;
    };

    const startCacheGuardLoop = () => {
      if (cacheGuardTimer) return;
      cacheGuardTimer = setInterval(async () => {
        try {
          await pruneCacheIfLow(CACHE_MIN_FREE_BYTES);
        } catch {
          // Cache guard failures must not crash the player loop.
        }
      }, CACHE_GUARD_INTERVAL_MS);
    };

    const stopCacheGuardLoop = () => {
      if (!cacheGuardTimer) return;
      clearInterval(cacheGuardTimer);
      cacheGuardTimer = null;
    };

    const resetSocketConnection = () => {
      try {
        if (socket) {
          socket.removeAllListeners();
          socket.disconnect();
        }
      } catch {
      }
      socket = null;
      socketUrlRef.current = "";
    };

    const startReconnectLoop = () => {
      if (USE_EMBEDDED_CMS) return;
      if (reconnectTimer) return;
      reconnectTimer = setInterval(async () => {
        if (!isMounted || initInProgress) return;
        if (socket?.connected) {
          reconnectMissCount = 0;
          return;
        }
        try {
          const restoredUrl = await restoreServerFromStorage();
          const preferredUrl = restoredUrl || socketUrlRef.current || getServer();
          reconnectMissCount += 1;
          if (
            socket &&
            !socket.connected &&
            reconnectMissCount <= 2 &&
            (!preferredUrl || preferredUrl === socketUrlRef.current)
          ) {
            socket.connect();
            return;
          }
          const discoveredUrl = preferredUrl || (await findCMS());
          if (
            discoveredUrl &&
            socket &&
            socketUrlRef.current &&
            discoveredUrl !== socketUrlRef.current
          ) {
            resetSocketConnection();
          } else if (socket && reconnectMissCount >= 3) {
            resetSocketConnection();
          }
        } catch {
        }
        await init();
      }, RECONNECT_RETRY_INTERVAL_MS);
    };

    const stopReconnectLoop = () => {
      if (!reconnectTimer) return;
      clearInterval(reconnectTimer);
      reconnectTimer = null;
    };

    const scheduleInitRetry = () => {
      if (initRetryTimer) return;
      initRetryTimer = setTimeout(() => {
        initRetryTimer = null;
        if (isMounted) init();
      }, INIT_RETRY_DELAY_MS);
    };

    const emitDeviceHealth = (appState: string, meta: any = null) => {
      if (!socket?.connected) return;
      socket.emit("device-health", {
        deviceId: deviceIdRef.current,
        appState,
        meta,
      });
    };

    const emitDeviceError = (type: string, message: string) => {
      if (!socket?.connected) return;
      socket.emit("device-error", {
        deviceId: deviceIdRef.current,
        type,
        message,
      });
    };

    const collectDeviceMeta = async (
      extra: Record<string, any> = {},
      options: { forceStorageScan?: boolean } = {}
    ) => {
      const nativeDeviceModule = (NativeModules as any)?.DeviceIdModule;
      let storageStats = { freeBytes: 0, totalBytes: 0 };
      let appVersion = "";

      try {
        if (nativeDeviceModule?.getStorageStats) {
          storageStats = nativeDeviceModule.getStorageStats() || storageStats;
        }
      } catch {
      }

      try {
        if (nativeDeviceModule?.getAppVersion) {
          appVersion = String(nativeDeviceModule.getAppVersion() || "");
        }
      } catch {
      }

      let deviceName = "";
      try {
        if (nativeDeviceModule?.getDeviceName) {
          deviceName = String(nativeDeviceModule.getDeviceName() || "");
        }
      } catch {
      }

      const now = Date.now();
      const shouldRefreshStorage =
        !!options.forceStorageScan ||
        now - Number(deviceMetaCacheRef.current.at || 0) > DEVICE_META_CACHE_MS;
      if (shouldRefreshStorage) {
        // Multiple socket/status requests may ask for a snapshot at once. They
        // share one scan instead of traversing the same folders repeatedly.
        if (!deviceMetaScanRef.current) {
          deviceMetaScanRef.current = Promise.all([
            getPathSizeSafe(`${RNFS.DocumentDirectoryPath}/media`),
            getPathSizeSafe(`${RNFS.DocumentDirectoryPath}/config.json`),
            getPathSizeSafe(RNFS.CachesDirectoryPath),
          ])
            .then(([mediaBytes, configBytes, cacheBytes]) => {
              deviceMetaCacheRef.current = {
                at: Date.now(),
                mediaBytes,
                configBytes,
                cacheBytes,
              };
            })
            .finally(() => {
              deviceMetaScanRef.current = null;
            });
        }
        await deviceMetaScanRef.current;
      }

      const {
        mediaBytes,
        configBytes,
        cacheBytes,
      } = deviceMetaCacheRef.current;

      return {
        appVersion,
        deviceName,
        licensed,
        server: getServer(),
        currentPlaybackBySection: playbackBySectionRef.current,
        recentDiagnostics: diagnosticEventsRef.current,
        lastConfigSyncAt: lastConfigSyncAtRef.current,
        lastMediaSyncAt: lastMediaSyncAtRef.current,
        playbackStats: playbackStatsRef.current,
        mediaBytes,
        configBytes,
        cacheBytes,
        freeBytes: Number(storageStats?.freeBytes || 0),
        totalBytes: Number(storageStats?.totalBytes || 0),
        playbackSource: sourceSnapshotRef.current.activeSource,
        cmsOnlyMode: sourceSnapshotRef.current.cmsOnlyMode,
        usb: {
          mounted: sourceSnapshotRef.current.usbMounted,
          hasPlayableMedia: sourceSnapshotRef.current.usbHasPlayableMedia,
          sourceType: sourceSnapshotRef.current.usbSourceType,
          mountPath: sourceSnapshotRef.current.usbMountPath,
          playlistCount: sourceSnapshotRef.current.usbPlaylist.length,
        },
        ...extra,
      };
    };

    const emitDeviceHealthSnapshot = async (
      appState: string,
      extra: Record<string, any> = {},
      options: { forceStorageScan?: boolean } = {}
    ) => {
      const cacheSummary = await getCacheSummary();
      const meta = await collectDeviceMeta({
        mediaCacheSummary: cacheSummary,
        ...extra,
      }, options);
      lastMetaRef.current = meta;
      const modeInfo = deviceModeInfoRef.current;
      setEmbeddedRuntimeInfo({
        deviceId: deviceIdRef.current,
        appState,
        // Omit until the mode record resolves — the native side preserves
        // the previous cmsLocked value for missing keys.
        ...(modeInfo ? { mode: modeInfo.mode || "", cmsLocked: !isEmbeddedCmsAllowed(modeInfo) } : {}),
        meta,
      });
      emitDeviceHealth(appState, meta);
    };

    const onClearData = async () => {
      console.log("Clear data command received");

      try {
        resetRuntimePlaybackSnapshots();
        await clearRuntimeDeepData();

        console.log("Data cleared");
        await emitDeviceHealthSnapshot("deep-clear-data", {
          preservedIdentity: true,
        }, { forceStorageScan: true });
        const { DevSettings } = require("react-native");
        DevSettings.reload();
      } catch (e) {
        console.log("Clear failed", e);
        emitDeviceError("clear-data", `Clear failed: ${String((e as any)?.message || e)}`);
      }
    };

    const onClearCache = async () => {
      try {
        await clearRuntimeCacheOnly();
        await emitDeviceHealthSnapshot("clear-cache", {}, { forceStorageScan: true });
        await syncMedia({ force: true, blockUntilCachedSmallBytes: SMALL_CACHE_BLOCK_BYTES });
        if (isMounted) {
          setMediaVersion((prev) => prev + 1);
        }
      } catch (e) {
        emitDeviceError("clear-cache", `Clear cache failed: ${String((e as any)?.message || e)}`);
      }
    };

    const onDeepClearData = async () => {
      try {
        await clearRuntimeDeepData();
        await emitDeviceHealthSnapshot("deep-clear-data", {
          preservedIdentity: true,
        }, { forceStorageScan: true });
        safeRestartApp("deep clear data command");
      } catch (e) {
        emitDeviceError("deep-clear-data", `Deep clear failed: ${String((e as any)?.message || e)}`);
      }
    };

    const onClearUploadedMedia = async () => {
      try {
        await clearRuntimeUploadedMedia();
        sourceManagerRef.current.onCmsUpdate();
        await refreshPlayerMediaImmediately();
        await finalizePlayerMediaRefresh();
        await emitDeviceHealthSnapshot("uploaded-media-cleared", {
          preservedConfiguration: true,
          preservedPermissions: true,
        }, { forceStorageScan: true });
      } catch (e) {
        emitDeviceError("clear-uploaded-media", `Clear uploaded media failed: ${String((e as any)?.message || e)}`);
      }
    };

    const onRenameDevice = async (payload: any) => {
      try {
        const nextName = String(payload?.deviceName || "").trim();
        if (!nextName) return;
        const nativeDeviceModule = (NativeModules as any)?.DeviceIdModule;
        if (nativeDeviceModule?.setDeviceName) {
          nativeDeviceModule.setDeviceName(nextName);
          await emitDeviceHealthSnapshot("device-name-updated", {
            deviceName: nextName,
          });
        }
      } catch (e) {
        emitDeviceError("rename-device", `Rename failed: ${String((e as any)?.message || e)}`);
      }
    };

    const onGenericDeviceCommand = async (payload: any) => {
      const action = String(payload?.action || "").trim();
      try {
        if (action === "force-sync" || action === "refresh-content" || action === "refresh") {
          await refreshPlayerMediaImmediately();
          await finalizePlayerMediaRefresh();
          await emitDeviceHealthSnapshot(`command-${action}`, { action });
          return;
        }
        if (action === "deep-clear-data") {
          await onDeepClearData();
          return;
        }
        if (action === "clear-uploaded-media") {
          await onClearUploadedMedia();
          return;
        }
        const nativeDeviceModule = (NativeModules as any)?.DeviceIdModule;
        if (nativeDeviceModule?.executeDeviceCommand) {
          await nativeDeviceModule.executeDeviceCommand(
            action,
            JSON.stringify(payload || {})
          );
          await emitDeviceHealthSnapshot(`command-${action}`, { action, payload });
        }
      } catch (e) {
        emitDeviceError("device-command", `${action || "unknown"} failed: ${String((e as any)?.message || e)}`);
      }
    };

    const init = async () => {
      if (initInProgress) return;
      initInProgress = true;
      let initStage = "read-mode";
      try {
        // Check for cloud config first before embedded CMS
        const persistedMode = await getAppMode();
        initStage = "initialize-media-cache";
        await setMediaCacheMode(persistedMode === 'cloudMode' ? 'cloud' : 'lan');
        if (persistedMode === 'cloudMode') {
          console.log('=== INIT: Cloud config is active, loading from AsyncStorage ===');
          const [appliedConfig, latestConfig] = await Promise.all([
            AsyncStorage.getItem(CLOUD_APPLIED_CONFIG_KEY),
            AsyncStorage.getItem('@cloud_device_config'),
          ]);
          const cloudConfigStr = appliedConfig || latestConfig;
          const [latestVersionText, appliedVersionText] = await Promise.all([
            AsyncStorage.getItem('@cloud_config_version'),
            AsyncStorage.getItem(CLOUD_APPLIED_VERSION_KEY),
          ]);
          const latestVersion = Number(latestVersionText || 0);
          const appliedVersion = Number(appliedVersionText || 0);
          if (appliedConfig && latestConfig && latestVersion > appliedVersion) {
            await AsyncStorage.multiSet([
              [CLOUD_PENDING_CONFIG_KEY, latestConfig],
              [CLOUD_PENDING_VERSION_KEY, String(latestVersion)],
            ]);
            eventEmitter.emit('config:update', {
              config: JSON.parse(latestConfig),
              configVersion: latestVersion,
            });
          }
          if (cloudConfigStr) {
            const cloudConfig = JSON.parse(cloudConfigStr);
            if (cloudConfig && typeof cloudConfig === "object") {
              console.log('=== INIT: Loaded cloud config from storage ===');
              const deviceId = cloudService.getDeviceId();
              const activeCloudConfig = decorateCloudConfigForPlayback(cloudConfig, deviceId);
                lastAppliedCloudConfigRef.current = {
                  version: appliedVersion,
                  signature: JSON.stringify(activeCloudConfig),
                };
              setCloudConfigMediaUrls(getCloudConfigMediaUrls(cloudConfig));
              setConfig(activeCloudConfig);
              setSectionPlaybackTimeline(normalizePlaybackTimeline(cloudConfig?.playbackTimeline));
              lastConfigSyncAtRef.current = new Date().toISOString();

              // Set playback override from cloud config sections (incl. schedule profiles)
              const mediaItems = collectCloudConfigMediaItems(activeCloudConfig);
              if (mediaItems.length) {
                console.log('=== INIT: Setting playback override with media items:', mediaItems.length);
                setPlaybackOverride('cloud-config', mediaItems);
                // Resume any interrupted downloads and fill missing Cloud
                // cache entries whenever the TV starts with connectivity.
                void prefetchMediaItems(mediaItems).then(() => {
                  setMediaVersion((version) => version + 1);
                });
              }

              setReady(true);
              setConnectTexts("Cloud config loaded. Player is ready.", "Ready");
              return;
            }
          }
          // Never fall through to the embedded/LAN config while Cloud mode is selected.
          setReady(true);
          setConnectTexts("Waiting for cloud configuration", "Cloud mode");
          return;
        }

        if (USE_EMBEDDED_CMS) {
          initStage = "start-embedded-cms";
          startEmbeddedCmsServer();
          initStage = "restore-local-server";
          await restoreServerFromStorage();
          const localServer = getServer();
          deviceIdRef.current = String(
            (NativeModules as any)?.DeviceIdModule?.getDeviceId?.() || deviceIdRef.current
          );
          setConnectTexts(
            localServer
              ? `Local CMS ready at ${localServer}`
              : "Starting local TV CMS",
            "Local CMS"
          );
          initStage = "load-local-config";
          const loadedConfig = await loadConfig(setConfig);
          setSectionPlaybackTimeline(normalizePlaybackTimeline(loadedConfig?.playbackTimeline));
          if (loadedConfig) {
            lastConfigSyncAtRef.current = new Date().toISOString();
          }
          // Player goes live as soon as the local config is loaded. Media
          // sync keeps running in the background — no connecting spinner.
          if (isMounted) {
            setReady(true);
            setConnectTexts(
              localServer
                ? `Local CMS ready at ${localServer}`
                : "Starting local TV CMS",
              "Local CMS"
            );
          }
          initStage = "sync-local-media";
          await syncMedia({
            force: true,
            forceHard: true,
            blockUntilCachedSmallBytes: SMALL_CACHE_BLOCK_BYTES,
          });
          lastMediaSyncAtRef.current = new Date().toISOString();
          initStage = "report-local-health";
          await emitDeviceHealthSnapshot("ready", { ready: true }, { forceStorageScan: true });
          if (healthTimer) clearInterval(healthTimer);
          healthTimer = setInterval(async () => {
            try {
              await emitDeviceHealthSnapshot("ready", { ready: true });
            } catch {
              // Health reporting must never crash the player loop.
            }
          }, 15000);
          if (isMounted) {
            setConnectTexts("TV-hosted CMS is active. Player is ready.", "Ready");
          }
          return;
        }
        await restoreServerFromStorage();
        const restoredServer = getServer();
        const cachedConfig = await loadConfig(setConfig);
        // Cached config means the player can go live immediately; media sync
        // and CMS reconnect continue silently in the background.
        if (isMounted && cachedConfig) {
          setReady(true);
          setConnectTexts("Opening cached content", "Ready");
        }
        await syncMedia({ blockUntilCachedSmallBytes: SMALL_CACHE_BLOCK_BYTES });
        const cachedMedia = await hasCachedMedia();
        if (isMounted && (cachedConfig || cachedMedia)) {
          setConnectTexts(
            restoredServer
              ? "Saved CMS found. Opening cached content while reconnecting"
              : "CMS offline. Playing cached content",
            "Offline playback"
          );
          setReady(true);
        }
        if (ENABLE_NETWORK_RECOVERY_LOOP) checkAndRecoverNetwork();
        if (restoredServer) {
          setConnectTexts(`Reconnecting to saved CMS at ${restoredServer}`, "Reconnecting");
        } else {
          setConnectTexts("Scanning local network for CMS server", "Network scan running");
        }
        const url = restoredServer || (await findCMS());
        if (!url) {
          pushDiagnosticEvent("cms", "CMS not found. Using cached playback");
          console.log("No CMS found – using cached content if available");
          if (ENABLE_NETWORK_RECOVERY_LOOP) checkAndRecoverNetwork();
          if (isMounted) {
            if (cachedConfig || cachedMedia) {
              setConnectTexts(
                cachedConfig
                  ? "CMS offline. Playing cached content"
                  : "CMS not found. Playing cached content",
                "Offline playback"
              );
              setReady(true);
            } else {
              setConnectTexts("CMS not found. Showing empty player", "Offline");
              setReady(true);
            }
          }
          scheduleInitRetry();
          return;
        }

        const { DeviceIdModule } = NativeModules;
        const deviceId = await DeviceIdModule.getDeviceId();
        deviceIdRef.current = deviceId;
        setConnectTexts(
          `CMS found at ${url}. Opening secure socket`,
          "Connecting to server"
        );

        socket = io(url, {
          transports: ["websocket"],
          reconnection: true,
          reconnectionAttempts: Infinity,
          reconnectionDelay: 3000,
        });
        socketUrlRef.current = url;

        socket.on("connect", async () => {
          sourceManagerRef.current.setBrowserCmsActive(true);
          if (offlineNoticeRef.current) {
            setOfflineNotice("");
          }
          reconnectMissCount = 0;
          pushDiagnosticEvent("socket", `Connected to ${url}`);
          console.log("Connected:", deviceId);
          stopReconnectLoop();
          clearDisconnectRecovery();
          socket?.emit("register-device", deviceId);
          await emitDeviceHealthSnapshot("connected", { phase: "socket-connected" }, { forceStorageScan: true });
          setConnectTexts("Connected. Downloading device configuration", "Syncing config");

          const loadedConfig = await loadConfig(setConfig);
          setSectionPlaybackTimeline(normalizePlaybackTimeline(loadedConfig?.playbackTimeline));
          if (!loadedConfig) {
            emitDeviceError("config", "Config unavailable from server and local cache");
            setConnectTexts("Config unavailable. Retrying automatically", "Config retry");
            resetSocketConnection();
            // Keep the current (cached) playback alive — never drop back to
            // the connecting screen just because a config refresh failed.
            scheduleInitRetry();
            return;
          }
          lastConfigSyncAtRef.current = new Date().toISOString();
          emitDeviceHealth("syncing-config");
          setConnectTexts("Configuration received. Syncing media catalog", "Syncing media");
          const cachedMediaAvailable = await hasCachedMedia();
          if (cachedMediaAvailable && isMounted) {
            setConnectTexts("Playing cached content. Syncing in background", "Ready");
            setReady(true);
          }
          try {
            await syncMedia({
              force: true,
              forceHard: true,
              blockUntilCachedSmallBytes: SMALL_CACHE_BLOCK_BYTES,
            });
            lastMediaSyncAtRef.current = new Date().toISOString();
            await emitDeviceHealthSnapshot("syncing-media", {}, { forceStorageScan: true });
          } finally {
            if (isMounted) {
              setConnectTexts("Setup complete. Starting player", "Ready");
              setReady(true);
            }
          }

          if (healthTimer) clearInterval(healthTimer);
          healthTimer = setInterval(async () => {
            try {
              await emitDeviceHealthSnapshot("ready", { ready: true });
            } catch {
              // Health reporting must never crash the player loop.
            }
          }, 15000);

          if (pendingApkUpdateSuccessRef.current) {
            await emitDeviceHealthSnapshot("apk-update-success", {
              apkUpdate: {
                status: "success",
                ...pendingApkUpdateSuccessRef.current,
              },
            }, { forceStorageScan: true });
            pendingApkUpdateSuccessRef.current = null;
          }

          if (isMounted) setReady(true);
        });

        // Media update: refresh slideshow immediately, then sync/cache in background.
        socket.on("media-updated", (payload) => {
          sourceManagerRef.current.onCmsUpdate();
          const syncAt = Number(payload?.syncAt || 0);
          const section = Number(payload?.section || 0);
          if (section) {
            setPrioritySection(section);
          }
          if (section && payload?.timeline) {
            mergePlaybackTimeline(section, payload.timeline);
          }
          if (!section) {
            if (syncAt > Date.now()) {
              setPlaylistSyncAt(syncAt);
            } else {
              setPlaylistSyncAt(Date.now());
            }
          }
          emitDeviceHealth("media-updated-received");
          if (mediaUpdateTimer) clearTimeout(mediaUpdateTimer);
          mediaUpdateTimer = setTimeout(async () => {
            mediaUpdateTimer = null;
            try {
              await refreshPlayerMediaImmediately(section);
              await finalizePlayerMediaRefresh(section);
            } finally {
              await emitDeviceHealthSnapshot("media-updated-synced", {}, { forceStorageScan: true });
            }
          }, MEDIA_UPDATE_DEBOUNCE_MS);
        });

        // Config-only update should apply settings without restarting media playback.
        socket.on("config-updated", async () => {
          sourceManagerRef.current.onCmsUpdate();
          const loadedConfig = await loadConfig(setConfig);
          if (loadedConfig) {
            setSectionPlaybackTimeline(normalizePlaybackTimeline(loadedConfig?.playbackTimeline));
            lastConfigSyncAtRef.current = new Date().toISOString();
            emitDeviceHealth("config-updated");
          } else {
            emitDeviceError("config-updated", "Config refresh failed");
          }
        });

        socket.on("section-upload-status", (payload) => {
          const section = Number(payload?.section || 0);
          if (!section || section < 1 || section > 3) return;

          const status = String(payload?.status || "").toLowerCase();
          const message = String(payload?.message || "").trim();
          const total = Number(payload?.total || payload?.count || 0);
          const uploaded = Number(payload?.uploaded || payload?.done || 0);
          const countSuffix = total
            ? ` (${uploaded > 0 ? uploaded : total}/${total})`
            : "";

          if (status === "processing") {
            setPrioritySection(section);
            setUploadProcessingBySection((prev) => ({
              ...prev,
              [section]: `${message || "Uploading... Please wait."}${countSuffix}`,
            }));
            if (total > 0) {
              setUploadCountsBySection((prev) => ({
                ...prev,
                [section]: { uploaded, total },
              }));
            }
            return;
          }

          if (status === "ready") {
            setPrioritySection(section);
            setUploadProcessingBySection((prev) => ({
              ...prev,
              [section]: "Applying new media on device... Please wait.",
            }));
            if (total > 0) {
              setUploadCountsBySection((prev) => ({
                ...prev,
                [section]: { uploaded: total, total },
              }));
            }
            if (section >= 1 && section <= 3) {
              const existing = sectionRefreshTimersRef.current[section];
              if (existing) {
                clearTimeout(existing);
              }
              sectionRefreshTimersRef.current[section] = setTimeout(async () => {
                sectionRefreshTimersRef.current[section] = null;
                try {
                  await refreshPlayerMediaImmediately(section);
                  await syncMedia({
                    force: true,
                    forceHard: true,
                    blockUntilCachedSmallBytes: SMALL_CACHE_BLOCK_BYTES,
                    pruneStaleNow: true,
                  });
                  await clearRuntimeTransientCache();
                  await clearOldCachedMediaExceptActive();
                  lastMediaSyncAtRef.current = new Date().toISOString();
                  if (isMounted) {
                    bumpSectionMediaVersion(section);
                  }
                  setUploadProcessingBySection((prev) => {
                    const next = { ...prev };
                    delete next[section];
                    return next;
                  });
                  setUploadCountsBySection((prev) => {
                    const next = { ...prev };
                    delete next[section];
                    return next;
                  });
                  await emitDeviceHealthSnapshot("section-upload-ready", { section }, { forceStorageScan: true });
                } catch (_e) {
                  setUploadProcessingBySection((prev) => ({
                    ...prev,
                    [section]: "New media received, but device refresh failed. Retrying on next sync.",
                  }));
                }
              }, 400);
            }
            return;
          }

          if (status === "error") {
            setUploadProcessingBySection((prev) => ({
              ...prev,
              [section]: message || "Upload failed. Please try again.",
            }));
            setUploadCountsBySection((prev) => {
              const next = { ...prev };
              delete next[section];
              return next;
            });
            return;
          }
        });

        socket.on("clear-data", onClearData);
        socket.on("deep-clear-data", onDeepClearData);
        socket.on("clear-cache", onClearCache);
        socket.on("restart-app", () => safeRestartApp("manual restart command"));
        socket.on("rename-device", onRenameDevice);
        socket.on("device-command", onGenericDeviceCommand);
        socket.on("install-app-update", async (payload) => {
          try {
            const nativeDeviceModule = (NativeModules as any)?.DeviceIdModule;
            const rawApkUrl = String(payload?.apkUrl || "").trim();
            const serverBase = String(getServer() || "").trim();
            const apkUrl =
              rawApkUrl && /^https?:\/\//i.test(rawApkUrl)
                ? rawApkUrl
                : rawApkUrl && serverBase
                ? `${serverBase}${rawApkUrl.startsWith("/") ? rawApkUrl : `/${rawApkUrl}`}`
                : "";
            if (!apkUrl || !nativeDeviceModule?.installApkUpdate) {
              throw new Error("APK update not available");
            }
            const previousVersion = String(nativeDeviceModule?.getAppVersion?.() || "").trim();
            await AsyncStorage.setItem(
              APK_UPDATE_PENDING_KEY,
              JSON.stringify({
                apkUrl,
                previousVersion,
                requestedAt: Date.now(),
              })
            );
            await emitDeviceHealthSnapshot("install-app-update", {
              apkUrl,
              apkUpdate: {
                status: "installing",
                previousVersion,
                requestedAt: new Date().toISOString(),
              },
            }, { forceStorageScan: true });
            nativeDeviceModule.installApkUpdate(apkUrl);
          } catch (e) {
            emitDeviceError("install-app-update", String((e as any)?.message || e));
          }
        });
        socket.on("set-auto-reopen", (payload) => {
          try {
            const enabled = !!payload?.enabled;
            const { DeviceIdModule: NativeDeviceModule } = NativeModules;
            if (NativeDeviceModule?.setAutoReopenEnabled) {
              NativeDeviceModule.setAutoReopenEnabled(enabled);
              emitDeviceHealth("auto-reopen-updated", { enabled });
            }
          } catch (e) {
            emitDeviceError("auto-reopen", `Failed to update auto reopen: ${String((e as any)?.message || e)}`);
          }
        });
        socket.on("disconnect", (reason) => {
          sourceManagerRef.current.setBrowserCmsActive(false);
          pushDiagnosticEvent("socket", `Disconnected: ${String(reason)}`);
          setConnectTexts(
            `Connection lost (${String(reason)}). Continuing cached playback`,
            "Offline mode"
          );
          reconnectMissCount = 0;
          startReconnectLoop();
          startDisconnectRecovery(`disconnect:${String(reason)}`);
        });
        socket.on("connect_error", (err) => {
          sourceManagerRef.current.setBrowserCmsActive(false);
          pushDiagnosticEvent("socket", `Connect error: ${String(err?.message || "unknown")}`);
          if (ENABLE_NETWORK_RECOVERY_LOOP) checkAndRecoverNetwork();
          setConnectTexts(
            "Socket unavailable. Continuing cached playback",
            "Offline mode"
          );
          reconnectMissCount = Math.max(reconnectMissCount, 1);
          startReconnectLoop();
          emitDeviceError("connect-error", err?.message || "unknown");
          startDisconnectRecovery(`connect_error:${err?.message || "unknown"}`);
        });
      } catch (err) {
        console.error(`Init error during ${initStage}`, err);
        if (socket?.connected) {
          socket.emit("device-error", {
            deviceId: deviceIdRef.current,
            type: "init",
            message: String((err as any)?.message || err),
          });
        }
        setConnectTexts("Startup failed unexpectedly", "Recovery mode");
        if (isMounted && USE_EMBEDDED_CMS && appMode !== "cloudMode") {
          // Local playback should stay available while CMS/cache startup is
          // retried. A transient storage or service error must not trap the TV
          // on the connection spinner after license activation.
          setReady(true);
          scheduleInitRetry();
        } else if (isMounted) {
          setReady(false);
        }
      } finally {
        initInProgress = false;
      }
    };

    init();
    (Immersive as any).on();
    startWatchdog();
    startNetworkRecoveryLoop();
    startReconnectLoop();
    startOfflineNoticeLoop();
    deferredStartTimer = setTimeout(() => {
      startNetworkQualityLoop();
      startSelfHealSyncLoop();
      startCacheGuardLoop();
    }, STARTUP_DEFER_MS);

    return () => {
      isMounted = false;
      clearDisconnectRecovery();
      stopWatchdog();
      stopNetworkRecoveryLoop();
      stopNetworkQualityLoop();
      stopSelfHealSyncLoop();
      stopCacheGuardLoop();
      stopReconnectLoop();
      stopOfflineNoticeLoop();
      if (deferredStartTimer) {
        clearTimeout(deferredStartTimer);
        deferredStartTimer = null;
      }
      if (initRetryTimer) {
        clearTimeout(initRetryTimer);
        initRetryTimer = null;
      }
      if (mediaUpdateTimer) {
        clearTimeout(mediaUpdateTimer);
        mediaUpdateTimer = null;
      }
      if (offlineNoticeTimerRef.current) {
        clearTimeout(offlineNoticeTimerRef.current);
        offlineNoticeTimerRef.current = null;
      }
      if (healthTimer) {
        clearInterval(healthTimer);
        healthTimer = null;
      }
      if (socket) {
        socket.off("connect");
        socket.off("media-updated");
        socket.off("config-updated");
        socket.off("clear-data", onClearData);
        socket.off("deep-clear-data", onDeepClearData);
        socket.off("clear-cache", onClearCache);
        socket.off("restart-app");
        socket.off("rename-device", onRenameDevice);
        socket.off("device-command", onGenericDeviceCommand);
        socket.off("install-app-update");
        socket.off("set-auto-reopen");
        socket.off("section-upload-status");
        socket.off("disconnect");
        socket.off("connect_error");
        resetSocketConnection();
      }
      socketUrlRef.current = "";
    };
  }, [bootReady, licenseReady, licensed, appMode]);

  useEffect(() => {
    if (!config) return;
    try {
      const rawMb = Number(config?.cache?.videoMB || 0);
      const { DeviceIdModule: NativeDeviceModule } = NativeModules as any;
      if (!NativeDeviceModule?.setVideoCacheMaxBytes) return;
      const stats = NativeDeviceModule?.getStorageStats?.() || {};
      const freeBytes = Number(stats?.freeBytes || 0);
      const totalBytes = Number(stats?.totalBytes || 0);
      let adaptiveMb = Number.isFinite(rawMb) && rawMb > 0 ? rawMb : 128;
      if (totalBytes > 0 && totalBytes <= 4.5 * 1024 * 1024 * 1024) {
        adaptiveMb = Math.min(adaptiveMb, 128);
      }
      if (freeBytes > 0 && freeBytes <= 1.2 * 1024 * 1024 * 1024) {
        adaptiveMb = Math.min(adaptiveMb, 64);
      } else if (freeBytes > 0 && freeBytes <= 2.2 * 1024 * 1024 * 1024) {
        adaptiveMb = Math.min(adaptiveMb, 96);
      } else {
        adaptiveMb = Math.min(adaptiveMb, 160);
      }
      const bytes = Math.max(64, Math.round(adaptiveMb)) * 1024 * 1024;
      NativeDeviceModule.setVideoCacheMaxBytes(bytes);
    } catch {
    }
  }, [config]);

  useEffect(() => {
    // Soft throttle for non-priority sections to keep playback smooth.
    setNonPriorityThrottleMs(120);
  }, []);

  // Brand splash — first ~5s of every cold start shows the CMS-style brand
  // lockup. Fixed "NVAPlayer Signage" text — no network, identical on every device.
  const [splashDone, setSplashDone] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSplashDone(true), 5000);
    return () => clearTimeout(timer);
  }, []);

  if (!splashDone) {
    return <SplashScreen />;
  }

  if (!bootReady) {
    return (
      <View style={styles.connectRoot}>
        <View style={styles.bgGlowTop} />
        <View style={styles.bgGlowBottom} />
        <View style={styles.connectCard}>
          <Text style={styles.connectTitle}>Preparing Device</Text>
          <Text style={styles.connectSubtitle}>Clearing local data and restarting player...</Text>
        </View>
      </View>
    );
  }

  if (!setupReady) {
    return (
      <View style={styles.connectRoot}>
        <Text style={styles.connectTitle}>Preparing app...</Text>
      </View>
    );
  }

  if (!appMode) {
    // No local mode picker anymore — the CMS owns the mode decision. An
    // unresolved device lands on the Device ID + support lock page.
    return <DeviceActivationScreen reason={deviceLockReason} />;
  }

  // Cloud-managed device that is unregistered or not yet activated → lock
  // page with Device ID and support info.
  if (deviceModeInfo && (!deviceModeInfo.exists || deviceModeInfo.activated === false)) {
    return <DeviceActivationScreen reason={deviceLockReason || (deviceModeInfo.exists ? 'deactivated' : 'not_registered')} />;
  }

  // Cloud mode - use CloudPlayerScreen (no embedded CMS, cloud only)
  if (appMode === "cloudMode") {
    // Show activation screen if device is not activated
    if (deviceActivated === false) {
      return <DeviceActivationScreen reason={deviceLockReason} />;
    }

    // Show loading while checking activation
    if (deviceActivated === null) {
      return (
        <View style={styles.connectRoot}>
          <View style={styles.bgGlowTop} />
          <View style={styles.bgGlowBottom} />
          <View style={styles.connectCard}>
            <Text style={styles.connectTitle}>Checking Device Activation</Text>
            <Text style={styles.connectSubtitle}>Verifying device authorization...</Text>
          </View>
        </View>
      );
    }

    // Cloud scheduling: resolve the active schedule profile here. This branch
    // returns before the LAN schedule-resolution code below, so CloudPlayerScreen
    // must receive the resolved config (with __scheduleRuntime) itself.
    const scheduledCloudConfig = config
      ? resolveScheduledConfig(config, new Date(scheduleClockTick))
      : null;
    const cloudPlaybackConfig = scheduledCloudConfig?.config
      ? {
          ...scheduledCloudConfig.config,
          __scheduleRuntime: {
            enabled: scheduledCloudConfig.enabled,
            active: !!scheduledCloudConfig.activeEntry || config?.schedule?.fallbackMode === 'config',
            activeEntryId: String(scheduledCloudConfig.activeEntry?.id || ""),
          },
        }
      : config;

    return (
      <PlayerErrorBoundary onError={(error) => reportRuntimeError(error.message, String(error))}>
        <CloudPlayerScreen
          config={cloudPlaybackConfig}
          setConfig={setConfig}
          mediaVersion={mediaVersion}
          scheduleClockTick={scheduleClockTick}
          emergencyAlert={emergencyAlert}
          playerPaused={playerPaused}
          setPlayerPaused={setPlayerPaused}
          sourceSnapshot={sourceSnapshot}
          cmsOnlyPlayback={true}
          uploadProcessingBySection={uploadProcessingBySection}
          uploadCountsBySection={uploadCountsBySection}
          playlistSyncAt={playlistSyncAt}
          contentResetVersion={contentResetVersion}
          sectionMediaVersion={sectionMediaVersion}
          sectionPlaybackTimeline={sectionPlaybackTimeline}
          lastError={lastError}
          setLastError={setLastError}
          apkUpdateState={apkUpdateState}
          setApkUpdateState={setApkUpdateState}
          documentConversionState={documentConversionState}
          setDocumentConversionState={setDocumentConversionState}
          playbackControllerRef={playbackControllerRef}
          sourceManagerRef={sourceManagerRef}
          reportRuntimeError={reportRuntimeError}
          onPlaybackError={reportCloudPlaybackError}
          onPlaybackSuccess={reportCloudPlaybackOk}
          expiryInfo={deviceExpiryInfo}
          onClearEmergencyAlert={() => clearEmergencyAlertState(true)}
        />
        <OfflineGuard />
        {showModeSelection && appMode && (
          <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 9999 }}>
            <ModeSelectionScreen
              currentMode={appMode}
              deviceMode={deviceModeInfo?.exists === false ? undefined : deviceModeInfo?.mode}
              showAdminMode={false}
              switchable={deviceModeInfo ? deviceModeInfo.exists === false : false}
              onSwitchMode={async (mode) => {
                await selectAppMode(mode, true);
                // Report the new screen to the CMS immediately (and make sure
                // the heartbeat loop is alive) instead of waiting 60s.
                cloudService.startHeartbeat();
                setShowModeSelection(false);
              }}
              onClose={() => setShowModeSelection(false)}
              onSecretFocusChange={setSecretInputFocused}
            />
          </View>
        )}
      </PlayerErrorBoundary>
    );
  }

  if (!licenseReady) {
    return (
      <View style={styles.connectRoot}>
        <View style={styles.bgGlowTop} />
        <View style={styles.bgGlowBottom} />
        <View style={styles.connectCard}>
          <Text style={styles.connectTitle}>Checking License</Text>
          <Text style={styles.connectSubtitle}>Preparing device activation state...</Text>
        </View>
      </View>
    );
  }

  // License keys are retired — activation is owned by the cloud CMS device
  // record. Any unmanaged/unlicensed device sees the Device ID + support
  // lock page instead of a license form.
  if (appMode === "tvMode" && !licensed) {
    return <DeviceActivationScreen />;
  }

  if (appMode === "adminOnlyMode") {
    return (
      <AdminOnlyScreen
        onBack={() => {
          // Re-resolve the CMS-assigned mode — an adminOnly device stays on
          // its assigned screen instead of falling back to the lock page.
          void fetchDeviceModeInfo().then(async (info) => {
            if (info) setDeviceModeInfo(info);
            if (info?.exists && info.activated) {
              const target = deviceModeInfoToAppMode(info);
              const current = await getAppMode();
              if (current !== target) await selectAppMode(target, false);
            }
          });
        }}
      />
    );
  }

  // Keep the CMS/admin controls available through their existing non-visual flows,
  // but do not render either overlay button on the player screen.
  const hideAdminButtons = true;

  if (!ready) {
    // Silent boot: plain dark screen while the player initializes. All CMS /
    // media work happens in the background — no spinner, no status text, so
    // content changes apply without any visible interruption.
    return <View style={styles.connectRoot} />;
  }

  const safeConfig = config || {
    orientation: "horizontal",
    bgColor: "#000",
    layout: "fullscreen",
    slideDuration: 5,
    sections: [{ sourceType: "multimedia" }],
  };
  const scheduledConfig = resolveScheduledConfig(safeConfig, new Date(scheduleClockTick));
  const usbPlaybackActive = sourceSnapshot.activeSource === "USB";
  // USB-mode devices are storage-only: when USB is not actively playing,
  // CMS sections are stripped so only the "USB MODE" empty badge shows —
  // CMS content can never leak onto a USB-assigned device.
  const effectiveConfig = usbPlaybackActive
    ? playbackControllerRef.current.buildUsbConfig(scheduledConfig.config, sourceSnapshot.usbPlaylist)
    : usbOnlyMode
      ? { ...scheduledConfig.config, sections: [{}, {}, {}] }
      : scheduledConfig.config;
  effectiveConfig.__scheduleRuntime = {
    enabled: scheduledConfig.enabled,
    // fallbackMode 'config' (cloud schedules) keeps the base configuration
    // playing when no schedule entry matches, instead of the off-air fallback.
    active: !!scheduledConfig.activeEntry || safeConfig?.schedule?.fallbackMode === 'config',
    activeEntryId: String(scheduledConfig.activeEntry?.id || ""),
  };
  effectiveConfig.__playerPaused = playerPaused;
  // USB-mode devices must not advertise the LAN CMS on screen — the empty
  // section renderer shows a plain badge instead of QR/IP in that case.
  effectiveConfig.__cmsAccessLocked = isUsbModeDevice(deviceModeInfo);
  // Remote-rotate override wins over config.orientation on tvMode devices.
  // Persisted in AsyncStorage (not config.json) so the embedded CMS server
  // config fetched on boot cannot wipe it.
  const orientedConfig =
    appMode === "tvMode" && orientationOverride
      ? { ...effectiveConfig, orientation: orientationOverride }
      : effectiveConfig;
  screenOrientationRef.current = isScreenOrientation(orientedConfig?.orientation)
    ? orientedConfig.orientation
    : "horizontal";
  const playbackSourceVersion =
    sourceSnapshot.activeSource === "USB"
      ? [
          sourceSnapshot.activeSource,
          sourceSnapshot.usbMountPath,
          sourceSnapshot.usbPlaylist.length,
          sourceSnapshot.usbPlaylist
            .map((item) => `${item?.url || item?.name || ""}:${Number(item?.mtimeMs || 0)}`)
            .join("|"),
        ].join("::")
      : sourceSnapshot.activeSource;

  const handlePlaybackChange = (payload: any) => {
    const section = Number(payload?.section || 0);
    if (!section) return;
    setPrioritySection(section);
    const previous = playbackBySectionRef.current[section] || null;
    const nextPlayback = {
      title: String(payload?.title || ""),
      sourceType: String(payload?.sourceType || ""),
      mediaType: String(payload?.mediaType || ""),
      page: Number(payload?.page || 0),
      cacheStatus: String(payload?.cacheStatus || ""),
      itemIndex: Number(payload?.itemIndex || 0),
      totalItems: Number(payload?.totalItems || 0),
      itemElapsedMs: Number(payload?.itemElapsedMs || 0),
      itemDurationMs: Number(payload?.itemDurationMs || 0),
      playlistElapsedMs: Number(payload?.playlistElapsedMs || 0),
      playlistTotalMs: Number(payload?.playlistTotalMs || 0),
      updatedAt: new Date().toISOString(),
    };
    const changedMedia =
      !previous ||
      previous.title !== nextPlayback.title ||
      previous.sourceType !== nextPlayback.sourceType ||
      previous.mediaType !== nextPlayback.mediaType ||
      previous.page !== nextPlayback.page ||
      previous.itemIndex !== nextPlayback.itemIndex ||
      previous.totalItems !== nextPlayback.totalItems;
    const changedTiming =
      !previous ||
      Math.abs(Number(previous.itemElapsedMs || 0) - nextPlayback.itemElapsedMs) >= 900 ||
      Math.abs(Number(previous.playlistElapsedMs || 0) - nextPlayback.playlistElapsedMs) >= 900 ||
      Math.abs(Number(previous.itemDurationMs || 0) - nextPlayback.itemDurationMs) >= 900 ||
      Math.abs(Number(previous.playlistTotalMs || 0) - nextPlayback.playlistTotalMs) >= 900 ||
      previous.cacheStatus !== nextPlayback.cacheStatus;
    playbackStatsRef.current = {
      ...playbackStatsRef.current,
      playbackChanges: playbackStatsRef.current.playbackChanges + (changedMedia ? 1 : 0),
      lastTitle: nextPlayback.title,
      lastSection: section,
      lastUpdatedAt: new Date().toISOString(),
    };
    playbackBySectionRef.current = {
      ...playbackBySectionRef.current,
      [section]: nextPlayback,
    };
    if (socket?.connected && lastMetaRef.current) {
      const now = Date.now();
      if (changedMedia || changedTiming || now - lastPlaybackHealthEmitAtRef.current >= 1000) {
        lastPlaybackHealthEmitAtRef.current = now;
        socket.emit("device-health", {
          deviceId: deviceIdRef.current,
          appState: "playback-change",
          meta: {
            ...lastMetaRef.current,
            currentPlaybackBySection: playbackBySectionRef.current,
          },
        });
      }
    }
  };

  const handlePlaybackError = (payload: any) => {
    const message = String(payload?.message || "Playback error");
    const detailParts = [
      payload?.name ? `File: ${payload.name}` : "",
      payload?.mediaType ? `Type: ${payload.mediaType}` : "",
    ].filter(Boolean);
    const detail = detailParts.join(" · ");
    playbackStatsRef.current = {
      ...playbackStatsRef.current,
      playbackErrors: playbackStatsRef.current.playbackErrors + 1,
      lastUpdatedAt: new Date().toISOString(),
    };
    reportRuntimeError(message, detail, "player");
  };

  const { width, height } = Dimensions.get("window");
  const orientation = orientedConfig.orientation;

  let rotation = "0deg";
  let containerWidth = width;
  let containerHeight = height;

  if (orientation === "vertical") {
    rotation = "90deg";
    containerWidth = height;
    containerHeight = width;
  }

  if (orientation === "reverse-vertical") {
    rotation = "-90deg";
    containerWidth = height;
    containerHeight = width;
  }

  if (orientation === "reverse-horizontal") {
    rotation = "180deg";
  }

  const saveUsbSettings = async (nextConfig: any) => {
    const { cmsOnlyPlayback: nextCmsOnlyPlayback, ...configToSave } = nextConfig;
    // USB-mode devices are storage-only — the CMS-only preference is
    // ignored and always forced off so USB playback always wins.
    const cmsOnly = usbOnlyMode ? false : nextCmsOnlyPlayback !== false;
    cmsOnlyPlaybackRef.current = cmsOnly;
    setCmsOnlyPlayback(cmsOnly);
    cmsOnlyManualRef.current = true;
    await AsyncStorage.multiSet([
      [CMS_ONLY_PLAYBACK_KEY, String(cmsOnly)],
      [CMS_ONLY_MANUAL_KEY, "true"],
    ]);
    setConfig(configToSave);
    await writeConfig(configToSave);
    // Keep the remote-rotate override in sync with the panel's orientation so
    // the two never fight — the panel value becomes the persisted rotation.
    const savedOrientation = isScreenOrientation(configToSave?.orientation)
      ? configToSave.orientation
      : "horizontal";
    setOrientationOverride(savedOrientation);
    await AsyncStorage.setItem(SCREEN_ORIENTATION_KEY, savedOrientation);
    setShowUsbSettings(false);
  };

  const refreshOfflineStorage = async () => {
    // USB/storage scan is gated by the device mode (usb/lan/legacy
    // allowed; cloud/adminOnly blocked) — same rule as the playback gate.
    if (!isUsbPlaybackAllowed(deviceModeInfoRef.current)) {
      return { count: 0, sourceName: "USB" };
    }
    // The settings page can be opened before the normal USB watcher gets a chance to request
    // Android media permission. Ask here too, then force a native nvsign rescan.
    await ensureUsbMediaReadPermissions();
    const rawState = await refreshUsbState();
    const playbackState = await getUsbStateForPlayback(rawState);
    sourceManagerRef.current.onUsbState(playbackState);
    // Keep the manually refreshed state on the same path as the automatic watcher so newly
    // discovered files are immediately available to the player.
    const cachedState = await warmUsbPlaybackCache(rawState);
    const resolvedState = cachedState
      ? await getUsbStateForPlayback(cachedState)
      : playbackState;
    sourceManagerRef.current.onUsbState(resolvedState);
    return {
      count: Array.isArray(resolvedState?.playlist) ? resolvedState.playlist.length : 0,
      sourceName: resolvedState?.sourceType === "tvad" ? "Storage" : "USB",
    };
  };

  // DOWN-key rotate is allowed only while the bare player is on screen —
  // every modal/overlay/lock screen keeps the gate closed.
  playerScreenActiveRef.current = !(
    showAdmin ||
    showUsbSettings ||
    showModeSelection ||
    secretInputFocused ||
    maintenanceInfo.visible ||
    updatePopup.visible ||
    apkUpdateState.visible ||
    documentConversionState.visible ||
    emergencyAlert.active
  );

  return (
    <View style={{ flex: 1, backgroundColor: "#000" }}>
      <UpdatePopup
        visible={updatePopup.visible}
        latestVersion={updatePopup.latestVersion}
        apkUrl={updatePopup.apkUrl}
        forceUpdate={updatePopup.forceUpdate}
        onUpdate={handleUpdate}
        onCancel={handleCancelUpdate}
        downloading={downloading}
        downloadProgress={downloadProgress}
      />
      {maintenanceInfo.visible && (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#000', justifyContent: 'center', alignItems: 'center', zIndex: 10000, padding: 40 }}>
          <Text style={{ color: '#fff', fontSize: 28, fontWeight: 'bold', textAlign: 'center', marginBottom: 16 }}>Under Maintenance</Text>
          <Text style={{ color: '#9ca3af', fontSize: 18, textAlign: 'center', lineHeight: 26 }}>{maintenanceInfo.message}</Text>
        </View>
      )}
      <View
        style={{
          width: containerWidth,
          height: containerHeight,
          position: "absolute",
          top: (height - containerHeight) / 2,
          left: (width - containerWidth) / 2,
          transform: [{ rotate: rotation }],
        }}
      >
        <PlayerErrorBoundary onError={(error) => reportRuntimeError(String(error?.message || error), "", "boundary")}>
          <PlayerScreen
            config={orientedConfig}
            mediaVersion={mediaVersion}
            sectionMediaVersion={sectionMediaVersion}
            playlistSyncAt={playlistSyncAt}
            contentResetVersion={contentResetVersion}
            playbackSourceVersion={playbackSourceVersion}
            sectionPlaybackTimeline={sectionPlaybackTimeline}
            uploadProcessingBySection={uploadProcessingBySection}
            uploadCountsBySection={uploadCountsBySection}
            onPlaybackChange={handlePlaybackChange}
            onPlaybackError={handlePlaybackError}
            emergencyAlert={emergencyAlert}
            onClearEmergencyAlert={() => clearEmergencyAlertState(true)}
          />
        </PlayerErrorBoundary>
        {/* Subscription expiry badge — LAN/USB/TV modes. Rendered inside the
            rotated container so it follows screen orientation. USB-mode devices
            are expected to use the 'never' plan, but the badge is harmless. */}
        <ExpiryBadge expiryInfo={deviceExpiryInfo} />
        {!showAdmin && !showUsbSettings ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${sourceSnapshot.usbSourceType === "tvad" ? "Storage" : "USB"} settings`}
            focusable={true}
            hasTVPreferredFocus={true}
            onPress={() => setShowUsbSettings(true)}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        {!hideAdminButtons ? (
          <AdminButton
            side="right"
            icon={"\u25A6"}
            hasTVPreferredFocus={!showAdmin}
            onOpen={() => openAdminPanel("cms")}
          />
        ) : null}
        {!hideAdminButtons ? (
          <AdminButton
            side="left"
            icon={"\u2699"}
            focusable={false}
            onOpen={() => openAdminPanel("access")}
          />
        ) : null}
        <AdminCmsPanel
          visible={showAdmin}
          view={adminInitialView}
          onViewChange={setAdminInitialView}
          onClose={closeAdminPanel}
          orientation={orientation}
        />
        <UsbSettingsPanel
          visible={showUsbSettings}
          config={{ ...(config || safeConfig), cmsOnlyPlayback }}
          activeSectionCount={new Set(sourceSnapshot.usbPlaylist.map((item: any) => Number(item?.section || 1))).size}
          sourceName={sourceSnapshot.usbSourceType === "tvad" ? "Storage" : "USB"}
          usbOnlyMode={usbOnlyMode}
          onClose={() => setShowUsbSettings(false)}
          onSave={saveUsbSettings}
          onRefreshStorage={refreshOfflineStorage}
        />
        {offlineNotice ? (
          <View style={styles.offlineToast}>
            <Text style={styles.offlineToastText}>{offlineNotice}</Text>
            <Pressable
              onPress={() => {
                offlineNoticeDismissedRef.current = true;
                setOfflineNotice("");
              }}
              style={({ pressed }) => [
                styles.offlineToastClose,
                pressed ? styles.offlineToastClosePressed : null,
              ]}
            >
              <Text style={styles.offlineToastCloseText}>x</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
      {lastError ? (
        <View style={styles.errorToast}>
          <Text style={styles.errorToastTitle}>Error</Text>
          <Text style={styles.errorToastMsg}>{lastError.message}</Text>
          {lastError.detail ? (
            <Text style={styles.errorToastDetail}>{lastError.detail}</Text>
          ) : null}
        </View>
      ) : null}
      {apkUpdateState.visible ? (
        <View style={styles.apkUpdateOverlay}>
          <View style={styles.apkUpdateCard}>
            <Text style={styles.apkUpdateTitle}>App Update</Text>
            <Text style={styles.apkUpdateMessage}>{apkUpdateState.message}</Text>
            <View style={styles.apkUpdateBar}>
              <View
                style={[
                  styles.apkUpdateBarFill,
                  { width: `${Math.max(0, Math.min(100, apkUpdateState.percent))}%` },
                ]}
              />
            </View>
            <Text style={styles.apkUpdatePercent}>{`${Math.round(apkUpdateState.percent)}%`}</Text>
            {apkUpdateState.status === "awaiting-confirmation" ? (
              <Text style={styles.apkUpdateHint}>
                Confirm install on TV if Android shows a package installer prompt.
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}
      {documentConversionState.visible ? (
        <View style={styles.documentConversionOverlay} pointerEvents="none">
          <View style={styles.documentConversionCard}>
            <Text style={styles.documentConversionTitle}>Preparing PDF</Text>
            <Text style={styles.documentConversionMessage}>{documentConversionState.message}</Text>
            <View style={styles.documentConversionBar}>
              <View style={[styles.documentConversionBarFill, { width: `${documentConversionState.percent}%` }]} />
            </View>
            <Text style={styles.documentConversionPercent}>{`${documentConversionState.percent}%`}</Text>
          </View>

        </View>
      ) : null}
      {showModeSelection && appMode && (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 9999 }}>
          <ModeSelectionScreen
            currentMode={appMode}
            deviceMode={deviceModeInfo?.exists === false ? undefined : deviceModeInfo?.mode}
            showAdminMode={false}
            switchable={deviceModeInfo ? deviceModeInfo.exists === false : false}
            onSwitchMode={async (mode) => {
              await selectAppMode(mode, true);
              cloudService.startHeartbeat();
              setShowModeSelection(false);
            }}
            onClose={() => setShowModeSelection(false)}
            onSecretFocusChange={setSecretInputFocused}
          />
        </View>
      )}
      <OfflineGuard />
    </View>
  );
}

const styles = StyleSheet.create({
  connectRoot: {
    flex: 1,
    backgroundColor: "#ffffff",
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  bgGlowTop: {
    position: "absolute",
    top: -180,
    right: -120,
    width: 420,
    height: 420,
    borderRadius: 210,
    backgroundColor: "rgba(22, 168, 255, 0.18)",
  },
  bgGlowBottom: {
    position: "absolute",
    bottom: -170,
    left: -140,
    width: 400,
    height: 400,
    borderRadius: 200,
    backgroundColor: "rgba(0, 210, 180, 0.14)",
  },
  connectCard: {
    width: "82%",
    maxWidth: 520,
    minHeight: 340,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "#d5e0e8",
    backgroundColor: "#ffffff",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 26,
    paddingVertical: 34,
  },
  loaderRing: {
    width: 102,
    height: 102,
    borderRadius: 51,
    borderWidth: 5,
    borderColor: "rgba(84, 190, 255, 0.2)",
    borderTopColor: "#5ec4ff",
    borderRightColor: "#39d8bc",
    alignItems: "center",
    justifyContent: "center",
  },
  loaderInner: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: "#ffffff",
  },
  pulseDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    marginTop: 16,
    backgroundColor: "#69f1d0",
  },
  connectTitle: {
    marginTop: 22,
    color: "#12202d",
    fontSize: 24,
    fontWeight: "700",
    letterSpacing: 0.4,
  },
  connectSubtitle: {
    marginTop: 10,
    color: "#526674",
    fontSize: 15,
    textAlign: "center",
    lineHeight: 22,
    maxWidth: 360,
  },
  statusPill: {
    marginTop: 22,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(132, 228, 205, 0.35)",
    backgroundColor: "rgba(39, 149, 122, 0.18)",
    flexDirection: "row",
    alignItems: "center",
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#7fffd4",
    marginRight: 8,
  },
  statusText: {
    color: "#245c4d",
    fontSize: 13,
    fontWeight: "600",
  },
  licenseCard: {
    width: "86%",
    maxWidth: 620,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "#d5e0e8",
    backgroundColor: "#ffffff",
    paddingHorizontal: 24,
    paddingVertical: 24,
  },
  licenseHint: {
    marginTop: 8,
    marginBottom: 14,
    color: "#526674",
    fontSize: 14,
    lineHeight: 20,
  },
  licenseRow: {
    marginTop: 10,
  },
  licenseLabel: {
    color: "#365b73",
    fontSize: 13,
    fontWeight: "700",
    marginBottom: 6,
  },
  licenseValue: {
    color: "#12202d",
    fontSize: 14,
    backgroundColor: "#f4f8fb",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  licenseInput: {
    color: "#12202d",
    fontSize: 15,
    borderWidth: 1,
    borderColor: "#b8c9d6",
    borderRadius: 10,
    backgroundColor: "#f7fafc",
    paddingHorizontal: 12,
    paddingVertical: 10,
    letterSpacing: 0.4,
  },
  licenseInputFocused: {
    borderColor: "#8fe8ff",
    backgroundColor: "#ffffff",
    shadowColor: "#6ce8ff",
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 0 },
  },
  licenseBtn: {
    marginTop: 18,
    backgroundColor: "#1d8fff",
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
  },
  licenseBtnFocused: {
    backgroundColor: "#4cb8ff",
    borderWidth: 2,
    borderColor: "#c3f4ff",
    transform: [{ scale: 1.03 }],
    shadowColor: "#6ce8ff",
    shadowOpacity: 0.4,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 0 },
  },
  licenseBtnText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "700",
  },
  licenseStatus: {
    marginTop: 12,
    color: "#526674",
    fontSize: 13,
    lineHeight: 18,
  },
  modeBackButton: {
    marginTop: 16,
    alignSelf: "center",
    minWidth: 220,
    alignItems: "center",
    borderWidth: 2,
    borderColor: "#b8c9d6",
    borderRadius: 10,
    backgroundColor: "#f7fafc",
    paddingHorizontal: 16,
    paddingVertical: 11,
  },
  modeBackButtonFocused: {
    borderColor: "#1d8fff",
    backgroundColor: "#e8f5ff",
  },
  modeBackButtonText: {
    color: "#365b73",
    fontSize: 14,
    fontWeight: "700",
  },
  licenseSupport: {
    marginTop: 18,
    color: "#365b73",
    fontSize: 13,
    lineHeight: 20,
    textAlign: "center",
    fontWeight: "600",
  },
  errorToast: {
    position: "absolute",
    left: 16,
    right: 16,
    top: 16,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: "rgba(120, 16, 26, 0.9)",
    borderWidth: 1,
    borderColor: "rgba(255, 140, 140, 0.45)",
  },
  errorToastTitle: {
    color: "#ffd9d9",
    fontSize: 14,
    fontWeight: "700",
    marginBottom: 4,
  },
  errorToastMsg: {
    color: "#ffecec",
    fontSize: 13,
  },
  errorToastDetail: {
    color: "#f8caca",
    fontSize: 12,
    marginTop: 4,
  },
  errorBoundaryWrap: {
    flex: 1,
    backgroundColor: "#0b0f14",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
  },
  errorBoundaryTitle: {
    color: "#ffffff",
    fontSize: 26,
    fontWeight: "700",
    marginBottom: 8,
    textAlign: "center",
  },
  errorBoundaryText: {
    color: "rgba(220, 230, 240, 0.9)",
    fontSize: 16,
    lineHeight: 24,
    textAlign: "center",
  },
  offlineToast: {
    position: "absolute",
    bottom: 16,
    alignSelf: "center",
    maxWidth: "78%",
    minWidth: 180,
    paddingVertical: 6,
    paddingLeft: 12,
    paddingRight: 34,
    borderRadius: 10,
    backgroundColor: "rgba(10, 16, 22, 0.9)",
    borderWidth: 1,
    borderColor: "rgba(120, 180, 220, 0.4)",
  },
  offlineToastText: {
    color: "rgba(200, 225, 240, 0.95)",
    fontSize: 11,
    lineHeight: 14,
    textAlign: "center",
  },
  offlineToastClose: {
    position: "absolute",
    right: 6,
    top: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  offlineToastClosePressed: {
    backgroundColor: "rgba(255, 255, 255, 0.08)",
  },
  offlineToastCloseText: {
    color: "rgba(200, 225, 240, 0.95)",
    fontSize: 13,
    lineHeight: 13,
    fontWeight: "700",
  },
  apkUpdateOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: "rgba(0, 0, 0, 0.72)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  apkUpdateCard: {
    width: "82%",
    maxWidth: 560,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(120, 190, 255, 0.28)",
    backgroundColor: "rgba(10, 16, 24, 0.96)",
    paddingHorizontal: 22,
    paddingVertical: 20,
  },
  apkUpdateTitle: {
    color: "#ffffff",
    fontSize: 24,
    fontWeight: "700",
    textAlign: "center",
  },
  apkUpdateMessage: {
    marginTop: 10,
    color: "#d8e8f5",
    fontSize: 15,
    textAlign: "center",
    lineHeight: 22,
  },
  apkUpdateBar: {
    marginTop: 16,
    height: 14,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.08)",
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(120, 190, 255, 0.22)",
  },
  apkUpdateBarFill: {
    height: "100%",
    borderRadius: 999,
    backgroundColor: "#44d38e",
  },
  apkUpdatePercent: {
    marginTop: 12,
    color: "#cffff0",
    fontSize: 18,
    fontWeight: "700",
    textAlign: "center",
  },
  apkUpdateHint: {
    marginTop: 12,
    color: "rgba(210, 224, 238, 0.82)",
    fontSize: 13,
    textAlign: "center",
    lineHeight: 19,
  },
  documentConversionOverlay: {
    position: "absolute", left: 0, right: 0, top: 0, bottom: 0,
    backgroundColor: "rgba(0, 0, 0, 0.74)", alignItems: "center", justifyContent: "center", paddingHorizontal: 20,
  },
  documentConversionCard: {
    width: "82%", maxWidth: 560, borderRadius: 18, borderWidth: 1,
    borderColor: "rgba(127, 255, 212, 0.35)", backgroundColor: "rgba(10, 16, 24, 0.97)", paddingHorizontal: 22, paddingVertical: 20,
  },
  documentConversionTitle: { color: "#ffffff", fontSize: 24, fontWeight: "700", textAlign: "center" },
  documentConversionMessage: { marginTop: 10, color: "#d8e8f5", fontSize: 15, textAlign: "center", lineHeight: 22 },
  documentConversionBar: {
    marginTop: 16, height: 14, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.08)", overflow: "hidden", borderWidth: 1, borderColor: "rgba(127, 255, 212, 0.3)",
  },
  documentConversionBarFill: { height: "100%", borderRadius: 999, backgroundColor: "#44d38e" },
  documentConversionPercent: { marginTop: 12, color: "#cffff0", fontSize: 18, fontWeight: "700", textAlign: "center" },
});
