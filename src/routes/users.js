import { Router } from 'express';
import * as c from '../controllers/userController.js';
import { deskOnly, ownerOnly } from '../middleware/auth.js';
import { validateIdParam } from '../middleware/validate.js';

const router = Router();
router.get('/', ownerOnly, c.list);
router.post('/', deskOnly, c.create);
router.put('/:id', ownerOnly, validateIdParam, c.update);
router.delete('/:id', ownerOnly, validateIdParam, c.remove);
export default router;
