import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  OFFLINE_GUARD_BANNER_DAYS,
  OFFLINE_GUARD_LOCK_DAYS,
} from './cloudRuntimeConfig';

const LAST_CONTACT_KEY = '@offline_guard_last_contact';
const CLOCK_MAX_KEY = '@offline_guard_clock_max';
const DAY_MS = 24 * 60 * 60 * 1000;
const RECHECK_MS = 60 * 1000;

export type OfflineGuardState = 'online' | 'warning' | 'locked';

export interface OfflineGuardStatus {
  state: OfflineGuardState;
  offlineDays: number;
  daysUntilLock: number;
}

/**
 * APK-side offline enforcement. Every successful server contact (heartbeat,
 * device-token issue, activation check) calls markContact(); the guard then
 * measures how long the device has been unreachable.
 *
 * Anti-tamper: a high-water mark of the largest local timestamp ever seen is
 * persisted, so moving the TV clock backwards cannot extend the offline
 * window. Moving it forwards only locks earlier (self-harm), which is fine.
 */
class OfflineGuardService {
  private timer: NodeJS.Timeout | null = null;
  private lastState: OfflineGuardState = 'online';
  private listeners = new Set<(status: OfflineGuardStatus) => void>();

  /** Record a successful server contact. Called only when the backend answered. */
  async markContact(): Promise<void> {
    const now = Date.now();
    try {
      await AsyncStorage.multiSet([
        [LAST_CONTACT_KEY, String(now)],
        [CLOCK_MAX_KEY, String(Math.max(now, await this.readClockMax()))],
      ]);
    } catch { /* best-effort */ }
    await this.evaluateAndEmit();
  }

  private async readClockMax(): Promise<number> {
    try {
      return Number(await AsyncStorage.getItem(CLOCK_MAX_KEY) || 0) || 0;
    } catch {
      return 0;
    }
  }

  /** Days since the last successful server contact (0 when unknown/never). */
  async getOfflineDays(): Promise<number> {
    try {
      const raw = await AsyncStorage.getItem(LAST_CONTACT_KEY);
      const last = Number(raw || 0);
      if (!Number.isFinite(last) || last <= 0) return 0;
      // Ratchet the high-water mark forward so a backwards clock change is
      // detected on the next check even without a server contact.
      const now = Date.now();
      const prevMax = await this.readClockMax();
      const maxSoFar = Math.max(now, prevMax);
      if (maxSoFar !== prevMax) {
        await AsyncStorage.setItem(CLOCK_MAX_KEY, String(maxSoFar));
      }
      const elapsed = maxSoFar - last;
      return Math.max(0, elapsed / DAY_MS);
    } catch {
      return 0;
    }
  }

  async getStatus(): Promise<OfflineGuardStatus> {
    const offlineDays = await this.getOfflineDays();
    const state = this.stateForDays(offlineDays);
    return {
      state,
      offlineDays,
      daysUntilLock: Math.max(0, OFFLINE_GUARD_LOCK_DAYS - offlineDays),
    };
  }

  private stateForDays(days: number): OfflineGuardState {
    if (days >= OFFLINE_GUARD_LOCK_DAYS) return 'locked';
    if (days >= OFFLINE_GUARD_BANNER_DAYS) return 'warning';
    return 'online';
  }

  private async evaluateAndEmit(): Promise<void> {
    const status = await this.getStatus();
    if (status.state !== this.lastState) {
      this.lastState = status.state;
      this.listeners.forEach((fn) => fn(status));
    }
  }

  /** Periodic re-check so the overlay appears even without a heartbeat. */
  startMonitoring(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.evaluateAndEmit();
    }, RECHECK_MS);
    void this.evaluateAndEmit();
  }

  stopMonitoring(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  subscribe(fn: (status: OfflineGuardStatus) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

export default new OfflineGuardService();
