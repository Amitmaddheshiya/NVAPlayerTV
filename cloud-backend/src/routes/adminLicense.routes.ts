import { Router } from 'express';
import { auth, adminOnly } from '../middleware/auth.middleware';
import {
  getProducts,
  createProduct,
  updateProduct,
  deleteProduct,
  getTierThresholdSettings,
  updateTierThresholdSettings,
  getOrders,
  confirmOrderPayment,
  refundOrderPayment,
  deleteOrderPayment,
  deleteLicenses,
  getDealerEntitlementsAdmin,
  grantDealerModeLimit,
  setDealerModeLimits,
  getAllLicenses,
} from '../controllers/adminLicense.controller';

const router = Router();

// Products CRUD
router.get('/products', auth, adminOnly, getProducts);
router.post('/products', auth, adminOnly, createProduct);
router.put('/products/:id', auth, adminOnly, updateProduct);
router.delete('/products/:id', auth, adminOnly, deleteProduct);

// Tier thresholds
router.get('/tier-thresholds', auth, adminOnly, getTierThresholdSettings);
router.put('/tier-thresholds', auth, adminOnly, updateTierThresholdSettings);

// Orders
router.get('/orders', auth, adminOnly, getOrders);
router.post('/orders/:id/confirm', auth, adminOnly, confirmOrderPayment);
router.post('/orders/:id/refund', auth, adminOnly, refundOrderPayment);
router.delete('/orders/:id', auth, adminOnly, deleteOrderPayment);

// Dealer entitlements & grants
router.get('/dealers/:id/entitlements', auth, adminOnly, getDealerEntitlementsAdmin);
router.post('/dealers/:id/grant', auth, adminOnly, grantDealerModeLimit);
router.patch('/dealers/:id/mode-limits', auth, adminOnly, setDealerModeLimits);

// Licenses
router.get('/licenses', auth, adminOnly, getAllLicenses);
router.delete('/licenses', auth, adminOnly, deleteLicenses);

export default router;
