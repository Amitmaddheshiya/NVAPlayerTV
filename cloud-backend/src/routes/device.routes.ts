import { Router } from 'express';
import {
  getDevices,
  getDevice,
  getDeviceConfigHistory,
  heartbeat,
  updateConfig,
  sendCommand,
  deleteDevice,
  createDevice,
  updateDevice,
  updateDeviceMode,
  getDeviceMedia,
  checkDeviceActivation,
  getDeviceStats,
  getDeviceConfigForDevice,
  generateDeviceSecret,
  revokeDeviceSecret,
  resetDeviceFingerprint,
  reportDeviceHealth,
  reportCloudSyncStatus,
  retryCloudSync,
  triggerEmergency,
  clearEmergency,
  getModeDistribution,
  claimDeviceLicense,
  renewDeviceLicenseHandler,
  getDeviceLicenseHandler,
} from '../controllers/device.controller';
import { auth, adminOrDealer, deviceAuth } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/permission.middleware';

const router = Router();

router.get('/stats', auth, getDeviceStats);
router.get('/mode-distribution', auth, getModeDistribution);
router.get('/', auth, requirePermission('devices'), getDevices);
router.get('/:id', auth, requirePermission('devices'), getDevice);
router.get('/:id/media', auth, requirePermission('devices'), getDeviceMedia);
router.get('/:id/config-history', auth, requirePermission('devices'), getDeviceConfigHistory);
router.get('/:id/activation', checkDeviceActivation);
router.post('/:id/device-secret', auth, requirePermission('devices'), generateDeviceSecret);
router.delete('/:id/device-secret', auth, requirePermission('devices'), revokeDeviceSecret);
router.post('/:id/fingerprint/reset', auth, requirePermission('devices'), resetDeviceFingerprint);
router.get('/:id/cloud-config', deviceAuth, getDeviceConfigForDevice);
router.post('/', auth, requirePermission('devices'), createDevice);
router.post('/:id/heartbeat', deviceAuth, heartbeat);
router.post('/:id/health', deviceAuth, reportDeviceHealth);
router.post('/:id/sync-status', deviceAuth, reportCloudSyncStatus);
router.post('/:id/config', auth, requirePermission('devices'), updateConfig);
router.post('/:id/emergency', auth, requirePermission('devices'), triggerEmergency);
router.post('/:id/emergency/clear', auth, requirePermission('devices'), clearEmergency);
router.post('/:id/retry-cloud-sync', auth, requirePermission('devices'), retryCloudSync);
router.post('/:id/command', auth, requirePermission('devices'), sendCommand);
router.get('/:id/license', auth, requirePermission('devices'), getDeviceLicenseHandler);
router.patch('/:id/mode', auth, requirePermission('devices'), updateDeviceMode);
router.post('/:id/license', auth, requirePermission('devices'), claimDeviceLicense);
router.post('/:id/license/renew', auth, requirePermission('devices'), renewDeviceLicenseHandler);
router.put('/:id', auth, adminOrDealer, updateDevice);
router.delete('/:id', auth, adminOrDealer, deleteDevice);

export default router;
