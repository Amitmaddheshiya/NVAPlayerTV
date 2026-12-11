import { Router } from 'express';
import { auth, adminOnly } from '../middleware/auth.middleware';
import { getAuditLogs, deleteAuditLogs } from '../controllers/audit.controller';

const router = Router();

// Audit trail is admin-only — dealers never read raw logs.
router.get('/', auth, adminOnly, getAuditLogs);
// Admin can purge entries: by ids, by filters, or all (self-audited).
router.delete('/', auth, adminOnly, deleteAuditLogs);

export default router;
