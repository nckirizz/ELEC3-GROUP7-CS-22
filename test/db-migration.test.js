// An old database file (made before Maya/card payments, payment plans and
// cottage categories) must upgrade itself without losing data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../src/db/index.js';

test('an old database gets the new columns and payment methods, keeping its rows', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kubostay-old-'));
  const file = path.join(dir, 'old.db');
  const old = new DatabaseSync(file);
  old.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, phone TEXT,
      password_hash TEXT NOT NULL, role TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE cottages (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, type TEXT NOT NULL,
      capacity INTEGER NOT NULL, day_rate INTEGER NOT NULL, overnight_rate INTEGER NOT NULL, description TEXT,
      is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE bookings (id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT NOT NULL UNIQUE, guest_id INTEGER NOT NULL, cottage_id INTEGER NOT NULL,
      check_in TEXT NOT NULL, check_out TEXT NOT NULL, stay_type TEXT NOT NULL, guests INTEGER NOT NULL, total_amount INTEGER NOT NULL,
      amount_paid INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending', notes TEXT, created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')), checked_in_at TEXT, checked_out_at TEXT);
    CREATE TABLE payments (id INTEGER PRIMARY KEY AUTOINCREMENT, booking_id INTEGER NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0),
      method TEXT NOT NULL CHECK (method IN ('cash', 'gcash', 'bank', 'xendit')), kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'paid',
      reference TEXT, provider_invoice_id TEXT, checkout_url TEXT, received_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')), paid_at TEXT);
    INSERT INTO users (name, email, password_hash, role) VALUES ('Old Guest', 'old@test.ph', 'x', 'guest');
    INSERT INTO cottages (code, name, type, capacity, day_rate, overnight_rate) VALUES ('NIPA-01', 'Nipa Hut Bangus', 'cottage', 8, 800, 1800);
    INSERT INTO bookings (ref, guest_id, cottage_id, check_in, check_out, stay_type, guests, total_amount) VALUES ('KS-OLD', 1, 1, '2026-12-01', '2026-12-02', 'overnight', 2, 1800);
    INSERT INTO payments (booking_id, amount, method, kind, reference) VALUES (1, 540, 'cash', 'down_payment', 'OR-000001');
    INSERT INTO payments (booking_id, amount, method, kind, status) VALUES (1, 100, 'xendit', 'balance', 'pending');
  `);
  old.close();

  const db = openDb(file);
  const payments = db.prepare('SELECT method, source, reference FROM payments ORDER BY id').all();
  assert.deepEqual(payments.map((p) => [p.method, p.source]), [['cash', 'desk'], ['xendit', 'online']]);
  assert.equal(payments[0].reference, 'OR-000001');
  db.prepare("INSERT INTO payments (booking_id, amount, method, kind) VALUES (1, 100, 'maya', 'balance')").run();
  assert.equal(db.prepare("SELECT payment_plan FROM bookings WHERE ref = 'KS-OLD'").get().payment_plan, 'pay_now');
  assert.equal(db.prepare("SELECT unit_no FROM cottages WHERE code = 'NIPA-01'").get().unit_no, 1);
  // Old users get first and last names split from the full name.
  assert.deepEqual({ ...db.prepare("SELECT first_name, last_name FROM users WHERE email = 'old@test.ph'").get() }, { first_name: 'Old', last_name: 'Guest' });
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
