// Reads the login cookie on every request and protects routes by role.
import { userFromToken } from '../services/authService.js';
import { AuthError, ForbiddenError } from '../utils/errors.js';

export const COOKIE_NAME = 'kubostay_token';

/** Custom middleware: attaches req.user (or null) and passes control on with next(). */
export function loadUser(req, res, next) {
  const header = req.get('authorization') || '';
  const bearer = header.startsWith('Bearer ') ? header.slice(7) : null;
  req.user = userFromToken(req.cookies?.[COOKIE_NAME] || bearer);
  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) return next(new AuthError());
  return next();
}

/** requireRole('owner', 'staff') lets only those roles through. */
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return next(new AuthError());
    if (!roles.includes(req.user.role)) return next(new ForbiddenError(`Only ${roles.join(' or ')} accounts can do this`));
    return next();
  };
}

export const deskOnly = requireRole('owner', 'staff');
export const ownerOnly = requireRole('owner');
