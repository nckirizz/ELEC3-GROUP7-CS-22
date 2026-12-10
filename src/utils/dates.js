// Date helpers. All dates in KuboStay are plain 'YYYY-MM-DD' strings (calendar
// dates in Manila time). We do the arithmetic in UTC so daylight-saving and
// server time zones can never shift a date by one day.

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const RESORT_TIME_ZONE = 'Asia/Manila';

/** True when value is a real calendar date like '2026-12-11' (rejects '2026-02-30'). */
function isValidDate(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function toUtc(dateStr) {
  return new Date(`${dateStr}T00:00:00Z`);
}

function formatUtc(date) {
  return date.toISOString().slice(0, 10);
}

/** Adds (or subtracts) whole days: addDays('2026-12-31', 1) -> '2027-01-01'. */
function addDays(dateStr, days) {
  const d = toUtc(dateStr);
  d.setUTCDate(d.getUTCDate() + days);
  return formatUtc(d);
}

/** Number of days from start to end (end is exclusive). */
function diffDays(start, end) {
  return Math.round((toUtc(end) - toUtc(start)) / MS_PER_DAY);
}

/** Every date from start up to but not including end. */
function eachDate(start, end) {
  const dates = [];
  for (let d = start; d < end; d = addDays(d, 1)) {
    dates.push(d);
  }
  return dates;
}

/** 0 = Sunday ... 6 = Saturday */
function dayOfWeek(dateStr) {
  return toUtc(dateStr).getUTCDay();
}

/** Today's date at the resort, whatever time zone the server runs in. */
function todayInManila(now = new Date()) {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: RESORT_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Two half-open ranges [aStart, aEnd) and [bStart, bEnd) overlap. */
function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

export {
  isValidDate,
  addDays,
  diffDays,
  eachDate,
  dayOfWeek,
  todayInManila,
  rangesOverlap,
  RESORT_TIME_ZONE,
};
