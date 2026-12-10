// Sample data loader. Run again any time with:  npm run seed
// Creates 20+ users per role, 29 nipa huts and rooms in 6 types, and 600+ bookings with
// payments spread from 45 days ago to 30 days ahead (relative to today,
// so the demo always has arrivals today and upcoming bookings).
// All names, emails and numbers are made up. Passwords are hashed.

import { pathToFileURL } from 'node:url';
import bcrypt from 'bcryptjs';
import { getDb } from './index.js';
import { quoteStay } from '../services/pricing.js';
import { Booking } from '../models/Booking.js';
import { FALLBACK } from '../services/holidays.js';
import { addDays, todayInManila } from '../utils/dates.js';
import { splitName } from '../utils/names.js';

// Test logins for the panel (shown in the README)
const DEMO_ACCOUNTS = [
  { name: 'Rosario Dizon', email: 'owner@kubostay.test', password: 'Owner1234', role: 'owner', phone: '09171230001' },
  { name: 'Mark Anthony Cruz', email: 'staff@kubostay.test', password: 'Staff1234', role: 'staff', phone: '09171230002' },
  { name: 'Liza Fernandez', email: 'guest@kubostay.test', password: 'Guest1234', role: 'guest', phone: '09171230003' },
];
const SAMPLE_PASSWORD = 'Password123';

const FIRST = ['Juan', 'Maria', 'Jose', 'Ana', 'Pedro', 'Carmela', 'Ramon', 'Teresa', 'Miguel', 'Lourdes', 'Paolo', 'Kristine',
  'Rafael', 'Angelica', 'Dennis', 'Jasmine', 'Noel', 'Patricia', 'Arnel', 'Bea', 'Joel', 'Camille', 'Ronald', 'Diana',
  'Victor', 'Erika', 'Gilbert', 'Faye', 'Harold', 'Grace', 'Ivan', 'Hazel', 'Jerome', 'Iris', 'Kevin', 'Joy', 'Leo', 'Karen',
  'Manuel', 'Lea', 'Nestor', 'Mika', 'Oscar', 'Nina'];
const LAST = ['Santos', 'Reyes', 'Cruz', 'Bautista', 'Ocampo', 'Garcia', 'Mendoza', 'Torres', 'Tomas', 'Andrada', 'Castillo',
  'Flores', 'Villanueva', 'Ramos', 'Castro', 'Rivera', 'Aquino', 'Navarro', 'Salazar', 'Mercado', 'Aguilar', 'Domingo',
  'Soriano', 'De Vera', 'Fernandez', 'Manalo', 'Estrada', 'Pascual', 'Rosario', 'Velasco'];

// Cottage types. Each type has several numbered units, like a real resort
// with ten identical family huts in a row along the beach.
// [code prefix, category, type, guests, day rate, overnight rate, how many, description]
const CATEGORIES = [
  ['KPR', 'Kubo Pares', 'cottage', 4, 500, 1200, 5, 'Small nipa hut for couples or a family of four, at the quiet end of the beach.'],
  ['KPM', 'Kubo Pamilya', 'cottage', 8, 800, 1800, 7, 'Open nipa hut near the shore with a long table and benches. Our most booked hut.'],
  ['KBK', 'Kubo Barkada', 'cottage', 12, 1200, 2500, 5, 'Big hut for barkadas, with electric fan, power outlet and grilling area.'],
  ['KRN', 'Kubo Reunion', 'cottage', 20, 2000, 3800, 3, 'Our largest huts, good for family reunions and company outings.'],
  ['SAC', 'Silid Aircon', 'room', 2, 1200, 2500, 5, 'Air-conditioned room with a queen bed and its own bathroom.'],
  ['SPM', 'Silid Pamilya', 'room', 4, 1800, 3500, 4, 'Air-conditioned family room with two double beds and a mini fridge.'],
];

/** Every unit: code KPM-01, name "Kubo Pamilya No. 1", and so on. */
const COTTAGES = CATEGORIES.flatMap(([prefix, category, type, capacity, dayRate, overnightRate, count, description]) =>
  Array.from({ length: count }, (_, i) => ({
    code: `${prefix}-${String(i + 1).padStart(2, '0')}`,
    name: `${category} No. ${i + 1}`,
    category,
    unitNo: i + 1,
    type,
    capacity,
    day_rate: dayRate,
    overnight_rate: overnightRate,
    description,
  })));

/** Small seeded random generator so every seed run makes the same data. */
function makeRandom(seed) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makePeople(count, role, offset, rand) {
  const people = [];
  const used = new Set();
  let i = 0;
  while (people.length < count) {
    const first = FIRST[Math.floor(rand() * FIRST.length)];
    const last = LAST[Math.floor(rand() * LAST.length)];
    const name = `${first} ${last}`;
    const email = `${first}.${last}`.toLowerCase().replace(/\s+/g, '') + `.${role}${offset + i}@example.com`;
    i += 1;
    if (used.has(name)) continue; // sets make duplicate checks easy
    used.add(name);
    people.push({ name, email, role, phone: `0917${String(4000000 + offset * 100 + people.length).padStart(7, '0')}` });
  }
  return people;
}

function allFallbackHolidays() {
  return new Set(Object.values(FALLBACK).flat().map(([date]) => date));
}

async function seed({ reset = true } = {}) {
  const db = getDb();
  const rand = makeRandom(20261211);
  const today = todayInManila();
  const holidays = allFallbackHolidays();

  const sampleHash = await bcrypt.hash(SAMPLE_PASSWORD, 10);
  const demoHashes = await Promise.all(DEMO_ACCOUNTS.map((a) => bcrypt.hash(a.password, 10)));

  const run = db.transaction(() => {
    if (reset) {
      db.exec('DELETE FROM payments; DELETE FROM bookings; DELETE FROM cottages; DELETE FROM users; DELETE FROM sqlite_sequence;');
    }

    const userStatement = db.prepare('INSERT INTO users (name, first_name, last_name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const insertUser = { run: (name, email, phone, hash, role) => {
      const { firstName, lastName } = splitName(name);
      return userStatement.run(name, firstName, lastName, email, phone, hash, role);
    } };
    const ids = { owner: [], staff: [], guest: [] };
    DEMO_ACCOUNTS.forEach((a, i) => {
      ids[a.role].push(insertUser.run(a.name, a.email, a.phone, demoHashes[i], a.role).lastInsertRowid);
    });
    const people = [
      ...makePeople(20, 'owner', 100, rand),
      ...makePeople(21, 'staff', 200, rand),
      ...makePeople(45, 'guest', 300, rand),
    ];
    for (const p of people) ids[p.role].push(insertUser.run(p.name, p.email, p.phone, sampleHash, p.role).lastInsertRowid);

    const insertCottage = db.prepare(
      'INSERT INTO cottages (code, name, category, unit_no, type, capacity, day_rate, overnight_rate, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    const cottages = COTTAGES.map((c) => {
      const id = insertCottage.run(c.code, c.name, c.category, c.unitNo, c.type, c.capacity, c.day_rate, c.overnight_rate, c.description).lastInsertRowid;
      return { ...c, id };
    });

    const insertBooking = db.prepare(
      `INSERT INTO bookings (ref, guest_id, cottage_id, check_in, check_out, stay_type, guests, total_amount, amount_paid, status, notes, created_by, created_at, checked_in_at, checked_out_at, payment_plan)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertPayment = db.prepare(
      `INSERT INTO payments (booking_id, amount, method, source, kind, status, reference, received_by, created_at, paid_at)
       VALUES (?, ?, ?, ?, ?, 'paid', ?, ?, ?, ?)`,
    );
    const pick = (list) => list[Math.floor(rand() * list.length)];
    const notes = [null, null, null, 'Birthday celebration', 'Family reunion', 'Will arrive around 9 AM', 'Needs extra chairs', 'Company outing', 'Requests grilling area'];
    let refCounter = 1;
    let bookingCount = 0;
    let paymentCount = 0;

    // Down payments are often paid online before arrival; balances mostly at the desk.
    function addPayment(bookingId, amount, kind, day, staffId) {
      const online = kind === 'down_payment' && rand() < 0.45;
      const method = online ? pick(['gcash', 'gcash', 'maya', 'card']) : pick(['cash', 'cash', 'cash', 'gcash', 'maya', 'card', 'bank']);
      const res = insertPayment.run(bookingId, amount, method, online ? 'online' : 'desk', kind, null, online ? null : staffId, `${day} 09:00:00`, `${day} ${10 + Math.floor(rand() * 8)}:15:00`);
      const prefix = online ? 'SIM-' : { gcash: 'GC', maya: 'MY', card: 'CD', bank: 'BK' }[method];
      const reference = method === 'cash' && !online ? `OR-${String(res.lastInsertRowid).padStart(6, '0')}` : `${prefix}${Math.floor(1e9 + rand() * 9e9)}`;
      db.prepare('UPDATE payments SET reference = ? WHERE id = ?').run(reference, res.lastInsertRowid);
      paymentCount += 1;
    }

    for (const cottage of cottages) {
      // Walk through the calendar for each cottage, leaving gaps, so no bookings overlap.
      let cursor = addDays(today, -45 + Math.floor(rand() * 4));
      const isFeatured = cottage.code === 'KPM-01' || cottage.code === 'SPM-01';
      if (isFeatured) cursor = addDays(today, -6);
      while (cursor < addDays(today, 30)) {
        const stayType = cottage.type === 'pavilion' || rand() < 0.35 ? 'day' : 'overnight';
        const length = stayType === 'day' ? 1 : 1 + Math.floor(rand() * 3);
        let checkIn = cursor;
        // Featured cottages get a confirmed arrival today for the check-in demo.
        if (isFeatured && checkIn < today && addDays(checkIn, length) > today) checkIn = today;
        const checkOut = addDays(checkIn, length);
        const quote = quoteStay({ cottage, checkIn, checkOut, stayType, holidays });
        const down = Booking.computeDownPayment(quote.total);
        const guestId = pick(ids.guest);
        const staffId = pick(ids.staff.slice(0, 8));
        const guests = Math.max(1, Math.min(cottage.capacity, Math.ceil(cottage.capacity * (0.4 + rand() * 0.6))));
        // A booking is always made before its stay and never in the future.
        let createdAt = addDays(checkIn, -(3 + Math.floor(rand() * 20)));
        if (createdAt > today) createdAt = addDays(today, -Math.floor(rand() * 14));

        let status;
        let paid = 0;
        const roll = rand();
        if (checkOut <= today) status = roll < 0.9 ? 'checked_out' : 'cancelled';
        else if (checkIn <= today) status = checkIn === today && roll < 0.5 ? 'confirmed' : 'checked_in';
        else status = roll < 0.55 ? 'confirmed' : roll < 0.92 ? 'pending' : 'cancelled';
        if (isFeatured && checkIn === today) status = 'confirmed';

        if (status === 'checked_out') paid = quote.total;
        else if (status === 'checked_in' || status === 'confirmed') paid = rand() < 0.25 ? quote.total : down;

        const ref = `KS-${String(refCounter).padStart(4, '0')}${String.fromCharCode(65 + (refCounter % 26))}`;
        refCounter += 1;
        const res = insertBooking.run(
          ref, guestId, cottage.id, checkIn, checkOut, stayType, guests, quote.total, paid, status, pick(notes), staffId,
          `${createdAt} 08:30:00`,
          status === 'checked_in' || status === 'checked_out' ? `${checkIn} 14:05:00` : null,
          status === 'checked_out' ? `${addDays(checkOut, stayType === 'day' ? -1 : 0)} 11:40:00` : null,
          // Unpaid upcoming bookings: most guests chose to pay on arrival.
          status === 'pending' && rand() < 0.7 ? 'on_arrival' : 'pay_now',
        );
        bookingCount += 1;
        if (paid > 0) {
          const downDay = addDays(createdAt, 1) > today ? createdAt : addDays(createdAt, 1);
          addPayment(res.lastInsertRowid, Math.min(down, paid), 'down_payment', downDay, staffId);
          // The balance is paid on check-in day, or a few days after the down payment
          // for guests who prepaid a future stay (never later than today).
          if (paid > down) {
            const later = checkIn <= today ? checkIn : addDays(downDay, 1 + Math.floor(rand() * 4));
            addPayment(res.lastInsertRowid, paid - down, 'balance', later > today ? downDay : later, staffId);
          }
        }
        cursor = addDays(checkOut, 1 + Math.floor(rand() * 4));
      }
    }

    return {
      owners: ids.owner.length,
      staff: ids.staff.length,
      guests: ids.guest.length,
      cottages: cottages.length,
      bookings: bookingCount,
      payments: paymentCount,
    };
  });

  return run();
}

/** Seeds only when the database has no users (first start on Render). */
async function seedIfEmpty() {
  const count = getDb().prepare('SELECT COUNT(*) AS n FROM users').get().n;
  if (count > 0) return null;
  return seed({ reset: false });
}

export { seed, seedIfEmpty, DEMO_ACCOUNTS, SAMPLE_PASSWORD, COTTAGES, CATEGORIES };

// Runs only when started directly (npm run seed), not when imported by the server or tests.
// This is the .then() / .catch() / .finally() Promise chain from the syllabus.
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const started = Date.now();
  seed()
    .then((summary) => {
      console.log('Sample data loaded:');
      console.table(summary);
    })
    .catch((err) => {
      console.error('Seeding failed:', err);
      process.exitCode = 1;
    })
    .finally(() => {
      console.log(`Seed finished in ${Date.now() - started} ms`);
    });
}
