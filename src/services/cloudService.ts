import AsyncStorage from '@react-native-async-storage/async-storage';
import { getAppMode } from './setupService';
import { DeviceInfo } from 'react-native-device-info';
import { NativeModules } from 'react-native';
import RNFS from 'react-native-fs';
import { DEFAULT_TEST_CLOUD_API_URL } from './cloudRuntimeConfig';
import { applyDeviceModePayload } from './deviceModeService';
import offlineGuard from './offlineGuardService';

const CLOUD_MODE_KEY = '@signage_cloud_mode';
const CLOUD_API_URL_KEY = '@signage_cloud_api_url';
const DEVICE_ID_KEY = '@signage_device_id';
const AUTH_TOKEN_KEY = '@signage_auth_token';
const DEVICE_TOKEN_KEY = '@signage_device_token';
const DEVICE_TOKEN_EXPIRY_KEY = '@signage_device_token_expiry';
const DEVICE_FINGERPRINT_KEY = '@signage_device_fingerprint_v1';
const DEVICE_SECRET_KEY = '@signage_device_secret';
const CLOUD_CONFIG_VERSION_KEY = '@cloud_config_version';
const SECRET_REQUIRED_KEY = '@signage_secret_required';

interface CloudConfig {
  enabled: boolean;
  apiUrl: string;
  deviceId: string;
  authToken?: string;
}

interface HeartbeatData {
  deviceId: string;
  status: 'online' | 'offline';
  storage: {
    used: number;
    total: number;
  };
  appVersion: string;
  location?: string;
  configVersion?: number;
}

class CloudService {
  private config: CloudConfig | null = null;
  private heartbeatInterval: NodeJS.Timeout | null = null;
  // Server-owned cadence — the heartbeat response echoes the per-mode value
  // from GlobalConfig.modeHeartbeatSeconds and we adopt it live, so admins
  // can retune intervals (and the backend offline threshold derives from the
  // same map) without an APK update. 900s = cloud-mode default.
  private heartbeatMs = 900000;
  private socket: any = null;
  private expiryInfo: { expiresAt: string | null; graceEndsAt: string | null; serverTime: string } | null = null;
  private deactivatedEmitted = false;

  async initialize(): Promise<void> {
    const [enabledFlag, appMode, deviceModeRaw] = await Promise.all([
      AsyncStorage.getItem(CLOUD_MODE_KEY),
      getAppMode(),
      AsyncStorage.getItem('@device_mode_info_v1'),
    ]);
    // Every CMS-activated managed device needs cloud connectivity — heartbeat
    // keeps it "online" in the CMS and the socket delivers live mode pushes,
    // emergency alerts and commands regardless of the assigned player mode.
    let managedActive = false;
    try {
      const cached = deviceModeRaw ? JSON.parse(deviceModeRaw) : null;
      managedActive = !!cached && cached.exists !== false && cached.activated === true;
    } catch { managedActive = false; }
    const enabled = appMode === 'cloudMode' || managedActive || (appMode == null && enabledFlag === 'true');
    const apiUrl = DEFAULT_TEST_CLOUD_API_URL.replace(/\/+$/, '');
    // Always resolve through getOrCreateDeviceId so a stale cached id can
    // never override the native ANDROID_ID.
    const deviceId = await this.getOrCreateDeviceId();
    const authToken = await AsyncStorage.getItem(AUTH_TOKEN_KEY);

    if (enabled && apiUrl && deviceId) {
      this.config = {
        enabled: true,
        apiUrl,
        deviceId,
        authToken: authToken || undefined,
      };
      if (appMode === 'cloudMode') {
        await AsyncStorage.multiSet([[CLOUD_MODE_KEY, 'true'], [CLOUD_API_URL_KEY, apiUrl]]);
      }
    } else {
      this.config = {
        enabled: false,
        apiUrl,
        deviceId: deviceId || await this.getOrCreateDeviceId(),
      };
    }
  }

  /**
   * Hardware fingerprint sent to the backend for clone detection.
   * ANDROID_ID alone can be spoofed; Build.FINGERPRINT ties the binding to
   * the actual hardware/OS build. Only the SHA-256 hash is stored server-side.
   */
  async getDeviceFingerprint(): Promise<string> {
    const deviceId = this.config?.deviceId || await this.getOrCreateDeviceId();
    // Stable fingerprint: once computed for a deviceId it is reused forever.
    // A transient DeviceInfo.getFingerprint() failure must never degrade the
    // value to deviceId-only — that would mismatch the server-bound hash and
    // (before warn-only) lock the device. Recompute only when the deviceId
    // itself changes (factory reset / ANDROID_ID rotation).
    try {
      const cachedRaw = await AsyncStorage.getItem(DEVICE_FINGERPRINT_KEY);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw);
        if (cached?.deviceId === deviceId && typeof cached?.fingerprint === 'string' && cached.fingerprint) {
          return cached.fingerprint;
        }
      }
    } catch { /* fall through to recompute */ }
    let buildFp = '';
    try {
      buildFp = String(await DeviceInfo.getFingerprint() || '').trim();
    } catch { buildFp = ''; }
    const fingerprint = buildFp ? `${deviceId}|${buildFp}` : deviceId;
    try {
      await AsyncStorage.setItem(DEVICE_FINGERPRINT_KEY, JSON.stringify({ deviceId, fingerprint }));
    } catch { /* cache is best-effort */ }
    return fingerprint;
  }

  async ensureDeviceAuthToken(): Promise<string> {
    const cachedToken = await AsyncStorage.getItem(DEVICE_TOKEN_KEY);
    const cachedExpiry = Number(await AsyncStorage.getItem(DEVICE_TOKEN_EXPIRY_KEY) || 0);
    if (this.config) this.config.authToken = cachedToken || undefined;
    if (!this.config?.enabled || !this.config.apiUrl || !this.config.deviceId) return cachedToken || '';
    if (cachedToken && cachedExpiry > Date.now() + 60_000) return cachedToken;
    try {
      // Optional per-device secret (set in CMS → Device Security). When the
      // backend has one configured it refuses token issuance without it.
      const deviceSecret = (await AsyncStorage.getItem(DEVICE_SECRET_KEY) || '').trim();
      const secretParam = deviceSecret ? `&secret=${encodeURIComponent(deviceSecret)}` : '';
      const fingerprint = await this.getDeviceFingerprint();
      const fingerprintParam = fingerprint ? `&fingerprint=${encodeURIComponent(fingerprint)}` : '';
      const response = await fetch(`${this.config.apiUrl}/api/devices/${this.config.deviceId}/activation?issueToken=true${secretParam}${fingerprintParam}`);
      if (!response.ok) return cachedToken || '';
      const data = await response.json();
      if (!data?.activated || !data?.deviceToken) {
        await AsyncStorage.removeItem(DEVICE_TOKEN_KEY);
        await AsyncStorage.removeItem(DEVICE_TOKEN_EXPIRY_KEY);
        this.config.authToken = undefined;
        this.handleExpiryPayload(data);
        void this.confirmAndEmitDeactivated();
        return '';
      }
      this.handleExpiryPayload(data);
      // Successful server contact — resets the offline-enforcement clock.
      void offlineGuard.markContact();
      // Remember whether the CMS demands a device secret — the mode panel
      // only shows the secret box when this is true (cloud mode only).
      if (typeof data.secretRequired === 'boolean') {
        void AsyncStorage.setItem(SECRET_REQUIRED_KEY, data.secretRequired ? '1' : '0');
      }
      await AsyncStorage.setItem(DEVICE_TOKEN_KEY, data.deviceToken);
      const ttlSeconds = Math.max(60, Number(data.deviceTokenExpiresIn || 3600));
      await AsyncStorage.setItem(DEVICE_TOKEN_EXPIRY_KEY, String(Date.now() + ttlSeconds * 1000));
      this.config.authToken = data.deviceToken;
      return data.deviceToken;
    } catch {
      return cachedToken || '';
    }
  }

  async getOrCreateDeviceId(): Promise<string> {
    // Single source of truth: the native ANDROID_ID (same value shown on the
    // activation lock page and used by the embedded CMS). A stale cached value
    // from an older build is overwritten so heartbeat/socket/media tokens can
    // never drift onto a different device identity.
    let deviceId = '';
    try {
      deviceId = String((NativeModules as any)?.DeviceIdModule?.getDeviceId?.() || '').trim();
    } catch { deviceId = ''; }
    if (!deviceId) {
      deviceId = await DeviceInfo.getUniqueId();
    }
    const cached = await AsyncStorage.getItem(DEVICE_ID_KEY);
    if (cached !== deviceId) {
      await AsyncStorage.setItem(DEVICE_ID_KEY, deviceId);
      // Identity changed — drop tokens issued for the old id. The secret is
      // per-device too, so it is cleared as well (re-enter if still needed).
      await AsyncStorage.multiRemove([DEVICE_TOKEN_KEY, DEVICE_TOKEN_EXPIRY_KEY, DEVICE_SECRET_KEY]);
    }
    return deviceId;
  }

  async setCloudMode(enabled: boolean, apiUrl: string): Promise<void> {
    const normalizedApiUrl = String(apiUrl || DEFAULT_TEST_CLOUD_API_URL).trim().replace(/\/+$/, '');
    this.config = {
      enabled,
      apiUrl: normalizedApiUrl,
      deviceId: this.config?.deviceId || await this.getOrCreateDeviceId(),
    };

    await AsyncStorage.setItem(CLOUD_MODE_KEY, enabled ? 'true' : 'false');
    await AsyncStorage.setItem(CLOUD_API_URL_KEY, normalizedApiUrl);

    if (enabled) {
      this.startHeartbeat();
    } else {
      this.stopHeartbeat();
    }
  }

  isEnabled(): boolean {
    return this.config?.enabled || false;
  }

  getApiUrl(): string {
    return this.config?.apiUrl || '';
  }

  getDeviceId(): string {
    return this.config?.deviceId || '';
  }

  getDeviceAuthTokenCached(): string {
    return this.config?.authToken || '';
  }

  getExpiryInfo(): { expiresAt: string | null; graceEndsAt: string | null; serverTime: string } | null {
    return this.expiryInfo;
  }

  /** Store expiry meta from heartbeat/activation payloads and notify the UI. */
  private handleExpiryPayload(data: any): void {
    if (!data || (data.expiresAt === undefined && !data.serverTime)) return;
    this.expiryInfo = {
      expiresAt: data.expiresAt || null,
      graceEndsAt: data.graceEndsAt || null,
      serverTime: data.serverTime || new Date().toISOString(),
    };
    const eventEmitter = require('../utils/EventEmitter').default;
    eventEmitter.emit('device:expiry', this.expiryInfo);
  }

  /** True when the CMS requires a device secret for cloud token issuance. */
  async isSecretRequired(): Promise<boolean> {
    try {
      return (await AsyncStorage.getItem(SECRET_REQUIRED_KEY)) === '1';
    } catch {
      return false;
    }
  }

  /** Confirm deactivation via the public activation endpoint, then notify UI once. */
  private async confirmAndEmitDeactivated(): Promise<void> {
    if (this.deactivatedEmitted || !this.config?.apiUrl || !this.config.deviceId) return;
    try {
      const response = await fetch(`${this.config.apiUrl}/api/devices/${this.config.deviceId}/activation`);
      if (!response.ok) return;
      const data = await response.json();
      if (typeof data?.secretRequired === 'boolean') {
        void AsyncStorage.setItem(SECRET_REQUIRED_KEY, data.secretRequired ? '1' : '0');
      }
      if (data?.exists && data?.activated === false) {
        this.deactivatedEmitted = true;
        const eventEmitter = require('../utils/EventEmitter').default;
        eventEmitter.emit('device:deactivated', { deactivatedReason: data.deactivatedReason || 'expired' });
      } else if (data?.activated === true) {
        this.deactivatedEmitted = false;
        void offlineGuard.markContact();
        const eventEmitter = require('../utils/EventEmitter').default;
        eventEmitter.emit('device:reactivated');
      }
    } catch { /* transient network error — retry on next heartbeat */ }
  }

  async sendHeartbeat(): Promise<void> {
    if (!this.config?.enabled || !this.config.apiUrl) return;

    try {
      const deviceToken = await this.ensureDeviceAuthToken();
      if (!deviceToken) return;
      const storageInfo = await RNFS.getFSInfo();
      const appVersion = await DeviceInfo.getVersion();
      const deviceName = await DeviceInfo.getDeviceName();
      const [configVersionText, cachedConfig] = await Promise.all([
        AsyncStorage.getItem(CLOUD_CONFIG_VERSION_KEY),
        AsyncStorage.getItem('@cloud_device_config'),
      ]);
      const configVersion = cachedConfig ? Number(configVersionText || 0) : -1;

      const heartbeatData: HeartbeatData = {
        deviceId: this.config.deviceId,
        status: 'online',
        storage: {
          used: Math.max(0, storageInfo.totalSpace - storageInfo.freeSpace),
          total: storageInfo.totalSpace,
        },
        appVersion,
        configVersion,
      };

      const response = await fetch(`${this.config.apiUrl}/api/devices/${this.config.deviceId}/heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({
          ...heartbeatData,
          deviceName: deviceName || 'TV Device',
          fingerprint: await this.getDeviceFingerprint(),
        }),
      });

      if (response.ok) {
        const data = await response.json();
        this.applyServerHeartbeatInterval(data?.heartbeatSeconds);
        this.handleExpiryPayload(data);
        // Successful heartbeat — the device is reachable, so the
        // offline-enforcement clock resets (clears banner/lock overlay).
        void offlineGuard.markContact();
        // Only newer config versions are returned by the backend.
        // LAN-screen devices still need mode/emergency sync below, so skip
        // only the config apply — not the whole response.
        if (data.config && (await getAppMode()) === 'cloudMode') {
          console.log('=== CLOUD SERVICE: Received config from heartbeat ===');
          // Do NOT store the config version here. The version is only acked
          // after the apply pipeline verifies the media cache and commits
          // (App.tsx config:update handler). Acking early would make the
          // backend stop resending the config if the apply fails or the app
          // restarts mid-download, leaving the TV stuck on an old config.
          await AsyncStorage.multiSet([
            ['@cloud_device_config', JSON.stringify(data.config)],
            ['@cloud_config_active', 'true'],
          ]);
          // Emit config update event
          const eventEmitter = require('../utils/EventEmitter').default;
          eventEmitter.emit('config:update', { config: data.config, configVersion: Number(data.configVersion || 0) });
        }

        // Mode fields ride on every heartbeat so a TV that missed the socket
        // push still converges to the admin-assigned mode.
        if (data.mode) {
          const eventEmitter = require('../utils/EventEmitter').default;
          void applyDeviceModePayload(data).then((info) => {
            if (info) eventEmitter.emit('device:mode_changed', info);
          });
        }

        // Emergency alert state is synced through heartbeat so a TV that missed
        // the socket push (offline, reconnecting, rebooted) still converges.
        if (Object.prototype.hasOwnProperty.call(data, 'emergencyAlert')) {
          const eventEmitter = require('../utils/EventEmitter').default;
          if (data.emergencyAlert && data.emergencyAlert.active) {
            eventEmitter.emit('emergency:alert', data.emergencyAlert);
          } else {
            eventEmitter.emit('emergency:alert:clear');
          }
        }
      } else if (response.status === 404) {
        // Device not registered - emit event to show activation screen
        console.log('=== CLOUD SERVICE: Device not registered in cloud ===');
        const eventEmitter = require('../utils/EventEmitter').default;
        eventEmitter.emit('device:not_registered');
      } else if (response.status === 401 || response.status === 403) {
        // deviceAuth rejected the token — either deactivated or token stale.
        // Confirm via the public activation endpoint before alarming the UI.
        void this.confirmAndEmitDeactivated();
      }
    } catch (error) {
      console.error('Heartbeat failed:', error);
    }
  }

  /** Adopt the server-pushed heartbeat interval (seconds). Mode-aware on the
   *  backend: usb/lan devices get long cadences (up to 72h), cloud stays
   *  frequent. Clamped to the backend's allowed range; invalid/missing
   *  values keep the current one. */
  private applyServerHeartbeatInterval(seconds: unknown): void {
    const sec = Number(seconds);
    if (!Number.isFinite(sec) || sec < 60 || sec > 259200) return;
    const ms = Math.round(sec) * 1000;
    if (ms === this.heartbeatMs) return;
    this.heartbeatMs = ms;
    console.log(`Heartbeat interval updated from server: ${ms / 1000}s`);
    // Re-arm the timer with the new cadence. The in-flight heartbeat that
    // carried this value already ran, so no immediate re-send is needed.
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = setInterval(() => {
        this.sendHeartbeat();
      }, this.heartbeatMs);
    }
  }

  startHeartbeat(): void {
    this.stopHeartbeat();
    this.sendHeartbeat();
    this.heartbeatInterval = setInterval(() => {
      this.sendHeartbeat();
    }, this.heartbeatMs); // cadence is server-owned via heartbeatSeconds.
  }

  /** Stable 0-99 bucket for a device id — used for staged APK rollouts. */
  private rolloutBucket(seed: string): number {
    let hash = 0;
    for (let i = 0; i < seed.length; i++) {
      hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
    }
    return hash % 100;
  }

  /** Semver-ish compare: returns negative when a < b. Non-numeric parts → 0. */
  private compareVersions(a: string, b: string): number {
    const pa = String(a || '').split(/[.-]/).map((p) => parseInt(p, 10) || 0);
    const pb = String(b || '').split(/[.-]/).map((p) => parseInt(p, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const diff = (pa[i] || 0) - (pb[i] || 0);
      if (diff !== 0) return diff;
    }
    return 0;
  }

  async checkForUpdate(): Promise<{
    hasUpdate: boolean;
    latestVersion: string;
    apkUrl: string;
    forceUpdate: boolean;
    maintenance: { enabled: boolean; message: string };
  } | null> {
    if (!this.config?.enabled || !this.config.apiUrl) return null;

    try {
      const response = await fetch(`${this.config.apiUrl}/api/config/public`);
      if (response.ok) {
        const data = await response.json();
        const currentVersion = await DeviceInfo.getVersion();
        const latestVersion = data.apkVersion;
        const apkUrl = data.apkUrl;
        const maintenance = {
          enabled: !!data.maintenanceMode,
          message: data.maintenanceMessage || 'System is under maintenance. Please try again later.',
        };

        console.log('=== APK Update Check ===');
        console.log('Current version:', currentVersion);
        console.log('Latest version:', latestVersion);

        const hasNewVersion = !!latestVersion && latestVersion !== currentVersion;
        if (!hasNewVersion || !apkUrl) {
          return { hasUpdate: false, latestVersion: latestVersion || '', apkUrl: apkUrl || '', forceUpdate: false, maintenance };
        }

        // Staged rollout — only devices inside the % bucket see the update.
        const rolloutPercent = Number(data.apkRolloutPercent);
        const percent = Number.isFinite(rolloutPercent) ? Math.min(100, Math.max(0, rolloutPercent)) : 100;
        if (percent < 100 && this.rolloutBucket(String(this.config.deviceId || '')) >= percent) {
          return { hasUpdate: false, latestVersion, apkUrl, forceUpdate: false, maintenance };
        }

        // Force update: global flag OR current version below the minimum.
        const minVersion = typeof data.apkMinVersion === 'string' ? data.apkMinVersion.trim() : '';
        const belowMin = !!minVersion && this.compareVersions(currentVersion, minVersion) < 0;
        const forceUpdate = !!data.apkForceUpdate || belowMin;

        return {
          hasUpdate: true,
          latestVersion,
          apkUrl,
          forceUpdate,
          maintenance,
        };
      }
    } catch (error) {
      console.error('Failed to check for updates:', error);
    }

    return null;
  }

  stopHeartbeat(): void {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
  }

  async fetchConfig(): Promise<any> {
    if (!this.config?.enabled || !this.config.apiUrl) return null;

    try {
      const deviceToken = await this.ensureDeviceAuthToken();
      if (!deviceToken) return null;
      const response = await fetch(
        `${this.config.apiUrl}/api/devices/${this.config.deviceId}/cloud-config`,
        { headers: { Authorization: `Bearer ${deviceToken}` } }
      );
      if (!response.ok) return null;
      const data = await response.json();
      return data.config;
    } catch (error) {
      console.error('Fetch config failed:', error);
      return null;
    }
  }

  async reportPlaybackError(report: {
    section?: number;
    name?: string;
    mediaType?: string;
    message?: string;
  }): Promise<void> {
    if (!this.config?.enabled || !this.config.apiUrl || !this.config.deviceId) return;
    try {
      const deviceToken = await this.ensureDeviceAuthToken();
      if (!deviceToken) return;
      const response = await fetch(`${this.config.apiUrl}/api/devices/${encodeURIComponent(this.config.deviceId)}/health`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({
          kind: 'playback-error',
          section: Math.max(0, Math.min(3, Math.trunc(Number(report.section || 0)))),
          fileName: String(report.name || '').slice(0, 200),
          mediaType: String(report.mediaType || '').slice(0, 64),
          message: String(report.message || 'Media playback failed').slice(0, 500),
        }),
      });
      if (!response.ok) throw new Error(`health-report-http-${response.status}`);
    } catch (error) {
      console.warn('Cloud playback error report failed:', error);
    }
  }

  async reportPlaybackOk(report: {
    section?: number;
    name?: string;
    mediaType?: string;
  }): Promise<void> {
    if (!this.config?.enabled || !this.config.apiUrl || !this.config.deviceId) return;
    try {
      const deviceToken = await this.ensureDeviceAuthToken();
      if (!deviceToken) return;
      const response = await fetch(`${this.config.apiUrl}/api/devices/${encodeURIComponent(this.config.deviceId)}/health`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({
          kind: 'playback-ok',
          section: Math.max(0, Math.min(3, Math.trunc(Number(report.section || 0)))),
          fileName: String(report.name || '').slice(0, 200),
          mediaType: String(report.mediaType || '').slice(0, 64),
          message: 'Media playback recovered',
        }),
      });
      if (!response.ok) throw new Error(`health-report-http-${response.status}`);
    } catch (error) {
      console.warn('Cloud playback ok report failed:', error);
    }
  }

  async downloadMedia(mediaUrl: string, localPath: string): Promise<boolean> {
    try {
      const deviceToken = await this.ensureDeviceAuthToken();
      if (!deviceToken) return false;
      const downloadResult = await RNFS.downloadFile({
        fromUrl: mediaUrl,
        toFile: localPath,
        headers: { Authorization: `Bearer ${deviceToken}` },
      });

      const result = await downloadResult.promise;
      return result.statusCode === 200;
    } catch (error) {
      console.error('Download media failed:', error);
      return false;
    }
  }

  async getMediaList(): Promise<any[] | null> {
    if (!this.config?.enabled || !this.config.apiUrl) return null;

    try {
      const deviceToken = await this.ensureDeviceAuthToken();
      if (!deviceToken) return null;
      const response = await fetch(`${this.config.apiUrl}/api/media/media-list?deviceId=${encodeURIComponent(this.config.deviceId)}`, {
        headers: { Authorization: `Bearer ${deviceToken}` },
      });
      if (!response.ok) return null;
      const data = await response.json();
      return Array.isArray(data) ? data : null;
    } catch (error) {
      console.error('Get media list failed:', error);
      return null;
    }
  }

  cleanup(): void {
    this.stopHeartbeat();
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
  }
}

export default new CloudService();
