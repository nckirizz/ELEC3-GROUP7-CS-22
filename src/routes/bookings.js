import { Router } from 'express';
import * as c from '../controllers/bookingController.js';
import * as pay from '../controllers/paymentController.js';
import * as review from '../controllers/reviewController.js';
import * as desk from '../controllers/deskController.js';
import { requireAuth, deskOnly } from '../middleware/auth.js';
import { validateIdParam } from '../middleware/validate.js';

const router = Router();
router.use(requireAuth); // every booking route needs a login

router.get('/', c.list);
router.get('/scan', deskOnly, desk.scan); // ?code=... from the QR code
router.post('/group', c.createGroup); // 2 or 3 units for one big group
router.post('/', c.create);
router.get('/:id', validateIdParam, c.show);
router.put('/:id', validateIdParam, c.update);
router.delete('/:id', deskOnly, validateIdParam, c.remove);
router.post('/:id/cancel', validateIdParam, c.changeStatus('cancel'));
router.post('/:id/check-in', deskOnly, validateIdParam, c.changeStatus('check-in'));
router.post('/:id/check-out', deskOnly, validateIdParam, c.changeStatus('check-out'));

// Payments that belong to one booking
router.get('/:id/payments', validateIdParam, pay.listForBooking);
router.post('/:id/payments', deskOnly, validateIdParam, pay.recordDesk);
router.post('/:id/pay-online', validateIdParam, pay.startOnline);

// Review of a finished stay
router.get('/:id/review', validateIdParam, review.forBooking);
router.post('/:id/review', validateIdParam, review.create);

// Receipt with QR code, approvals, payment proofs, cancellation requests
router.get('/:id/receipt', validateIdParam, desk.receipt);
router.post('/:id/approve', deskOnly, validateIdParam, desk.approve);
router.post('/:id/decline', deskOnly, validateIdParam, desk.decline);
router.get('/:id/proofs', validateIdParam, desk.proofsForBooking);
router.post('/:id/proofs', validateIdParam, desk.submitProof);
router.get('/:id/cancellation', validateIdParam, desk.cancellationFor);
router.post('/:id/cancellation', validateIdParam, desk.requestCancellation);
export default router;
