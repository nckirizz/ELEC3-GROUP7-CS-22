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
import { TEST_ACCOUNTS } from '../services/paymentService.js';
import { describe } from '../services/activityService.js';

// Test logins for the panel (shown in the README)
const DEMO_ACCOUNTS = [
  { name: 'Rosario Dizon', email: 'owner@kubostay.test', password: 'Owner1234', role: 'owner', phone: '09171230001' },
  { name: 'Mark Anthony Cruz', email: 'staff@kubostay.test', password: 'Staff1234', role: 'staff', phone: '09171230002' },
  { name: 'Liza Fernandez', email: 'guest@kubostay.test', password: 'Guest1234', role: 'guest', phone: '09171230003' },
];
const SAMPLE_PASSWORD = 'Password123';

const SAMPLE_RATES = {
  settings: {
    weekend_pct: 20,
    holiday_pct: 30,
    fee_day: 50,
    fee_overnight: 50,
    refund_early_days: 7,
    refund_early_pct: 100,
    refund_mid_days: 3,
    refund_mid_pct: 50,
    refund_late_pct: 0,
  },
  seasons: [
    { name: 'Summer peak', startMd: '03-15', endMd: '05-31', percent: 15 },
    { name: 'Holiday season', startMd: '12-20', endMd: '01-05', percent: 10 },
  ],
};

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
      db.exec('DELETE FROM payment_proofs; DELETE FROM cancellation_requests; DELETE FROM reviews; DELETE FROM booking_addons; DELETE FROM activity; DELETE FROM signup_codes; DELETE FROM payments; DELETE FROM bookings; DELETE FROM cottages; DELETE FROM users; DELETE FROM sqlite_sequence;');
    }

    // Sample rates: weekend +20%, holiday +30%, two seasons and a ₱50 entrance fee per guest.
    const saveSetting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    for (const [k, v] of Object.entries(SAMPLE_RATES.settings)) saveSetting.run(k, String(v));
    db.exec('DELETE FROM seasons');
    const addSeason = db.prepare('INSERT INTO seasons (name, start_md, end_md, percent) VALUES (?, ?, ?, ?)');
    for (const x of SAMPLE_RATES.seasons) addSeason.run(x.name, x.startMd, x.endMd, x.percent);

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
    // Guests from the older history (most guests visit only once or twice a year).
    const pastGuests = makePeople(300, 'guest', 1000, rand)
      .map((p) => insertUser.run(p.name, p.email, p.phone, sampleHash, p.role).lastInsertRowid);

    const insertCottage = db.prepare(
      'INSERT INTO cottages (code, name, category, unit_no, type, capacity, day_rate, overnight_rate, description, stay_options) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    const cottages = COTTAGES.map((c) => {
      const id = insertCottage.run(c.code, c.name, c.category, c.unitNo, c.type, c.capacity, c.day_rate, c.overnight_rate, c.description, c.type === 'room' ? 'overnight' : 'day').lastInsertRowid;
      return { ...c, id };
    });

    const insertBooking = db.prepare(
      `INSERT INTO bookings (ref, guest_id, cottage_id, check_in, check_out, stay_type, guests, total_amount, amount_paid, status, notes, created_by, created_at, checked_in_at, checked_out_at, payment_plan, addons_total)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const addonRows = db.prepare('SELECT * FROM addons WHERE is_active = 1').all();
    const insertAddon = db.prepare('INSERT INTO booking_addons (booking_id, addon_id, quantity, unit_price) VALUES (?, ?, ?, ?)');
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
      const prefix = online ? 'TXN-' : { gcash: 'GC', maya: 'MY', card: 'CD', bank: 'BK' }[method];
      const reference = method === 'cash' && !online ? `OR-${String(res.lastInsertRowid).padStart(6, '0')}` : `${prefix}${Math.floor(1e9 + rand() * 9e9)}`;
      const account = online ? pick(TEST_ACCOUNTS.filter((x) => x.method === method && x.outcome === 'paid')).label : null;
      db.prepare('UPDATE payments SET reference = ?, payer_account = ? WHERE id = ?').run(reference, account, res.lastInsertRowid);
      paymentCount += 1;
    }

    const historyStart = `${Number(today.slice(0, 4)) - 1}-01-01`;
    const recentFrom = addDays(today, -45);
    /** Days until the next booking of the same unit: short in busy months, long in the rainy season. */
    function gapAfter(date) {
      if (date >= recentFrom) return 1 + Math.floor(rand() * 4);
      const month = Number(date.slice(5, 7));
      if ([3, 4, 5].includes(month)) return 1 + Math.floor(rand() * 4); // summer
      if (month === 12) return 2 + Math.floor(rand() * 5); // Christmas season
      if ([7, 8, 9].includes(month)) return 9 + Math.floor(rand() * 10); // rainy season
      return 5 + Math.floor(rand() * 7);
    }

    for (const cottage of cottages) {
      // Walk through the calendar for each cottage, leaving gaps, so no bookings overlap.
      // History starts on Jan 1 of last year, so the reports can show income
      // per month and per year. Older months are quieter, except for summer
      // (March to May) and December, the busy beach seasons.
      let cursor = addDays(historyStart, 2 + Math.floor(rand() * 6));
      const isFeatured = cottage.code === 'KPM-01' || cottage.code === 'SPM-01';
      if (isFeatured) cursor = addDays(today, -6);
      while (cursor < addDays(today, 30)) {
        // Nipa huts are day tours, rooms are overnight stays.
        const stayType = cottage.type === 'room' ? 'overnight' : 'day';
        const length = stayType === 'day' ? 1 : 1 + Math.floor(rand() * 3);
        let checkIn = cursor;
        // Featured cottages get a confirmed arrival today for the check-in demo.
        if (isFeatured && checkIn < today && addDays(checkIn, length) > today) checkIn = today;
        const checkOut = addDays(checkIn, length);
        const guests = Math.max(1, Math.min(cottage.capacity, Math.ceil(cottage.capacity * (0.4 + rand() * 0.6))));
        const quote = quoteStay({ cottage, checkIn, checkOut, stayType, guests, holidays });
        // About a third of bookings have extras (grill set, videoke, life vests...).
        const extras = [];
        if (rand() < 0.35) {
          for (const addon of addonRows) {
            if (rand() < 0.3) extras.push({ addon, quantity: 1 + Math.floor(rand() * Math.min(addon.max_qty, 4)) });
          }
        }
        const addonsTotal = extras.reduce((sum, e) => sum + e.quantity * e.addon.price, 0);
        const total = quote.total + addonsTotal;
        const down = Booking.computeDownPayment(total);
        const guestId = checkIn < recentFrom ? pick(pastGuests) : pick(ids.guest);
        const staffId = pick(ids.staff.slice(0, 8));
        // A booking is always made before its stay and never in the future.
        let createdAt = addDays(checkIn, -(3 + Math.floor(rand() * 20)));
        if (createdAt > today) createdAt = addDays(today, -Math.floor(rand() * 14));
        if (createdAt < historyStart) createdAt = historyStart; // the sample history starts here

        let status;
        let paid = 0;
        const roll = rand();
        if (checkOut <= today) status = roll < 0.9 ? 'checked_out' : 'cancelled';
        else if (checkIn <= today) status = checkIn === today && roll < 0.5 ? 'confirmed' : 'checked_in';
        else status = roll < 0.55 ? 'confirmed' : roll < 0.92 ? 'pending' : 'cancelled';
        if (isFeatured && checkIn === today) status = 'confirmed';

        if (status === 'checked_out') paid = total;
        else if (status === 'checked_in' || status === 'confirmed') paid = rand() < 0.25 ? total : down;

        const ref = `KS-${String(refCounter).padStart(4, '0')}${String.fromCharCode(65 + (refCounter % 26))}`;
        refCounter += 1;
        const res = insertBooking.run(
          ref, guestId, cottage.id, checkIn, checkOut, stayType, guests, total, paid, status, pick(notes), staffId,
          `${createdAt} 08:30:00`,
          status === 'checked_in' || status === 'checked_out' ? `${checkIn} 14:05:00` : null,
          status === 'checked_out' ? `${addDays(checkOut, stayType === 'day' ? -1 : 0)} 11:40:00` : null,
          // Unpaid upcoming bookings: most guests chose to pay on arrival.
          status === 'pending' && rand() < 0.7 ? 'on_arrival' : 'pay_now',
          addonsTotal,
        );
        for (const e of extras) insertAddon.run(res.lastInsertRowid, e.addon.id, e.quantity, e.addon.price);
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
        cursor = addDays(checkOut, gapAfter(checkOut));
      }
    }

    // Reviews: most guests who checked out left stars and a short comment.
    const COMMENTS = {
      5: ['Very clean and the staff were so helpful. We will be back!', 'Perfect spot for our family, near the water and very relaxing.',
        'Booking online was easy and our kubo was ready when we arrived.', 'Sulit! The sunset view from our hut was amazing.',
        'Kids loved the beach. The grill set and videoke made the night.', 'Fast check-in, friendly front desk, clean comfort rooms.'],
      4: ['Good place, a bit crowded on the weekend but still fun.', 'Nice hut and fair price. Wish there were more parking slots.',
        'Clean and cool at night. The fan helped a lot.', 'Great for barkada trips. Will book the bigger hut next time.'],
      3: ['Okay for the price. The comfort room needed more cleaning.', 'Nice beach but it was very hot at noon. Bring a fan.'],
      2: ['Our hut was not ready at 2 PM, we waited almost an hour.'],
    };
    const RATINGS = [5, 5, 5, 5, 4, 4, 4, 3, 5, 2];
    const insertReview = db.prepare('INSERT INTO reviews (booking_id, guest_id, cottage_id, rating, comment, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    let reviewCount = 0;
    for (const b of db.prepare("SELECT id, guest_id, cottage_id, check_out FROM bookings WHERE status = 'checked_out'").all()) {
      if (rand() > 0.6) continue;
      const rating = pick(RATINGS);
      const comment = rand() < 0.85 ? pick(COMMENTS[rating] || COMMENTS[4]) : '';
      insertReview.run(b.id, b.guest_id, b.cottage_id, rating, comment, `${b.check_out} 16:${String(10 + Math.floor(rand() * 40))}:00`);
      reviewCount += 1;
    }

    // Reservation queue: most pay-on-arrival reservations were already approved by the
    // front desk; a few still wait. Two guests asked to cancel a paid booking.
    const ownerId = ids.owner[0];
    for (const b of db.prepare("SELECT id FROM bookings WHERE status = 'pending' AND check_in > ?").all(addDays(today, 3))) {
      if (rand() < 0.8) db.prepare("UPDATE bookings SET approved_at = datetime('now', '-1 day'), approved_by = ? WHERE id = ?").run(pick(ids.staff.slice(0, 8)) || ownerId, b.id);
    }
    const toCancel = db.prepare("SELECT id, check_in, amount_paid FROM bookings WHERE status = 'confirmed' AND check_in > ? ORDER BY check_in LIMIT 2").all(addDays(today, 4));
    const reasons = ['Our family trip was moved to next month.', 'Typhoon warning in our area, we cannot travel.'];
    toCancel.forEach((b, i) => {
      const days = Math.round((new Date(b.check_in) - new Date(today)) / 86400000);
      const percent = days >= 7 ? 100 : days >= 3 ? 50 : 0;
      db.prepare('INSERT INTO cancellation_requests (booking_id, reason, policy_percent, policy_refund) VALUES (?, ?, ?, ?)')
        .run(b.id, reasons[i], percent, Math.floor((b.amount_paid * percent) / 100));
    });

    // Activity feed: the last few days of bookings, payments and check-ins.
    const since = addDays(today, -4);
    const rows = db.prepare(`
      SELECT b.ref, b.check_in, b.payment_plan, b.created_at, b.checked_in_at, b.created_by,
             g.name AS guest_name, c.category, c.unit_no
      FROM bookings b JOIN users g ON g.id = b.guest_id JOIN cottages c ON c.id = b.cottage_id
      WHERE b.created_at >= ? OR b.checked_in_at >= ?`).all(since, since);
    const events = [];
    for (const r of rows) {
      const booking = {
        guestName: r.guest_name, cottageCategory: r.category, cottageUnitNo: r.unit_no, checkIn: r.check_in, paymentPlan: r.payment_plan,
      };
      if (r.created_at >= since) events.push({ type: 'booking.created', at: r.created_at, ref: r.ref, booking });
      if (r.checked_in_at && r.checked_in_at >= since && r.checked_in_at <= `${today} 23:59`) {
        events.push({ type: 'booking.check-in', at: r.checked_in_at, ref: r.ref, booking, actor: r.created_by });
      }
    }
    const pays = db.prepare(`
      SELECT p.amount, p.method, p.source, p.payer_account, p.paid_at, p.received_by, b.ref, g.name AS guest_name
      FROM payments p JOIN bookings b ON b.id = p.booking_id JOIN users g ON g.id = b.guest_id
      WHERE p.status = 'paid' AND p.paid_at >= ?`).all(since);
    const methodNames = { cash: 'Cash', gcash: 'GCash', maya: 'Maya', card: 'Card', bank: 'Bank transfer' };
    for (const p of pays) {
      events.push({
        type: p.source === 'online' ? 'payment.online' : 'payment.received',
        at: p.paid_at,
        ref: p.ref,
        booking: { guestName: p.guest_name },
        payment: { amount: p.amount, methodName: methodNames[p.method], payerAccount: p.payer_account },
        actor: p.received_by,
      });
    }
    events.sort((a, b) => a.at.localeCompare(b.at));
    const staffName = db.prepare('SELECT name, role FROM users WHERE id = ?');
    const insertActivity = db.prepare('INSERT INTO activity (type, message, booking_ref, actor_name, actor_role, amount, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const e of events.slice(-80)) {
      const actor = e.actor ? staffName.get(e.actor) : null;
      // created_at is stored in UTC like datetime('now'); sample times are Manila time (UTC+8).
      const utc = new Date(`${e.at.replace(' ', 'T')}+08:00`).toISOString().slice(0, 19).replace('T', ' ');
      const byStaff = actor && actor.role !== 'guest';
      insertActivity.run(e.type, describe(e), e.ref, byStaff ? `${actor.name} (${actor.role})` : null, byStaff ? actor.role : null, e.payment?.amount ?? null, utc);
    }

    return {
      owners: ids.owner.length,
      staff: ids.staff.length,
      guests: ids.guest.length,
      cottages: cottages.length,
      bookings: bookingCount,
      payments: paymentCount,
      reviews: reviewCount,
      activity: Math.min(events.length, 80),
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
