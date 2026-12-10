import { Router } from 'express';
import * as c from '../controllers/cottageController.js';
import { ownerOnly } from '../middleware/auth.js';
import { validateIdParam } from '../middleware/validate.js';

const router = Router();
router.get('/', c.list);
router.get('/:id', validateIdParam, c.show);
router.post('/', ownerOnly, c.create);
router.put('/:id', ownerOnly, validateIdParam, c.update);
router.delete('/:id', ownerOnly, validateIdParam, c.remove);
export default router;
