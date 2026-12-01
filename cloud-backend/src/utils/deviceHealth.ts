/**
 * Device health computation — single source of truth used by the devices
 * list/detail APIs so every role (admin, dealer, user, sub-user) sees the
 * same status for the same device.
 *
 * Levels:
 *  - healthy : online and synced (or local-mode device that is online)
 *  - pending : online but config/media sync is still in progress or a newer
 *              config version is waiting to be applied
 *  - failed  : online but the last sync failed or a playback error was
 *              reported
 *  - offline : device is not online
 *  - unknown : online, cloud-managed, but the device has never reported a
 *              sync status
 */

export type DeviceHealthLevel = 'healthy' | 'pending' | 'failed' | 'offline' | 'unknown';

export interface DeviceHealthStatus {
  level: DeviceHealthLevel;
  label: string;
  messages: string[];
}

interface HealthCloudSync {
  configVersion?: number;
  status?: string;
  mediaTotal?: number;
  mediaCached?: number;
  message?: string;
  updatedAt?: string | Date;
}

interface HealthShape {
  cloudSync?: HealthCloudSync;
  lastError?: { message?: string; fileName?: string; at?: string | Date };
  lastReportAt?: string | Date;
  playbackErrorCount?: number;
}

interface DeviceLike {
  status?: string;
  lastSeen?: string | Date;
  mode?: string;
  health?: HealthShape | Record<string, unknown> | null;
  cacheInfo?: { configVersion?: number } | null;
}

const LOCAL_MODES = new Set(['lan', 'usb', 'adminOnly']);

const LEVEL_LABELS: Record<DeviceHealthLevel, string> = {
  healthy: 'Healthy',
  pending: 'Sync Pending',
  failed: 'Sync Failed',
  offline: 'Offline',
  unknown: 'No Data',
};

function formatLastSeen(lastSeen?: string | Date): string {
  if (!lastSeen) return 'unknown time';
  const date = new Date(lastSeen);
  if (Number.isNaN(date.getTime())) return 'unknown time';
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return 'just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
}

export function computeDeviceHealth(device: DeviceLike): DeviceHealthStatus {
  const messages: string[] = [];
  const health = (device.health || {}) as HealthShape;
  const cloudSync = health.cloudSync;
  const savedConfigVersion = Number(device.cacheInfo?.configVersion || 0);
  const mode = String(device.mode || '');
  const isLocalMode = LOCAL_MODES.has(mode);

  if (device.status !== 'online') {
    messages.push(`Device is offline — last seen ${formatLastSeen(device.lastSeen)}.`);
    messages.push('Check power, network and that the app is running.');
    return { level: 'offline', label: LEVEL_LABELS.offline, messages };
  }

  // Local-mode devices (LAN CMS / USB / admin-only) do not sync config or
  // media through the cloud, so cloudSync data is not expected for them.
  if (isLocalMode) {
    messages.push('Device is online and playing local content (LAN CMS / USB).');
    messages.push('Cloud sync status does not apply to this mode.');
    return { level: 'healthy', label: LEVEL_LABELS.healthy, messages };
  }

  // A newer config was saved after the device last reported a sync.
  const reportedVersion = Number(cloudSync?.configVersion || 0);
  const hasNewerConfig = savedConfigVersion > 0 && reportedVersion > 0 && reportedVersion < savedConfigVersion;

  if (cloudSync?.status === 'failed') {
    messages.push(`Media sync failed${cloudSync.message ? `: ${cloudSync.message}` : '.'}`);
    messages.push('Check device storage space and network, then retry the sync.');
    return { level: 'failed', label: LEVEL_LABELS.failed, messages };
  }

  if (health.lastError?.message) {
    const file = health.lastError.fileName ? ` (${health.lastError.fileName})` : '';
    messages.push(`Playback error${file}: ${health.lastError.message}`);
    messages.push('The device is online but a media file failed to play.');
    return { level: 'failed', label: LEVEL_LABELS.failed, messages };
  }

  if (cloudSync?.status === 'pending' || hasNewerConfig) {
    const total = Number(cloudSync?.mediaTotal || 0);
    const cached = Number(cloudSync?.mediaCached || 0);
    if (total > 0) {
      messages.push(`Syncing media: ${cached}/${total} files cached.`);
    } else {
      messages.push('Config update is being applied on the device.');
    }
    if (hasNewerConfig) {
      messages.push(`A newer config (v${savedConfigVersion}) is waiting — device last synced v${reportedVersion}.`);
    }
    return { level: 'pending', label: LEVEL_LABELS.pending, messages };
  }

  if (cloudSync?.status === 'ready') {
    const total = Number(cloudSync.mediaTotal || 0);
    const cached = Number(cloudSync.mediaCached || 0);
    messages.push(`Config and media are synced${total > 0 ? ` (${cached}/${total} files)` : ''}.`);
    messages.push('Device is online and playing the latest configuration.');
    return { level: 'healthy', label: LEVEL_LABELS.healthy, messages };
  }

  // Online cloud-mode device that never reported a sync status.
  messages.push('Device is online but has not reported a sync status yet.');
  messages.push('It will report after the next config apply or heartbeat.');
  return { level: 'unknown', label: LEVEL_LABELS.unknown, messages };
}

export function summarizeDeviceHealth(devices: DeviceLike[]): Record<DeviceHealthLevel, number> {
  const counts: Record<DeviceHealthLevel, number> = {
    healthy: 0,
    pending: 0,
    failed: 0,
    offline: 0,
    unknown: 0,
  };
  for (const device of devices) {
    counts[computeDeviceHealth(device).level] += 1;
  }
  return counts;
}
