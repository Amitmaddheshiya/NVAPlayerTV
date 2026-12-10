import { Router } from 'express';
import { auth, adminOnly } from '../middleware/auth.middleware';
import { getConfig, getPublicConfig, updateConfig } from '../controllers/globalConfig.controller';
import {
  uploadLogoFile,
  setGlobalLogo,
  deleteGlobalLogo,
  getResolvedBranding,
  getPublicBranding,
} from '../controllers/branding.controller';
import { cleanupPreview, cleanupRun } from '../controllers/cleanup.controller';

const router = Router();

// Public route — whitelisted fields only (no auth needed for basic limits)
router.get('/public', getPublicConfig);

// Admin-only routes for config management
router.get('/', auth, adminOnly, getConfig);
router.put('/', auth, adminOnly, updateConfig);

// Branding: admin manages the global logo; any logged-in account reads the
// logo resolved for their role (dealer logo → global fallback).
router.post('/logo', auth, adminOnly, uploadLogoFile, setGlobalLogo);
router.delete('/logo', auth, adminOnly, deleteGlobalLogo);
router.get('/branding', auth, getResolvedBranding);
router.get('/branding/public', getPublicBranding);

// Storage cleanup: preview counts, then admin-confirmed delete of temp +
// orphan files older than 24h. Never touches files with a Media record.
router.get('/cleanup/preview', auth, adminOnly, cleanupPreview);
router.post('/cleanup', auth, adminOnly, cleanupRun);

export default router;
