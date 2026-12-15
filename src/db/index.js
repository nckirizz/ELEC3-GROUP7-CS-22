// SQLite connection and schema, using Node.js's built-in node:sqlite module
// (no extra package and no C++ compiler needed on Windows). Queries run
// synchronously, which keeps the code simple. Every query uses ? placeholders so user input
// is never pasted into SQL text (prevents SQL injection).

import path from 'node:path';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { splitName } from '../utils/names.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  first_name    TEXT NOT NULL DEFAULT '',
  last_name     TEXT NOT NULL DEFAULT '',
  email         TEXT NOT NULL UNIQUE,
  phone         TEXT,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('owner', 'staff', 'guest')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS cottages (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  code           TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  category       TEXT NOT NULL DEFAULT '',  -- e.g. 'Kubo Pamilya' (10 units share it)
  unit_no        INTEGER NOT NULL DEFAULT 1, -- No. 1, No. 2 ... inside the category
  type           TEXT NOT NULL CHECK (type IN ('cottage', 'room', 'pavilion')),
  capacity       INTEGER NOT NULL CHECK (capacity > 0),
  day_rate       INTEGER NOT NULL CHECK (day_rate >= 0),
  overnight_rate INTEGER NOT NULL CHECK (overnight_rate >= 0),
  description    TEXT,
  is_active      INTEGER NOT NULL DEFAULT 1,
  -- Which stays this unit takes: nipa huts 'day' (day tour), rooms 'overnight'.
  stay_options   TEXT NOT NULL DEFAULT 'both' CHECK (stay_options IN ('day', 'overnight', 'both')),
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bookings (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  ref            TEXT NOT NULL UNIQUE,
  guest_id       INTEGER NOT NULL REFERENCES users(id),
  cottage_id     INTEGER NOT NULL REFERENCES cottages(id),
  check_in       TEXT NOT NULL,
  check_out      TEXT NOT NULL,
  stay_type      TEXT NOT NULL CHECK (stay_type IN ('day', 'overnight')),
  guests         INTEGER NOT NULL CHECK (guests > 0),
  total_amount   INTEGER NOT NULL,
  addons_total   INTEGER NOT NULL DEFAULT 0,
  approved_at    TEXT,
  approved_by    INTEGER REFERENCES users(id),
  refunded_amount INTEGER NOT NULL DEFAULT 0,
  amount_paid    INTEGER NOT NULL DEFAULT 0,
  status         TEXT NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending', 'confirmed', 'checked_in', 'checked_out', 'cancelled')),
  payment_plan   TEXT NOT NULL DEFAULT 'pay_now'
                 CHECK (payment_plan IN ('pay_now', 'on_arrival')), -- pay 30% online now, or pay at the front desk on arrival
  notes          TEXT,
  created_by     INTEGER REFERENCES users(id),
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  checked_in_at  TEXT,
  checked_out_at TEXT,
  CHECK (check_out > check_in)
);
CREATE INDEX IF NOT EXISTS idx_bookings_cottage_dates ON bookings (cottage_id, check_in, check_out);

-- Extras a guest can add to a booking (grill set, karaoke, life vests...).
CREATE TABLE IF NOT EXISTS addons (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon        TEXT NOT NULL DEFAULT '',
  price       INTEGER NOT NULL CHECK (price > 0),
  max_qty     INTEGER NOT NULL DEFAULT 1 CHECK (max_qty BETWEEN 1 AND 20),
  is_active   INTEGER NOT NULL DEFAULT 1
);

-- Which extras each booking has. The price is copied so later price changes
-- do not change old bookings.
CREATE TABLE IF NOT EXISTS booking_addons (
  booking_id  INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  addon_id    INTEGER NOT NULL REFERENCES addons(id),
  quantity    INTEGER NOT NULL CHECK (quantity > 0),
  unit_price  INTEGER NOT NULL,
  PRIMARY KEY (booking_id, addon_id)
);

-- One review per finished (checked-out) booking.
CREATE TABLE IF NOT EXISTS reviews (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id  INTEGER NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
  guest_id    INTEGER NOT NULL REFERENCES users(id),
  cottage_id  INTEGER NOT NULL REFERENCES cottages(id),
  rating      INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment     TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reviews_cottage ON reviews (cottage_id);

-- What happened and when, for the owner's activity feed.
CREATE TABLE IF NOT EXISTS activity (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  type        TEXT NOT NULL,
  message     TEXT NOT NULL,
  booking_ref TEXT,
  actor_name  TEXT,
  actor_role  TEXT,
  amount      INTEGER,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_activity_created ON activity (created_at);

-- A screenshot of a GCash/Maya/bank transfer sent by the guest. The front
-- desk checks it and, if it is fine, turns it into a real payment.
CREATE TABLE IF NOT EXISTS payment_proofs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id  INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  amount      INTEGER NOT NULL CHECK (amount > 0),
  method      TEXT NOT NULL CHECK (method IN ('gcash', 'maya', 'bank')),
  reference   TEXT NOT NULL,
  image       BLOB NOT NULL,
  mime        TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  note        TEXT,
  payment_id  INTEGER REFERENCES payments(id),
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_proofs_status ON payment_proofs (status);

-- A guest asks to cancel a booking that has payments; the front desk decides
-- the refund (the resort policy suggests an amount).
CREATE TABLE IF NOT EXISTS cancellation_requests (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id       INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  reason           TEXT NOT NULL DEFAULT '',
  status           TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'declined')),
  policy_percent   INTEGER NOT NULL,
  policy_refund    INTEGER NOT NULL,
  refund_amount    INTEGER,
  refund_method    TEXT,
  refund_reference TEXT,
  note             TEXT,
  processed_by     INTEGER REFERENCES users(id),
  processed_at     TEXT,
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Owner-editable pricing: weekend and holiday surcharges, entrance fee per guest.
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Seasons with their own surcharge, e.g. summer peak (month-day ranges).
CREATE TABLE IF NOT EXISTS seasons (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  name      TEXT NOT NULL,
  start_md  TEXT NOT NULL,
  end_md    TEXT NOT NULL,
  percent   INTEGER NOT NULL CHECK (percent BETWEEN 0 AND 200)
);

-- One row per email that is signing up and waiting for its one-time code (OTP).
-- Only a hash of the code is kept. The row is deleted once the account is made.
CREATE TABLE IF NOT EXISTS signup_codes (
  email         TEXT PRIMARY KEY,
  first_name    TEXT NOT NULL,
  last_name     TEXT NOT NULL,
  phone         TEXT,
  password_hash TEXT NOT NULL,
  code_hash     TEXT NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  expires_at    INTEGER NOT NULL,
  sent_at       INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id          INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  amount              INTEGER NOT NULL CHECK (amount > 0),
  method              TEXT NOT NULL CHECK (method IN ('cash', 'gcash', 'maya', 'card', 'bank', 'xendit')),
  source              TEXT NOT NULL DEFAULT 'desk' CHECK (source IN ('desk', 'online')),
  kind                TEXT NOT NULL CHECK (kind IN ('down_payment', 'balance')),
  status              TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('pending', 'paid', 'failed', 'expired')),
  reference           TEXT,
  provider_invoice_id TEXT,
  checkout_url        TEXT,
  received_by         INTEGER REFERENCES users(id),
  payer_account       TEXT,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at             TEXT
);
`;

/**
 * Wraps fn so it runs inside BEGIN ... COMMIT. If fn throws, everything it
 * changed is rolled back (ROLLBACK), so a booking is never half-saved.
 * Usage: const save = db.transaction(() => { ...queries... }); save();
 */
function runInTransaction(conn, fn) {
  return (...args) => {
    conn.exec('BEGIN IMMEDIATE');
    try {
      const result = fn(...args);
      conn.exec('COMMIT');
      return result;
    } catch (err) {
      conn.exec('ROLLBACK');
      throw err;
    }
  };
}

/** Older database files were made before some features existed: bring them up to date. */
function addMissingColumns(conn) {
  const columnsOf = (table) => conn.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  const cottageColumns = columnsOf('cottages');
  if (!cottageColumns.includes('category')) conn.exec("ALTER TABLE cottages ADD COLUMN category TEXT NOT NULL DEFAULT ''");
  if (!cottageColumns.includes('unit_no')) conn.exec('ALTER TABLE cottages ADD COLUMN unit_no INTEGER NOT NULL DEFAULT 1');
  // Users got separate first and last names. Old rows are split from the full name.
  if (!columnsOf('users').includes('first_name')) {
    conn.exec("ALTER TABLE users ADD COLUMN first_name TEXT NOT NULL DEFAULT ''");
    conn.exec("ALTER TABLE users ADD COLUMN last_name TEXT NOT NULL DEFAULT ''");
    const update = conn.prepare('UPDATE users SET first_name = ?, last_name = ? WHERE id = ?');
    for (const u of conn.prepare('SELECT id, name FROM users').all()) {
      const { firstName, lastName } = splitName(u.name);
      update.run(firstName, lastName, u.id);
    }
  }
  if (!columnsOf('bookings').includes('payment_plan')) {
    conn.exec("ALTER TABLE bookings ADD COLUMN payment_plan TEXT NOT NULL DEFAULT 'pay_now'");
  }
  // The payments table got new methods (Maya, card) in its CHECK rule. SQLite cannot
  // change a CHECK rule in place, so an old table is copied into a new one.
  const paymentsSql = conn.prepare("SELECT sql FROM sqlite_master WHERE name = 'payments'").get()?.sql || '';
  if (!paymentsSql.includes("'maya'")) {
    const oldColumns = 'id, booking_id, amount, method, kind, status, reference, provider_invoice_id, checkout_url, received_by, created_at, paid_at';
    runInTransaction(conn, () => {
      conn.exec('ALTER TABLE payments RENAME TO payments_old');
      conn.exec(SCHEMA); // creates the new payments table
      conn.exec(`INSERT INTO payments (${oldColumns}, source)
                 SELECT ${oldColumns}, CASE WHEN method = 'xendit' THEN 'online' ELSE 'desk' END FROM payments_old`);
      conn.exec('DROP TABLE payments_old');
    })();
  }

  if (!columnsOf('bookings').includes('approved_at')) {
    conn.exec('ALTER TABLE bookings ADD COLUMN approved_at TEXT');
    conn.exec('ALTER TABLE bookings ADD COLUMN approved_by INTEGER REFERENCES users(id)');
    conn.exec('ALTER TABLE bookings ADD COLUMN refunded_amount INTEGER NOT NULL DEFAULT 0');
  }
  if (!columnsOf('activity').includes('actor_role')) conn.exec('ALTER TABLE activity ADD COLUMN actor_role TEXT');
  // Nipa huts became day-tour only and rooms overnight only (the owner can change it per unit).
  if (!columnsOf('cottages').includes('stay_options')) {
    conn.exec("ALTER TABLE cottages ADD COLUMN stay_options TEXT NOT NULL DEFAULT 'both'");
    conn.exec("UPDATE cottages SET stay_options = CASE type WHEN 'room' THEN 'overnight' ELSE 'day' END");
  }
  if (!columnsOf('payments').includes('payer_account')) conn.exec('ALTER TABLE payments ADD COLUMN payer_account TEXT');
  if (!columnsOf('bookings').includes('addons_total')) conn.exec('ALTER TABLE bookings ADD COLUMN addons_total INTEGER NOT NULL DEFAULT 0');

  // The list of extras is part of the system, so it is filled in even on an old database.
  if (conn.prepare('SELECT COUNT(*) AS n FROM addons').get().n === 0) {
    const insert = conn.prepare('INSERT INTO addons (code, name, description, icon, price, max_qty) VALUES (?, ?, ?, ?, ?, ?)');
    for (const a of DEFAULT_ADDONS) insert.run(a.code, a.name, a.description, a.icon, a.price, a.maxQty);
  }
}

const DEFAULT_ADDONS = [
  { code: 'GRILL', name: 'Grill set with charcoal', description: 'Grill, tongs and a sack of charcoal', icon: '🔥', price: 150, maxQty: 3 },
  { code: 'VIDEOKE', name: 'Videoke machine', description: 'For the whole stay, with 2 microphones', icon: '🎤', price: 500, maxQty: 1 },
  { code: 'FAN', name: 'Electric fan', description: 'Stand fan for nipa huts', icon: '🌀', price: 100, maxQty: 4 },
  { code: 'MATTRESS', name: 'Extra mattress', description: 'Foam mattress with pillow and blanket', icon: '🛏️', price: 200, maxQty: 6 },
  { code: 'VEST', name: 'Life vest', description: 'Per vest, for swimming', icon: '🦺', price: 50, maxQty: 20 },
  { code: 'ICE', name: 'Ice bucket', description: 'Cooler with tube ice, refilled once', icon: '🧊', price: 80, maxQty: 4 },
  { code: 'BANANA', name: 'Banana boat ride', description: 'Per person, about 15 minutes', icon: '🍌', price: 250, maxQty: 20 },
];

let db = null;

function openDb(file = process.env.DB_PATH || path.join(__dirname, '..', '..', 'data', 'kubostay.db')) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const conn = new DatabaseSync(file);
  if (file !== ':memory:') conn.exec('PRAGMA journal_mode = WAL');
  conn.exec('PRAGMA foreign_keys = ON');
  conn.transaction = (fn) => runInTransaction(conn, fn);
  conn.exec(SCHEMA);
  addMissingColumns(conn);
  return conn;
}

function getDb() {
  if (!db) db = openDb();
  return db;
}

/** Used by tests to start from a fresh in-memory database. */
function useDb(conn) {
  db = conn;
  return db;
}

export { getDb, openDb, useDb };
