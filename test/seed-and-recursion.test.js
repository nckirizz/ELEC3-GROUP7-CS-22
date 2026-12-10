import { describe, test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, useDb, getDb } from '../src/db/index.js';
import { seed } from '../src/db/seed.js';
import { suggestNextAvailable, isAvailable } from '../src/services/bookingService.js';
import { todayInManila, addDays } from '../src/utils/dates.js';

describe('seed script (sample data)', () => {
  let summary;
  before(async () => {
    useDb(openDb(':memory:'));
    summary = await seed();
  });

  test('has at least 20 users for every role', () => {
    const rows = getDb().prepare('SELECT role, COUNT(*) AS n FROM users GROUP BY role').all();
    assert.equal(rows.length, 3);
    rows.forEach((r) => assert.ok(r.n >= 20, `${r.role} has ${r.n}`));
  });

  test('has at least 20 records in every main table', () => {
    assert.ok(summary.cottages >= 20);
    assert.ok(summary.bookings >= 20);
    assert.ok(summary.payments >= 20);
  });

  test('groups cottages into categories with numbered units', () => {
    const rows = getDb().prepare('SELECT category, COUNT(*) AS n, MIN(unit_no) AS first, MAX(unit_no) AS last FROM cottages GROUP BY category').all();
    assert.equal(rows.length, 7);
    const pamilya = rows.find((r) => r.category === 'Kubo Pamilya');
    assert.deepEqual([pamilya.n, pamilya.first, pamilya.last], [10, 1, 10]);
  });

  test('never creates double bookings', () => {
    const clashes = getDb().prepare(`
      SELECT COUNT(*) AS n FROM bookings a JOIN bookings b
        ON a.cottage_id = b.cottage_id AND a.id < b.id
       AND a.status != 'cancelled' AND b.status != 'cancelled'
       AND a.check_in < b.check_out AND b.check_in < a.check_out`).get().n;
    assert.equal(clashes, 0);
  });

  test('amount paid always matches the paid payment records', () => {
    const wrong = getDb().prepare(`
      SELECT COUNT(*) AS n FROM bookings b
      WHERE b.amount_paid != (SELECT COALESCE(SUM(amount), 0) FROM payments p WHERE p.booking_id = b.id AND p.status = 'paid')`).get().n;
    assert.equal(wrong, 0);
  });

  test('passwords are stored hashed', () => {
    const plain = getDb().prepare("SELECT COUNT(*) AS n FROM users WHERE password_hash NOT LIKE '$2%'").get().n;
    assert.equal(plain, 0);
  });
});

describe('suggestNextAvailable (recursion)', () => {
  let cottageId;
  const start = addDays(todayInManila(), 10);
  beforeEach(() => {
    const db = useDb(openDb(':memory:'));
    db.prepare("INSERT INTO users (name, email, password_hash, role) VALUES ('G', 'g@test.ph', 'x', 'guest')").run();
    cottageId = Number(db.prepare("INSERT INTO cottages (code, name, type, capacity, day_rate, overnight_rate) VALUES ('C1', 'Hut', 'cottage', 4, 500, 1000)").run().lastInsertRowid);
  });

  function book(checkIn, checkOut, status = 'confirmed') {
    getDb().prepare(`INSERT INTO bookings (ref, guest_id, cottage_id, check_in, check_out, stay_type, guests, total_amount, status)
      VALUES (?, 1, ?, ?, ?, 'overnight', 2, 1000, ?)`).run(`R-${checkIn}-${status}`, cottageId, checkIn, checkOut, status);
  }

  test('base case: a free cottage returns the same dates', () => {
    assert.deepEqual(suggestNextAvailable(cottageId, start, 2), { checkIn: start, checkOut: addDays(start, 2) });
  });

  test('skips forward past existing bookings', () => {
    book(start, addDays(start, 3));
    book(addDays(start, 4), addDays(start, 5));
    // 2 nights needed: day 3 is free but day 4 is not, so the answer is day 5
    assert.deepEqual(suggestNextAvailable(cottageId, start, 2), { checkIn: addDays(start, 5), checkOut: addDays(start, 7) });
  });

  test('cancelled bookings do not block', () => {
    book(start, addDays(start, 3), 'cancelled');
    assert.equal(isAvailable(cottageId, start, addDays(start, 1)), true);
  });

  test('base case: gives up (null) after 30 days', () => {
    book(start, addDays(start, 40));
    assert.equal(suggestNextAvailable(cottageId, start, 1), null);
  });
});
