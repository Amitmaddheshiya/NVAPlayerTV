import React from "react";
import { StyleSheet, Text, View } from "react-native";

const styles = StyleSheet.create({
  expiryBadge: {
    position: "absolute",
    top: 12,
    right: 12,
    zIndex: 50,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  expiryBadgeText: { color: "#ffffff", fontSize: 15, fontWeight: "700" },
});

/**
 * Subscription expiry badge (top-right). Uses the backend serverTime from the
 * heartbeat payload as "now" so a wrong TV clock cannot hide or fake expiry.
 * Shown only within 7 days of expiry or during the grace period.
 * Render inside the rotated player container so it follows screen orientation.
 */
export default function ExpiryBadge({ expiryInfo }: any) {
  const expiresAt = expiryInfo?.expiresAt;
  if (!expiresAt) return null;
  const now = new Date(expiryInfo?.serverTime || Date.now()).getTime();
  const expires = new Date(expiresAt).getTime();
  const graceEnd = expiryInfo?.graceEndsAt ? new Date(expiryInfo.graceEndsAt).getTime() : expires;
  const msLeft = expires - now;
  const daysLeft = Math.ceil(msLeft / 86400000);

  let bg = "";
  let text = "";
  if (now > expires) {
    // Past expiry but still inside grace — hard warning.
    const graceDays = Math.max(0, Math.ceil((graceEnd - now) / 86400000));
    bg = "#dc2626";
    text = graceDays > 0 ? `Subscription expired — ${graceDays}d left` : "Subscription expired";
  } else if (daysLeft <= 7) {
    bg = "#d97706";
    text = `Expires in ${Math.max(0, daysLeft)}d`;
  } else {
    return null;
  }
  return (
    <View style={[styles.expiryBadge, { backgroundColor: bg }]}>
      <Text style={styles.expiryBadgeText}>{text}</Text>
    </View>
  );
}
