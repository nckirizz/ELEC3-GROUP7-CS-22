import { Router } from 'express';
import * as c from '../controllers/externalController.js';

const router = Router();
router.get('/', c.holidays);
export default router;
