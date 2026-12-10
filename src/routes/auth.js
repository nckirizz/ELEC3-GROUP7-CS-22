import { Router } from 'express';
import * as c from '../controllers/authController.js';

const router = Router();
router.post('/register', c.register);
router.post('/register/verify', c.verifyRegistration);
router.post('/register/resend', c.resendCode);
router.post('/login', c.login);
router.post('/logout', c.logout);
router.get('/me', c.me);
export default router;
