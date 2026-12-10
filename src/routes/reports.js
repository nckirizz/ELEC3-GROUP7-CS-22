import { Router } from 'express';
import * as c from '../controllers/reportController.js';
import { ownerOnly } from '../middleware/auth.js';

const router = Router();
router.use(ownerOnly);
router.get('/occupancy', c.occupancy);
router.get('/income.csv', c.incomeCsv);
router.get('/income', c.income);
export default router;
