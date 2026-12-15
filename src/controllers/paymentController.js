import * as wallets from '../services/walletService.js';
import * as payments from '../services/paymentService.js';
import { emitBookingEvent } from '../services/events.js';

function baseUrl(req) {
  return process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
}

export function listForBooking(req, res) {
  res.json({ payments: payments.listPaymentsForBooking(req.user, req.id) });
}

export function recordDesk(req, res) {
  const result = payments.recordDeskPayment(req.user, req.id, req.body || {});
  emitBookingEvent('payment.received', result.booking, req.user, `${result.payment.method} ${result.payment.amount}`, { payment: result.payment });
  res.status(201).json(result);
}

export async function startOnline(req, res) {
  res.status(201).json(await payments.startOnlinePayment(req.user, req.id, baseUrl(req), req.body || {}));
}

export function checkout(req, res) {
  res.json(payments.getCheckout(req.user, req.id));
}

export function simulate(req, res) {
  const result = payments.simulateOnlinePayment(req.user, req.id, req.body || {});
  const type = result.payment.status === 'paid' ? 'payment.online' : 'payment.failed';
  emitBookingEvent(type, result.booking, req.user, `${result.payment.method} ${result.payment.amount} (test mode)`, { payment: result.payment });
  res.json(result);
}

export function list(req, res) {
  res.json({ payments: payments.listPayments(req.query) });
}

export function onlineStatus(req, res) {
  res.json(payments.onlineStatus());
}

// Writes the activity line only once, for whichever check saw the payment first.
function announce({ payment, justPaid }, actor) {
  if (justPaid) emitBookingEvent('payment.online', { ref: payment.bookingRef }, actor, `${payment.method} ${payment.amount} (Xendit)`, { payment });
}

export async function verifyOnline(req, res) {
  const result = await payments.syncOnlinePayment(req.id, req.user);
  announce(result, req.user);
  res.json({ payment: result.payment });
}

export async function xenditWebhook(req, res) {
  const result = await payments.handleXenditWebhook(req.get('x-callback-token'), req.body);
  announce(result, null);
  res.json({ received: true, status: result.payment.status });
}

// ---------- GCash / Maya QR accounts (real money, checked by the front desk) ----------

export function accounts(req, res) {
  res.json({ accounts: wallets.listAccounts() });
}

export function accountQr(req, res) {
  const { mime, bytes } = wallets.qrImage(req.params.wallet);
  res.set('Content-Type', mime);
  res.set('Cache-Control', 'public, max-age=86400'); // the URL changes when the owner uploads a new QR
  res.send(bytes);
}

export function updateAccounts(req, res) {
  res.json({ accounts: wallets.updateAccounts(req.body) });
}
