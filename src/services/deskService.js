// Front desk helpers: the reservation queue (things waiting for staff),
// approving pending reservations, and the reservation calendar.
import { getDb } from '../db/index.js';
import { getBookingRow, getBookingById, toJson } from './bookingService.js';
import { pendingProofs } from './proofService.js';
import { pendingRequests } from './cancellationService.js';
import { addDays, todayInManila, eachDate } from '../utils/dates.js';
import { optionalString, requireDate } from '../utils/validate.js';
import { ConflictError, ValidationError } from '../utils/errors.js';

const LIST_SELECT = `
  SELECT b.*, u.name AS guest_name, u.email AS guest_email, u.phone AS guest_phone,
         c.name AS cottage_name, c.code AS cottage_code, c.type AS cottage_type,
         c.category AS cottage_category, c.unit_no AS cottage_unit_no
  FROM bookings b JOIN users u ON u.id = b.guest_id JOIN cottages c ON c.id = b.cottage_id`;

/** Everything that needs a decision from the front desk. */
function reservationQueue() {
  const today = todayInManila();
  const reservations = getDb().prepare(`${LIST_SELECT}
      WHERE b.status = 'pending' AND b.approved_at IS NULL AND b.check_in >= ?
      ORDER BY b.check_in, b.id LIMIT 100`).all(today).map(toJson);
  const proofs = pendingProofs();
  const cancellations = pendingRequests();
  return {
    reservations,
    proofs,
    cancellations,
    counts: {
      reservations: reservations.length, proofs: proofs.length, cancellations: cancellations.length, total: reservations.length + proofs.length + cancellations.length,
    },
  };
}

/** Staff accept a pending reservation (the unit is held for the guest). */
function approveReservation(actor, id) {
  const row = getBookingRow(id);
  if (row.status !== 'pending') throw new ConflictError(`Only pending reservations need approval (this one is ${row.status.replace('_', ' ')})`);
  if (row.approved_at) throw new ConflictError('This reservation was already approved');
  getDb().prepare("UPDATE bookings SET approved_at = datetime('now'), approved_by = ? WHERE id = ?").run(actor.id, id);
  return getBookingById(id);
}

/** Staff decline a pending reservation with a reason (it is cancelled). */
function declineReservation(actor, id, body = {}) {
  const row = getBookingRow(id);
  if (row.status !== 'pending') throw new ConflictError('Only pending reservations can be declined here');
  if (row.amount_paid > 0) throw new ConflictError('This reservation has payments; cancel it from the booking so the refund is handled');
  const reason = optionalString(body, 'reason', 'Reason', { max: 200 });
  if (!reason) throw new ValidationError('Give a short reason for the guest', { field: 'reason' });
  const notes = [row.notes, `Declined by the front desk: ${reason}`].filter(Boolean).join(' | ');
  getDb().prepare("UPDATE bookings SET status = 'cancelled', notes = ? WHERE id = ?").run(notes, id);
  return getBookingById(id);
}

/**
 * Calendar for every unit and day in a range.
 * Each day cell is one of: available, pending, reserved (confirmed or in-house), unavailable
 * (unit closed, or a past day with nothing booked).
 */
function calendar(query = {}) {
  const today = todayInManila();
  const from = query.from ? requireDate(query, 'from', 'Start date') : today;
  const span = Math.min(Math.max(Number(query.days) || 14, 1), 31);
  const to = addDays(from, span);
  const days = eachDate(from, to);
  const db = getDb();
  const units = db.prepare('SELECT id, code, category, unit_no AS unitNo, capacity, is_active AS active FROM cottages ORDER BY type, capacity, category, unit_no')
    .all().map((u) => ({ ...u, active: Boolean(u.active) }));
  const rows = db.prepare(`
      SELECT b.id, b.ref, b.cottage_id, b.check_in, b.check_out, b.stay_type, b.status, b.payment_plan, b.approved_at, u.name AS guest_name
      FROM bookings b JOIN users u ON u.id = b.guest_id
      WHERE b.status IN ('pending', 'confirmed', 'checked_in', 'checked_out') AND b.check_in < ? AND b.check_out > ?`).all(to, from);
  const bookings = rows.map((r) => ({
    id: r.id,
    ref: r.ref,
    cottageId: r.cottage_id,
    checkIn: r.check_in,
    checkOut: r.check_out,
    stayType: r.stay_type,
    status: r.status,
    state: r.status === 'pending' ? 'pending' : 'reserved',
    approved: Boolean(r.approved_at),
    guestName: r.guest_name,
  }));
  const summary = days.map((date) => {
    const taken = bookings.filter((b) => b.checkIn <= date && b.checkOut > date);
    return {
      date,
      reserved: taken.filter((b) => b.state === 'reserved').length,
      pending: taken.filter((b) => b.state === 'pending').length,
      available: units.filter((u) => u.active).length - new Set(taken.map((b) => b.cottageId)).size,
    };
  });
  return {
    from, to, today, days, units, bookings, summary,
  };
}

export {
  reservationQueue, approveReservation, declineReservation, calendar,
};
