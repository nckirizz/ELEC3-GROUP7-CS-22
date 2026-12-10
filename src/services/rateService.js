// Rates the owner can change: weekend and holiday surcharges, seasons, and an
// entrance fee per guest. Pricing reads them on every quote, so a change
// applies to new bookings right away (old bookings keep their price).
import { getDb } from '../db/index.js';
import { HolidayRule, WeekendRule, SeasonRule } from '../models/RateRule.js';
import { ValidationError } from '../utils/errors.js';

const DEFAULTS = {
  weekend_pct: 20,
  holiday_pct: 30,
  fee_day: 0,
  fee_overnight: 0,
  // Cancellation refund policy (share of what the guest already paid):
  // early_days or more before check-in -> early_pct, mid_days or more -> mid_pct, else late_pct.
  refund_early_days: 7,
  refund_early_pct: 100,
  refund_mid_days: 3,
  refund_mid_pct: 50,
  refund_late_pct: 0,
};
const MD = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function readSettings() {
  const rows = getDb().prepare('SELECT key, value FROM settings').all();
  const values = { ...DEFAULTS };
  for (const r of rows) if (r.key in values) values[r.key] = Number(r.value);
  return values;
}

function getRates() {
  const s = readSettings();
  const seasons = getDb().prepare('SELECT id, name, start_md AS startMd, end_md AS endMd, percent FROM seasons ORDER BY start_md')
    .all().map((r) => ({ ...r }));
  return {
    weekendPercent: s.weekend_pct,
    holidayPercent: s.holiday_pct,
    entranceFee: { day: s.fee_day, overnight: s.fee_overnight },
    seasons,
    refundPolicy: {
      earlyDays: s.refund_early_days,
      earlyPercent: s.refund_early_pct,
      midDays: s.refund_mid_days,
      midPercent: s.refund_mid_pct,
      latePercent: s.refund_late_pct,
    },
  };
}

function currentRefundPolicy() {
  return getRates().refundPolicy;
}

/** The rules pricing uses. A 0% rule is left out. */
function currentRules() {
  const rates = getRates();
  const rules = [];
  if (rates.holidayPercent) rules.push(new HolidayRule(1 + rates.holidayPercent / 100));
  if (rates.weekendPercent) rules.push(new WeekendRule(1 + rates.weekendPercent / 100));
  for (const s of rates.seasons) if (s.percent) rules.push(new SeasonRule(s.name, 1 + s.percent / 100, s.startMd, s.endMd));
  return rules;
}

function currentFees() {
  return getRates().entranceFee;
}

function whole(value, label, field, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new ValidationError(`${label} must be a whole number from ${min} to ${max}`, { field });
  return n;
}

/** Owner saves the whole rates form at once. */
function updateRates(body = {}) {
  const values = {
    weekend_pct: whole(body.weekendPercent, 'Weekend surcharge', 'weekendPercent', 0, 200),
    holiday_pct: whole(body.holidayPercent, 'Holiday surcharge', 'holidayPercent', 0, 200),
    fee_day: whole(body.entranceFee?.day ?? 0, 'Day-use entrance fee', 'feeDay', 0, 1000),
    fee_overnight: whole(body.entranceFee?.overnight ?? 0, 'Overnight entrance fee', 'feeOvernight', 0, 1000),
  };
  // Refund policy: kept as it is when the form does not send it.
  const rp = { ...getRates().refundPolicy, ...(body.refundPolicy || {}) };
  values.refund_early_days = whole(rp.earlyDays, 'Full-refund days', 'earlyDays', 1, 90);
  values.refund_mid_days = whole(rp.midDays, 'Partial-refund days', 'midDays', 0, 89);
  if (values.refund_mid_days >= values.refund_early_days) {
    throw new ValidationError('The second refund step must be fewer days before check-in than the first', { field: 'midDays' });
  }
  values.refund_early_pct = whole(rp.earlyPercent, 'First refund %', 'earlyPercent', 0, 100);
  values.refund_mid_pct = whole(rp.midPercent, 'Second refund %', 'midPercent', 0, 100);
  values.refund_late_pct = whole(rp.latePercent, 'Last-minute refund %', 'latePercent', 0, 100);
  if (values.refund_mid_pct > values.refund_early_pct || values.refund_late_pct > values.refund_mid_pct) {
    throw new ValidationError('Refunds should get smaller (or stay the same) closer to check-in', { field: 'midPercent' });
  }
  const list = Array.isArray(body.seasons) ? body.seasons : [];
  if (list.length > 12) throw new ValidationError('Up to 12 seasons only', { field: 'seasons' });
  const seasons = list.map((x, i) => {
    const name = String(x?.name ?? '').trim();
    if (!name || name.length > 40) throw new ValidationError(`Season ${i + 1}: enter a name (up to 40 characters)`, { field: 'seasons' });
    if (!MD.test(x.startMd) || !MD.test(x.endMd)) throw new ValidationError(`${name}: dates must look like 03-15 (month-day)`, { field: 'seasons' });
    return { name, startMd: x.startMd, endMd: x.endMd, percent: whole(x.percent, `${name} surcharge`, 'seasons', 0, 200) };
  });
  const db = getDb();
  db.transaction(() => {
    const save = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    for (const [k, v] of Object.entries(values)) save.run(k, String(v));
    db.prepare('DELETE FROM seasons').run();
    const add = db.prepare('INSERT INTO seasons (name, start_md, end_md, percent) VALUES (?, ?, ?, ?)');
    for (const x of seasons) add.run(x.name, x.startMd, x.endMd, x.percent);
  })();
  return getRates();
}

export {
  getRates, updateRates, currentRules, currentFees, currentRefundPolicy, DEFAULTS,
};
