import { Router } from 'express';
import {
  getActivationProducts,
  getActivationDevice,
  getActivationQr,
  createActivationOrder,
} from '../controllers/publicActivation.controller';
import { rateLimit } from '../middleware/rateLimit.middleware';

const router = Router();

// Public self-serve activation — no auth. The admin order-confirm is the
// only gate; nothing activates until payment is verified manually.
router.get('/products', getActivationProducts);
router.get('/device/:id', getActivationDevice);
router.get('/qr.png', getActivationQr);
// Unauthenticated order creation — strict per-IP cap on top of the global
// limiter so fake-order spam can't flood the admin queue or mint user docs.
router.post('/', rateLimit(15 * 60 * 1000, 10), createActivationOrder);

export default router;
