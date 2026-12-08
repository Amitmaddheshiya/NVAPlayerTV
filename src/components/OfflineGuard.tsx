import React, { useEffect, useState } from "react";
import { NativeModules, Pressable, StyleSheet, Text, View } from "react-native";
import offlineGuard, { OfflineGuardStatus } from "../services/offlineGuardService";

const SUPPORT_PHONE = "+91 92278 96944";
const SUPPORT_EMAIL = "nextviewsignage@mail.com";

function openNetworkSettings() {
  try {
    (NativeModules as any)?.DeviceIdModule?.openNetworkSettings?.();
  } catch {
    // Native module unavailable (old APK / non-Android) — ignore.
  }
}

/**
 * Offline enforcement overlay (APK-side only).
 * - 'warning' (75d offline): slim top banner, playback continues.
 * - 'locked'  (90d offline): full-screen brand overlay with a
 *   "Connect to Wi-Fi" button that opens Android network settings.
 * Playback resumes automatically on the next successful heartbeat.
 */
export default function OfflineGuard() {
  const [status, setStatus] = useState<OfflineGuardStatus>({
    state: "online",
    offlineDays: 0,
    daysUntilLock: 0,
  });

  useEffect(() => {
    let mounted = true;
    offlineGuard.getStatus().then((s) => {
      if (mounted) setStatus(s);
    });
    const unsub = offlineGuard.subscribe((s) => {
      if (mounted) setStatus(s);
    });
    offlineGuard.startMonitoring();
    return () => {
      mounted = false;
      unsub();
      offlineGuard.stopMonitoring();
    };
  }, []);

  if (status.state === "online") return null;

  if (status.state === "warning") {
    const daysLeft = Math.max(1, Math.ceil(status.daysUntilLock));
    return (
      <View style={styles.banner} pointerEvents="none">
        <Text style={styles.bannerText}>
          {`Internet connection required — please connect within ${daysLeft} day${daysLeft === 1 ? "" : "s"} to avoid playback interruption.`}
        </Text>
      </View>
    );
  }

  const days = Math.floor(status.offlineDays);
  return (
    <View style={styles.lockRoot}>
      <View style={styles.lockCard}>
        <Text style={styles.lockIcon}>📶</Text>
        <Text style={styles.lockTitle}>Internet Connection Required</Text>
        <Text style={styles.lockMessage}>
          {`This device has been offline for ${days} day${days === 1 ? "" : "s"}. To continue playback, please connect this device to the internet. Playback will resume automatically once connected.`}
        </Text>
        <Pressable
          style={({ pressed }) => [styles.connectButton, pressed && styles.connectButtonPressed]}
          onPress={openNetworkSettings}
        >
          <Text style={styles.connectButtonText}>Connect to Wi-Fi</Text>
        </Pressable>
        <Text style={styles.lockSupport}>
          {`Need assistance? ${SUPPORT_PHONE} · ${SUPPORT_EMAIL}`}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    position: "absolute",
    top: 12,
    left: 0,
    right: 0,
    alignItems: "center",
    zIndex: 60,
  },
  bannerText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "600",
    textAlign: "center",
    backgroundColor: "rgba(217, 119, 6, 0.92)",
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 8,
    overflow: "hidden",
    maxWidth: "80%",
  },
  lockRoot: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(5, 10, 18, 0.97)",
    justifyContent: "center",
    alignItems: "center",
    zIndex: 100,
    padding: 32,
  },
  lockCard: {
    width: "100%",
    maxWidth: 560,
    alignItems: "center",
    backgroundColor: "#14202d",
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(120, 190, 231, 0.25)",
    paddingHorizontal: 36,
    paddingVertical: 40,
  },
  lockIcon: {
    fontSize: 56,
    marginBottom: 16,
  },
  lockTitle: {
    color: "#ffffff",
    fontSize: 26,
    fontWeight: "700",
    textAlign: "center",
    marginBottom: 14,
  },
  lockMessage: {
    color: "rgba(225, 239, 250, 0.85)",
    fontSize: 16,
    lineHeight: 24,
    textAlign: "center",
    marginBottom: 28,
  },
  connectButton: {
    backgroundColor: "#38bdf8",
    borderRadius: 12,
    paddingHorizontal: 36,
    paddingVertical: 14,
    marginBottom: 24,
  },
  connectButtonPressed: {
    backgroundColor: "#0ea5e9",
  },
  connectButtonText: {
    color: "#0b111a",
    fontSize: 17,
    fontWeight: "700",
  },
  lockSupport: {
    color: "rgba(225, 239, 250, 0.55)",
    fontSize: 13,
    textAlign: "center",
  },
});
