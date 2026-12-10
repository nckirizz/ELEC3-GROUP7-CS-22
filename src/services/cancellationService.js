// Cancellation and refund requests.
// A guest whose booking already has payments asks to cancel; the front desk
// approves (with a refund) or declines. The refund policy is set by the owner
// under Cottages -> Rates and seasons, for example:
//   7 or more days before check-in -> 100% of what was paid
//   3 to 6 days before             -> 50%
//   less than 3 days               -> 0%
import { getDb } from '../db/index.js';
import { Booking } from '../models/Booking.js';
import { getBookingRow, getBookingById } from './bookingService.js';
import { DESK_METHODS } from './paymentService.js';
import { currentRefundPolicy } from './rateService.js';
import { optionalString, requireOneOf } from '../utils/validate.js';
import { diffDays, todayInManila } from '../utils/dates.js';
import {
  ConflictError, ForbiddenError, NotFoundError, ValidationError,
} from '../utils/errors.js';

const refundWords = (pct) => (pct === 100 ? 'full refund' : pct === 0 ? 'no refund' : `${pct}% refund`);

/** The policy as steps, from the earliest cancellation to the latest. */
function policySteps(rp = currentRefundPolicy()) {
  return [
    { minDays: rp.earlyDays, percent: rp.earlyPercent, label: `${rp.earlyDays} or more days before check-in: ${refundWords(rp.earlyPercent)}` },
    { minDays: rp.midDays, percent: rp.midPercent, label: `${rp.midDays} to ${rp.earlyDays - 1} days before check-in: ${refundWords(rp.midPercent)}` },
    { minDays: -Infinity, percent: rp.latePercent, label: `Less than ${rp.midDays} day${rp.midDays === 1 ? '' : 's'} before check-in: ${refundWords(rp.latePercent)}` },
  ].filter((step, i) => i !== 1 || rp.midDays < rp.earlyDays);
}

function policyFor(row, today = todayInManila(), steps = policySteps()) {
  const daysBefore = diffDays(today, row.check_in);
  const rule = steps.find((p) => daysBefore >= p.minDays);
  return {
    daysBefore, percent: rule.percent, label: rule.label, paid: row.amount_paid, refund: Math.floor((row.amount_paid * rule.percent) / 100),
  };
}

function requestJson(r) {
  return {
    id: r.id,
    bookingId: r.booking_id,
    bookingRef: r.booking_ref,
    guestName: r.guest_name,
    checkIn: r.check_in,
    amountPaid: r.amount_paid,
    reason: r.reason,
    status: r.status,
    policyPercent: r.policy_percent,
    policyRefund: r.policy_refund,
    refundAmount: r.refund_amount,
    refundMethod: r.refund_method,
    refundReference: r.refund_reference,
    note: r.note,
    processedBy: r.processor_name || null,
    createdAt: r.created_at,
    processedAt: r.processed_at,
  };
}

const REQUEST_SELECT = `
  SELECT cr.*, b.ref AS booking_ref, b.check_in, b.amount_paid, g.name AS guest_name, p.name AS processor_name
  FROM cancellation_requests cr
  JOIN bookings b ON b.id = cr.booking_id
  JOIN users g ON g.id = b.guest_id
  LEFT JOIN users p ON p.id = cr.processed_by`;

function getRequest(id) {
  const r = getDb().prepare(`${REQUEST_SELECT} WHERE cr.id = ?`).get(id);
  if (!r) throw new NotFoundError('Cancellation request');
  return requestJson(r);
}

/** Latest request for a booking plus what the policy would refund today. */
function cancellationFor(actor, bookingId) {
  const row = getBookingRow(bookingId);
  if (actor.role === 'guest' && row.guest_id !== actor.id) throw new ForbiddenError();
  const r = getDb().prepare(`${REQUEST_SELECT} WHERE cr.booking_id = ? ORDER BY cr.id DESC LIMIT 1`).get(bookingId);
  const steps = policySteps();
  return { request: r ? requestJson(r) : null, policy: policyFor(row, todayInManila(), steps), rules: steps.map((p) => p.label) };
}

function requestCancellation(actor, bookingId, body = {}) {
  const row = getBookingRow(bookingId);
  if (row.guest_id !== actor.id) throw new ForbiddenError('You can only cancel your own booking');
  if (!['pending', 'confirmed'].includes(row.status)) throw new ConflictError(`A booking that is ${row.status.replace('_', ' ')} cannot be cancelled`);
  if (row.amount_paid === 0) throw new ConflictError('This booking has no payments yet. You can cancel it right away.');
  const db = getDb();
  if (db.prepare("SELECT id FROM cancellation_requests WHERE booking_id = ? AND status = 'requested'").get(bookingId)) {
    throw new ConflictError('You already asked to cancel this booking. The front desk will reply soon.');
  }
  const reason = optionalString(body, 'reason', 'Reason', { max: 300 }) || '';
  const policy = policyFor(row);
  const id = db.prepare('INSERT INTO cancellation_requests (booking_id, reason, policy_percent, policy_refund) VALUES (?, ?, ?, ?)')
    .run(bookingId, reason, policy.percent, policy.refund).lastInsertRowid;
  return { request: getRequest(id), booking: getBookingById(bookingId) };
}

function pendingRequests() {
  return getDb().prepare(`${REQUEST_SELECT} WHERE cr.status = 'requested' ORDER BY b.check_in, cr.id`).all().map(requestJson);
}

/** Front desk approves: the booking is cancelled and the refund is recorded. */
function approveRequest(actor, id, body = {}) {
  const request = getRequest(id);
  if (request.status !== 'requested') throw new ConflictError(`This request was already ${request.status}`);
  const row = getBookingRow(request.bookingId);
  const refund = body.refundAmount === undefined || body.refundAmount === '' ? request.policyRefund : Number(body.refundAmount);
  if (!Number.isInteger(refund) || refund < 0 || refund > row.amount_paid) {
    throw new ValidationError(`Refund must be from ₱0 to ₱${row.amount_paid} (what the guest paid)`, { field: 'refundAmount' });
  }
  let method = null;
  let reference = null;
  if (refund > 0) {
    method = requireOneOf(body, 'refundMethod', 'Refund method', DESK_METHODS);
    reference = optionalString(body, 'refundReference', 'Refund reference', { max: 60 });
    if (method !== 'cash' && !reference) throw new ValidationError('Enter the reference number of the refund transfer', { field: 'refundReference' });
  }
  const note = optionalString(body, 'note', 'Note', { max: 200 });
  const booking = new Booking(row);
  booking.cancel();
  const db = getDb();
  db.transaction(() => {
    db.prepare('UPDATE bookings SET status = ?, refunded_amount = ? WHERE id = ?').run(booking.status, refund, row.id);
    db.prepare(`UPDATE cancellation_requests SET status = 'approved', refund_amount = ?, refund_method = ?, refund_reference = ?, note = ?,
                processed_by = ?, processed_at = datetime('now') WHERE id = ?`).run(refund, method, reference, note, actor.id, id);
  })();
  return { request: getRequest(id), booking: getBookingById(row.id) };
}

function declineRequest(actor, id, body = {}) {
  const request = getRequest(id);
  if (request.status !== 'requested') throw new ConflictError(`This request was already ${request.status}`);
  const note = optionalString(body, 'note', 'Reason', { max: 200 });
  if (!note) throw new ValidationError('Tell the guest why the request was declined', { field: 'note' });
  getDb().prepare("UPDATE cancellation_requests SET status = 'declined', note = ?, processed_by = ?, processed_at = datetime('now') WHERE id = ?")
    .run(note, actor.id, id);
  return { request: getRequest(id), booking: getBookingById(request.bookingId) };
}

export {
  policySteps, policyFor, cancellationFor, requestCancellation, pendingRequests, approveRequest, declineRequest,
};
