import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  Image,
  ScrollView,
  Dimensions,
  NativeModules,
  TextInput,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { type AppMode } from "../services/setupService";
import { getCmsAccessInfo } from "../services/embeddedCmsService";
import { DEFAULT_TEST_CLOUD_API_URL } from "../services/cloudRuntimeConfig";

const { width, height } = Dimensions.get("window");
const isPortrait = height > width;
// Global scale — keeps the panel readable on phones, tablets and TVs.
const S = Math.max(0.6, Math.min(1.3, Math.min(width, height) / 900));
const sp = (n: number) => Math.round(n * S);

export default function ModeSelectionScreen({
  currentMode,
  deviceMode,
  showAdminMode = true,
  switchable = true,
  onSwitchMode,
  onClose,
  onSecretFocusChange,
}: {
  currentMode: AppMode;
  deviceMode?: string;
  showAdminMode?: boolean;
  switchable?: boolean;
  onSwitchMode: (mode: AppMode) => void;
  onClose: () => void;
  onSecretFocusChange?: (focused: boolean) => void;
}) {
  const [cmsInfo] = useState(() => getCmsAccessInfo());
  const [cloudApiUrl, setCloudApiUrl] = useState<string | null>(null);
  const [deviceId, setDeviceId] = useState<string>("");
  const [deviceSecret, setDeviceSecret] = useState<string>("");
  const [secretSaved, setSecretSaved] = useState<boolean | null>(null);
  // Secret box only appears when the CMS actually demands a device secret
  // (flag written by cloudService from the activation response) AND the
  // device is in cloud mode — LAN/USB never need cloud tokens.
  const [secretRequired, setSecretRequired] = useState(false);
  const [cloudConnectionStatus, setCloudConnectionStatus] = useState<'checking' | 'connected' | 'offline'>('checking');
  const [focused, setFocused] = useState<"lan" | "cloud" | "admin" | "close" | null>(null);
  // USB-mode devices must not advertise the LAN CMS — show a USB panel
  // instead of the QR code / IP / URL block.
  const isUsbMode = deviceMode === "usb" && currentMode !== "cloudMode";

  useEffect(() => {
    // Load cloud API URL when component mounts
    setCloudApiUrl(DEFAULT_TEST_CLOUD_API_URL);
    // Device ID — same ANDROID_ID shown on the activation lock page, so the
    // user can quote it to support from any mode (USB/LAN/Cloud).
    (async () => {
      let id = "";
      try {
        id = String((NativeModules as any)?.DeviceIdModule?.getDeviceId?.() || "").trim();
      } catch { id = ""; }
      if (!id) id = (await AsyncStorage.getItem("@signage_device_id")) || "";
      setDeviceId(id);
      const savedSecret = await AsyncStorage.getItem("@signage_device_secret");
      setDeviceSecret(savedSecret || "");
      setSecretSaved(!!savedSecret);
      setSecretRequired((await AsyncStorage.getItem("@signage_secret_required")) === "1");
    })();
  }, []);

  const handleSaveSecret = async () => {
    const trimmed = deviceSecret.trim();
    if (trimmed) {
      await AsyncStorage.setItem("@signage_device_secret", trimmed);
    } else {
      await AsyncStorage.removeItem("@signage_device_secret");
    }
    setSecretSaved(!!trimmed);
  };

  useEffect(() => {
    if (currentMode !== 'cloudMode' || !cloudApiUrl) return;
    let active = true;
    const checkConnection = async () => {
      setCloudConnectionStatus('checking');
      try {
        const response = await fetch(`${cloudApiUrl.replace(/\/$/, '')}/health`);
        if (active) setCloudConnectionStatus(response.ok ? 'connected' : 'offline');
      } catch {
        if (active) setCloudConnectionStatus('offline');
      }
    };
    checkConnection().catch(() => undefined);
    const timer = setInterval(() => {
      checkConnection().catch(() => undefined);
    }, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [currentMode, cloudApiUrl]);

  const handleLanMode = () => {
    onSwitchMode("tvMode");
  };

  const handleCloudMode = () => {
    onSwitchMode("cloudMode");
  };

  const handleAdminMode = () => {
    onSwitchMode("adminOnlyMode");
  };

  const qrSize = Math.min(Math.round(width * 0.26), Math.round(height * 0.2), 150);

  return (
    <View style={styles.container}>
      {/* Ambient background glows */}
      <View style={styles.bgGlowTop} />
      <View style={styles.bgGlowBottom} />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.panel, isPortrait ? styles.panelPortrait : styles.panelLandscape]}>
          {/* ── Brand header ─────────────────────────────────────── */}
          <View style={styles.brandRow}>
            <View style={styles.brandOrb}>
              <View style={styles.brandOrbRowRed} />
              <View style={styles.brandOrbRowWhite} />
              <View style={styles.brandOrbRowBlue} />
              <Text style={styles.brandOrbLetter}>N</Text>
            </View>
            <View style={styles.brandTextCol}>
              <Text style={styles.brandTitle}>NVAPlayer Signage</Text>
              <Text style={styles.brandSub}>Device Panel</Text>
            </View>
            <Pressable
              onPress={onClose}
              onFocus={() => setFocused("close")}
              onBlur={() => setFocused(null)}
              style={({ pressed }) => [
                styles.closeChip,
                focused === "close" ? styles.chipFocused : null,
                pressed ? styles.buttonPressed : null,
              ]}
              focusable
            >
              <Text style={styles.closeChipText}>✕ Close</Text>
            </Pressable>
          </View>

          {/* ── Access card (LAN/USB) or Cloud status card ────────── */}
          {currentMode !== "cloudMode" ? (
            <View style={styles.card}>
              {isUsbMode ? (
                <>
                  <Text style={styles.cardTitle}>USB Mode Active</Text>
                  <Text style={styles.cardBody}>
                    This device plays content directly from a USB drive.{"\n"}
                    No CMS connection is used in USB mode.
                  </Text>
                  <View style={[styles.usbBadge, { width: qrSize, height: qrSize }]}>
                    <Text style={styles.usbBadgeIcon}>USB</Text>
                  </View>
                  <Text style={styles.usbModeLabel}>USB MODE</Text>
                  <Text style={styles.usbModeHint}>LAN CMS locked</Text>
                </>
              ) : (
                <>
                  <Text style={styles.cardTitle}>Scan to Open CMS</Text>
                  <Text style={styles.cardBody}>
                    Scan this QR code with your phone to access the CMS for this device.
                  </Text>
                  <View style={styles.qrWrap}>
                    {cmsInfo.qrDataUri ? (
                      <Image source={{ uri: cmsInfo.qrDataUri }} style={{ width: qrSize, height: qrSize }} resizeMode="contain" />
                    ) : (
                      <View style={[styles.qrPlaceholder, { width: qrSize, height: qrSize }]}>
                        <Text style={styles.qrPlaceholderText}>QR Code</Text>
                      </View>
                    )}
                  </View>
                  <View style={styles.infoGrid}>
                    <View style={styles.infoItem}>
                      <Text style={styles.infoLabel}>CMS URL</Text>
                      <Text style={styles.infoValue} numberOfLines={1}>{cmsInfo.localUrl || "—"}</Text>
                    </View>
                    <View style={styles.infoItem}>
                      <Text style={styles.infoLabel}>Local IP</Text>
                      <Text style={styles.infoValue}>{cmsInfo.ipAddress || "Loading..."}</Text>
                    </View>
                  </View>
                  <View style={styles.tipBox}>
                    <Text style={styles.tipTitle}>Usage Tips</Text>
                    <Text style={styles.tipText}>
                      <Text style={styles.tipBold}>LAN Mode:</Text> Offline playback, content stored locally. Access via IP above.
                    </Text>
                    <Text style={styles.tipText}>
                      <Text style={styles.tipBold}>Cloud Mode:</Text> Remote management via cloud backend. Requires internet.
                    </Text>
                    <Text style={styles.tipText}>
                      <Text style={styles.tipBold}>Admin Only:</Text> Manage other TVs via their CMS. No local playback.
                    </Text>
                  </View>
                </>
              )}
            </View>
          ) : (
            <View style={styles.card}>
              <View style={styles.cloudHeaderRow}>
                <Text style={styles.cardTitle}>Cloud Connection</Text>
                <View style={[
                  styles.statusDot,
                  cloudConnectionStatus === 'connected' ? styles.statusConnected :
                  cloudConnectionStatus === 'offline' ? styles.statusOffline : styles.statusChecking
                ]} />
              </View>
              <View style={styles.infoGrid}>
                <View style={styles.infoItem}>
                  <Text style={styles.infoLabel}>Connected to</Text>
                  <Text style={styles.infoValue} numberOfLines={1}>{cloudApiUrl || "Not connected"}</Text>
                </View>
                <View style={styles.infoItem}>
                  <Text style={styles.infoLabel}>Status</Text>
                  <Text style={[
                    styles.infoValue,
                    cloudConnectionStatus === 'connected' ? styles.statusTextConnected :
                    cloudConnectionStatus === 'offline' ? styles.statusTextOffline : styles.statusTextChecking
                  ]}>
                    {cloudConnectionStatus === 'connected' ? 'Connected' :
                     cloudConnectionStatus === 'offline' ? 'Offline — check the TV-reachable API URL' : 'Checking connection…'}
                  </Text>
                </View>
              </View>
            </View>
          )}

          {/* ── Mode buttons — only unmanaged legacy devices ──────── */}
          {switchable && (
            <View style={[styles.modesRow, isPortrait ? styles.modesCol : styles.modesRowLandscape]}>
              <Pressable
                onPress={handleLanMode}
                onFocus={() => setFocused("lan")}
                onBlur={() => setFocused(null)}
                style={({ pressed }) => [
                  styles.modeBtn,
                  focused === "lan" ? styles.btnFocused : null,
                  pressed ? styles.buttonPressed : null,
                ]}
                focusable
                hasTVPreferredFocus
              >
                <Text style={styles.modeBtnTitle}>LAN Mode</Text>
                <Text style={styles.modeBtnHint}>Offline with embedded CMS</Text>
              </Pressable>

              <Pressable
                onPress={handleCloudMode}
                onFocus={() => setFocused("cloud")}
                onBlur={() => setFocused(null)}
                style={({ pressed }) => [
                  styles.modeBtn,
                  styles.modeBtnCloud,
                  focused === "cloud" ? styles.btnFocused : null,
                  pressed ? styles.buttonPressed : null,
                ]}
                focusable
              >
                <Text style={styles.modeBtnTitle}>Cloud Mode</Text>
                <Text style={styles.modeBtnHint}>Remote management via cloud</Text>
              </Pressable>

              {showAdminMode && (
                <Pressable
                  onPress={handleAdminMode}
                  onFocus={() => setFocused("admin")}
                  onBlur={() => setFocused(null)}
                  style={({ pressed }) => [
                    styles.modeBtn,
                    styles.modeBtnAdmin,
                    focused === "admin" ? styles.btnFocused : null,
                    pressed ? styles.buttonPressed : null,
                  ]}
                  focusable
                >
                  <Text style={styles.modeBtnTitle}>Admin Only</Text>
                  <Text style={styles.modeBtnHint}>Manage a TV CMS</Text>
                </Pressable>
              )}
            </View>
          )}

          {/* ── Device ID chip ────────────────────────────────────── */}
          {deviceId ? (
            <View style={styles.deviceIdChip}>
              <Text style={styles.deviceIdChipLabel}>DEVICE ID</Text>
              <Text style={styles.deviceIdChipValue} selectable>{deviceId}</Text>
            </View>
          ) : null}

          {/* ── Device Secret — only when CMS requires it (cloud) ──── */}
          {currentMode === "cloudMode" && secretRequired && (
            <View style={styles.secretCard}>
              <Text style={styles.secretLabel}>
                🔐 Device Secret {secretSaved ? "· saved" : "· required by admin"}
              </Text>
              <View style={styles.secretRow}>
                <TextInput
                  style={styles.secretInput}
                  value={deviceSecret}
                  onChangeText={(v) => { setDeviceSecret(v); setSecretSaved(null); }}
                  onFocus={() => onSecretFocusChange?.(true)}
                  onBlur={() => onSecretFocusChange?.(false)}
                  placeholder="Paste secret from CMS"
                  placeholderTextColor="#64748b"
                  autoCapitalize="none"
                  autoCorrect={false}
                  secureTextEntry
                />
                <Pressable
                  onPress={handleSaveSecret}
                  style={({ pressed }) => [styles.secretSaveBtn, pressed ? styles.buttonPressed : null]}
                  focusable
                >
                  <Text style={styles.secretSaveText}>Save</Text>
                </Pressable>
              </View>
              <Text style={styles.secretHint}>
                Required by your admin — paste the Device Secret from the CMS.
              </Text>
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "#020617",
  },
  bgGlowTop: {
    position: "absolute",
    top: -140 * S,
    left: -90 * S,
    width: 460 * S,
    height: 460 * S,
    borderRadius: 999,
    backgroundColor: "rgba(59,130,246,0.14)",
  },
  bgGlowBottom: {
    position: "absolute",
    bottom: -160 * S,
    right: -90 * S,
    width: 500 * S,
    height: 500 * S,
    borderRadius: 999,
    backgroundColor: "rgba(239,68,68,0.12)",
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: sp(16),
  },
  panel: {
    width: "100%",
    backgroundColor: "rgba(15,23,42,0.94)",
    borderRadius: sp(20),
    borderWidth: 1,
    borderColor: "rgba(148,163,184,0.18)",
    padding: sp(20),
    gap: sp(14),
    shadowColor: "#000",
    shadowOpacity: 0.5,
    shadowRadius: 30,
    shadowOffset: { width: 0, height: 12 },
    elevation: 12,
  },
  panelPortrait: {
    maxWidth: Math.min(width - sp(24), 560 * S + 160),
  },
  panelLandscape: {
    maxWidth: Math.min(width * 0.7, 680 * S + 240),
  },

  // ── Brand header ────────────────────────────────────────────────
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: sp(12),
    paddingBottom: sp(12),
    borderBottomWidth: 1,
    borderBottomColor: "rgba(148,163,184,0.14)",
  },
  brandOrb: {
    width: sp(44),
    height: sp(44),
    borderRadius: sp(22),
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#ffffff",
  },
  brandOrbRowRed: {
    position: "absolute", top: 0, left: 0, right: 0, height: "33.4%",
    backgroundColor: "#ef4444",
  },
  brandOrbRowWhite: {
    position: "absolute", top: "33.3%", left: 0, right: 0, height: "33.4%",
    backgroundColor: "#ffffff",
  },
  brandOrbRowBlue: {
    position: "absolute", bottom: 0, left: 0, right: 0, height: "33.4%",
    backgroundColor: "#3b82f6",
  },
  brandOrbLetter: {
    fontSize: sp(22),
    fontWeight: "900",
    color: "#f97316",
  },
  brandTextCol: {
    flex: 1,
  },
  brandTitle: {
    fontSize: sp(20),
    fontWeight: "800",
    color: "#f8fafc",
    letterSpacing: 0.3,
  },
  brandSub: {
    fontSize: sp(12),
    color: "#94a3b8",
    marginTop: 1,
  },
  closeChip: {
    paddingHorizontal: sp(14),
    paddingVertical: sp(8),
    borderRadius: sp(999),
    backgroundColor: "rgba(148,163,184,0.12)",
    borderWidth: 1,
    borderColor: "rgba(148,163,184,0.2)",
  },
  closeChipText: {
    color: "#cbd5e1",
    fontSize: sp(13),
    fontWeight: "700",
  },
  chipFocused: {
    borderColor: "#3b82f6",
    backgroundColor: "rgba(59,130,246,0.15)",
  },

  // ── Cards ───────────────────────────────────────────────────────
  card: {
    backgroundColor: "rgba(30,41,59,0.65)",
    borderRadius: sp(16),
    borderWidth: 1,
    borderColor: "rgba(148,163,184,0.14)",
    padding: sp(16),
    gap: sp(10),
    alignItems: "center",
  },
  cardTitle: {
    fontSize: sp(17),
    fontWeight: "800",
    color: "#f8fafc",
    alignSelf: "flex-start",
  },
  cardBody: {
    fontSize: sp(13),
    color: "#94a3b8",
    lineHeight: sp(19),
    alignSelf: "stretch",
  },
  cloudHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: sp(10),
    alignSelf: "stretch",
  },
  statusDot: {
    width: sp(10),
    height: sp(10),
    borderRadius: sp(5),
  },
  statusConnected: { backgroundColor: "#22c55e" },
  statusOffline: { backgroundColor: "#ef4444" },
  statusChecking: { backgroundColor: "#f59e0b" },
  statusTextConnected: { color: "#22c55e" },
  statusTextOffline: { color: "#ef4444" },
  statusTextChecking: { color: "#f59e0b" },

  qrWrap: {
    backgroundColor: "#ffffff",
    padding: sp(10),
    borderRadius: sp(12),
    marginVertical: sp(4),
  },
  qrPlaceholder: {
    backgroundColor: "#1e293b",
    borderRadius: sp(8),
    justifyContent: "center",
    alignItems: "center",
  },
  qrPlaceholderText: {
    color: "#64748b",
    fontSize: sp(12),
  },
  usbBadge: {
    backgroundColor: "#0f172a",
    borderRadius: sp(12),
    borderWidth: 2,
    borderColor: "#38bdf8",
    justifyContent: "center",
    alignItems: "center",
  },
  usbBadgeIcon: {
    color: "#38bdf8",
    fontSize: sp(22),
    fontWeight: "900",
    letterSpacing: 2,
  },
  usbModeLabel: {
    fontSize: sp(12),
    fontWeight: "800",
    color: "#38bdf8",
    letterSpacing: 1.5,
  },
  usbModeHint: {
    fontSize: sp(10),
    color: "#64748b",
  },
  infoGrid: {
    alignSelf: "stretch",
    gap: sp(8),
  },
  infoItem: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "rgba(2,6,23,0.5)",
    borderRadius: sp(10),
    paddingHorizontal: sp(12),
    paddingVertical: sp(9),
    gap: sp(10),
  },
  infoLabel: {
    fontSize: sp(11),
    fontWeight: "700",
    color: "#64748b",
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  infoValue: {
    fontSize: sp(13),
    fontWeight: "600",
    color: "#e2e8f0",
    flexShrink: 1,
    textAlign: "right",
  },
  tipBox: {
    alignSelf: "stretch",
    backgroundColor: "rgba(59,130,246,0.08)",
    borderRadius: sp(10),
    borderWidth: 1,
    borderColor: "rgba(59,130,246,0.18)",
    padding: sp(12),
    gap: sp(5),
  },
  tipTitle: {
    fontSize: sp(12),
    fontWeight: "800",
    color: "#93c5fd",
  },
  tipText: {
    fontSize: sp(12),
    color: "#cbd5e1",
    lineHeight: sp(18),
  },
  tipBold: {
    fontWeight: "700",
    color: "#f8fafc",
  },

  // ── Mode buttons ────────────────────────────────────────────────
  modesRow: {
    gap: sp(10),
  },
  modesRowLandscape: {
    flexDirection: "row",
  },
  modesCol: {
    flexDirection: "column",
  },
  modeBtn: {
    flex: 1,
    alignItems: "center",
    gap: sp(3),
    backgroundColor: "rgba(30,41,59,0.8)",
    borderRadius: sp(14),
    borderWidth: 1,
    borderColor: "rgba(148,163,184,0.18)",
    paddingVertical: sp(14),
    paddingHorizontal: sp(10),
  },
  modeBtnCloud: {
    borderColor: "rgba(59,130,246,0.35)",
    backgroundColor: "rgba(59,130,246,0.1)",
  },
  modeBtnAdmin: {
    borderColor: "rgba(148,163,184,0.25)",
  },
  modeBtnTitle: {
    fontSize: sp(14),
    fontWeight: "800",
    color: "#f8fafc",
  },
  modeBtnHint: {
    fontSize: sp(11),
    color: "#94a3b8",
    textAlign: "center",
  },
  btnFocused: {
    borderColor: "#3b82f6",
    backgroundColor: "rgba(59,130,246,0.18)",
    transform: [{ scale: 1.03 }],
  },
  buttonPressed: {
    opacity: 0.75,
  },

  // ── Device ID chip ──────────────────────────────────────────────
  deviceIdChip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: sp(10),
    backgroundColor: "rgba(2,6,23,0.6)",
    borderRadius: sp(12),
    borderWidth: 1,
    borderColor: "rgba(148,163,184,0.14)",
    paddingHorizontal: sp(14),
    paddingVertical: sp(11),
  },
  deviceIdChipLabel: {
    fontSize: sp(10),
    fontWeight: "800",
    color: "#64748b",
    letterSpacing: 1,
  },
  deviceIdChipValue: {
    fontSize: sp(13),
    fontWeight: "700",
    color: "#e2e8f0",
    letterSpacing: 1,
  },

  // ── Secret card ─────────────────────────────────────────────────
  secretCard: {
    backgroundColor: "rgba(245,158,11,0.07)",
    borderRadius: sp(14),
    borderWidth: 1,
    borderColor: "rgba(245,158,11,0.25)",
    padding: sp(14),
    gap: sp(10),
  },
  secretLabel: {
    fontSize: sp(13),
    fontWeight: "800",
    color: "#fbbf24",
  },
  secretRow: {
    flexDirection: "row",
    gap: sp(10),
    alignItems: "center",
  },
  secretInput: {
    flex: 1,
    backgroundColor: "rgba(2,6,23,0.7)",
    borderRadius: sp(10),
    borderWidth: 1,
    borderColor: "rgba(148,163,184,0.2)",
    paddingHorizontal: sp(12),
    paddingVertical: sp(10),
    color: "#f8fafc",
    fontSize: sp(14),
  },
  secretSaveBtn: {
    backgroundColor: "#3b82f6",
    borderRadius: sp(10),
    paddingHorizontal: sp(18),
    paddingVertical: sp(11),
  },
  secretSaveText: {
    color: "#ffffff",
    fontSize: sp(13),
    fontWeight: "800",
  },
  secretHint: {
    fontSize: sp(11),
    color: "#94a3b8",
  },
});
