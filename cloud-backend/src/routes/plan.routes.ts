import { Router } from 'express';
import { auth, adminOnly } from '../middleware/auth.middleware';
import { getPlans, createPlan, updatePlan, deletePlan, assignPlan, assignPlanBulk } from '../controllers/plan.controller';

const router = Router();

// Plan templates are admin-only — dealers never see or manage plans directly.
router.get('/', auth, adminOnly, getPlans);
router.post('/', auth, adminOnly, createPlan);
router.put('/:id', auth, adminOnly, updatePlan);
router.delete('/:id', auth, adminOnly, deletePlan);
router.post('/:id/assign', auth, adminOnly, assignPlan);
router.post('/:id/assign-bulk', auth, adminOnly, assignPlanBulk);

export default router;
