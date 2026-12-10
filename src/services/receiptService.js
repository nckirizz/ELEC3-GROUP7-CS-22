// Reservation receipt and QR code.
// The QR code holds a link to the front desk page with a signed code
// (booking ref + HMAC), so a QR code cannot be made up by guessing a ref.
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { getDb } from '../db/index.js';
import { getBookingById, getBookingRow } from './bookingService.js';
import { listPaymentsForBooking } from './paymentService.js';
import { jwtSecret } from './authService.js';
import { ForbiddenError, NotFoundError, ValidationError } from '../utils/errors.js';

const QR_STATUSES = ['confirmed', 'checked_in', 'checked_out'];

function signRef(ref) {
  return crypto.createHmac('sha256', jwtSecret()).update(`qr:${ref}`).digest('base64url').slice(0, 12);
}

/** "KS-0123A.k3J9xQ2mPa1Z": what the QR code carries. */
function checkInCode(ref) {
  return `${ref}.${signRef(ref)}`;
}

/** Turns a scanned code (or a link that contains one) back into a booking. */
function bookingFromCode(raw) {
  const text = String(raw || '').trim();
  const code = text.includes('scan=') ? new URL(text, 'http://x').searchParams.get('scan') : text;
  const [ref, sig] = String(code || '').split('.');
  if (!ref || !sig) throw new ValidationError('This is not a KuboStay check-in code', { field: 'code' });
  const expected = Buffer.from(signRef(ref));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
    throw new ValidationError('This QR code is not valid', { field: 'code' });
  }
  const row = getDb().prepare('SELECT id FROM bookings WHERE ref = ?').get(ref);
  if (!row) throw new NotFoundError('Booking');
  return getBookingById(row.id);
}

/** Everything the printable reservation receipt shows. */
async function receiptFor(actor, bookingId, baseUrl) {
  const row = getBookingRow(bookingId);
  if (actor.role === 'guest' && row.guest_id !== actor.id) throw new ForbiddenError('This booking belongs to another guest');
  const booking = getBookingById(bookingId);
  const payments = listPaymentsForBooking(actor, bookingId).filter((p) => p.status === 'paid');
  let qr = null;
  if (QR_STATUSES.includes(booking.status)) {
    const code = checkInCode(booking.ref);
    const link = `${baseUrl}/desk.html?scan=${encodeURIComponent(code)}`;
    qr = { code, link, svg: await QRCode.toString(link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) };
  }
  return { booking, payments, qr, issuedAt: new Date().toISOString() };
}

export {
  receiptFor, bookingFromCode, checkInCode, QR_STATUSES,
};
