// Booking business logic: availability, double-booking prevention, pricing,
// down payments, check-in and check-out.

import crypto from 'node:crypto';
import { getDb } from '../db/index.js';
import { Booking } from '../models/Booking.js';
import { quoteStay, checkStayDates } from './pricing.js';
import { holidayService } from './holidays.js';
import { addDays, diffDays, todayInManila } from '../utils/dates.js';
import {
  ValidationError, NotFoundError, ForbiddenError, BookingConflictError, ConflictError,
} from '../utils/errors.js';
import {
  requireId, requireDate, requireOneOf, requireNumber, optionalString,
} from '../utils/validate.js';

const ACTIVE_STATUSES = ['pending', 'confirmed', 'checked_in']; // these block the cottage
const PAYMENT_PLANS = ['pay_now', 'on_arrival']; // pay 30% online now, or pay at the front desk on arrival

// Columns the front desk table may sort by (a fixed list, so user input never becomes SQL).
const SORTS = {
  checkIn: 'b.check_in', guest: 'u.name', cottage: 'c.category, c.unit_no', status: 'b.status',
  balance: '(b.total_amount - b.amount_paid)', total: 'b.total_amount', created: 'b.created_at',
};
const MAX_SEARCH_DAYS = 30; // how far ahead we look for the next free date
const BOOK_AHEAD_DAYS = 365;

const BOOKING_SELECT = `
  SELECT b.*, c.name AS cottage_name, c.code AS cottage_code, c.type AS cottage_type,
         c.category AS cottage_category, c.unit_no AS cottage_unit_no,
         u.name AS guest_name, u.email AS guest_email, u.phone AS guest_phone
  FROM bookings b
  JOIN cottages c ON c.id = b.cottage_id
  JOIN users u ON u.id = b.guest_id`;

function toJson(row) {
  const booking = new Booking(row);
  return {
    id: row.id,
    ref: row.ref,
    guestId: row.guest_id,
    guestName: row.guest_name,
    guestEmail: row.guest_email,
    guestPhone: row.guest_phone,
    cottageId: row.cottage_id,
    cottageName: row.cottage_name,
    cottageCode: row.cottage_code,
    cottageType: row.cottage_type,
    cottageCategory: row.cottage_category || row.cottage_name,
    cottageUnitNo: row.cottage_unit_no,
    paymentPlan: row.payment_plan || 'pay_now',
    checkIn: row.check_in,
    checkOut: row.check_out,
    stayType: row.stay_type,
    length: booking.length,
    guests: row.guests,
    totalAmount: row.total_amount,
    addonsTotal: row.addons_total || 0,
    stayTotal: row.total_amount - (row.addons_total || 0),
    downPaymentRequired: booking.downPaymentRequired,
    amountPaid: row.amount_paid,
    balance: booking.balance,
    status: row.status,
    notes: row.notes,
    approvedAt: row.approved_at || null,
    refundedAmount: row.refunded_amount || 0,
    createdAt: row.created_at,
    checkedInAt: row.checked_in_at,
    checkedOutAt: row.checked_out_at,
  };
}

function newRef() {
  return `KS-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

/** Bookings that overlap the given dates on the same cottage. */
function findConflicts(cottageId, checkIn, checkOut, excludeBookingId = 0) {
  const placeholders = ACTIVE_STATUSES.map(() => '?').join(',');
  return getDb()
    .prepare(
      `SELECT id, ref, check_in, check_out, status FROM bookings
       WHERE cottage_id = ? AND id != ? AND status IN (${placeholders})
         AND check_in < ? AND ? < check_out`,
    )
    .all(cottageId, excludeBookingId, ...ACTIVE_STATUSES, checkOut, checkIn);
}

function isAvailable(cottageId, checkIn, checkOut, excludeBookingId = 0) {
  return findConflicts(cottageId, checkIn, checkOut, excludeBookingId).length === 0;
}

/**
 * Recursion: finds the next start date (on or after `fromDate`) when the
 * cottage is free for `length` days. Each call moves one day later.
 * Base cases: the cottage is free (return the date) or we have looked
 * MAX_SEARCH_DAYS ahead (return null).
 */
function suggestNextAvailable(cottageId, fromDate, length, daysChecked = 0) {
  if (daysChecked >= MAX_SEARCH_DAYS) return null;
  const end = addDays(fromDate, length);
  if (isAvailable(cottageId, fromDate, end)) return { checkIn: fromDate, checkOut: end };
  return suggestNextAvailable(cottageId, addDays(fromDate, 1), length, daysChecked + 1);
}

function getCottageOrFail(cottageId) {
  const cottage = getDb().prepare('SELECT * FROM cottages WHERE id = ?').get(cottageId);
  if (!cottage) throw new NotFoundError('Cottage');
  return cottage;
}

/** Rooms are for sleeping: they are booked overnight only. Nipa huts allow day tours too. */
function checkStayTypeFor(cottage, stayType) {
  if (cottage.type === 'room' && stayType === 'day') {
    throw new ValidationError('Rooms are for overnight stays only (2 PM to 12 noon the next day). Choose Overnight, or a nipa hut for a day tour.', { field: 'stayType' });
  }
}

function checkDateWindow(checkIn, today = todayInManila()) {
  if (checkIn < today) throw new ValidationError('Check-in date cannot be in the past');
  if (diffDays(today, checkIn) > BOOK_AHEAD_DAYS) {
    throw new ValidationError(`Bookings can be made up to ${BOOK_AHEAD_DAYS} days ahead only`);
  }
}

/** Price quote for one cottage (uses the holiday API). */
async function getQuote({ cottageId, checkIn, checkOut, stayType, guests }) {
  const cottage = getCottageOrFail(cottageId);
  checkStayTypeFor(cottage, stayType);
  checkStayDates(checkIn, checkOut, stayType);
  const holidays = await holidayService.getHolidaySet(checkIn, checkOut);
  return quoteStay({ cottage, checkIn, checkOut, stayType, guests, holidays });
}

/** Every active cottage with an available flag and a quote for the dates. */
async function searchAvailability({ checkIn, checkOut, stayType, guests = 1 }) {
  checkStayDates(checkIn, checkOut, stayType);
  checkDateWindow(checkIn);
  const holidays = await holidayService.getHolidaySet(checkIn, checkOut);
  const cottages = getDb().prepare('SELECT * FROM cottages WHERE is_active = 1 ORDER BY type, capacity, category, unit_no').all();
  return cottages.map((cottage) => {
    const fitsGroup = cottage.capacity >= guests;
    const fitsStay = !(cottage.type === 'room' && stayType === 'day');
    const free = isAvailable(cottage.id, checkIn, checkOut);
    return {
      id: cottage.id,
      code: cottage.code,
      name: cottage.name,
      category: cottage.category || cottage.name,
      unitNo: cottage.unit_no,
      type: cottage.type,
      capacity: cottage.capacity,
      description: cottage.description,
      dayRate: cottage.day_rate,
      overnightRate: cottage.overnight_rate,
      available: free && fitsGroup && fitsStay,
      reason: !fitsStay ? 'Rooms are for overnight stays only' : !fitsGroup ? `Fits up to ${cottage.capacity} guests` : !free ? 'Already booked for these dates' : null,
      quote: quoteStay({ cottage, checkIn, checkOut, stayType, guests, holidays }),
    };
  });
}

function readBookingInput(body) {
  const stayType = requireOneOf(body, 'stayType', 'Stay type', ['day', 'overnight']);
  const checkIn = requireDate(body, 'checkIn', 'Check-in date');
  const checkOut = stayType === 'day' && !body.checkOut ? addDays(checkIn, 1) : requireDate(body, 'checkOut', 'Check-out date');
  return {
    cottageId: requireId(body.cottageId, 'Cottage'),
    checkIn,
    checkOut,
    stayType,
    guests: requireNumber(body, 'guests', 'Number of guests', { min: 1, max: 100, integer: true }),
    notes: optionalString(body, 'notes', 'Notes', { max: 500 }),
    paymentPlan: body.paymentPlan === undefined || body.paymentPlan === null || body.paymentPlan === ''
      ? 'pay_now'
      : requireOneOf(body, 'paymentPlan', 'Payment option', PAYMENT_PLANS),
  };
}

function conflictError(cottageId, checkIn, checkOut) {
  const suggestion = suggestNextAvailable(cottageId, checkIn, diffDays(checkIn, checkOut));
  const hint = suggestion ? ` The next free dates are ${suggestion.checkIn} to ${suggestion.checkOut}.` : '';
  return new BookingConflictError(`This cottage is already booked for those dates.${hint}`, { suggestion });
}

/** Creates a booking. Guests book for themselves; staff and owners book for a guest. */
async function createBooking(actor, body) {
  const input = readBookingInput(body);
  let guestId = actor.id;
  if (actor.role !== 'guest') {
    if (!body.guestId) throw new ValidationError('Choose the guest for this booking', { field: 'guestId' });
    guestId = Number(body.guestId);
    const guest = getDb().prepare("SELECT id FROM users WHERE id = ? AND role = 'guest'").get(guestId);
    if (!guest) throw new NotFoundError('Guest');
  }

  const cottage = getCottageOrFail(input.cottageId);
  if (!cottage.is_active) throw new ConflictError('This cottage is not open for booking');
  if (input.guests > cottage.capacity) {
    throw new ValidationError(`${cottage.name} fits up to ${cottage.capacity} guests`, { field: 'guests' });
  }
  checkStayTypeFor(cottage, input.stayType);
  checkStayDates(input.checkIn, input.checkOut, input.stayType);
  checkDateWindow(input.checkIn);

  // await: the holiday API call runs before we save anything
  const extras = readAddons(body.addons);
  const holidays = await holidayService.getHolidaySet(input.checkIn, input.checkOut);
  const quote = quoteStay({ cottage, ...input, holidays });
  const total = quote.total + extras.total;

  const db = getDb();
  // The conflict check and insert run in one transaction, so two people
  // pressing "Book" at the same moment cannot both get the cottage.
  const insert = db.transaction(() => {
    if (!isAvailable(input.cottageId, input.checkIn, input.checkOut)) {
      throw conflictError(input.cottageId, input.checkIn, input.checkOut);
    }
    const result = db
      .prepare(
        `INSERT INTO bookings (ref, guest_id, cottage_id, check_in, check_out, stay_type, guests, total_amount, addons_total, notes, created_by, payment_plan)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(newRef(), guestId, input.cottageId, input.checkIn, input.checkOut, input.stayType, input.guests, total, extras.total, input.notes, actor.id, input.paymentPlan);
    saveAddons(db, result.lastInsertRowid, extras.lines);
    return result.lastInsertRowid;
  });
  const id = insert();
  return { booking: getBookingById(id), quote: { ...quote, addonsTotal: extras.total, grandTotal: total } };
}

function getBookingRow(id) {
  const row = getDb().prepare(`${BOOKING_SELECT} WHERE b.id = ?`).get(id);
  if (!row) throw new NotFoundError('Booking');
  return row;
}

function getBookingById(id) {
  const booking = toJson(getBookingRow(id));
  booking.addons = getDb().prepare(
    `SELECT a.id, a.code, a.name, a.icon, ba.quantity, ba.unit_price AS unitPrice, ba.quantity * ba.unit_price AS subtotal
     FROM booking_addons ba JOIN addons a ON a.id = ba.addon_id WHERE ba.booking_id = ? ORDER BY a.id`,
  ).all(id).map((r) => ({ ...r }));
  return booking;
}

// ---------- add-ons (extras) ----------

function listAddons() {
  return getDb().prepare('SELECT id, code, name, description, icon, price, max_qty AS maxQty FROM addons WHERE is_active = 1 ORDER BY id')
    .all().map((r) => ({ ...r }));
}

/**
 * Reads [{ id, quantity }] from the request and prices it from the database
 * (never from the browser). Quantity 0 means "not taken".
 */
function readAddons(list) {
  if (list === undefined || list === null) return { lines: [], total: 0 };
  if (!Array.isArray(list)) throw new ValidationError('Add-ons must be a list', { field: 'addons' });
  const byId = new Map(listAddons().map((a) => [a.id, a]));
  const seen = new Set();
  const lines = [];
  for (const item of list) {
    const addon = byId.get(Number(item?.id));
    if (!addon) throw new ValidationError('Unknown add-on', { field: 'addons' });
    if (seen.has(addon.id)) throw new ValidationError(`${addon.name} is listed twice`, { field: 'addons' });
    seen.add(addon.id);
    const quantity = Number(item.quantity ?? 1);
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > addon.maxQty) {
      throw new ValidationError(`${addon.name}: choose 0 to ${addon.maxQty}`, { field: 'addons' });
    }
    if (quantity > 0) lines.push({ addon, quantity, subtotal: quantity * addon.price });
  }
  return { lines, total: lines.reduce((sum, l) => sum + l.subtotal, 0) };
}

function saveAddons(db, bookingId, lines) {
  db.prepare('DELETE FROM booking_addons WHERE booking_id = ?').run(bookingId);
  const insert = db.prepare('INSERT INTO booking_addons (booking_id, addon_id, quantity, unit_price) VALUES (?, ?, ?, ?)');
  for (const l of lines) insert.run(bookingId, l.addon.id, l.quantity, l.addon.price);
}

function assertCanView(actor, row) {
  if (actor.role === 'guest' && row.guest_id !== actor.id) throw new ForbiddenError('This booking belongs to another guest');
}

function getBookingFor(actor, id) {
  const row = getBookingRow(id);
  assertCanView(actor, row);
  return getBookingById(id);
}

/** ?sort=guest&dir=asc becomes "ORDER BY u.name ASC" (only names from SORTS are allowed). */
function orderBy(query) {
  const column = SORTS[query.sort];
  if (!column) return 'b.check_in DESC, b.id DESC';
  const dir = query.dir === 'asc' ? 'ASC' : 'DESC';
  return `${column.split(', ').map((c) => `${c} ${dir}`).join(', ')}, b.id DESC`;
}

function listBookings(actor, query = {}) {
  const where = [];
  const params = [];
  if (actor.role === 'guest') {
    where.push('b.guest_id = ?');
    params.push(actor.id);
  }
  if (query.status) {
    const statuses = String(query.status).split(',').filter(Boolean);
    where.push(`b.status IN (${statuses.map(() => '?').join(',')})`);
    params.push(...statuses);
  }
  if (query.date) {
    // bookings that cover this date
    where.push('b.check_in <= ? AND ? < b.check_out');
    params.push(query.date, query.date);
  }
  if (query.checkIn) {
    where.push('b.check_in = ?'); // arriving on this date
    params.push(query.checkIn);
  }
  if (query.checkOut) {
    where.push('b.check_out <= ?'); // leaving on or before this date
    params.push(query.checkOut);
  }
  if (query.departing) {
    // leaving on this date: day-use guests leave the same day, overnight guests on their check-out date
    where.push("((b.stay_type = 'day' AND b.check_in <= ?) OR (b.stay_type = 'overnight' AND b.check_out <= ?))");
    params.push(query.departing, query.departing);
  }
  if (query.unpaid === '1') where.push('b.amount_paid < b.total_amount');
  if (query.cottageId) {
    where.push('b.cottage_id = ?');
    params.push(Number(query.cottageId));
  }
  if (query.q) {
    where.push('(b.ref LIKE ? OR u.name LIKE ? OR c.name LIKE ?)');
    const like = `%${String(query.q).trim()}%`;
    params.push(like, like, like);
  }
  const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
  const page = Math.max(Number(query.page) || 1, 1);
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const db = getDb();
  const total = db.prepare(`SELECT COUNT(*) AS n FROM bookings b JOIN cottages c ON c.id = b.cottage_id JOIN users u ON u.id = b.guest_id ${whereSql}`).get(...params).n;
  const rows = db
    .prepare(`${BOOKING_SELECT} ${whereSql} ORDER BY ${orderBy(query)} LIMIT ? OFFSET ?`)
    .all(...params, limit, (page - 1) * limit);
  return { total, page, limit, bookings: rows.map(toJson) };
}

/** Edits dates, cottage, guests or notes. Re-checks availability and re-prices. */
async function updateBooking(actor, id, body) {
  const row = getBookingRow(id);
  assertCanView(actor, row);
  const booking = new Booking(row);
  if (!booking.canBeEdited()) throw new ConflictError(`A booking that is ${row.status.replace('_', ' ')} can no longer be edited`);
  if (actor.role === 'guest' && row.status !== 'pending') {
    throw new ForbiddenError('Confirmed bookings can only be changed by the front desk');
  }

  const merged = {
    cottageId: body.cottageId ?? row.cottage_id,
    checkIn: body.checkIn ?? row.check_in,
    checkOut: body.checkOut ?? (body.checkIn && (body.stayType ?? row.stay_type) === 'day' ? undefined : row.check_out),
    stayType: body.stayType ?? row.stay_type,
    guests: body.guests ?? row.guests,
    notes: body.notes !== undefined ? body.notes : row.notes,
  };
  const input = readBookingInput(merged);
  const cottage = getCottageOrFail(input.cottageId);
  if (input.guests > cottage.capacity) {
    throw new ValidationError(`${cottage.name} fits up to ${cottage.capacity} guests`, { field: 'guests' });
  }
  checkStayTypeFor(cottage, input.stayType);
  checkStayDates(input.checkIn, input.checkOut, input.stayType);
  if (input.checkIn !== row.check_in) checkDateWindow(input.checkIn);

  // Extras stay as they are unless the request sends a new list.
  const extras = body.addons !== undefined ? readAddons(body.addons) : null;
  const addonsTotal = extras ? extras.total : (row.addons_total || 0);
  const holidays = await holidayService.getHolidaySet(input.checkIn, input.checkOut);
  const stay = quoteStay({ cottage, ...input, holidays });
  const quote = { ...stay, total: stay.total + addonsTotal };
  if (quote.total < row.amount_paid) {
    throw new ConflictError(`The new total (₱${quote.total}) is less than what was already paid (₱${row.amount_paid}). Ask the owner about a refund first.`);
  }

  const db = getDb();
  db.transaction(() => {
    if (!isAvailable(input.cottageId, input.checkIn, input.checkOut, id)) {
      throw conflictError(input.cottageId, input.checkIn, input.checkOut);
    }
    // If the price went up, a confirmed booking may need more down payment.
    const newStatus = row.status === 'confirmed' && row.amount_paid < Booking.computeDownPayment(quote.total) ? 'pending' : row.status;
    db.prepare(
      `UPDATE bookings SET cottage_id = ?, check_in = ?, check_out = ?, stay_type = ?, guests = ?, notes = ?, total_amount = ?, addons_total = ?, status = ?
       WHERE id = ?`,
    ).run(input.cottageId, input.checkIn, input.checkOut, input.stayType, input.guests, input.notes, quote.total, addonsTotal, newStatus, id);
    if (extras) saveAddons(db, id, extras.lines);
  })();
  return getBookingById(id);
}

function changeStatus(actor, id, action) {
  const row = getBookingRow(id);
  assertCanView(actor, row);
  const booking = new Booking(row);
  const db = getDb();
  if (action === 'cancel') {
    if (actor.role === 'guest' && row.status !== 'pending') {
      throw new ForbiddenError('Please contact the front desk to cancel a confirmed booking');
    }
    if (actor.role === 'guest' && row.amount_paid > 0) {
      throw new ConflictError('This booking has payments. Send a cancellation request so the front desk can process your refund.');
    }
    booking.cancel();
    db.prepare('UPDATE bookings SET status = ? WHERE id = ?').run(booking.status, id);
  } else if (action === 'check-in') {
    booking.checkInOn(todayInManila());
    db.prepare("UPDATE bookings SET status = ?, checked_in_at = datetime('now') WHERE id = ?").run(booking.status, id);
  } else if (action === 'check-out') {
    booking.checkOutNow();
    db.prepare("UPDATE bookings SET status = ?, checked_out_at = datetime('now') WHERE id = ?").run(booking.status, id);
  } else {
    throw new ValidationError(`Unknown action: ${action}`);
  }
  return getBookingById(id);
}

/** Only bookings with no payments can be deleted; others must be cancelled to keep the money trail. */
function deleteBooking(id) {
  const row = getBookingRow(id);
  const paid = getDb().prepare("SELECT COUNT(*) AS n FROM payments WHERE booking_id = ? AND status = 'paid'").get(id).n;
  if (paid > 0 || row.amount_paid > 0) {
    throw new ConflictError('This booking has payments on record. Cancel it instead of deleting it.');
  }
  getDb().prepare('DELETE FROM bookings WHERE id = ?').run(id);
}

export {
  ACTIVE_STATUSES,
  PAYMENT_PLANS,
  SORTS,
  findConflicts,
  isAvailable,
  suggestNextAvailable,
  getQuote,
  searchAvailability,
  createBooking,
  getBookingById,
  listAddons,
  readAddons,
  getBookingRow,
  getBookingFor,
  listBookings,
  updateBooking,
  changeStatus,
  deleteBooking,
  toJson,
};
