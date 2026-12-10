// Occupancy and income reports for the resort owner.
import fs from 'node:fs/promises';
import path from 'node:path';
import { getDb } from '../db/index.js';
import { eachDate, diffDays, addDays, isValidDate, todayInManila } from '../utils/dates.js';
import { ValidationError } from '../utils/errors.js';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MAX_REPORT_DAYS = 366;

function readRange(query) {
  const today = todayInManila();
  const from = query.from || addDays(today, -29);
  const to = query.to || today;
  if (!isValidDate(from) || !isValidDate(to)) throw new ValidationError('Use dates in YYYY-MM-DD format');
  if (to < from) throw new ValidationError('"to" date must be on or after the "from" date');
  if (diffDays(from, to) > MAX_REPORT_DAYS) throw new ValidationError(`Reports cover at most ${MAX_REPORT_DAYS} days`);
  return { from, to };
}

/** For each date: how many cottages were occupied, out of how many. */
function occupancyReport(query = {}) {
  const { from, to } = readRange(query);
  const db = getDb();
  const totalUnits = db.prepare('SELECT COUNT(*) AS n FROM cottages WHERE is_active = 1').get().n;
  const endExclusive = addDays(to, 1);
  const bookings = db
    .prepare(
      `SELECT b.cottage_id, b.check_in, b.check_out, c.name, c.type FROM bookings b
       JOIN cottages c ON c.id = b.cottage_id
       WHERE b.status != 'cancelled' AND b.check_in < ? AND ? < b.check_out`,
    )
    .all(endExclusive, from);

  // date -> set of occupied cottage ids (a Set ignores duplicates)
  const occupied = new Map(eachDate(from, endExclusive).map((d) => [d, new Set()]));
  const perCottage = new Map();
  for (const b of bookings) {
    for (const date of eachDate(b.check_in, b.check_out)) {
      if (!occupied.has(date)) continue; // outside the report range
      occupied.get(date).add(b.cottage_id);
      const entry = perCottage.get(b.cottage_id) || { cottageId: b.cottage_id, name: b.name, type: b.type, daysBooked: 0 };
      entry.daysBooked += 1;
      perCottage.set(b.cottage_id, entry);
    }
  }

  const days = [...occupied.entries()].map(([date, set]) => ({
    date,
    occupied: set.size,
    total: totalUnits,
    rate: totalUnits ? Math.round((set.size / totalUnits) * 1000) / 10 : 0,
  }));
  const average = days.length ? Math.round((days.reduce((s, d) => s + d.rate, 0) / days.length) * 10) / 10 : 0;
  const busiest = days.reduce((top, d) => (top === null || d.occupied > top.occupied ? d : top), null);
  const ranking = [...perCottage.values()].sort((a, b) => b.daysBooked - a.daysBooked);

  return { from, to, totalUnits, averageRate: average, busiestDay: busiest, days, cottages: ranking };
}

/** Money collected per day and per method, plus balances still to collect. */
function incomeReport(query = {}) {
  const { from, to } = readRange(query);
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT date(paid_at) AS day, method, SUM(amount) AS total, COUNT(*) AS count
       FROM payments WHERE status = 'paid' AND date(paid_at) BETWEEN ? AND ?
       GROUP BY day, method ORDER BY day`,
    )
    .all(from, to);

  const byDay = new Map(eachDate(from, addDays(to, 1)).map((d) => [d, 0]));
  const byMethod = {};
  let collected = 0;
  for (const r of rows) {
    byDay.set(r.day, (byDay.get(r.day) || 0) + r.total);
    byMethod[r.method] = (byMethod[r.method] || 0) + r.total;
    collected += r.total;
  }

  const booked = db
    .prepare(
      `SELECT COALESCE(SUM(total_amount), 0) AS total, COALESCE(SUM(total_amount - amount_paid), 0) AS outstanding, COUNT(*) AS count
       FROM bookings WHERE status != 'cancelled' AND check_in BETWEEN ? AND ?`,
    )
    .get(from, to);

  return {
    from,
    to,
    collected,
    byMethod,
    days: [...byDay.entries()].map(([date, total]) => ({ date, total })),
    bookings: { count: booked.count, totalValue: booked.total, outstanding: booked.outstanding },
  };
}

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Income report as CSV (one row per paid payment). Also saves a copy in
 * data/exports/ so the owner has a file trail of what was downloaded.
 * Uses async fs/promises so the server is not blocked while writing.
 */
async function incomeCsv(query = {}) {
  const { from, to } = readRange(query);
  const rows = getDb()
    .prepare(
      `SELECT date(p.paid_at) AS paid_on, b.ref, u.name AS guest, c.name AS cottage, p.kind, p.method, p.reference, p.amount
       FROM payments p JOIN bookings b ON b.id = p.booking_id JOIN users u ON u.id = b.guest_id JOIN cottages c ON c.id = b.cottage_id
       WHERE p.status = 'paid' AND date(p.paid_at) BETWEEN ? AND ? ORDER BY p.paid_at`,
    )
    .all(from, to);
  const header = ['Paid on', 'Booking', 'Guest', 'Cottage', 'Kind', 'Method', 'Reference', 'Amount (PHP)'];
  const lines = [header, ...rows.map((r) => [r.paid_on, r.ref, r.guest, r.cottage, r.kind, r.method, r.reference, r.amount])];
  const total = rows.reduce((sum, r) => sum + r.amount, 0);
  lines.push(['', '', '', '', '', '', 'TOTAL', total]);
  const csv = `${lines.map((line) => line.map(csvCell).join(',')).join('\n')}\n`;
  const filename = `income_${from}_to_${to}.csv`;

  const exportDir = process.env.EXPORT_DIR || path.join(__dirname, '..', '..', 'data', 'exports');
  const target = path.join(exportDir, filename);
  const temp = `${target}.tmp`;
  try {
    await fs.mkdir(exportDir, { recursive: true });
    await fs.writeFile(temp, csv, 'utf8'); // write to a temp file first...
    await fs.rename(temp, target); // ...then swap it in, so a half-written CSV never appears
  } catch (err) {
    console.warn('Could not save export copy:', err.message); // the download still works
  } finally {
    await fs.rm(temp, { force: true }); // clean up the temp file, success or failure
  }
  return { filename, csv, rows: rows.length, total };
}

export { occupancyReport, incomeReport, incomeCsv, readRange };
