import { Router } from 'express';
import { auth, dealerOnly } from '../middleware/auth.middleware';
import {
  getDealerProducts,
  createDealerOrder,
  getDealerOrders,
  cancelDealerOrder,
  getDealerLicenses,
  getDealerEntitlements,
} from '../controllers/dealerLicense.controller';

const router = Router();

router.get('/products', auth, dealerOnly, getDealerProducts);
router.post('/orders', auth, dealerOnly, createDealerOrder);
router.get('/orders', auth, dealerOnly, getDealerOrders);
router.post('/orders/:id/cancel', auth, dealerOnly, cancelDealerOrder);
router.get('/licenses', auth, dealerOnly, getDealerLicenses);
router.get('/entitlements', auth, dealerOnly, getDealerEntitlements);

export default router;
