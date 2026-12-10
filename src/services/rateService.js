// Rates the owner can change: weekend and holiday surcharges, seasons, and an
// entrance fee per guest. Pricing reads them on every quote, so a change
// applies to new bookings right away (old bookings keep their price).
import { getDb } from '../db/index.js';
import { HolidayRule, WeekendRule, SeasonRule } from '../models/RateRule.js';
import { ValidationError } from '../utils/errors.js';

const DEFAULTS = { weekend_pct: 20, holiday_pct: 30, fee_day: 0, fee_overnight: 0 };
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
  };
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
  getRates, updateRates, currentRules, currentFees, DEFAULTS,
};
