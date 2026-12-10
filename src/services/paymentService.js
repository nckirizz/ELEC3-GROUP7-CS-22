// Payments: cash/GCash/bank payments recorded by the front desk, and online
// down payments through Xendit (test mode).

import { getDb } from '../db/index.js';
import { Booking } from '../models/Booking.js';
import { getBookingRow, getBookingById } from './bookingService.js';
import { xenditService } from './xendit.js';
import {
  ConflictError, ForbiddenError, NotFoundError, ValidationError, ExternalServiceError,
} from '../utils/errors.js';
import { requireNumber, requireOneOf, optionalString } from '../utils/validate.js';

const DESK_METHODS = ['cash', 'gcash', 'bank'];

function paymentJson(row) {
  return {
    id: row.id,
    bookingId: row.booking_id,
    bookingRef: row.booking_ref,
    guestName: row.guest_name,
    amount: row.amount,
    method: row.method,
    kind: row.kind,
    status: row.status,
    reference: row.reference,
    checkoutUrl: row.status === 'pending' ? row.checkout_url : undefined,
    receivedBy: row.received_by_name || null,
    createdAt: row.created_at,
    paidAt: row.paid_at,
  };
}

const PAYMENT_SELECT = `
  SELECT p.*, b.ref AS booking_ref, g.name AS guest_name, s.name AS received_by_name
  FROM payments p
  JOIN bookings b ON b.id = p.booking_id
  JOIN users g ON g.id = b.guest_id
  LEFT JOIN users s ON s.id = p.received_by`;

function receiptNumber(id) {
  return `OR-${String(id).padStart(6, '0')}`;
}

/**
 * Applies a paid amount to a booking inside one transaction:
 * updates amount_paid and, when the down payment is reached, confirms it.
 */
function applyToBooking(db, bookingRow, amount) {
  const booking = new Booking(bookingRow);
  const newStatus = booking.applyPayment(amount); // throws if overpaying or booking closed
  db.prepare('UPDATE bookings SET amount_paid = ?, status = ? WHERE id = ?').run(booking.amountPaid, newStatus, bookingRow.id);
}

/** Front desk records a payment received in person. */
function recordDeskPayment(actor, bookingId, body) {
  const amount = requireNumber(body, 'amount', 'Amount', { min: 1, max: 1000000, integer: true });
  const method = requireOneOf(body, 'method', 'Payment method', DESK_METHODS);
  const reference = optionalString(body, 'reference', 'Reference number', { max: 60 });
  if (method !== 'cash' && !reference) {
    throw new ValidationError('Enter the GCash or bank reference number', { field: 'reference' });
  }

  const db = getDb();
  const paymentId = db.transaction(() => {
    const row = getBookingRow(bookingId);
    const kind = row.amount_paid === 0 ? 'down_payment' : 'balance';
    applyToBooking(db, row, amount);
    const result = db
      .prepare(
        `INSERT INTO payments (booking_id, amount, method, kind, status, reference, received_by, paid_at)
         VALUES (?, ?, ?, ?, 'paid', ?, ?, datetime('now'))`,
      )
      .run(bookingId, amount, method, kind, reference, actor.id);
    if (method === 'cash') {
      db.prepare('UPDATE payments SET reference = ? WHERE id = ?').run(receiptNumber(result.lastInsertRowid), result.lastInsertRowid);
    }
    return result.lastInsertRowid;
  })();
  return { payment: getPayment(paymentId), booking: getBookingById(bookingId) };
}

function getPayment(id) {
  const row = getDb().prepare(`${PAYMENT_SELECT} WHERE p.id = ?`).get(id);
  if (!row) throw new NotFoundError('Payment');
  return paymentJson(row);
}

function listPaymentsForBooking(actor, bookingId) {
  const booking = getBookingRow(bookingId);
  if (actor.role === 'guest' && booking.guest_id !== actor.id) throw new ForbiddenError();
  return getDb().prepare(`${PAYMENT_SELECT} WHERE p.booking_id = ? ORDER BY p.id`).all(bookingId).map(paymentJson);
}

function listPayments(query = {}) {
  const where = [];
  const params = [];
  if (query.status) { where.push('p.status = ?'); params.push(query.status); }
  if (query.method) { where.push('p.method = ?'); params.push(query.method); }
  if (query.from) { where.push("date(COALESCE(p.paid_at, p.created_at)) >= ?"); params.push(query.from); }
  if (query.to) { where.push("date(COALESCE(p.paid_at, p.created_at)) <= ?"); params.push(query.to); }
  const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
  const sql = `${PAYMENT_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY p.id DESC LIMIT ?`;
  return getDb().prepare(sql).all(...params, limit).map(paymentJson);
}

/** Guest starts an online down payment. The amount comes from the database, never from the browser. */
async function startOnlinePayment(actor, bookingId, baseUrl) {
  if (!xenditService.isEnabled()) {
    throw new ExternalServiceError('Xendit', 'Online payment is not switched on. Please pay at the front desk.');
  }
  const row = getBookingRow(bookingId);
  if (actor.role === 'guest' && row.guest_id !== actor.id) throw new ForbiddenError();
  if (row.status !== 'pending') throw new ConflictError('Online payment is only for the down payment of a pending booking');
  const booking = new Booking(row);
  const amount = booking.downPaymentRequired - booking.amountPaid;
  if (amount <= 0) throw new ConflictError('The down payment is already paid');

  const db = getDb();
  // Reuse an open checkout instead of creating a second invoice.
  const open = db.prepare("SELECT * FROM payments WHERE booking_id = ? AND method = 'xendit' AND status = 'pending'").get(bookingId);
  if (open && open.amount === amount) return { paymentId: open.id, checkoutUrl: open.checkout_url, amount };

  const insert = db
    .prepare("INSERT INTO payments (booking_id, amount, method, kind, status) VALUES (?, ?, 'xendit', 'down_payment', 'pending')")
    .run(bookingId, amount);
  const paymentId = insert.lastInsertRowid;
  try {
    const invoice = await xenditService.createInvoice({
      externalId: `${row.ref}-P${paymentId}`,
      amount,
      description: `KuboStay down payment for ${row.ref} (${row.cottage_name}, ${row.check_in})`,
      payerEmail: row.guest_email,
      successUrl: `${baseUrl}/my-bookings.html?paid=${paymentId}`,
      failureUrl: `${baseUrl}/my-bookings.html?failed=${paymentId}`,
    });
    db.prepare('UPDATE payments SET provider_invoice_id = ?, checkout_url = ? WHERE id = ?').run(invoice.id, invoice.invoice_url, paymentId);
    return { paymentId, checkoutUrl: invoice.invoice_url, amount };
  } catch (err) {
    db.prepare("UPDATE payments SET status = 'failed' WHERE id = ?").run(paymentId);
    throw err;
  }
}

/**
 * Asks Xendit for the real invoice status and updates our records.
 * Used by both the webhook and the "I have paid" check after the redirect.
 */
async function syncOnlinePayment(paymentId) {
  const db = getDb();
  const payment = db.prepare("SELECT * FROM payments WHERE id = ? AND method = 'xendit'").get(paymentId);
  if (!payment) throw new NotFoundError('Online payment');
  if (payment.status !== 'pending') return getPayment(paymentId);
  if (!payment.provider_invoice_id) throw new ConflictError('This payment has no Xendit invoice');

  const invoice = await xenditService.getInvoice(payment.provider_invoice_id);
  const status = String(invoice.status || '').toUpperCase();
  if (status === 'PAID' || status === 'SETTLED') {
    db.transaction(() => {
      const row = getBookingRow(payment.booking_id);
      applyToBooking(db, row, payment.amount);
      db.prepare("UPDATE payments SET status = 'paid', paid_at = datetime('now'), reference = ? WHERE id = ?")
        .run(`XN-${invoice.id}`, paymentId);
    })();
  } else if (status === 'EXPIRED') {
    db.prepare("UPDATE payments SET status = 'expired' WHERE id = ?").run(paymentId);
  }
  return getPayment(paymentId);
}

/** Webhook: verify the callback token, then confirm with Xendit before marking paid. */
async function handleXenditWebhook(token, body) {
  if (!xenditService.verifyWebhookToken(token)) throw new ForbiddenError('Invalid webhook token');
  const invoiceId = body && body.id;
  if (!invoiceId) throw new ValidationError('Webhook has no invoice id');
  const payment = getDb().prepare('SELECT id FROM payments WHERE provider_invoice_id = ?').get(invoiceId);
  if (!payment) throw new NotFoundError('Payment for this invoice');
  return syncOnlinePayment(payment.id);
}

export {
  recordDeskPayment,
  listPaymentsForBooking,
  listPayments,
  getPayment,
  startOnlinePayment,
  syncOnlinePayment,
  handleXenditWebhook,
  receiptNumber,
};
