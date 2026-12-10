// Shared test setup (not a test file itself): a fresh in-memory database,
// a few known users and cottages, the app started on a random free port,
// and a tiny fetch client that remembers the login cookie.
import bcrypt from 'bcryptjs';
import { mock } from 'node:test';
import { openDb, useDb } from '../src/db/index.js';
import { createApp } from '../src/app.js';
import { holidayService } from '../src/services/holidays.js';
import { todayInManila, addDays } from '../src/utils/dates.js';

process.env.NODE_ENV = 'test';
process.env.LOG_DIR = process.env.LOG_DIR || (await import('node:os')).tmpdir();

export const PASSWORD = 'Test1234';

export async function setupDb() {
  const db = useDb(openDb(':memory:'));
  const hash = await bcrypt.hash(PASSWORD, 4); // low cost: tests only
  const addUser = db.prepare('INSERT INTO users (name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, ?)');
  const ids = {
    owner: Number(addUser.run('Olivia Owner', 'owner@test.ph', '09170000001', hash, 'owner').lastInsertRowid),
    staff: Number(addUser.run('Sam Staff', 'staff@test.ph', '09170000002', hash, 'staff').lastInsertRowid),
    guest: Number(addUser.run('Gina Guest', 'guest@test.ph', '09170000003', hash, 'guest').lastInsertRowid),
    guest2: Number(addUser.run('Greg Guest', 'guest2@test.ph', null, hash, 'guest').lastInsertRowid),
  };
  const addCottage = db.prepare('INSERT INTO cottages (code, name, type, capacity, day_rate, overnight_rate) VALUES (?, ?, ?, ?, ?, ?)');
  const cottages = {
    hut: Number(addCottage.run('NIPA-01', 'Nipa Hut Bangus', 'cottage', 8, 800, 1800).lastInsertRowid),
    room: Number(addCottage.run('ROOM-01', 'Aircon Room Agoho', 'room', 2, 1200, 2500).lastInsertRowid),
  };
  return { db, ids, cottages };
}

/** No holidays unless a test says otherwise; never calls the real API. */
export function mockNoHolidays() {
  return mock.method(holidayService, 'getHolidaySet', async () => new Set());
}

/** Starts the Express app on port 0 (the OS picks a free port). */
export function startServer(app = createApp()) {
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}`, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

/** fetch wrapper: sends JSON, keeps cookies, returns { status, headers, body, text }. */
export function client(baseUrl) {
  let cookie = '';
  async function call(method, path, body) {
    const res = await fetch(baseUrl + path, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, headers: res.headers, body: json, text };
  }
  return {
    get: (p) => call('GET', p),
    post: (p, b = {}) => call('POST', p, b),
    put: (p, b = {}) => call('PUT', p, b),
    delete: (p) => call('DELETE', p),
    raw: call,
    get cookie() { return cookie; },
  };
}

export async function loginAs(baseUrl, role) {
  const c = client(baseUrl);
  const email = role === 'guest2' ? 'guest2@test.ph' : `${role}@test.ph`;
  const res = await c.post('/api/auth/login', { email, password: PASSWORD });
  if (res.status !== 200) throw new Error(`login failed for ${role}: ${res.status}`);
  return c;
}

/** A Monday-to-Wednesday stay at least two weeks ahead, so no weekend surcharge applies. */
export function weekdayStay(weeksAhead = 2) {
  let d = addDays(todayInManila(), weeksAhead * 7);
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 1) d = addDays(d, 1);
  return { checkIn: d, checkOut: addDays(d, 2) };
}
