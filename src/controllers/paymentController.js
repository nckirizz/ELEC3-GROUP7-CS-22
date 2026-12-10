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

export async function verifyOnline(req, res) {
  res.json({ payment: await payments.syncOnlinePayment(req.id) });
}

export async function xenditWebhook(req, res) {
  const payment = await payments.handleXenditWebhook(req.get('x-callback-token'), req.body);
  if (payment.status === 'paid') emitBookingEvent('payment.online', { ref: payment.bookingRef }, null, `xendit ${payment.amount}`, { payment });
  res.json({ received: true, status: payment.status });
}
