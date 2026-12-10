import * as payments from '../services/paymentService.js';
import { xenditService } from '../services/xendit.js';
import { emitBookingEvent } from '../services/events.js';

function baseUrl(req) {
  return process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
}

export function listForBooking(req, res) {
  res.json({ payments: payments.listPaymentsForBooking(req.user, req.id) });
}

export function recordDesk(req, res) {
  const result = payments.recordDeskPayment(req.user, req.id, req.body || {});
  emitBookingEvent('payment.received', result.booking, req.user, `${result.payment.method} ${result.payment.amount}`);
  res.status(201).json(result);
}

export async function startOnline(req, res) {
  res.status(201).json(await payments.startOnlinePayment(req.user, req.id, baseUrl(req)));
}

export function list(req, res) {
  res.json({ payments: payments.listPayments(req.query) });
}

export function onlineStatus(req, res) {
  res.json(xenditService.status());
}

export async function verifyOnline(req, res) {
  res.json({ payment: await payments.syncOnlinePayment(req.id) });
}

export async function xenditWebhook(req, res) {
  const payment = await payments.handleXenditWebhook(req.get('x-callback-token'), req.body);
  if (payment.status === 'paid') emitBookingEvent('payment.online', { ref: payment.bookingRef }, null, `xendit ${payment.amount}`);
  res.json({ received: true, status: payment.status });
}
