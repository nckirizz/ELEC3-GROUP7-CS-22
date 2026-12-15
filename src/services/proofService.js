// Payment proof: the guest sends a screenshot of a GCash, Maya or bank
// transfer. The front desk looks at it and approves it (which records a real
// payment) or rejects it with a note.
import { getDb } from '../db/index.js';
import { getBookingRow, getBookingById } from './bookingService.js';
import { recordDeskPayment } from './paymentService.js';
import { requireOneOf, requireString, optionalString } from '../utils/validate.js';
import {
  ValidationError, ForbiddenError, ConflictError, NotFoundError,
} from '../utils/errors.js';

const MAX_BYTES = 2.5 * 1024 * 1024;
const MIME = ['image/png', 'image/jpeg', 'image/webp'];
const OPEN_STATUSES = ['pending', 'confirmed', 'checked_in'];

function proofJson(r) {
  return {
    id: r.id,
    bookingId: r.booking_id,
    bookingRef: r.booking_ref,
    guestName: r.guest_name,
    amount: r.amount,
    method: r.method,
    reference: r.reference,
    status: r.status,
    note: r.note,
    paymentId: r.payment_id,
    reviewedBy: r.reviewer_name || null,
    createdAt: r.created_at,
    imageUrl: `/api/proofs/${r.id}/image`,
  };
}

const PROOF_SELECT = `
  SELECT pp.id, pp.booking_id, pp.amount, pp.method, pp.reference, pp.status, pp.note, pp.payment_id, pp.created_at,
         b.ref AS booking_ref, g.name AS guest_name, r.name AS reviewer_name
  FROM payment_proofs pp
  JOIN bookings b ON b.id = pp.booking_id
  JOIN users g ON g.id = b.guest_id
  LEFT JOIN users r ON r.id = pp.reviewed_by`;

/** "data:image/png;base64,...." -> { mime, bytes } */
function readImage(dataUrl) {
  const match = /^data:(image\/[a-z+]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!match) throw new ValidationError('Attach a screenshot of your payment (PNG or JPG)', { field: 'image' });
  if (!MIME.includes(match[1])) throw new ValidationError('The screenshot must be PNG, JPG or WebP', { field: 'image' });
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length > MAX_BYTES) throw new ValidationError('The screenshot must be 2.5 MB or smaller', { field: 'image' });
  // Check the file really starts like a PNG/JPEG/WebP, not just its label.
  const isPng = bytes.subarray(0, 4).toString('hex') === '89504e47';
  const isJpg = bytes.subarray(0, 3).toString('hex') === 'ffd8ff';
  const isWebp = bytes.subarray(8, 12).toString() === 'WEBP';
  if (!isPng && !isJpg && !isWebp) throw new ValidationError('This file is not a picture', { field: 'image' });
  return { mime: match[1], bytes };
}

function submitProof(actor, bookingId, body = {}) {
  const row = getBookingRow(bookingId);
  if (row.guest_id !== actor.id) throw new ForbiddenError('You can only send proof for your own booking');
  if (!OPEN_STATUSES.includes(row.status)) throw new ConflictError(`This booking is ${row.status.replace('_', ' ')}`);
  const balance = row.total_amount - row.amount_paid;
  const amount = Number(body.amount);
  if (!Number.isInteger(amount) || amount < 1) throw new ValidationError('Enter the amount you sent', { field: 'amount' });
  if (amount > balance) throw new ValidationError(`The balance is only ₱${balance}`, { field: 'amount' });
  const method = requireOneOf(body, 'method', 'Payment method', ['gcash', 'maya', 'bank']);
  let reference = requireString(body, 'reference', 'Reference number', { min: 4, max: 40 });
  if (method === 'gcash') {
    // A GCash reference number has 13 digits (spaces are fine: "1009 876 543210")
    const digits = reference.replace(/\s/g, '');
    if (!/^\d{13}$/.test(digits)) throw new ValidationError('A GCash reference number has 13 digits. Copy it from your GCash receipt.', { field: 'reference' });
    reference = `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  }
  const { mime, bytes } = readImage(body.image);
  const db = getDb();
  if (db.prepare("SELECT id FROM payment_proofs WHERE booking_id = ? AND status = 'pending'").get(bookingId)) {
    throw new ConflictError('You already sent a proof that is waiting for the front desk');
  }
  // One receipt pays one time: the same reference cannot be sent again
  const compact = reference.replace(/\s/g, '');
  const reused = db.prepare("SELECT id FROM payment_proofs WHERE method = ? AND replace(reference, ' ', '') = ? AND status != 'rejected'").get(method, compact)
    || db.prepare("SELECT id FROM payments WHERE method = ? AND replace(reference, ' ', '') = ? AND status = 'paid'").get(method, compact);
  if (reused) throw new ConflictError('This reference number was already used for a payment', { field: 'reference' });
  const id = db.prepare('INSERT INTO payment_proofs (booking_id, amount, method, reference, image, mime) VALUES (?, ?, ?, ?, ?, ?)')
    .run(bookingId, amount, method, reference, bytes, mime).lastInsertRowid;
  return { proof: getProof(id), booking: getBookingById(bookingId) };
}

function getProof(id) {
  const r = getDb().prepare(`${PROOF_SELECT} WHERE pp.id = ?`).get(id);
  if (!r) throw new NotFoundError('Payment proof');
  return proofJson(r);
}

function listProofsForBooking(actor, bookingId) {
  const row = getBookingRow(bookingId);
  if (actor.role === 'guest' && row.guest_id !== actor.id) throw new ForbiddenError();
  return getDb().prepare(`${PROOF_SELECT} WHERE pp.booking_id = ? ORDER BY pp.id DESC`).all(bookingId).map(proofJson);
}

function pendingProofs() {
  return getDb().prepare(`${PROOF_SELECT} WHERE pp.status = 'pending' ORDER BY pp.id`).all().map(proofJson);
}

function proofImage(actor, id) {
  const r = getDb().prepare('SELECT pp.image, pp.mime, b.guest_id FROM payment_proofs pp JOIN bookings b ON b.id = pp.booking_id WHERE pp.id = ?').get(id);
  if (!r) throw new NotFoundError('Payment proof');
  if (actor.role === 'guest' && r.guest_id !== actor.id) throw new ForbiddenError();
  return { mime: r.mime, bytes: Buffer.from(r.image) };
}

/** Approve: becomes a front-desk payment with the guest's reference number. */
function approveProof(actor, id) {
  const proof = getProof(id);
  if (proof.status !== 'pending') throw new ConflictError(`This proof was already ${proof.status}`);
  const result = recordDeskPayment(actor, proof.bookingId, { amount: proof.amount, method: proof.method, reference: proof.reference });
  getDb().prepare("UPDATE payment_proofs SET status = 'approved', payment_id = ?, reviewed_by = ?, reviewed_at = datetime('now') WHERE id = ?")
    .run(result.payment.id, actor.id, id);
  return { proof: getProof(id), payment: result.payment, booking: result.booking };
}

function rejectProof(actor, id, body = {}) {
  const proof = getProof(id);
  if (proof.status !== 'pending') throw new ConflictError(`This proof was already ${proof.status}`);
  const note = optionalString(body, 'note', 'Reason', { max: 200 });
  if (!note) throw new ValidationError('Tell the guest why the proof was rejected', { field: 'note' });
  getDb().prepare("UPDATE payment_proofs SET status = 'rejected', note = ?, reviewed_by = ?, reviewed_at = datetime('now') WHERE id = ?")
    .run(note, actor.id, id);
  return { proof: getProof(id), booking: getBookingById(proof.bookingId) };
}

export {
  readImage, submitProof, listProofsForBooking, pendingProofs, proofImage, approveProof, rejectProof, getProof,
};
