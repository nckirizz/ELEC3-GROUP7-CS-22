import { Router } from 'express';
import * as c from '../controllers/reviewController.js';

const router = Router();
router.get('/', c.list); // public: latest reviews
router.get('/summary', c.summary); // public: average stars per type
export default router;
