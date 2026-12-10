import { Router } from 'express';
import * as c from '../controllers/extrasController.js';
import { deskOnly } from '../middleware/auth.js';

const router = Router();
router.get('/addons', c.addons); // public: list of extras and prices
router.get('/activity', deskOnly, c.activity); // owner and front desk only
export default router;
