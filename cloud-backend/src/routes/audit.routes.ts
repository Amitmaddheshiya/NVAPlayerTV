import { Router } from 'express';
import { auth, adminOnly } from '../middleware/auth.middleware';
import { getAuditLogs } from '../controllers/audit.controller';

const router = Router();

// Audit trail is admin-only — dealers never read raw logs.
router.get('/', auth, adminOnly, getAuditLogs);

export default router;
