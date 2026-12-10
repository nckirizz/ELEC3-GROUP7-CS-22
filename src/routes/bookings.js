import { Router } from 'express';
import * as c from '../controllers/bookingController.js';
import * as pay from '../controllers/paymentController.js';
import { requireAuth, deskOnly } from '../middleware/auth.js';
import { validateIdParam } from '../middleware/validate.js';

const router = Router();
router.use(requireAuth); // every booking route needs a login

router.get('/', c.list);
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
export default router;
