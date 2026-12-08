import { Router } from 'express';
import {
  getActivationProducts,
  getActivationDevice,
  getActivationQr,
  createActivationOrder,
} from '../controllers/publicActivation.controller';

const router = Router();

// Public self-serve activation — no auth. The admin order-confirm is the
// only gate; nothing activates until payment is verified manually.
router.get('/products', getActivationProducts);
router.get('/device/:id', getActivationDevice);
router.get('/qr.png', getActivationQr);
router.post('/', createActivationOrder);

export default router;
