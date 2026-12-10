// Rate rules decide how much a single date costs.
// RateRule is the base class; each subclass overrides appliesTo() and
// describes its own surcharge. The pricing code loops over a list of rules
// and calls the same methods on each one (polymorphism), so a new rule
// (for example a "Holy Week" rule) can be added without touching the pricing code.

import { dayOfWeek } from '../utils/dates.js';

class RateRule {
  constructor(name, multiplier) {
    if (new.target === RateRule) {
      throw new TypeError('RateRule is a base class. Use one of its subclasses.');
    }
    this.name = name;
    this.multiplier = multiplier;
  }

  /** Subclasses must say whether they apply to a date. */
  // eslint-disable-next-line no-unused-vars
  appliesTo(date, context) {
    throw new Error(`${this.constructor.name} must override appliesTo()`);
  }

  /** Price for one date after this rule's surcharge. */
  apply(baseRate) {
    return Math.round(baseRate * this.multiplier);
  }

  label() {
    const percent = Math.round((this.multiplier - 1) * 100);
    return `${this.name} (+${percent}%)`;
  }
}

/** Fridays and Saturdays (overnight) or Saturdays and Sundays (day use) cost more. */
class WeekendRule extends RateRule {
  constructor(multiplier = 1.2) {
    super('Weekend rate', multiplier);
  }

  appliesTo(date, context = {}) {
    const day = dayOfWeek(date);
    if (context.stayType === 'day') return day === 0 || day === 6; // Sat/Sun day trips
    return day === 5 || day === 6; // Fri/Sat nights
  }
}

/** Philippine public holidays (from the Nager.Date API) cost the most. */
class HolidayRule extends RateRule {
  constructor(multiplier = 1.3) {
    super('Holiday rate', multiplier);
  }

  appliesTo(date, context = {}) {
    const holidays = context.holidays || new Set();
    return holidays.has(date);
  }
}

/**
 * A season set by the owner, e.g. "Summer peak" from 03-15 to 05-31.
 * Dates are month-day, so the season repeats every year. A season can
 * cross New Year (12-20 to 01-05).
 */
class SeasonRule extends RateRule {
  constructor(name, multiplier, startMd, endMd) {
    super(name, multiplier);
    this.startMd = startMd;
    this.endMd = endMd;
  }

  appliesTo(date) {
    const md = date.slice(5);
    return this.startMd <= this.endMd
      ? md >= this.startMd && md <= this.endMd
      : md >= this.startMd || md <= this.endMd;
  }
}

export {
  RateRule, WeekendRule, HolidayRule, SeasonRule,
};
