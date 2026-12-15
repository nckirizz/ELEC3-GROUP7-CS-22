import * as bookings from '../services/bookingService.js';
import { emitBookingEvent } from '../services/events.js';

export function list(req, res) {
  res.json(bookings.listBookings(req.user, req.query));
}

export function show(req, res) {
  res.json({ booking: bookings.getBookingFor(req.user, req.id) });
}

export async function create(req, res) {
  const result = await bookings.createBooking(req.user, req.body || {});
  emitBookingEvent('booking.created', result.booking, req.user, `${result.booking.cottageCode} ${result.booking.checkIn}`);
  res.status(201).json(result);
}

export async function update(req, res) {
  const booking = await bookings.updateBooking(req.user, req.id, req.body || {});
  emitBookingEvent('booking.updated', booking, req.user);
  res.json({ booking });
}

export function remove(req, res) {
  const booking = bookings.getBookingById(req.id);
  bookings.deleteBooking(req.id);
  emitBookingEvent('booking.deleted', booking, req.user);
  res.status(204).end();
}

/** cancel, check-in and check-out share one handler. */
export function changeStatus(action) {
  return (req, res) => {
    const booking = bookings.changeStatus(req.user, req.id, action);
    emitBookingEvent(`booking.${action}`, booking, req.user);
    res.json({ booking });
  };
}

/** POST /api/bookings/group: 2 or 3 units for one big group, saved together. */
export async function createGroup(req, res) {
  const result = await bookings.createGroupBooking(req.user, req.body || {});
  for (const b of result.bookings) emitBookingEvent('booking.created', b, req.user);
  res.status(201).json(result);
}
