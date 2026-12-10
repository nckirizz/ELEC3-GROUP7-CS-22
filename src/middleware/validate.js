// Validation middleware for route parameters such as /api/bookings/:id.
import { requireId } from '../utils/validate.js';

/** Turns req.params.id into a number (req.id) or answers 400. */
export function validateIdParam(req, res, next) {
  try {
    req.id = requireId(req.params.id);
    next();
  } catch (err) {
    next(err);
  }
}
