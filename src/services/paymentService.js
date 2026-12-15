// Payments.
// 1. At the front desk: cash, GCash, Maya, card or bank transfer, recorded by staff.
// 2. Online (cashless), before arrival: GCash, Maya or card.
//    - With a Xendit TEST key: Xendit's hosted checkout (test mode, no real money).
//    - Without a key: a demo checkout on our own site, clearly labelled
//      "simulated", so the flow can be shown in class. Turn it off with ONLINE_PAYMENTS=off.

import crypto from 'node:crypto';
import { getDb } from '../db/index.js';
import { Booking } from '../models/Booking.js';
import { getBookingRow, getBookingById } from './bookingService.js';
import { xenditService } from './xendit.js';
import {
  ConflictError, ForbiddenError, NotFoundError, ValidationError, ExternalServiceError,
} from '../utils/errors.js';
import { requireNumber, requireOneOf, optionalString } from '../utils/validate.js';

const DESK_METHODS = ['cash', 'gcash', 'maya', 'card', 'bank'];
const ONLINE_METHODS = ['gcash', 'maya', 'card'];
const METHOD_NAMES = { cash: 'Cash', gcash: 'GCash', maya: 'Maya', card: 'Card', bank: 'Bank transfer', xendit: 'Online' };
// Xendit's payment channel names -> ours
// Our method names -> Xendit invoice payment_methods
const XENDIT_METHODS = { gcash: ['GCASH'], maya: ['PAYMAYA'], card: ['CREDIT_CARD'] };
const XENDIT_CHANNELS = { GCASH: 'gcash', PAYMAYA: 'maya', MAYA: 'maya', CREDIT_CARD: 'card', DEBIT_CARD: 'card' };

/**
 * Example cards and e-wallets for the test-mode checkout (no Xendit key).
 * They work like the test cards of real payment providers: the masked number
 * decides the result, and nothing is ever charged. Full card numbers are
 * never asked for or stored.
 */
const TEST_ACCOUNTS = [
  { id: 'visa-4242', method: 'card', brand: 'Visa', label: 'Visa •••• 4242', holder: 'Primary card', outcome: 'paid' },
  { id: 'mc-5454', method: 'card', brand: 'Mastercard', label: 'Mastercard •••• 5454', holder: 'Credit card', outcome: 'paid' },
  { id: 'visa-0002', method: 'card', brand: 'Visa', label: 'Visa •••• 0002', holder: 'Expired debit card', outcome: 'failed', reason: 'Your bank declined this card. Try another card.' },
  { id: 'gcash-4567', method: 'gcash', brand: 'GCash', label: 'GCash · 0917 ••• 4567', holder: 'Main wallet', outcome: 'paid' },
  { id: 'gcash-1100', method: 'gcash', brand: 'GCash', label: 'GCash · 0918 ••• 1100', holder: 'Low balance', outcome: 'failed', reason: 'Not enough GCash balance. Cash in or use another account.' },
  { id: 'maya-7788', method: 'maya', brand: 'Maya', label: 'Maya · 0920 ••• 7788', holder: 'Main wallet', outcome: 'paid' },
  { id: 'maya-3300', method: 'maya', brand: 'Maya', label: 'Maya · 0921 ••• 3300', holder: 'Low balance', outcome: 'failed', reason: 'Not enough Maya balance. Cash in or use another account.' },
];

function paymentJson(row) {
  return {
    id: row.id,
    bookingId: row.booking_id,
    bookingRef: row.booking_ref,
    guestName: row.guest_name,
    amount: row.amount,
    method: row.method,
    methodName: METHOD_NAMES[row.method] || row.method,
    source: row.source || 'desk',
    kind: row.kind,
    status: row.status,
    reference: row.reference,
    payerAccount: row.payer_account || null,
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
    throw new ValidationError(`Enter the ${METHOD_NAMES[method]} reference or approval number`, { field: 'reference' });
  }

  const db = getDb();
  const paymentId = db.transaction(() => {
    const row = getBookingRow(bookingId);
    const kind = row.amount_paid === 0 ? 'down_payment' : 'balance';
    applyToBooking(db, row, amount);
    const result = db
      .prepare(
        `INSERT INTO payments (booking_id, amount, method, source, kind, status, reference, received_by, paid_at)
         VALUES (?, ?, ?, 'desk', ?, 'paid', ?, ?, datetime('now'))`,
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

/** Which online payment is available: Xendit test mode, our demo checkout, or none. */
function onlineMode() {
  if (xenditService.isEnabled()) return 'test';
  if (process.env.ONLINE_PAYMENTS === 'off') return 'off';
  return 'simulated';
}

function onlineStatus() {
  const mode = onlineMode();
  return {
    enabled: mode !== 'off',
    mode,
    provider: mode === 'test' ? 'Xendit' : mode === 'simulated' ? 'Demo checkout' : 'Xendit',
    methods: mode === 'off' ? [] : ONLINE_METHODS,
    note: mode === 'simulated' ? 'Simulated payment for the class demo. No real money is moved.' : undefined,
  };
}

/** How much the guest pays online now: the rest of the 30% down payment, or the whole balance. */
function amountDueOnline(row, full) {
  const booking = new Booking(row);
  if (row.status === 'pending' && !full) return booking.downPaymentRequired - booking.amountPaid;
  return booking.balance;
}

/**
 * Guest pays online (cashless) before arrival.
 * The amount always comes from the database, never from the browser.
 * body.full = true pays the whole balance instead of only the down payment.
 */
async function startOnlinePayment(actor, bookingId, baseUrl, body = {}) {
  const mode = onlineMode();
  if (mode === 'off') {
    throw new ExternalServiceError('Online payment', 'Online payment is not switched on. Please pay at the front desk.');
  }
  const row = getBookingRow(bookingId);
  if (actor.role === 'guest' && row.guest_id !== actor.id) throw new ForbiddenError();
  if (!['pending', 'confirmed'].includes(row.status)) throw new ConflictError('Online payment is only for upcoming bookings');
  const amount = amountDueOnline(row, body.full === true || body.full === 'true');
  if (amount <= 0) throw new ConflictError('Nothing left to pay online for this booking');
  const kind = row.amount_paid === 0 ? 'down_payment' : 'balance';
  const db = getDb();

  if (mode === 'simulated') {
    const method = body.method ? requireOneOf(body, 'method', 'Payment method', ONLINE_METHODS) : 'gcash';
    db.prepare("UPDATE payments SET status = 'expired' WHERE booking_id = ? AND source = 'online' AND status = 'pending'").run(bookingId);
    const id = db
      .prepare("INSERT INTO payments (booking_id, amount, method, source, kind, status) VALUES (?, ?, ?, 'online', ?, 'pending')")
      .run(bookingId, amount, method, kind).lastInsertRowid;
    const checkoutUrl = `${baseUrl}/checkout.html?payment=${id}`;
    db.prepare('UPDATE payments SET checkout_url = ? WHERE id = ?').run(checkoutUrl, id);
    return { paymentId: id, checkoutUrl, amount, mode };
  }

  // Xendit test mode. Reuse an open checkout instead of creating a second invoice.
  const open = db.prepare("SELECT * FROM payments WHERE booking_id = ? AND method = 'xendit' AND status = 'pending'").get(bookingId);
  if (open && open.amount === amount) return { paymentId: open.id, checkoutUrl: open.checkout_url, amount, mode };

  const chosen = ONLINE_METHODS.includes(body.method) ? body.method : null;
  const insert = db
    .prepare("INSERT INTO payments (booking_id, amount, method, source, kind, status) VALUES (?, ?, 'xendit', 'online', ?, 'pending')")
    .run(bookingId, amount, kind);
  const paymentId = insert.lastInsertRowid;
  try {
    const invoice = await xenditService.createInvoice({
      externalId: `${row.ref}-P${paymentId}`,
      amount,
      description: `KuboStay payment for ${row.ref} (${row.cottage_name}, ${row.check_in})`,
      payerEmail: row.guest_email,
      successUrl: `${baseUrl}/my-bookings.html?paid=${paymentId}`,
      failureUrl: `${baseUrl}/my-bookings.html?failed=${paymentId}`,
      paymentMethods: chosen ? XENDIT_METHODS[chosen] : undefined,
    });
    db.prepare('UPDATE payments SET provider_invoice_id = ?, checkout_url = ? WHERE id = ?').run(invoice.id, invoice.invoice_url, paymentId);
    return { paymentId, checkoutUrl: invoice.invoice_url, amount, mode };
  } catch (err) {
    db.prepare("UPDATE payments SET status = 'failed' WHERE id = ?").run(paymentId);
    throw err;
  }
}

/** Details for our demo checkout page. */
function getCheckout(actor, paymentId) {
  const payment = getPayment(paymentId);
  const row = getBookingRow(payment.bookingId);
  if (actor.role === 'guest' && row.guest_id !== actor.id) throw new ForbiddenError();
  return {
    payment,
    booking: getBookingById(row.id),
    mode: onlineMode(),
    accounts: TEST_ACCOUNTS.map(({ outcome, reason, ...a }) => a),
  };
}

/** Demo checkout result (only when there is no Xendit key): marks the payment paid or failed. */
function simulateOnlinePayment(actor, paymentId, body = {}) {
  if (onlineMode() !== 'simulated') throw new ConflictError('The demo checkout is off because real test payments are switched on');
  const db = getDb();
  const payment = db.prepare("SELECT * FROM payments WHERE id = ? AND source = 'online'").get(paymentId);
  if (!payment) throw new NotFoundError('Online payment');
  const row = getBookingRow(payment.booking_id);
  if (actor.role === 'guest' && row.guest_id !== actor.id) throw new ForbiddenError();
  if (payment.status !== 'pending') throw new ConflictError(`This payment is already ${payment.status}`);
  // The chosen example account decides the result (like a provider's test cards).
  // The older { outcome } form is still accepted.
  let account = null;
  let outcome;
  let method;
  if (body.account !== undefined) {
    account = TEST_ACCOUNTS.find((a) => a.id === body.account);
    if (!account) throw new ValidationError('Choose a card or e-wallet account', { field: 'account' });
    ({ outcome, method } = account);
  } else {
    outcome = requireOneOf(body, 'outcome', 'Outcome', ['paid', 'failed']);
    method = body.method ? requireOneOf(body, 'method', 'Payment method', ONLINE_METHODS) : payment.method;
  }
  const label = account ? account.label : null;

  if (outcome === 'failed') {
    db.prepare("UPDATE payments SET status = 'failed', method = ?, payer_account = ? WHERE id = ?").run(method, label, paymentId);
  } else {
    db.transaction(() => {
      applyToBooking(db, getBookingRow(payment.booking_id), payment.amount);
      const reference = `TXN-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      db.prepare("UPDATE payments SET status = 'paid', method = ?, reference = ?, payer_account = ?, paid_at = datetime('now') WHERE id = ?")
        .run(method, reference, label, paymentId);
    })();
  }
  return {
    payment: getPayment(paymentId),
    booking: getBookingById(payment.booking_id),
    result: outcome === 'paid'
      ? { ok: true, message: 'Payment successful' }
      : { ok: false, message: account?.reason || 'The payment did not go through.' },
  };
}

/**
 * Asks Xendit for the real invoice status and updates our records.
 * Used by both the webhook and the "I have paid" check after the redirect.
 */
async function syncOnlinePayment(paymentId, actor = null) {
  const db = getDb();
  const payment = db.prepare("SELECT * FROM payments WHERE id = ? AND source = 'online'").get(paymentId);
  if (!payment) throw new NotFoundError('Online payment');
  if (actor && actor.role === 'guest' && getBookingRow(payment.booking_id).guest_id !== actor.id) throw new ForbiddenError();
  if (payment.status !== 'pending' || !payment.provider_invoice_id) return { payment: getPayment(paymentId), justPaid: false };

  const invoice = await xenditService.getInvoice(payment.provider_invoice_id);
  const status = String(invoice.status || '').toUpperCase();
  let justPaid = false;
  if (status === 'PAID' || status === 'SETTLED') {
    db.transaction(() => {
      // The webhook and the guest's return to our site often arrive at the same
      // moment. Only the first one may mark it paid, so the money is never
      // added to the booking twice.
      const channel = XENDIT_CHANNELS[String(invoice.payment_channel || '').toUpperCase()] || 'xendit';
      const changed = db
        .prepare("UPDATE payments SET status = 'paid', paid_at = datetime('now'), reference = ?, method = ? WHERE id = ? AND status = 'pending'")
        .run(`XN-${invoice.id}`, channel, paymentId).changes;
      if (changed === 1) {
        applyToBooking(db, getBookingRow(payment.booking_id), payment.amount);
        justPaid = true;
      }
    })();
  } else if (status === 'EXPIRED') {
    db.prepare("UPDATE payments SET status = 'expired' WHERE id = ? AND status = 'pending'").run(paymentId);
  }
  return { payment: getPayment(paymentId), justPaid };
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
  simulateOnlinePayment,
  TEST_ACCOUNTS,
  getCheckout,
  onlineStatus,
  onlineMode,
  DESK_METHODS,
  ONLINE_METHODS,
  syncOnlinePayment,
  handleXenditWebhook,
  receiptNumber,
};
