// Error-handling middleware (4 arguments). Every error in the app ends up
// here and leaves as one JSON shape: { "error": "message" }.
import { AppError, NotFoundError } from '../utils/errors.js';

export function apiNotFound(req, res, next) {
  next(new NotFoundError('API endpoint'));
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body is not valid JSON' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body is too large' });
  }
  if (err instanceof AppError) {
    return res.status(err.status).json(err.toJSON());
  }
  console.error(err);
  return res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
}
