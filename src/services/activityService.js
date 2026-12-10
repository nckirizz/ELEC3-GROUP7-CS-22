// Activity feed for the owner and front desk. It listens to the same booking
// events as the audit log (see events.js) and saves a short, readable line
// for each one in the activity table.
import { getDb } from '../db/index.js';
import { bookingEvents } from './events.js';

const peso = (n) => `₱${Number(n).toLocaleString('en-PH')}`;
const day = (iso) => (iso ? new Date(`${iso}T00:00:00+08:00`).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', timeZone: 'Asia/Manila' }) : '');

function unitOf(b) {
  return b?.cottageCategory ? `${b.cottageCategory} No. ${b.cottageUnitNo}` : '';
}

/** Turns an event into one sentence. */
function describe(event) {
  const b = event.booking || {};
  const p = event.payment || {};
  const guest = b.guestName || 'A guest';
  switch (event.type) {
    case 'booking.created':
      return `${guest} booked ${unitOf(b)} for ${day(b.checkIn)}${b.paymentPlan === 'on_arrival' ? ' (pays on arrival)' : ''}`;
    case 'booking.updated': return `Booking of ${guest} was changed (${unitOf(b)}, ${day(b.checkIn)})`;
    case 'booking.cancel': return `${guest}'s booking was cancelled`;
    case 'booking.check-in': return `${guest} checked in to ${unitOf(b)}`;
    case 'booking.check-out': return `${guest} checked out of ${unitOf(b)}`;
    case 'booking.deleted': return `A booking of ${guest} was deleted`;
    case 'payment.received': return `${peso(p.amount)} ${p.methodName || ''} received at the front desk from ${guest}`;
    case 'payment.online': return `${peso(p.amount)} paid online by ${guest}${p.payerAccount ? ` (${p.payerAccount})` : ''}`;
    case 'payment.failed': return `Online payment of ${peso(p.amount)} by ${guest} was declined${p.payerAccount ? ` (${p.payerAccount})` : ''}`;
    case 'review.created': return `${guest} left a ${event.rating}★ review for ${b.cottageCategory || 'their stay'}`;
    case 'user.registered': return `New guest account: ${event.name}`;
    case 'booking.approved': return `Reservation of ${guest} (${unitOf(b)}, ${day(b.checkIn)}) was approved`;
    case 'booking.declined': return `Reservation of ${guest} was declined${event.reason ? `: ${event.reason}` : ''}`;
    case 'booking.scanned': return `QR code of ${guest} was scanned at the front desk`;
    case 'proof.submitted': return `${guest} sent a payment proof of ${peso(p.amount)}`;
    case 'proof.approved': return `Payment proof of ${guest} approved (${peso(p.amount)} ${p.methodName || ''})`;
    case 'proof.rejected': return `Payment proof of ${guest} rejected${event.reason ? `: ${event.reason}` : ''}`;
    case 'cancellation.requested': return `${guest} asked to cancel ${unitOf(b)} on ${day(b.checkIn)}`;
    case 'cancellation.approved': return `Cancellation of ${guest} approved, refund ${peso(event.refund || 0)}`;
    case 'cancellation.declined': return `Cancellation request of ${guest} was declined`;
    case 'rates.updated': return 'Rates and seasons were changed';
    default: return event.type;
  }
}

function recordActivity(event) {
  try {
    const db = getDb();
    const actor = event.actorId ? db.prepare('SELECT name, role FROM users WHERE id = ?').get(event.actorId) : null;
    const amount = event.type === 'cancellation.approved' ? event.refund ?? null : event.payment?.amount ?? null;
    db.prepare('INSERT INTO activity (type, message, booking_ref, actor_name, actor_role, amount) VALUES (?, ?, ?, ?, ?, ?)')
      .run(event.type, describe(event), event.ref || null, actor ? `${actor.name} (${actor.role})` : null, actor?.role || null, amount);
  } catch (err) {
    console.warn('Activity feed write failed:', err.message); // never break the request because of the feed
  }
}

bookingEvents.on('booking', recordActivity);

const TYPE_GROUPS = {
  bookings: ['booking.created', 'booking.updated', 'booking.cancel', 'booking.deleted', 'booking.approved', 'booking.declined'],
  payments: ['payment.received', 'payment.online', 'payment.failed', 'proof.submitted', 'proof.approved', 'proof.rejected'],
  stays: ['booking.check-in', 'booking.check-out', 'booking.scanned'],
  cancellations: ['cancellation.requested', 'cancellation.approved', 'cancellation.declined'],
  reviews: ['review.created'],
  guests: ['user.registered'],
};

function listActivity(query = {}) {
  const limit = Math.min(Math.max(Number(query.limit) || 40, 1), 200);
  const where = [];
  const params = [];
  if (TYPE_GROUPS[query.group]) {
    where.push(`type IN (${TYPE_GROUPS[query.group].map(() => '?').join(',')})`);
    params.push(...TYPE_GROUPS[query.group]);
  }
  if (Number(query.after)) { where.push('id > ?'); params.push(Number(query.after)); }
  // "Who did it": staff = front desk and owner actions (the owner's audit view).
  if (query.who === 'staff') where.push("actor_role IN ('staff', 'owner')");
  if (query.who === 'guests') where.push("actor_role = 'guest'");
  const rows = getDb().prepare(
    `SELECT id, type, message, booking_ref AS bookingRef, actor_name AS actorName, actor_role AS actorRole, amount, created_at AS createdAt
     FROM activity ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`,
  ).all(...params, limit).map((r) => ({ ...r }));
  const today = getDb().prepare(
    `SELECT
       SUM(type = 'booking.created') AS bookings,
       SUM(type IN ('payment.received', 'payment.online')) AS payments,
       COALESCE(SUM(CASE WHEN type IN ('payment.received', 'payment.online') THEN amount END), 0) AS collected,
       SUM(type = 'booking.check-in') AS checkIns
     FROM activity WHERE date(created_at, '+8 hours') = date('now', '+8 hours')`,
  ).get();
  return { activity: rows, today: { bookings: today.bookings || 0, payments: today.payments || 0, collected: today.collected || 0, checkIns: today.checkIns || 0 } };
}

export { listActivity, recordActivity, describe, TYPE_GROUPS };
