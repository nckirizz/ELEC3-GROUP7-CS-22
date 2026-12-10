import { Router } from 'express';
import * as c from '../controllers/paymentController.js';
import { requireAuth, deskOnly } from '../middleware/auth.js';
import { validateIdParam } from '../middleware/validate.js';

const router = Router();
router.get('/', deskOnly, c.list);
router.get('/online/status', c.onlineStatus);
router.post('/online/:id/verify', requireAuth, validateIdParam, c.verifyOnline);
router.post('/xendit/webhook', c.xenditWebhook); // checked with the callback token inside
export default router;
