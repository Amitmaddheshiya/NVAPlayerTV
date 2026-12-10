import { Router } from 'express';
import { auth, adminOnly } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/permission.middleware';
import { userScopedRateLimit } from '../middleware/rateLimit.middleware';
import {
  getUsers,
  getUser,
  getMe,
  createUser,
  updateUser,
  deleteUser,
  getUserDeletePreview,
  assignDevices,
  getUserStats,
  getDealersUsage,
  suspendUser,
  unsuspendUser,
  updateProfile,
  changePassword,
  getSubUsers,
  createSubUser,
  updateSubUser,
  deleteSubUser,
} from '../controllers/user.controller';
import {
  uploadLogoFile,
  setUserLogo,
  deleteUserLogo,
} from '../controllers/branding.controller';

const router = Router();

// User profile route (for authenticated users to get their own profile)
// Self-service writes are rate-limited per user — profile 10/hour, password
// 5/hour (on top of the 7-day cooldown enforced in the controller).
router.get('/me', auth, getMe);
router.put('/me', auth, requirePermission('settings'), userScopedRateLimit(60 * 60 * 1000, 10), updateProfile);
router.post('/me/change-password', auth, requirePermission('settings'), userScopedRateLimit(60 * 60 * 1000, 5), changePassword);

// Sub-user management (parent 'user' accounts only; enforced in controller)
router.get('/me/sub-users', auth, getSubUsers);
router.post('/me/sub-users', auth, createSubUser);
router.put('/me/sub-users/:id', auth, updateSubUser);
router.delete('/me/sub-users/:id', auth, deleteSubUser);

// Admin-only routes (require auth + admin role)
router.get('/', auth, adminOnly, getUsers);
// Must precede /:id — 'dealers' would otherwise be captured as a user id.
router.get('/dealers/usage', auth, adminOnly, getDealersUsage);
router.get('/:id', auth, adminOnly, getUser);
// Admin-managed dealer branding logo
router.post('/:id/logo', auth, adminOnly, uploadLogoFile, setUserLogo);
router.delete('/:id/logo', auth, adminOnly, deleteUserLogo);
router.get('/:id/stats', auth, adminOnly, getUserStats);
router.post('/', auth, adminOnly, createUser);
router.post('/:id/suspend', auth, adminOnly, suspendUser);
router.post('/:id/unsuspend', auth, adminOnly, unsuspendUser);
router.get('/:id/delete-preview', auth, adminOnly, getUserDeletePreview);
router.put('/:id', auth, adminOnly, updateUser);
router.delete('/:id', auth, adminOnly, deleteUser);
router.post('/:id/devices', auth, adminOnly, assignDevices);

export default router;
