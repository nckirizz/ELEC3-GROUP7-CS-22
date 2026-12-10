// Guest reviews: one per finished stay (status checked_out), 1 to 5 stars.
import { getDb } from '../db/index.js';
import { splitName } from '../utils/names.js';
import { getBookingRow, getBookingById } from './bookingService.js';
import { requireNumber, optionalString } from '../utils/validate.js';
import { ConflictError, ForbiddenError } from '../utils/errors.js';

/** "Ana Marie D." style: first name and last initial, for privacy. */
function shortName(r) {
  const fallback = splitName(r.full_name || '');
  const first = r.first_name || fallback.firstName || 'Guest';
  const last = r.last_name || fallback.lastName;
  return last ? `${first} ${last.charAt(0)}.` : first;
}

function reviewJson(r) {
  return {
    id: r.id,
    bookingId: r.booking_id,
    rating: r.rating,
    comment: r.comment,
    guestName: shortName(r),
    category: r.category,
    createdAt: r.created_at,
  };
}

const REVIEW_SELECT = `
  SELECT r.*, u.name AS full_name, u.first_name, u.last_name, c.category
  FROM reviews r JOIN users u ON u.id = r.guest_id JOIN cottages c ON c.id = r.cottage_id`;

function createReview(actor, bookingId, body) {
  const row = getBookingRow(bookingId);
  if (row.guest_id !== actor.id) throw new ForbiddenError('You can only review your own stay');
  if (row.status !== 'checked_out') throw new ConflictError('You can leave a review after you check out');
  const rating = requireNumber(body, 'rating', 'Rating', { min: 1, max: 5, integer: true });
  const comment = optionalString(body, 'comment', 'Comment', { max: 600 }) || '';
  const db = getDb();
  if (db.prepare('SELECT id FROM reviews WHERE booking_id = ?').get(bookingId)) {
    throw new ConflictError('You already reviewed this stay');
  }
  const result = db.prepare('INSERT INTO reviews (booking_id, guest_id, cottage_id, rating, comment) VALUES (?, ?, ?, ?, ?)')
    .run(bookingId, actor.id, row.cottage_id, rating, comment);
  return { review: reviewJson(db.prepare(`${REVIEW_SELECT} WHERE r.id = ?`).get(result.lastInsertRowid)), booking: getBookingById(bookingId) };
}

function reviewForBooking(bookingId) {
  const r = getDb().prepare(`${REVIEW_SELECT} WHERE r.booking_id = ?`).get(bookingId);
  return r ? reviewJson(r) : null;
}

/** Latest reviews, optionally for one type (category). */
function listReviews(query = {}) {
  const limit = Math.min(Math.max(Number(query.limit) || 12, 1), 50);
  const params = [];
  let where = "WHERE r.comment <> ''";
  if (query.category) { where += ' AND c.category = ?'; params.push(String(query.category)); }
  if (Number(query.minRating)) { where += ' AND r.rating >= ?'; params.push(Number(query.minRating)); }
  return getDb().prepare(`${REVIEW_SELECT} ${where} ORDER BY r.created_at DESC, r.id DESC LIMIT ?`).all(...params, limit).map(reviewJson);
}

/** Average stars and count per type, plus overall. */
function reviewSummary() {
  const db = getDb();
  const rows = db.prepare(
    `SELECT c.category, ROUND(AVG(r.rating), 1) AS average, COUNT(*) AS count
     FROM reviews r JOIN cottages c ON c.id = r.cottage_id GROUP BY c.category`,
  ).all();
  const all = db.prepare('SELECT ROUND(AVG(rating), 1) AS average, COUNT(*) AS count FROM reviews').get();
  const stars = db.prepare('SELECT rating, COUNT(*) AS n FROM reviews GROUP BY rating').all();
  return {
    overall: { average: all.average || 0, count: all.count },
    byCategory: Object.fromEntries(rows.map((r) => [r.category, { average: r.average, count: r.count }])),
    stars: Object.fromEntries([5, 4, 3, 2, 1].map((n) => [n, stars.find((s) => s.rating === n)?.n || 0])),
  };
}

export {
  createReview, reviewForBooking, listReviews, reviewSummary,
};
