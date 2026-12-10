import { Router } from 'express';
import * as c from '../controllers/externalController.js';

const router = Router();
router.get('/', c.weather);
export default router;
