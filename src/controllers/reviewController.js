import * as reviews from '../services/reviewService.js';
import { getBookingFor } from '../services/bookingService.js';
import { emitBookingEvent } from '../services/events.js';

export function create(req, res) {
  const result = reviews.createReview(req.user, req.id, req.body || {});
  emitBookingEvent('review.created', result.booking, req.user, `${result.review.rating} stars`, { rating: result.review.rating });
  res.status(201).json({ review: result.review });
}

export function forBooking(req, res) {
  getBookingFor(req.user, req.id); // 403/404 checks
  res.json({ review: reviews.reviewForBooking(req.id) });
}

export function list(req, res) {
  res.json({ reviews: reviews.listReviews(req.query) });
}

export function summary(req, res) {
  res.json(reviews.reviewSummary());
}
