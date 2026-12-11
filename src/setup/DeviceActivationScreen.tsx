import React, { useEffect, useMemo, useState } from "react";
import { View, Text, StyleSheet, useWindowDimensions, Image, ScrollView } from "react-native";
import { NativeModules } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { DEFAULT_TEST_CLOUD_API_URL } from "../services/cloudRuntimeConfig";
import NativeVideoPlayer from "../player/NativeVideoPlayer";

const DEVICE_ACTIVATED_KEY = "@device_activated";

interface LockCopy {
  icon: string;
  title: string;
  message: string;
}

// Reason-specific lock copy — a customer in Mumbai must instantly understand
// WHY the TV is locked (expired vs disabled vs unregistered) without calling
// support. Unknown/absent reasons fall back to the generic activation copy.
const LOCK_COPY: Record<string, LockCopy> = {
  expired: {
    icon: "⏳",
    title: "Subscription Expired",
    message: "This device's subscription has ended. Please contact your administrator or dealer to renew it — playback resumes automatically once renewed.",
  },
  manual: {
    icon: "⛔",
    title: "Device Disabled",
    message: "This device was disabled by your administrator. Please contact them to re-enable it.",
  },
  suspended: {
    icon: "⛔",
    title: "Device Suspended",
    message: "This device is suspended. Please contact your administrator or dealer for assistance.",
  },
  fingerprint_mismatch: {
    icon: "🛡️",
    title: "Device Verification Issue",
    message: "The device hardware could not be verified. Please contact support — your administrator can reset the device binding from the CMS.",
  },
  not_registered: {
    icon: "📋",
    title: "Device Not Registered",
    message: "This device is not registered in the system yet. Please ask your administrator to add this Device ID from the CMS.",
  },
  not_activated: {
    icon: "🔒",
    title: "Device Activation Required",
    message: "This device has not been activated yet. Please ask your administrator to activate it from the CMS using the Device ID below.",
  },
  deactivated: {
    icon: "🔒",
    title: "Device Deactivated",
    message: "This device was deactivated. Please contact your administrator or dealer to reactivate it.",
  },
};

const DEFAULT_COPY: LockCopy = {
  icon: "🔒",
  title: "Device Activation Required",
  message: "This device needs to be activated before it can play content. Please contact your administrator or dealer.",
};

export default function DeviceActivationScreen({ reason }: { reason?: string | null }) {
  const [deviceId, setDeviceId] = useState<string>("Loading...");
  // Standby background video is bundled in the APK (android/app/src/main/
  // assets) — zero network/server cost. If it ever fails to decode we fall
  // back to the plain dark background instead of a black screen.
  const [videoFailed, setVideoFailed] = useState(false);
  const copy = LOCK_COPY[String(reason || "")] || DEFAULT_COPY;
  // Live dimensions — orientation can change at runtime (vertical TV,
  // rotation), so compute per-render instead of once at module load.
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;
  const isSmallScreen = Math.min(width, height) < 720;
  // Portrait gets a bigger QR — it's the primary action on the lock page.
  const qrSize = isLandscape ? 140 : isSmallScreen ? 130 : 180;
  const styles = useMemo(
    () => buildStyles(isLandscape, isSmallScreen),
    [isLandscape, isSmallScreen]
  );

  useEffect(() => {
    const loadDeviceId = () => {
      try {
        const id = (NativeModules as any)?.DeviceIdModule?.getDeviceId?.();
        if (id) {
          setDeviceId(id);
        }
      } catch (error) {
        console.error("Failed to get device ID:", error);
        setDeviceId("Unknown");
      }
    };
    loadDeviceId();
  }, []);

  return (
    <View style={styles.container}>
      {/* Standby attract video — bundled asset, loops muted forever.
          Portrait TVs get the portrait cut, landscape TVs the landscape one. */}
      {!videoFailed && (
        <NativeVideoPlayer
          src={isLandscape
            ? "asset:///standby_video_landscape.mp4"
            : "asset:///standby_video_portrait.mp4"}
          style={StyleSheet.absoluteFill}
          resizeMode="stretch"
          muted
          repeat
          onError={() => setVideoFailed(true)}
        />
      )}
      {/* Dim overlay keeps the activation card readable over any video frame. */}
      <View style={styles.videoOverlay} pointerEvents="none" />
      <ScrollView style={styles.scroll} contentContainerStyle={styles.containerInner}>
      <View style={[styles.card, isLandscape && styles.cardLandscape]}>
        {/* Left/top: lock reason + device id + support contact */}
        <View style={[styles.infoSection, isLandscape && styles.infoSectionLandscape]}>
          <View style={styles.iconContainer}>
            <Text style={styles.icon}>{copy.icon}</Text>
          </View>
          <Text style={styles.title}>{copy.title}</Text>
          <Text style={styles.message}>{copy.message}</Text>

          <View style={styles.deviceIdBox}>
            <Text style={styles.deviceIdLabel}>Device ID</Text>
            <Text style={styles.deviceIdValue}>{deviceId}</Text>
          </View>

          <View style={styles.contactBox}>
            <Text style={styles.contactTitle}>Contact Support</Text>
            <Text style={styles.contactItem}>
              <Text style={styles.contactLabel}>Phone:</Text> +91 92278 96944
            </Text>
            <Text style={styles.contactItem}>
              <Text style={styles.contactLabel}>Email:</Text> nextviewsignage@mail.com
            </Text>
          </View>

          <Text style={styles.note}>
            Note: Once activated, this screen will not appear again.
          </Text>
        </View>

        {/* Right/bottom: self-serve activation QR — scans to the CMS
            /activate page where the customer fills the form; admin
            confirm activates this TV. Hidden until the ID is known. */}
        {deviceId !== "Loading..." && deviceId !== "Unknown" && (
          <View style={[styles.qrSection, isLandscape && styles.qrSectionLandscape]}>
            <Image
              source={{
                uri: `${DEFAULT_TEST_CLOUD_API_URL.replace(/\/+$/, "")}/api/public/activate/qr.png?d=${encodeURIComponent(deviceId)}`,
              }}
              style={[styles.qrImage, { width: qrSize, height: qrSize }]}
              resizeMode="contain"
            />
            <Text style={styles.qrHint}>Scan with your phone to activate this TV</Text>
          </View>
        )}
      </View>
      </ScrollView>
    </View>
  );
}

export async function isDeviceActivated(): Promise<boolean> {
  try {
    const activated = await AsyncStorage.getItem(DEVICE_ACTIVATED_KEY);
    return activated === "true";
  } catch {
    return false;
  }
}

export async function setDeviceActivated(activated: boolean): Promise<void> {
  try {
    await AsyncStorage.setItem(DEVICE_ACTIVATED_KEY, activated ? "true" : "false");
  } catch (error) {
    console.error("Failed to set device activation status:", error);
  }
}

function buildStyles(isLandscape: boolean, isSmallScreen: boolean) {
  return StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0b111a",
  },
  scroll: {
    flex: 1,
    backgroundColor: "transparent",
  },
  videoOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(11, 17, 26, 0.4)",
  },
  containerInner: {
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  card: {
    width: "100%",
    maxWidth: isLandscape ? 980 : isSmallScreen ? 500 : 680,
    maxHeight: isLandscape ? "92%" : undefined,
    // Transparent card — the bundled standby video is the page background,
    // so the lock info floats over it instead of sitting on a navy slab.
    backgroundColor: "transparent",
    borderRadius: isSmallScreen ? 16 : 20,
    padding: isLandscape ? 28 : isSmallScreen ? 24 : 36,
    borderWidth: 1,
    borderColor: "rgba(120, 190, 231, 0.25)",
    alignItems: "center",
  },
  // Landscape (TV): info left, QR right — uses the wide screen instead of
  // stacking everything into a tall narrow column.
  cardLandscape: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 32,
  },
  infoSection: {
    alignItems: "center",
    width: "100%",
  },
  infoSectionLandscape: {
    flex: 1,
    maxWidth: 560,
    alignItems: "flex-start",
  },
  qrSection: {
    alignItems: "center",
    marginTop: isLandscape ? 18 : 28,
    marginBottom: 4,
  },
  qrSectionLandscape: {
    marginTop: 0,
    alignSelf: "center",
  },
  qrImage: {
    borderRadius: 12,
    backgroundColor: "#ffffff",
  },
  qrHint: {
    marginTop: 8,
    fontSize: 13,
    color: "#6b7280",
    textAlign: "center",
  },
  iconContainer: {
    marginBottom: 20,
  },
  icon: {
    fontSize: isSmallScreen ? 48 : 64,
  },
  title: {
    color: "#ffffff",
    fontSize: isSmallScreen ? 22 : 28,
    fontWeight: "bold",
    textAlign: isLandscape ? "left" : "center",
    marginBottom: 12,
  },
  message: {
    color: "rgba(225, 239, 250, 0.85)",
    fontSize: isSmallScreen ? 13 : 15,
    textAlign: isLandscape ? "left" : "center",
    lineHeight: isSmallScreen ? 19 : 22,
    marginBottom: 20,
  },
  deviceIdBox: {
    width: "100%",
    backgroundColor: "rgba(0, 0, 0, 0.3)",
    borderRadius: isSmallScreen ? 10 : 12,
    padding: isSmallScreen ? 16 : 20,
    marginBottom: 24,
    alignItems: isLandscape ? "flex-start" : "center",
  },
  deviceIdLabel: {
    color: "#73c6ff",
    fontSize: isSmallScreen ? 12 : 14,
    fontWeight: "600",
    marginBottom: 8,
    textTransform: "uppercase",
    letterSpacing: 1,
  },
  deviceIdValue: {
    color: "#ffffff",
    fontSize: isSmallScreen ? 18 : 22,
    fontWeight: "bold",
    fontFamily: "monospace",
    textAlign: "center",
  },
  contactBox: {
    width: "100%",
    backgroundColor: "rgba(115, 198, 255, 0.1)",
    borderRadius: isSmallScreen ? 10 : 12,
    padding: isSmallScreen ? 16 : 20,
    marginBottom: 20,
  },
  contactTitle: {
    color: "#73c6ff",
    fontSize: isSmallScreen ? 14 : 16,
    fontWeight: "bold",
    marginBottom: 12,
    textAlign: isLandscape ? "left" : "center",
  },
  contactItem: {
    color: "rgba(225, 239, 250, 0.9)",
    fontSize: isSmallScreen ? 13 : 15,
    marginBottom: 8,
    textAlign: isLandscape ? "left" : "center",
  },
  contactLabel: {
    fontWeight: "bold",
    color: "#ffffff",
  },
  note: {
    color: "rgba(225, 239, 250, 0.6)",
    fontSize: isSmallScreen ? 11 : 12,
    textAlign: isLandscape ? "left" : "center",
    fontStyle: "italic",
  },
  });
}
