import { Router } from 'express';
import * as c from '../controllers/availabilityController.js';

const router = Router();
router.get('/availability', c.search);
router.get('/quote', c.quote);
export default router;
