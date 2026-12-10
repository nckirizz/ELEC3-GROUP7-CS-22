import { Router } from 'express';
import * as c from '../controllers/userController.js';
import { deskOnly } from '../middleware/auth.js';

const router = Router();
router.get('/', deskOnly, c.listGuests);
export default router;
