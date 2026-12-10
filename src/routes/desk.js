// Routes for the front desk tools, payment proofs, cancellations and rates.
import { Router } from 'express';
import * as c from '../controllers/deskController.js';
import { requireAuth, deskOnly, ownerOnly } from '../middleware/auth.js';
import { validateIdParam } from '../middleware/validate.js';

const router = Router();
router.get('/rates', c.getRates); // public: shown on the About page
router.put('/rates', ownerOnly, c.updateRates);
router.get('/queue', deskOnly, c.queue);
router.get('/calendar', deskOnly, c.calendar);

router.get('/proofs/:id/image', requireAuth, validateIdParam, c.proofImage);
router.post('/proofs/:id/approve', deskOnly, validateIdParam, c.approveProof);
router.post('/proofs/:id/reject', deskOnly, validateIdParam, c.rejectProof);

router.post('/cancellations/:id/approve', deskOnly, validateIdParam, c.approveCancellation);
router.post('/cancellations/:id/decline', deskOnly, validateIdParam, c.declineCancellation);
export default router;
