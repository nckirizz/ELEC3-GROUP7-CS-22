// Front desk: queue, approvals, proofs, cancellations, calendar, QR scan, receipts.
import * as desk from '../services/deskService.js';
import * as proofs from '../services/proofService.js';
import * as cancels from '../services/cancellationService.js';
import * as receipts from '../services/receiptService.js';
import * as rates from '../services/rateService.js';
import { emitBookingEvent } from '../services/events.js';

const baseUrl = (req) => process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;

export const queue = (req, res) => res.json(desk.reservationQueue());
export const calendar = (req, res) => res.json(desk.calendar(req.query));

export function approve(req, res) {
  const booking = desk.approveReservation(req.user, req.id);
  emitBookingEvent('booking.approved', booking, req.user);
  res.json({ booking });
}

export function decline(req, res) {
  const booking = desk.declineReservation(req.user, req.id, req.body || {});
  emitBookingEvent('booking.declined', booking, req.user, '', { reason: req.body?.reason });
  res.json({ booking });
}

export async function receipt(req, res) {
  res.json(await receipts.receiptFor(req.user, req.id, baseUrl(req)));
}

export function scan(req, res) {
  const booking = receipts.bookingFromCode(req.query.code);
  emitBookingEvent('booking.scanned', booking, req.user);
  res.json({ booking });
}

// ----- payment proofs -----
export function submitProof(req, res) {
  const result = proofs.submitProof(req.user, req.id, req.body || {});
  emitBookingEvent('proof.submitted', result.booking, req.user, '', { payment: { amount: result.proof.amount } });
  res.status(201).json(result);
}
export const proofsForBooking = (req, res) => res.json({ proofs: proofs.listProofsForBooking(req.user, req.id) });
export function proofImage(req, res) {
  const { mime, bytes } = proofs.proofImage(req.user, req.id);
  res.set('Cache-Control', 'private, max-age=300').type(mime).send(bytes);
}
export function approveProof(req, res) {
  const result = proofs.approveProof(req.user, req.id);
  emitBookingEvent('proof.approved', result.booking, req.user, '', { payment: result.payment });
  res.json(result);
}
export function rejectProof(req, res) {
  const result = proofs.rejectProof(req.user, req.id, req.body || {});
  emitBookingEvent('proof.rejected', result.booking, req.user, '', { payment: { amount: result.proof.amount }, reason: result.proof.note });
  res.json(result);
}

// ----- cancellations -----
export const cancellationFor = (req, res) => res.json(cancels.cancellationFor(req.user, req.id));
export function requestCancellation(req, res) {
  const result = cancels.requestCancellation(req.user, req.id, req.body || {});
  emitBookingEvent('cancellation.requested', result.booking, req.user);
  res.status(201).json(result);
}
export function approveCancellation(req, res) {
  const result = cancels.approveRequest(req.user, req.id, req.body || {});
  emitBookingEvent('cancellation.approved', result.booking, req.user, '', { refund: result.request.refundAmount });
  res.json(result);
}
export function declineCancellation(req, res) {
  const result = cancels.declineRequest(req.user, req.id, req.body || {});
  emitBookingEvent('cancellation.declined', result.booking, req.user);
  res.json(result);
}

// ----- rates -----
export const getRates = (req, res) => res.json(rates.getRates());
export function updateRates(req, res) {
  const result = rates.updateRates(req.body || {});
  emitBookingEvent('rates.updated', null, req.user, '', { rates: result });
  res.json(result);
}
