// Computes the price of a stay, date by date.
import { WeekendRule, HolidayRule } from '../models/RateRule.js';
import { Booking } from '../models/Booking.js';
import { eachDate, diffDays } from '../utils/dates.js';
import { ValidationError } from '../utils/errors.js';
import { currentRules, currentFees } from './rateService.js';

const MAX_NIGHTS = 14;

// Highest surcharge wins when more than one rule matches a date.
const DEFAULT_RULES = [new HolidayRule(1.3), new WeekendRule(1.2)];

/** Checks that the dates make sense for the stay type. Throws ValidationError otherwise. */
function checkStayDates(checkIn, checkOut, stayType) {
  if (checkOut <= checkIn) throw new ValidationError('Check-out date must be after the check-in date');
  const length = diffDays(checkIn, checkOut);
  if (stayType === 'day' && length !== 1) {
    throw new ValidationError('A day-use booking covers one date only (check-out is the next day)');
  }
  if (stayType === 'overnight' && length > MAX_NIGHTS) {
    throw new ValidationError(`Bookings are limited to ${MAX_NIGHTS} nights`);
  }
  return length;
}

/**
 * Builds a price quote.
 * @param {object} cottage    row from the cottages table
 * @param {string} checkIn    'YYYY-MM-DD'
 * @param {string} checkOut   'YYYY-MM-DD' (exclusive)
 * @param {'day'|'overnight'} stayType
 * @param {Set<string>} holidays  dates that are PH public holidays
 * @param {number} guests  for the entrance fee per guest
 */
function quoteStay({
  cottage, checkIn, checkOut, stayType, guests = 0, holidays = new Set(), rules = currentRules(), fees = currentFees(),
}) {
  checkStayDates(checkIn, checkOut, stayType);
  const baseRate = stayType === 'day' ? cottage.day_rate : cottage.overnight_rate;
  const dates = stayType === 'day' ? [checkIn] : eachDate(checkIn, checkOut);

  const lines = dates.map((date) => {
    const context = { holidays, stayType };
    // Polymorphism: every rule answers appliesTo() in its own way.
    const matching = rules.filter((rule) => rule.appliesTo(date, context));
    const best = matching.reduce((top, rule) => (top === null || rule.multiplier > top.multiplier ? rule : top), null);
    const amount = best ? best.apply(baseRate) : baseRate;
    return { date, baseRate, rule: best ? best.label() : 'Regular rate', amount };
  });

  const unitTotal = lines.reduce((sum, line) => sum + line.amount, 0);
  // Entrance fee per guest (set by the owner; 0 turns it off).
  const feePerGuest = Number(fees?.[stayType] || 0);
  const entranceFee = feePerGuest * Math.max(Number(guests) || 0, 0);
  const total = unitTotal + entranceFee;
  return {
    cottageId: cottage.id,
    stayType,
    checkIn,
    checkOut,
    length: lines.length,
    lines,
    unitTotal,
    guests: Number(guests) || 0,
    feePerGuest,
    entranceFee,
    total,
    downPayment: Booking.computeDownPayment(total),
  };
}

export { quoteStay, checkStayDates, DEFAULT_RULES, MAX_NIGHTS };
