import React, { useState } from 'react';
import { View, Text, StyleSheet, Pressable, ActivityIndicator } from 'react-native';

interface UpdatePopupProps {
  visible: boolean;
  latestVersion: string;
  apkUrl: string;
  forceUpdate?: boolean;
  onUpdate: () => void;
  onCancel: () => void;
  downloading: boolean;
  downloadProgress: number;
}

type FocusTarget = 'update' | 'cancel' | 'close' | null;

export const UpdatePopup: React.FC<UpdatePopupProps> = ({
  visible,
  latestVersion,
  apkUrl,
  forceUpdate = false,
  onUpdate,
  onCancel,
  downloading,
  downloadProgress,
}) => {
  const [focused, setFocused] = useState<FocusTarget>(null);

  if (!visible) return null;

  return (
    <View style={styles.overlay}>
      <View style={styles.container}>
        {!forceUpdate && (
          <Pressable
            style={({ pressed }) => [
              styles.closeButton,
              focused === 'close' ? styles.closeButtonFocused : null,
              pressed ? styles.buttonPressed : null,
            ]}
            onPress={onCancel}
            onFocus={() => setFocused('close')}
            onBlur={() => setFocused(null)}
            focusable
          >
            <Text style={styles.closeButtonText}>✕</Text>
          </Pressable>
        )}

        <View style={styles.iconContainer}>
          <Text style={styles.iconText}>⬇️</Text>
        </View>

        <Text style={styles.title}>{forceUpdate ? 'Update Required' : 'Update Available'}</Text>
        <Text style={styles.versionText}>Version {latestVersion}</Text>

        <Text style={styles.message}>
          {forceUpdate
            ? 'This update is required to continue using the app. Please update now.'
            : 'A new version of the app is available. Would you like to update now?'}
        </Text>

        {downloading ? (
          <View style={styles.progressContainer}>
            <ActivityIndicator size="large" color="#3b82f6" />
            <Text style={styles.progressText}>
              Downloading... {Math.round(downloadProgress)}%
            </Text>
          </View>
        ) : (
          <View style={styles.buttonContainer}>
            <Pressable
              style={({ pressed }) => [
                styles.updateButton,
                focused === 'update' ? styles.updateButtonFocused : null,
                pressed ? styles.buttonPressed : null,
              ]}
              onPress={onUpdate}
              onFocus={() => setFocused('update')}
              onBlur={() => setFocused(null)}
              focusable
              hasTVPreferredFocus
            >
              <Text style={styles.updateButtonText}>Update Now</Text>
            </Pressable>
            {!forceUpdate && (
              <Pressable
                style={({ pressed }) => [
                  styles.cancelButton,
                  focused === 'cancel' ? styles.cancelButtonFocused : null,
                  pressed ? styles.buttonPressed : null,
                ]}
                onPress={onCancel}
                onFocus={() => setFocused('cancel')}
                onBlur={() => setFocused(null)}
                focusable
              >
                <Text style={styles.cancelButtonText}>Cancel</Text>
              </Pressable>
            )}
          </View>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 9999,
  },
  container: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 24,
    width: '80%',
    maxWidth: 400,
    alignItems: 'center',
  },
  closeButton: {
    position: 'absolute',
    top: 12,
    right: 12,
    padding: 8,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  closeButtonFocused: {
    borderColor: '#3b82f6',
    backgroundColor: '#f3f4f6',
  },
  closeButtonText: {
    fontSize: 24,
    color: '#666',
    fontWeight: 'bold',
  },
  iconContainer: {
    marginBottom: 16,
  },
  iconText: {
    fontSize: 48,
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#1f2937',
    marginBottom: 8,
  },
  versionText: {
    fontSize: 16,
    color: '#6b7280',
    marginBottom: 16,
  },
  message: {
    fontSize: 14,
    color: '#4b5563',
    textAlign: 'center',
    marginBottom: 24,
    lineHeight: 20,
  },
  buttonContainer: {
    width: '100%',
    gap: 12,
  },
  updateButton: {
    backgroundColor: '#3b82f6',
    padding: 16,
    borderRadius: 8,
    alignItems: 'center',
    borderWidth: 3,
    borderColor: 'transparent',
  },
  updateButtonFocused: {
    borderColor: '#1d4ed8',
    backgroundColor: '#2563eb',
  },
  updateButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  cancelButton: {
    backgroundColor: '#f3f4f6',
    padding: 16,
    borderRadius: 8,
    alignItems: 'center',
    borderWidth: 3,
    borderColor: 'transparent',
  },
  cancelButtonFocused: {
    borderColor: '#6b7280',
    backgroundColor: '#e5e7eb',
  },
  cancelButtonText: {
    color: '#4b5563',
    fontSize: 16,
    fontWeight: '600',
  },
  buttonPressed: {
    opacity: 0.7,
  },
  progressContainer: {
    alignItems: 'center',
    paddingVertical: 16,
  },
  progressText: {
    marginTop: 12,
    fontSize: 14,
    color: '#6b7280',
  },
});
