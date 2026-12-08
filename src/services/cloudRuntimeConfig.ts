// Development default for the current TV-on-LAN test setup. Set this to the
// PC's LAN-reachable backend URL before building APKs for another network.
// Production deployment URLs should be provisioned separately.
export const DEFAULT_TEST_CLOUD_API_URL = 'http://192.168.1.9:3000';

// Offline enforcement (APK-side only, no backend change):
// - After BANNER days without a successful server contact a small warning
//   banner is shown over playback.
// - After LOCK days the player is covered by a full-screen "connect to
//   internet" overlay until the next successful heartbeat.
// Fractional values are allowed for testing (e.g. 0.02 ≈ 30 minutes).
export const OFFLINE_GUARD_BANNER_DAYS = 75;
export const OFFLINE_GUARD_LOCK_DAYS = 90;
