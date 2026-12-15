import * as bookings from '../services/bookingService.js';
import { requireDate, requireOneOf, requireId } from '../utils/validate.js';
import { addDays } from '../utils/dates.js';
import { ValidationError } from '../utils/errors.js';

function readStayQuery(q) {
  const stayType = requireOneOf(q, 'stayType', 'Stay type', ['day', 'overnight']);
  const checkIn = requireDate(q, 'checkIn', 'Check-in date');
  const checkOut = stayType === 'day' && !q.checkOut ? addDays(checkIn, 1) : requireDate(q, 'checkOut', 'Check-out date');
  return { stayType, checkIn, checkOut };
}

export async function search(req, res) {
  const stay = readStayQuery(req.query);
  const guests = req.query.guests ? Number(req.query.guests) : 1;
  if (!Number.isInteger(guests) || guests < 1) throw new ValidationError('Number of guests must be a whole number from 1');
  const cottages = await bookings.searchAvailability({ ...stay, guests });
  // Too many people for one unit? Suggest 2 or 3 units that fit everyone together.
  res.json({ ...stay, guests, cottages, groupSuggestions: bookings.suggestGroups(cottages, guests) });
}

export async function quote(req, res) {
  const stay = readStayQuery(req.query);
  const guests = req.query.guests ? Number(req.query.guests) : 0;
  if (!Number.isInteger(guests) || guests < 0) throw new ValidationError('Number of guests must be a whole number');
  res.json({ quote: await bookings.getQuote({ ...stay, guests, cottageId: requireId(req.query.cottageId, 'Cottage') }) });
}
