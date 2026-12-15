// Occupancy and income reports for the resort owner.
import fs from 'node:fs/promises';
import path from 'node:path';
import { getDb } from '../db/index.js';
import { eachDate, diffDays, addDays, isValidDate, todayInManila } from '../utils/dates.js';
import { ValidationError } from '../utils/errors.js';
import { buildXlsx } from '../utils/xlsx.js';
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

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function readYear(query) {
  const current = Number(todayInManila().slice(0, 4));
  if (query.year === undefined || query.year === '') return current;
  const year = Number(query.year);
  if (!Number.isInteger(year) || year < 2000 || year > current + 5) throw new ValidationError('Choose a valid year');
  return year;
}

/**
 * Income per month for one year (kita per month), plus the total for every
 * year that has payments (annual income). Money is counted on the day it was
 * paid; bookings are counted by their check-in month.
 */
function monthlyIncome(query = {}) {
  const year = readYear(query);
  const db = getDb();
  const y = String(year);
  const paid = db
    .prepare(
      `SELECT CAST(strftime('%m', paid_at) AS INTEGER) AS m, method, SUM(amount) AS total, COUNT(*) AS count
       FROM payments WHERE status = 'paid' AND strftime('%Y', paid_at) = ? GROUP BY m, method`,
    )
    .all(y);
  const booked = db
    .prepare(
      `SELECT CAST(strftime('%m', check_in) AS INTEGER) AS m, COUNT(*) AS count, SUM(total_amount) AS value
       FROM bookings WHERE status != 'cancelled' AND strftime('%Y', check_in) = ? GROUP BY m`,
    )
    .all(y);

  const months = MONTH_NAMES.map((name, i) => ({
    month: `${year}-${String(i + 1).padStart(2, '0')}`, name, collected: 0, payments: 0, byMethod: {}, bookings: 0, bookingValue: 0,
  }));
  for (const r of paid) {
    const m = months[r.m - 1];
    m.collected += r.total;
    m.payments += r.count;
    m.byMethod[r.method] = (m.byMethod[r.method] || 0) + r.total;
  }
  for (const r of booked) {
    months[r.m - 1].bookings = r.count;
    months[r.m - 1].bookingValue = r.value;
  }

  const total = months.reduce((sum, m) => sum + m.collected, 0);
  const today = todayInManila();
  const isCurrent = Number(today.slice(0, 4)) === year;
  const monthsSoFar = isCurrent ? Number(today.slice(5, 7)) : 12;
  const best = months.reduce((top, m) => (m.collected > (top?.collected ?? 0) ? m : top), null);

  const years = db
    .prepare(
      `SELECT CAST(strftime('%Y', paid_at) AS INTEGER) AS year, SUM(amount) AS total, COUNT(*) AS payments
       FROM payments WHERE status = 'paid' AND paid_at IS NOT NULL GROUP BY year ORDER BY year`,
    )
    .all();
  if (!years.some((r) => r.year === year)) years.push({ year, total: 0, payments: 0 });
  years.sort((a, b) => a.year - b.year);
  const lastYear = years.find((r) => r.year === year - 1);

  return {
    year,
    total,
    averagePerMonth: Math.round(total / monthsSoFar),
    thisMonth: isCurrent ? months[monthsSoFar - 1].collected : null,
    bestMonth: best ? { month: best.month, name: best.name, collected: best.collected } : null,
    lastYearTotal: lastYear ? lastYear.total : 0,
    months,
    years,
  };
}

const METHOD_LABELS = { cash: 'Cash', gcash: 'GCash', maya: 'Maya', card: 'Card', bank: 'Bank transfer', xendit: 'Online (Xendit)' };
const KIND_LABELS = { down_payment: 'Down payment (30%)', balance: 'Balance' };
const SHORT_MONTHS = MONTH_NAMES.map((m) => m.slice(0, 3));

/** "2026-12-11" -> "Dec 11, 2026" */
function niceDate(iso) {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${SHORT_MONTHS[m - 1]} ${d}, ${y}`;
}

function pesoText(n) {
  return `₱${Number(n).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * "2026-11-16" -> "Mon, Nov 16, 2026" for the CSV. Excel turns "Nov 16, 2026"
 * into a date and shows "########" when the column is too narrow; with the
 * day name in front it stays as plain text, so it is always readable.
 */
function csvDate(iso) {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${day}, ${niceDate(iso)}`;
}

/** "2026-12-11 14:15:00" -> "2:15 PM" */
function niceTime(stamp) {
  const [h, mi] = String(stamp).slice(11, 16).split(':').map(Number);
  if (Number.isNaN(h)) return '';
  return `${h % 12 || 12}:${String(mi).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Every paid payment in the range, with readable names (shared by the CSV and Excel downloads). */
function incomeRows(query = {}) {
  const { from, to } = readRange(query);
  const rows = getDb()
    .prepare(
      `SELECT p.paid_at, date(p.paid_at) AS paid_on, b.ref, u.name AS guest, c.category, c.unit_no, c.name AS cottage,
              b.stay_type, p.kind, p.method, p.source, p.reference, p.amount
       FROM payments p JOIN bookings b ON b.id = p.booking_id JOIN users u ON u.id = b.guest_id JOIN cottages c ON c.id = b.cottage_id
       WHERE p.status = 'paid' AND date(p.paid_at) BETWEEN ? AND ? ORDER BY p.paid_at, p.id`,
    )
    .all(from, to)
    .map((r) => ({
      paidAt: r.paid_at,
      paidOn: r.paid_on,
      ref: r.ref,
      guest: r.guest,
      unit: r.category ? `${r.category} No. ${r.unit_no}` : r.cottage,
      stay: r.stay_type === 'day' ? 'Day tour' : 'Overnight',
      kind: KIND_LABELS[r.kind] || r.kind,
      method: r.method,
      methodName: METHOD_LABELS[r.method] || r.method,
      where: r.source === 'online' ? 'Online' : 'Front desk',
      reference: r.reference || '',
      amount: r.amount,
    }));
  const total = rows.reduce((sum, r) => sum + r.amount, 0);
  return { from, to, rows, total };
}

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Income report as CSV (one row per paid payment). Readable labels, dates
 * written as "Fri, Dec 11, 2026" (stays text in Excel, so no "########"), amounts with two decimals, a total line, and a
 * UTF-8 marker so Excel shows ₱ and ñ correctly.
 * Also saves a copy in data/exports/ so the owner has a file trail of what
 * was downloaded. Uses async fs/promises so the server is not blocked.
 */
async function incomeCsv(query = {}) {
  const { from, to, rows, total } = incomeRows(query);
  const header = ['Date paid', 'Time', 'Booking', 'Guest', 'Unit', 'Stay', 'Payment', 'Method', 'Paid at', 'Reference', 'Amount (PHP)'];
  const lines = [
    header,
    ...rows.map((r) => [csvDate(r.paidOn), niceTime(r.paidAt), r.ref, r.guest, r.unit, r.stay, r.kind, r.methodName, r.where, r.reference, r.amount.toFixed(2)]),
    [],
    ['TOTAL', '', '', `${rows.length} payments`, '', '', '', '', '', '', total.toFixed(2)],
  ];
  const csv = `\ufeff${lines.map((line) => line.map(csvCell).join(',')).join('\r\n')}\r\n`;
  const filename = `KuboStay-income_${from}_to_${to}.csv`;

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

/**
 * Income report as an Excel workbook with four sheets: Summary, Payments,
 * Per month and Per day. Columns have widths, amounts are pesos and dates
 * are real dates, so nothing shows as "#######".
 */
function incomeXlsx(query = {}) {
  const { from, to, rows, total } = incomeRows(query);
  const db = getDb();
  const outstanding = db
    .prepare("SELECT COALESCE(SUM(total_amount - amount_paid), 0) AS n FROM bookings WHERE status != 'cancelled' AND check_in BETWEEN ? AND ?")
    .get(from, to).n;
  const range = `${niceDate(from)} to ${niceDate(to)}`;
  const made = `Made on ${niceDate(todayInManila())} by KuboStay`;

  // Summary: one line per payment method
  const methods = [...new Set(rows.map((r) => r.method))].sort((a, b) => (METHOD_LABELS[a] || a).localeCompare(METHOD_LABELS[b] || b));
  const byMethod = methods.map((m) => {
    const list = rows.filter((r) => r.method === m);
    const amount = list.reduce((sum, r) => sum + r.amount, 0);
    return [METHOD_LABELS[m] || m, list.length, amount, total ? amount / total : 0];
  });
  const online = rows.filter((r) => r.where === 'Online').reduce((sum, r) => sum + r.amount, 0);

  // Per month and per day
  const monthMap = new Map();
  const dayMap = new Map(eachDate(from, addDays(to, 1)).map((d) => [d, { count: 0, amount: 0 }]));
  for (const r of rows) {
    const key = r.paidOn.slice(0, 7);
    if (!monthMap.has(key)) monthMap.set(key, { count: 0, amount: 0, byMethod: {} });
    const m = monthMap.get(key);
    m.count += 1;
    m.amount += r.amount;
    m.byMethod[r.method] = (m.byMethod[r.method] || 0) + r.amount;
    const d = dayMap.get(r.paidOn);
    if (d) { d.count += 1; d.amount += r.amount; }
  }
  const monthRows = [...monthMap.entries()].sort().map(([key, m]) => [
    `${MONTH_NAMES[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`, m.count, ...methods.map((k) => m.byMethod[k] || 0), m.amount,
  ]);

  const buffer = buildXlsx([
    {
      name: 'Summary',
      title: 'KuboStay income report',
      subtitle: `${range} · Online: ${pesoText(online)} · Still to collect from stays in this range: ${pesoText(outstanding)} · ${made}`,
      columns: [
        { header: 'Payment method', width: 26, type: 'label' },
        { header: 'Payments', width: 12, type: 'int' },
        { header: 'Amount', width: 18, type: 'peso' },
        { header: 'Share', width: 10, type: 'percent' },
      ],
      rows: [
        ...byMethod,
      ],
      total: ['Total collected', rows.length, total, ''],
      filter: false,
    },
    {
      name: 'Payments',
      title: 'Payments received',
      subtitle: `${range} · ${rows.length} payments · ${made}`,
      columns: [
        { header: 'Date and time paid', width: 24, type: 'datetime' },
        { header: 'Booking', width: 11, type: 'text' },
        { header: 'Guest', width: 24, type: 'text' },
        { header: 'Unit', width: 22, type: 'text' },
        { header: 'Stay', width: 11, type: 'text' },
        { header: 'Payment', width: 19, type: 'text' },
        { header: 'Method', width: 16, type: 'text' },
        { header: 'Paid at', width: 12, type: 'text' },
        { header: 'Reference', width: 22, type: 'text' },
        { header: 'Amount', width: 15, type: 'peso' },
      ],
      rows: rows.map((r) => [r.paidAt, r.ref, r.guest, r.unit, r.stay, r.kind, r.methodName, r.where, r.reference, r.amount]),
      total: ['Total', '', `${rows.length} payments`, '', '', '', '', '', '', total],
    },
    {
      name: 'Per month',
      title: 'Income per month',
      subtitle: `${range} · ${made}`,
      columns: [
        { header: 'Month', width: 18, type: 'label' },
        { header: 'Payments', width: 11, type: 'int' },
        ...methods.map((k) => ({ header: METHOD_LABELS[k] || k, width: 15, type: 'peso' })),
        { header: 'Total', width: 17, type: 'peso' },
      ],
      rows: monthRows,
      total: ['Total', rows.length, ...methods.map((k) => rows.filter((r) => r.method === k).reduce((sum, r) => sum + r.amount, 0)), total],
      filter: false,
    },
    {
      name: 'Per day',
      title: 'Income per day',
      subtitle: `${range} · ${made}`,
      columns: [
        { header: 'Date', width: 16, type: 'date' },
        { header: 'Payments', width: 11, type: 'int' },
        { header: 'Collected', width: 17, type: 'peso' },
      ],
      rows: [...dayMap.entries()].map(([date, d]) => [date, d.count, d.amount]),
      total: ['Total', rows.length, total],
    },
  ]);
  return {
    filename: `KuboStay-income_${from}_to_${to}.xlsx`, buffer, rows: rows.length, total, online, outstanding,
  };
}

export { occupancyReport, incomeReport, incomeCsv, incomeXlsx, incomeRows, monthlyIncome, readRange };
