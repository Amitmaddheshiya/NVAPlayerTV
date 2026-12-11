import axios from 'axios';
import { Sha256 } from '../utils/sha256';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000/api';

const api = axios.create({
  baseURL: API_URL,
  timeout: 60000, // 60s — prevents hung requests from spinning forever
  headers: {
    'Content-Type': 'application/json',
  },
});

// Add token to requests
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Handle response errors
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response) {
      // Server responded with error status
      if (error.response.status === 401) {
        // Unauthorized - clear token and redirect to login
        localStorage.removeItem('token');
        window.location.href = '/login';
      } else if (error.response.status === 403) {
        console.error('Access denied:', error.response.data.error || 'You do not have permission');
      } else if (error.response.status === 404) {
        console.error('Resource not found:', error.response.data.error || 'The requested resource was not found');
      } else if (error.response.status === 500) {
        console.error('Server error:', error.response.data.error || 'An unexpected error occurred');
      }
    } else if (error.request) {
      // Request made but no response
      console.error('Network error: Unable to connect to server');
    } else {
      // Error in request setup
      console.error('Request error:', error.message);
    }
    return Promise.reject(error);
  }
);

// Auth
export const authAPI = {
  register: (email: string, password: string, role?: string) =>
    api.post('/auth/register', { email, password, role }),
  login: (email: string, password: string) =>
    api.post('/auth/login', { email, password }),
  logout: () => api.post('/auth/logout'),
};

// Devices
export const deviceAPI = {
  getDevices: (params?: { status?: string; group?: string; page?: number; limit?: number; assignedUserId?: string; excludeAssignedUserId?: string; search?: string; mode?: string }) =>
    api.get('/devices', { params }),
  getDevice: (id: string) => api.get(`/devices/${id}`),
  getDeviceMedia: (id: string) => api.get(`/devices/${id}/media`),
  getConfigHistory: (id: string) => api.get(`/devices/${id}/config-history`),
  retryCloudSync: (id: string) => api.post(`/devices/${id}/retry-cloud-sync`),
  getDeviceStats: () => api.get('/devices/stats'),
  heartbeat: (id: string, data: any) => api.post(`/devices/${id}/heartbeat`, data),
  updateConfig: (id: string, config: any) => api.post(`/devices/${id}/config`, { config }),
  sendCommand: (id: string, command: string) => api.post(`/devices/${id}/command`, { command }),
  deleteDevice: (id: string) => api.delete(`/devices/${id}`),
  createDevice: (data: any) => api.post('/devices', data),
  updateDevice: (id: string, data: any) => api.put(`/devices/${id}`, data),
  updateDeviceMode: (id: string, data: { mode?: 'lan' | 'cloud' | 'usb' | 'adminOnly' }) =>
    api.patch(`/devices/${id}/mode`, data),
  checkActivation: (id: string) => api.get(`/devices/${id}/activation`),
  triggerEmergency: (id: string, payload: { kind?: 'message' | 'media'; type?: string; title?: string; message?: string; mediaUrl?: string; mediaType?: string; sound?: boolean }) =>
    api.post(`/devices/${id}/emergency`, payload),
  clearEmergency: (id: string) => api.post(`/devices/${id}/emergency/clear`),
  generateDeviceSecret: (id: string) => api.post(`/devices/${id}/device-secret`),
  revokeDeviceSecret: (id: string) => api.delete(`/devices/${id}/device-secret`),
  resetFingerprint: (id: string) => api.post(`/devices/${id}/fingerprint/reset`),
  getModeDistribution: () => api.get('/devices/mode-distribution'),
};

// Media
const CHUNKED_UPLOAD_THRESHOLD_BYTES = 32 * 1024 * 1024;

async function sha256Buffer(buffer: ArrayBuffer): Promise<string> {
  if (!globalThis.crypto?.subtle) return '';
  const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function createUploadId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    return (character === 'x' ? random : (random & 0x3) | 0x8).toString(16);
  });
}

async function uploadMediaResumable(
  file: File,
  section?: number,
  deviceId?: string,
  folder?: string,
  onProgress?: (percent: number) => void,
) {
  const resumeKey = `cloud-upload:${deviceId || ''}:${section || ''}:${folder || ''}:${file.name}:${file.size}:${file.lastModified}`;
  let uploadId = localStorage.getItem(resumeKey) || '';
  let status: { chunkSize: number; totalChunks: number; receivedChunks: number[] } | null = null;

  if (uploadId) {
    try {
      const response = await api.get(`/media/uploads/${encodeURIComponent(uploadId)}`);
      status = response.data;
    } catch (error: any) {
      if (error?.response?.status !== 404) throw error;
      localStorage.removeItem(resumeKey);
      uploadId = '';
    }
  }

  if (!uploadId || !status) {
    uploadId = uploadId || createUploadId();
    localStorage.setItem(resumeKey, uploadId);
    const response = await api.post('/media/uploads/init', {
      uploadId,
      filename: file.name,
      size: file.size,
      mimeType: file.type || 'application/octet-stream',
      section,
      deviceId,
      folder,
    });
    const returnedUploadId = String(response.data.uploadId || '');
    if (returnedUploadId !== uploadId) throw new Error('The server returned a different upload session ID');
    status = response.data;
  }

  const chunkSize = Number(status.chunkSize || 0);
  const totalChunks = Number(status.totalChunks || 0);
  if (!chunkSize || !totalChunks || totalChunks !== Math.ceil(file.size / chunkSize)) {
    throw new Error('The saved upload session does not match the selected file');
  }
  const received = new Set((status.receivedChunks || []).map(Number));
  // Whole-file hash is only computable when every chunk is uploaded in this
  // session — a resumed upload would need to re-read already-received chunks.
  const trackWholeFile = received.size === 0;
  const fileHasher = trackWholeFile ? new Sha256() : null;
  let completedBytes = Array.from(received).reduce(
    (sum, index) => sum + Math.min(chunkSize, Math.max(0, file.size - index * chunkSize)),
    0,
  );
  onProgress?.(Math.min(99, Math.round((completedBytes / file.size) * 100)));

  for (let index = 0; index < totalChunks; index += 1) {
    if (received.has(index)) continue;
    const start = index * chunkSize;
    const end = Math.min(file.size, start + chunkSize);
    const chunk = file.slice(start, end);
    // Hash once per chunk, BEFORE the retry loop — a retried upload must not
    // feed the same bytes into the whole-file hasher twice.
    const buffer = await chunk.arrayBuffer();
    fileHasher?.update(new Uint8Array(buffer));
    const chunkHash = await sha256Buffer(buffer);
    let lastError: any;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const formData = new FormData();
        formData.append('sha256', chunkHash);
        formData.append('chunk', chunk, file.name);
        await api.put(`/media/uploads/${encodeURIComponent(uploadId)}/chunks/${index}`, formData, {
          timeout: 0, // chunk uploads can be slow on LAN; they have their own retry
          headers: { 'Content-Type': 'multipart/form-data' },
          onUploadProgress: (event) => {
            const sent = Math.min(chunk.size, Number(event.loaded || 0));
            const percent = Math.round(((completedBytes + sent) / file.size) * 100);
            onProgress?.(Math.min(99, percent));
          },
        });
        lastError = null;
        break;
      } catch (error: any) {
        lastError = error;
        const statusCode = Number(error?.response?.status || 0);
        if (statusCode && statusCode < 500 && statusCode !== 429) break;
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
      }
    }
    if (lastError) throw lastError;
    completedBytes += chunk.size;
    onProgress?.(Math.min(99, Math.round((completedBytes / file.size) * 100)));
  }

  const fileHash = fileHasher?.digestHex();
  let result;
  try {
    result = await api.post(`/media/uploads/${encodeURIComponent(uploadId)}/complete`, fileHash ? { fileHash } : undefined);
  } catch (error: any) {
    if ([400, 403, 413].includes(Number(error?.response?.status || 0))) {
      await api.delete(`/media/uploads/${encodeURIComponent(uploadId)}`).catch(() => undefined);
      localStorage.removeItem(resumeKey);
    }
    throw error;
  }
  localStorage.removeItem(resumeKey);
  onProgress?.(100);
  return result;
}

export const mediaAPI = {
  getStats: () => api.get('/media/stats'),
  uploadMedia: (file: File, section?: number, deviceId?: string, folder?: string, onProgress?: (percent: number) => void) => {
    if (file.size > CHUNKED_UPLOAD_THRESHOLD_BYTES) {
      return uploadMediaResumable(file, section, deviceId, folder, onProgress);
    }
    const formData = new FormData();
    formData.append('file', file);
    if (section) formData.append('section', section.toString());
    if (deviceId) formData.append('deviceId', deviceId);
    if (folder) formData.append('folder', folder);
    return api.post('/media/upload', formData, {
      timeout: 0, // file uploads can be large; progress + retry handle failures
      headers: { 'Content-Type': 'multipart/form-data' },
      onUploadProgress: (event) => {
        if (file.size > 0) onProgress?.(Math.min(100, Math.round((Number(event.loaded || 0) / file.size) * 100)));
      },
    });
  },
  getMedia: (params?: { section?: number; deviceId?: string; page?: number; limit?: number; search?: string; folder?: string; type?: string; uploadedBy?: string }) =>
    api.get('/media', { params }),
  getFolders: (params?: { uploadedBy?: string }) => api.get('/media/folders', { params }),
  deleteMedia: (id: string) => api.delete(`/media/${id}`),
  assignMedia: (id: string, deviceIds: string[], section?: number) =>
    api.post(`/media/${id}/assign`, { deviceIds, section }),
  updateMedia: (id: string, data: { folder?: string }) =>
    api.put(`/media/${id}`, data),
};

// Schedule templates (device/group scheduling)
export const scheduleAPI = {
  getSchedules: (params: { targetType: 'device' | 'group'; targetId: string }) =>
    api.get('/schedules', { params }),
  createSchedule: (data: any) => api.post('/schedules', data),
  updateSchedule: (id: string, data: any) => api.put(`/schedules/${id}`, data),
  deleteSchedule: (id: string) => api.delete(`/schedules/${id}`),
};

// Groups
export const groupAPI = {
  getGroups: (params?: { page?: number; limit?: number; search?: string; ownerId?: string }) => api.get('/groups', { params }),
  getGroup: (id: string) => api.get(`/groups/${id}`),
  createGroup: (name: string, devices: string[], ownerId?: string) =>
    api.post('/groups', { name, devices, ownerId }),
  updateGroup: (id: string, name: string, devices: string[]) =>
    api.put(`/groups/${id}`, { name, devices }),
  deleteGroup: (id: string) => api.delete(`/groups/${id}`),
  configureGroup: (id: string, config: any) => api.post(`/groups/${id}/configure`, { config }),
  getConfigHistory: (id: string) => api.get(`/groups/${id}/config-history`),
  triggerEmergency: (id: string, payload: { kind?: 'message' | 'media'; type?: string; title?: string; message?: string; mediaUrl?: string; mediaType?: string; sound?: boolean }) =>
    api.post(`/groups/${id}/emergency`, payload),
  clearEmergency: (id: string) => api.post(`/groups/${id}/emergency/clear`),
};

// Users
export const userAPI = {
  getUsers: (params?: { page?: number; limit?: number; search?: string; role?: string; suspended?: string }) => api.get('/users', { params }),
  getUser: (id: string) => api.get(`/users/${id}`),
  getMe: () => api.get('/users/me'),
  getUserStats: (id: string) => api.get(`/users/${id}/stats`),
  getDealersUsage: () => api.get('/users/dealers/usage'),
  createUser: (data: any) => api.post('/users', data),
  updateUser: (id: string, data: any) => api.put(`/users/${id}`, data),
  updateProfile: (data: any) => api.put('/users/me', data),
  changePassword: (currentPassword: string, newPassword: string) =>
    api.post('/users/me/change-password', { currentPassword, newPassword }),
  deleteUser: (id: string) => api.delete(`/users/${id}`),
  getDeletePreview: (id: string) => api.get(`/users/${id}/delete-preview`),
  suspendUser: (id: string, reason?: string) => api.post(`/users/${id}/suspend`, { reason }),
  unsuspendUser: (id: string) => api.post(`/users/${id}/unsuspend`),
  assignDevices: (id: string, deviceIds: string[]) =>
    api.post(`/users/${id}/devices`, { deviceIds }),
  getSubUsers: () => api.get('/users/me/sub-users'),
  createSubUser: (data: { email: string; password: string; permissions?: Record<string, boolean>; resourceAccess?: { devices: string[]; groups: string[] } }) =>
    api.post('/users/me/sub-users', data),
  updateSubUser: (id: string, data: { email?: string; password?: string; permissions?: Record<string, boolean>; resourceAccess?: { devices: string[]; groups: string[] } }) =>
    api.put(`/users/me/sub-users/${id}`, data),
  deleteSubUser: (id: string) => api.delete(`/users/me/sub-users/${id}`),
};

// Audit logs (admin-only)
export const auditAPI = {
  getAuditLogs: (params?: { userId?: string; dealerId?: string; action?: string; targetType?: string; from?: string; to?: string; page?: number; limit?: number }) =>
    api.get('/audit-logs', { params }),
  deleteAuditLogs: (data: { ids?: string[]; all?: boolean; action?: string; targetType?: string; from?: string; to?: string }) =>
    api.delete('/audit-logs', { data }),
};

// ── Licensing: dealer-facing ─────────────────────────────────────────
export const dealerLicenseAPI = {
  getProducts: () => api.get('/dealer/products'),
  createOrder: (items: { sku: string; qty: number }[], paymentRef?: string) =>
    api.post('/dealer/orders', { items, paymentRef }),
  getOrders: (params?: { status?: string; page?: number; limit?: number }) =>
    api.get('/dealer/orders', { params }),
  cancelOrder: (id: string) => api.post(`/dealer/orders/${id}/cancel`),
  getLicenses: (params?: { status?: string; page?: number; limit?: number }) =>
    api.get('/dealer/licenses', { params }),
  getEntitlements: () => api.get('/dealer/entitlements'),
};

// ── Licensing: admin-facing ──────────────────────────────────────────
export const adminLicenseAPI = {
  getProducts: (params?: { includeInactive?: boolean }) => api.get('/admin/products', { params }),
  createProduct: (data: any) => api.post('/admin/products', data),
  updateProduct: (id: string, data: any) => api.put(`/admin/products/${id}`, data),
  deleteProduct: (id: string) => api.delete(`/admin/products/${id}`),
  getTierThresholds: () => api.get('/admin/tier-thresholds'),
  updateTierThresholds: (data: { silver: number; gold: number; platinum: number; refundDeductionPct?: number }) =>
    api.put('/admin/tier-thresholds', data),
  getOrders: (params?: { status?: string; buyerId?: string; search?: string; page?: number; limit?: number }) =>
    api.get('/admin/orders', { params }),
  confirmOrder: (id: string, transactionRef?: string) =>
    api.post(`/admin/orders/${id}/confirm`, { transactionRef }),
  getRefundPreview: (orderId: string) => api.get(`/admin/orders/${orderId}/refund-preview`),
  refundOrderLicenses: (orderId: string, licenseIds: string[], reason?: string) =>
    api.post(`/admin/orders/${orderId}/refund`, { licenseIds, reason }),
  deleteOrder: (id: string) => api.delete(`/admin/orders/${id}`),
  getDealerEntitlements: (dealerId: string) => api.get(`/admin/dealers/${dealerId}/entitlements`),
  grantModeLimit: (dealerId: string, mode: string, qty: number, note?: string) =>
    api.post(`/admin/dealers/${dealerId}/grant`, { mode, qty, note }),
  setModeLimits: (dealerId: string, modeLimits: Record<string, number>) =>
    api.patch(`/admin/dealers/${dealerId}/mode-limits`, { modeLimits }),
  getLicenses: (params?: { ownerId?: string; status?: string; search?: string; page?: number; limit?: number }) =>
    api.get('/admin/licenses', { params }),
  deleteLicenses: (ids: string[]) => api.delete('/admin/licenses', { data: { ids } }),
};

// Device license claim (any role with device access)
export const deviceLicenseAPI = {
  get: (deviceId: string) => api.get(`/devices/${deviceId}/license`),
  claim: (deviceId: string, licenseKey: string) =>
    api.post(`/devices/${deviceId}/license`, { licenseKey }),
  renew: (deviceId: string, licenseKey: string) =>
    api.post(`/devices/${deviceId}/license/renew`, { licenseKey }),
};

// Global Config
export const configAPI = {
  getConfig: () => api.get('/config/public'),
  getAdminConfig: () => api.get('/config'),
  updateConfig: (data: any) => api.put('/config', data),
  cleanupPreview: () => api.get('/config/cleanup/preview'),
  runCleanup: () => api.post('/config/cleanup'),
};

// Branding (white-label logos)
export const brandingAPI = {
  getBranding: () => api.get('/config/branding'),
  getPublicBranding: () => api.get('/config/branding/public'),
  uploadGlobalLogo: (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return api.post('/config/logo', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
  },
  deleteGlobalLogo: () => api.delete('/config/logo'),
  uploadUserLogo: (userId: string, file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return api.post(`/users/${userId}/logo`, formData, { headers: { 'Content-Type': 'multipart/form-data' } });
  },
  deleteUserLogo: (userId: string) => api.delete(`/users/${userId}/logo`),
};

// Dealer (sub-admin) — customers, scoped devices/media, own profile/logo
export const dealerAPI = {
  getDashboard: () => api.get('/dealer/dashboard'),
  getUsage: () => api.get('/dealer/usage'),
  getUsers: (params?: { page?: number; limit?: number; search?: string; role?: string; sortBy?: string; sortOrder?: string }) =>
    api.get('/dealer/users', { params }),
  getUser: (id: string) => api.get(`/dealer/users/${id}`),
  getCustomers: (params?: { page?: number; limit?: number; search?: string }) =>
    api.get('/dealer/customers', { params }),
  createCustomer: (data: { email: string; password: string; phone?: string; city?: string; businessName?: string }) =>
    api.post('/dealer/customers', data),
  updateCustomer: (id: string, data: any) => api.put(`/dealer/customers/${id}`, data),
  deleteCustomer: (id: string) => api.delete(`/dealer/customers/${id}`),
  assignDevices: (customerId: string, deviceIds: string[]) =>
    api.post(`/dealer/customers/${customerId}/devices`, { deviceIds }),
  getCustomerSubUsers: (customerId: string) => api.get(`/dealer/customers/${customerId}/sub-users`),
  createCustomerSubUser: (customerId: string, data: { email: string; password: string; permissions?: Record<string, boolean>; resourceAccess?: { devices: string[]; groups: string[] } }) =>
    api.post(`/dealer/customers/${customerId}/sub-users`, data),
  updateCustomerSubUser: (customerId: string, subUserId: string, data: { email?: string; password?: string; permissions?: Record<string, boolean>; resourceAccess?: { devices: string[]; groups: string[] } }) =>
    api.put(`/dealer/customers/${customerId}/sub-users/${subUserId}`, data),
  deleteCustomerSubUser: (customerId: string, subUserId: string) =>
    api.delete(`/dealer/customers/${customerId}/sub-users/${subUserId}`),
  updateProfile: (data: { businessName?: string; phone?: string; city?: string }) => api.put('/dealer/profile', data),
};

// Public self-serve activation (QR on the TV lock screen) — no auth.
// Creates a pending order; admin confirm activates the device.
export const publicActivationAPI = {
  getProducts: () => api.get('/public/activate/products'),
  getDevice: (deviceId: string) => api.get(`/public/activate/device/${encodeURIComponent(deviceId)}`),
  createOrder: (data: {
    deviceId: string;
    deviceName: string;
    businessName: string;
    mobile: string;
    location: string;
    mode: string;
    productSku: string;
    paymentRef?: string;
  }) => api.post('/public/activate', data),
};

export default api;
