// REST API tests: the app runs on a test port and we call it with fetch.
// Checks status codes, JSON bodies, validation (400), not found (404),
// roles, double booking (409), payments, check-in and check-out.
import {
  describe, test, before, after, beforeEach, afterEach, mock,
} from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import {
  setupDb, mockNoHolidays, loginAs, weekdayStay, startServer, client,
} from './helpers.js';
import { todayInManila, addDays } from '../src/utils/dates.js';
import { weatherService } from '../src/services/weather.js';
import { xenditService } from '../src/services/xendit.js';
import { getDb } from '../src/db/index.js';
import { ExternalServiceError } from '../src/utils/errors.js';

let srv;
let base;
let ids;
let cottages;

before(async () => {
  srv = await startServer();
  base = srv.baseUrl;
});
after(() => srv.close());
beforeEach(async () => {
  ({ ids, cottages } = await setupDb());
  mockNoHolidays();
});
afterEach(() => mock.restoreAll());

function guestBooks(c, overrides = {}) {
  return c.post('/api/bookings', { cottageId: cottages.hut, stayType: 'overnight', guests: 4, ...weekdayStay(), ...overrides });
}

describe('basics', () => {
  test('GET /api/health', async () => {
    const res = await client(base).get('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
  });

  test('unknown API path gives a JSON 404', async () => {
    const res = await client(base).get('/api/nope');
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'API endpoint not found' });
  });

  test('broken JSON gives a 400 in the same error format', async () => {
    const res = await client(base).raw('POST', '/api/auth/login', '{"email":');
    assert.equal(res.status, 400);
    assert.match(res.body.error, /not valid JSON/);
  });
});

describe('auth', () => {
  /** Sign-up is two steps: the form (202 + code), then the code (201 + account). */
  async function signUp(c, body) {
    const step1 = await c.post('/api/auth/register', body);
    assert.equal(step1.status, 202);
    return c.post('/api/auth/register/verify', { email: body.email, code: step1.body.demoCode });
  }

  test('sign-up: the code creates the guest, hashes the password and sets an httpOnly cookie', async () => {
    const c = client(base);
    const step1 = await c.post('/api/auth/register', { firstName: 'Ana Marie', lastName: 'Dela Cruz', email: 'NEW@Test.ph', password: 'Beach2026' });
    assert.equal(step1.status, 202);
    assert.equal(step1.body.delivery, 'demo'); // no email service in tests
    assert.match(step1.body.demoCode, /^\d{6}$/);
    assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM users WHERE email = ?').get('new@test.ph').n, 0, 'no account before the code');
    const pending = getDb().prepare('SELECT code_hash FROM signup_codes WHERE email = ?').get('new@test.ph');
    assert.notEqual(pending.code_hash, step1.body.demoCode, 'only a hash of the code is stored');

    const res = await c.post('/api/auth/register/verify', { email: 'new@test.ph', code: step1.body.demoCode });
    assert.equal(res.status, 201);
    assert.equal(res.body.user.email, 'new@test.ph');
    assert.equal(res.body.user.role, 'guest');
    assert.equal(res.body.user.firstName, 'Ana Marie');
    assert.equal(res.body.user.lastName, 'Dela Cruz');
    assert.equal(res.body.user.name, 'Ana Marie Dela Cruz');
    assert.match(res.headers.get('set-cookie'), /kubostay_token=.*HttpOnly/);
    const row = getDb().prepare('SELECT password_hash FROM users WHERE email = ?').get('new@test.ph');
    assert.match(row.password_hash, /^\$2[aby]\$/);
    assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM signup_codes').get().n, 0, 'code is removed after use');
  });

  test('sign-up validates names, email and password (400)', async () => {
    const c = client(base);
    const noLast = await c.post('/api/auth/register', { firstName: 'Ana', lastName: '', email: 'x@test.ph', password: 'Beach2026' });
    assert.equal(noLast.status, 400);
    assert.equal(noLast.body.details.field, 'lastName');
    const digits = await c.post('/api/auth/register', { firstName: 'Ana1', lastName: 'Cruz', email: 'x@test.ph', password: 'Beach2026' });
    assert.equal(digits.body.details.field, 'firstName');
    const bad = await c.post('/api/auth/register', { firstName: 'X', lastName: 'Y', email: 'not-an-email', password: 'Beach2026' });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.details.field, 'email');
    const weak = await c.post('/api/auth/register', { firstName: 'X', lastName: 'Y', email: 'x@test.ph', password: 'short' });
    assert.equal(weak.status, 400);
    assert.match(weak.body.error, /at least 8/);
  });

  test('duplicate email is a 409 before any code is sent', async () => {
    const res = await client(base).post('/api/auth/register', { firstName: 'Copy', lastName: 'Cat', email: 'guest@test.ph', password: 'Beach2026' });
    assert.equal(res.status, 409);
    assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM signup_codes').get().n, 0);
  });

  test('wrong code: tries left, then 429 after 5 wrong codes', async () => {
    const c = client(base);
    const step1 = await c.post('/api/auth/register', { firstName: 'Try', lastName: 'Hard', email: 'try@test.ph', password: 'Beach2026' });
    const wrong = step1.body.demoCode === '000000' ? '111111' : '000000';
    const first = await c.post('/api/auth/register/verify', { email: 'try@test.ph', code: wrong });
    assert.equal(first.status, 400);
    assert.equal(first.body.details.triesLeft, 4);
    for (let i = 0; i < 3; i += 1) await c.post('/api/auth/register/verify', { email: 'try@test.ph', code: wrong });
    const last = await c.post('/api/auth/register/verify', { email: 'try@test.ph', code: wrong });
    assert.equal(last.status, 429);
    // The pending sign-up is gone, so even the right code no longer works.
    const late = await c.post('/api/auth/register/verify', { email: 'try@test.ph', code: step1.body.demoCode });
    assert.equal(late.status, 400);
  });

  test('expired code is refused (boundary: 10 minutes)', async () => {
    const c = client(base);
    const step1 = await c.post('/api/auth/register', { firstName: 'Late', lastName: 'Guest', email: 'late@test.ph', password: 'Beach2026' });
    getDb().prepare('UPDATE signup_codes SET expires_at = ? WHERE email = ?').run(Date.now() - 1, 'late@test.ph');
    const res = await c.post('/api/auth/register/verify', { email: 'late@test.ph', code: step1.body.demoCode });
    assert.equal(res.status, 400);
    assert.equal(res.body.details.expired, true);
  });

  test('resend waits 30 seconds, then gives a new code and the old one stops working', async () => {
    const c = client(base);
    const step1 = await c.post('/api/auth/register', { firstName: 'Re', lastName: 'Send', email: 'resend@test.ph', password: 'Beach2026' });
    const tooSoon = await c.post('/api/auth/register/resend', { email: 'resend@test.ph' });
    assert.equal(tooSoon.status, 429);
    getDb().prepare('UPDATE signup_codes SET sent_at = ? WHERE email = ?').run(Date.now() - 31000, 'resend@test.ph');
    const again = await c.post('/api/auth/register/resend', { email: 'resend@test.ph' });
    assert.equal(again.status, 200);
    if (again.body.demoCode !== step1.body.demoCode) {
      const old = await c.post('/api/auth/register/verify', { email: 'resend@test.ph', code: step1.body.demoCode });
      assert.equal(old.status, 400);
    }
    const ok = await c.post('/api/auth/register/verify', { email: 'resend@test.ph', code: again.body.demoCode });
    assert.equal(ok.status, 201);
  });

  test('with Brevo set up, the code is emailed and NOT shown in the response (mock.method)', async () => {
    const { mailService } = await import('../src/services/mailer.js');
    const sent = [];
    mock.method(mailService, 'mode', () => 'email');
    mock.method(mailService, 'send', async (msg) => { sent.push(msg); return { sent: true }; });
    const res = await client(base).post('/api/auth/register', { firstName: 'Mail', lastName: 'Me', email: 'mail@test.ph', password: 'Beach2026' });
    assert.equal(res.status, 202);
    assert.equal(res.body.delivery, 'email');
    assert.equal(res.body.demoCode, undefined);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'mail@test.ph');
    assert.match(sent[0].text, /\b\d{6}\b/);
  });

  test('email service down gives a 503 and no code is left waiting', async () => {
    const { mailService } = await import('../src/services/mailer.js');
    mock.method(mailService, 'mode', () => 'email');
    mock.method(mailService, 'send', async () => { throw new ExternalServiceError('Email'); });
    const res = await client(base).post('/api/auth/register', { firstName: 'No', lastName: 'Mail', email: 'nomail@test.ph', password: 'Beach2026' });
    assert.equal(res.status, 503);
    assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM signup_codes WHERE email = ?').get('nomail@test.ph').n, 0);
  });

  test('wrong password is a 401 with a generic message', async () => {
    const res = await client(base).post('/api/auth/login', { email: 'guest@test.ph', password: 'Wrong1234' });
    assert.equal(res.status, 401);
    assert.equal(res.body.error, 'Email or password is incorrect');
  });

  test('new user can log in right after registering (panel live test)', async () => {
    await signUp(client(base), { firstName: 'Panel', lastName: 'Tester', email: 'panel@test.ph', password: 'Panel2026' });
    const res = await client(base).post('/api/auth/login', { email: 'panel@test.ph', password: 'Panel2026' });
    assert.equal(res.status, 200);
  });

  test('/api/auth/me shows null when logged out and the user when logged in', async () => {
    assert.equal((await client(base).get('/api/auth/me')).body.user, null);
    const staff = await loginAs(base, 'staff');
    assert.equal((await staff.get('/api/auth/me')).body.user.role, 'staff');
  });
});

describe('cottages', () => {
  test('anyone can list cottages', async () => {
    const res = await client(base).get('/api/cottages');
    assert.equal(res.status, 200);
    assert.equal(res.body.cottages.length, 2);
  });

  test('guests cannot add cottages (403), owners can (201)', async () => {
    const body = { code: 'nipa-02', name: 'Nipa Hut Tilapia', type: 'cottage', capacity: 8, dayRate: 800, overnightRate: 1800 };
    const guest = await loginAs(base, 'guest');
    assert.equal((await guest.post('/api/cottages', body)).status, 403);
    const owner = await loginAs(base, 'owner');
    const res = await owner.post('/api/cottages', body);
    assert.equal(res.status, 201);
    assert.equal(res.body.cottage.code, 'NIPA-02');
  });

  test('cottage validation: negative rate (400) and duplicate code (409)', async () => {
    const owner = await loginAs(base, 'owner');
    const neg = await owner.post('/api/cottages', { code: 'X1', name: 'Test', type: 'cottage', capacity: 2, dayRate: -5, overnightRate: 100 });
    assert.equal(neg.status, 400);
    const dup = await owner.post('/api/cottages', { code: 'NIPA-01', name: 'Copy', type: 'cottage', capacity: 2, dayRate: 5, overnightRate: 100 });
    assert.equal(dup.status, 409);
  });

  test('owner edits a cottage; a cottage with bookings cannot be deleted', async () => {
    const owner = await loginAs(base, 'owner');
    const put = await owner.put(`/api/cottages/${cottages.room}`, { dayRate: 1300 });
    assert.equal(put.status, 200);
    assert.equal(put.body.cottage.dayRate, 1300);
    await guestBooks(await loginAs(base, 'guest'));
    assert.equal((await owner.delete(`/api/cottages/${cottages.hut}`)).status, 409);
    assert.equal((await owner.delete(`/api/cottages/${cottages.room}`)).status, 204);
  });

  test('a cottage can belong to a category with a unit number', async () => {
    const owner = await loginAs(base, 'owner');
    const res = await owner.post('/api/cottages', {
      code: 'KPM-11', name: 'Kubo Pamilya No. 11', category: 'Kubo Pamilya', unitNo: 11, type: 'cottage', capacity: 8, dayRate: 800, overnightRate: 1800,
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.cottage.category, 'Kubo Pamilya');
    assert.equal(res.body.cottage.unitNo, 11);
  });

  test('a cottage without a category uses its own name as the category', async () => {
    const res = await client(base).get(`/api/cottages/${cottages.hut}`);
    assert.equal(res.body.cottage.category, 'Nipa Hut Bangus');
    assert.equal(res.body.cottage.unitNo, 1);
  });

  test('missing cottage is a 404, bad id is a 400', async () => {
    assert.equal((await client(base).get('/api/cottages/999')).status, 404);
    assert.equal((await client(base).get('/api/cottages/abc')).status, 400);
  });
});

describe('availability and bookings', () => {
  test('availability lists every cottage with a quote', async () => {
    const q = new URLSearchParams({ stayType: 'overnight', guests: 2, ...weekdayStay() });
    const res = await client(base).get(`/api/availability?${q}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.cottages.length, 2);
    assert.equal(typeof res.body.cottages[0].quote.total, 'number');
  });

  test('availability tells which numbered unit is booked', async () => {
    const owner = await loginAs(base, 'owner');
    const base8 = { category: 'Kubo Pamilya', type: 'cottage', capacity: 8, dayRate: 800, overnightRate: 1800, stayOptions: 'both' };
    const no1 = (await owner.post('/api/cottages', { ...base8, code: 'KPM-01', name: 'Kubo Pamilya No. 1', unitNo: 1 })).body.cottage;
    await owner.post('/api/cottages', { ...base8, code: 'KPM-02', name: 'Kubo Pamilya No. 2', unitNo: 2 });
    const stay = weekdayStay();
    await guestBooks(await loginAs(base, 'guest'), { cottageId: no1.id, ...stay });
    const q = new URLSearchParams({ stayType: 'overnight', guests: 4, ...stay });
    const units = (await client(base).get(`/api/availability?${q}`)).body.cottages.filter((c) => c.category === 'Kubo Pamilya');
    assert.deepEqual(units.map((u) => [u.unitNo, u.available]), [[1, false], [2, true]]);
  });

  test('a group too big for the room is marked not available', async () => {
    const q = new URLSearchParams({ stayType: 'overnight', guests: 5, ...weekdayStay() });
    const res = await client(base).get(`/api/availability?${q}`);
    const room = res.body.cottages.find((c) => c.code === 'ROOM-01');
    assert.equal(room.available, false);
    assert.match(room.reason, /Fits up to 2/);
  });

  test('logged-out visitors cannot book (401)', async () => {
    assert.equal((await guestBooks(client(base))).status, 401);
  });

  test('guest books: 201, pending, price computed by the server', async () => {
    const res = await guestBooks(await loginAs(base, 'guest'), { totalAmount: 1 });
    assert.equal(res.status, 201);
    assert.equal(res.body.booking.status, 'pending');
    assert.equal(res.body.booking.totalAmount, 3600); // the 1 sent by the browser is ignored
    assert.equal(res.body.booking.downPaymentRequired, 1080);
    assert.equal(res.body.booking.guestId, ids.guest);
  });

  test('double booking is blocked with a 409 and the next free dates', async () => {
    const first = await guestBooks(await loginAs(base, 'guest'));
    const { checkIn, checkOut } = first.body.booking;
    const second = await guestBooks(await loginAs(base, 'guest2'), { checkIn: addDays(checkIn, 1), checkOut: addDays(checkIn, 2) });
    assert.equal(second.status, 409);
    assert.match(second.body.error, /already booked/);
    assert.equal(second.body.details.suggestion.checkIn, checkOut);
  });

  test('back-to-back stays are fine (check-out day = next check-in)', async () => {
    const guest = await loginAs(base, 'guest');
    const first = await guestBooks(guest);
    const next = await guestBooks(guest, { checkIn: first.body.booking.checkOut, checkOut: addDays(first.body.booking.checkOut, 1) });
    assert.equal(next.status, 201);
  });

  test('a cancelled booking frees the cottage again', async () => {
    const guest = await loginAs(base, 'guest');
    const first = await guestBooks(guest);
    assert.equal((await guest.post(`/api/bookings/${first.body.booking.id}/cancel`)).body.booking.status, 'cancelled');
    assert.equal((await guestBooks(await loginAs(base, 'guest2'))).status, 201);
  });

  test('validation: past date, too many guests, impossible date (400)', async () => {
    const guest = await loginAs(base, 'guest');
    const past = await guestBooks(guest, { checkIn: addDays(todayInManila(), -1), checkOut: todayInManila() });
    assert.equal(past.status, 400);
    assert.match(past.body.error, /past/);
    const crowd = await guestBooks(guest, { guests: 9 });
    assert.equal(crowd.status, 400);
    assert.equal(crowd.body.details.field, 'guests');
    assert.equal((await guestBooks(guest, { checkIn: '2027-02-30' })).status, 400);
  });

  test('guests see only their own bookings; other guests get 403', async () => {
    const guest = await loginAs(base, 'guest');
    const { body } = await guestBooks(guest);
    const other = await loginAs(base, 'guest2');
    assert.equal((await other.get(`/api/bookings/${body.booking.id}`)).status, 403);
    assert.equal((await other.get('/api/bookings')).body.total, 0);
    assert.equal((await guest.get('/api/bookings')).body.total, 1);
  });

  test('missing booking is a 404', async () => {
    const staff = await loginAs(base, 'staff');
    assert.equal((await staff.get('/api/bookings/9999')).status, 404);
  });

  test('guest edits dates of a pending booking and the price is recomputed', async () => {
    const guest = await loginAs(base, 'guest');
    const { body } = await guestBooks(guest);
    const res = await guest.put(`/api/bookings/${body.booking.id}`, { checkIn: body.booking.checkIn, checkOut: addDays(body.booking.checkIn, 1) });
    assert.equal(res.status, 200);
    assert.equal(res.body.booking.totalAmount, 1800);
  });

  test('staff must pick a guest when booking for someone', async () => {
    const staff = await loginAs(base, 'staff');
    assert.equal((await guestBooks(staff)).status, 400);
    const ok = await guestBooks(staff, { guestId: ids.guest2 });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.booking.guestId, ids.guest2);
  });
});

describe('payments, check-in and check-out', () => {
  async function bookToday(staff) {
    const today = todayInManila();
    const res = await staff.post('/api/bookings', { guestId: ids.guest, cottageId: cottages.hut, stayType: 'overnight', guests: 2, checkIn: today, checkOut: addDays(today, 1) });
    return res.body.booking;
  }

  test('full front desk flow: down payment → check-in → balance → check-out', async () => {
    const staff = await loginAs(base, 'staff');
    const booking = await bookToday(staff);

    assert.equal((await staff.post(`/api/bookings/${booking.id}/check-in`)).status, 409); // not paid yet

    const down = await staff.post(`/api/bookings/${booking.id}/payments`, { amount: booking.downPaymentRequired, method: 'cash' });
    assert.equal(down.status, 201);
    assert.equal(down.body.booking.status, 'confirmed');
    assert.match(down.body.payment.reference, /^OR-\d{6}$/);

    assert.equal((await staff.post(`/api/bookings/${booking.id}/check-in`)).body.booking.status, 'checked_in');
    const early = await staff.post(`/api/bookings/${booking.id}/check-out`);
    assert.equal(early.status, 409);
    assert.match(early.body.error, /remaining balance/);

    const balance = await staff.post(`/api/bookings/${booking.id}/payments`, { amount: booking.totalAmount - booking.downPaymentRequired, method: 'gcash', reference: 'GC123456' });
    assert.equal(balance.body.booking.balance, 0);
    assert.equal((await staff.post(`/api/bookings/${booking.id}/check-out`)).body.booking.status, 'checked_out');
  });

  test('payment validation: overpaying (409), missing GCash reference and bad method (400)', async () => {
    const staff = await loginAs(base, 'staff');
    const booking = await bookToday(staff);
    assert.equal((await staff.post(`/api/bookings/${booking.id}/payments`, { amount: 999999, method: 'cash' })).status, 409);
    assert.equal((await staff.post(`/api/bookings/${booking.id}/payments`, { amount: 100, method: 'gcash' })).body.details.field, 'reference');
    assert.equal((await staff.post(`/api/bookings/${booking.id}/payments`, { amount: 100, method: 'bitcoin' })).status, 400);
  });

  test('guests cannot record desk payments or check themselves in (403)', async () => {
    const booking = await bookToday(await loginAs(base, 'staff'));
    const guest = await loginAs(base, 'guest');
    assert.equal((await guest.post(`/api/bookings/${booking.id}/payments`, { amount: 100, method: 'cash' })).status, 403);
    assert.equal((await guest.post(`/api/bookings/${booking.id}/check-in`)).status, 403);
  });

  test('a booking with payments cannot be deleted, one without can', async () => {
    const staff = await loginAs(base, 'staff');
    const paid = await bookToday(staff);
    await staff.post(`/api/bookings/${paid.id}/payments`, { amount: 500, method: 'cash' });
    assert.equal((await staff.delete(`/api/bookings/${paid.id}`)).status, 409);
    const { body } = await guestBooks(await loginAs(base, 'guest2'));
    assert.equal((await staff.delete(`/api/bookings/${body.booking.id}`)).status, 204);
    assert.equal((await staff.get(`/api/bookings/${body.booking.id}`)).status, 404);
  });
});

describe('online payment (Xendit, mocked)', () => {
  test('pay-online answers 503 with a friendly message when online payment is switched off', async () => {
    mock.method(xenditService, 'isEnabled', () => false);
    process.env.ONLINE_PAYMENTS = 'off';
    try {
      const guest = await loginAs(base, 'guest');
      const { body } = await guestBooks(guest);
      const res = await guest.post(`/api/bookings/${body.booking.id}/pay-online`);
      assert.equal(res.status, 503);
      assert.match(res.body.error, /front desk/);
    } finally {
      delete process.env.ONLINE_PAYMENTS;
    }
  });

  test('webhook with a wrong token is refused (403)', async () => {
    process.env.XENDIT_WEBHOOK_TOKEN = 'right-token';
    const res = await client(base).raw('POST', '/api/payments/xendit/webhook', { id: 'inv_1' });
    assert.equal(res.status, 403);
  });

  test('checkout uses the database amount; the webhook marks it paid only after Xendit confirms', async () => {
    process.env.XENDIT_WEBHOOK_TOKEN = 'right-token';
    mock.method(xenditService, 'isEnabled', () => true);
    const create = mock.method(xenditService, 'createInvoice', async () => ({ id: 'inv_99', invoice_url: 'https://checkout-staging.xendit.co/inv_99' }));
    let invoiceStatus = 'PENDING';
    mock.method(xenditService, 'getInvoice', async () => ({ id: 'inv_99', status: invoiceStatus }));

    const guest = await loginAs(base, 'guest');
    const { body } = await guestBooks(guest);
    const start = await guest.post(`/api/bookings/${body.booking.id}/pay-online`, { amount: 1 });
    assert.equal(start.status, 201);
    assert.equal(create.mock.calls[0].arguments[0].amount, 1080); // not the 1 sent by the browser

    const webhook = (payload) => fetch(`${base}/api/payments/xendit/webhook`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-callback-token': 'right-token' }, body: JSON.stringify(payload),
    }).then((r) => r.json());

    // The webhook says PAID, but Xendit itself still says PENDING: nothing changes
    assert.equal((await webhook({ id: 'inv_99', status: 'PAID' })).status, 'pending');

    invoiceStatus = 'PAID';
    assert.equal((await webhook({ id: 'inv_99' })).status, 'paid');
    const after = await guest.get(`/api/bookings/${body.booking.id}`);
    assert.equal(after.body.booking.status, 'confirmed');
    assert.equal(after.body.booking.amountPaid, 1080);
  });

  test('webhook and the return page at the same moment count the payment once', async () => {
    process.env.XENDIT_WEBHOOK_TOKEN = 'right-token';
    mock.method(xenditService, 'isEnabled', () => true);
    mock.method(xenditService, 'createInvoice', async () => ({ id: 'inv_77', invoice_url: 'https://checkout-staging.xendit.co/inv_77' }));
    mock.method(xenditService, 'getInvoice', async () => ({ id: 'inv_77', status: 'PAID', payment_channel: 'GCASH' }));

    const guest = await loginAs(base, 'guest');
    const { body } = await guestBooks(guest);
    const start = await guest.post(`/api/bookings/${body.booking.id}/pay-online`, {});
    const webhook = fetch(`${base}/api/payments/xendit/webhook`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-callback-token': 'right-token' }, body: JSON.stringify({ id: 'inv_77' }),
    });
    const [hook, back] = await Promise.all([webhook, guest.post(`/api/payments/online/${start.body.paymentId}/verify`, {})]);
    assert.equal(hook.status, 200);
    assert.equal(back.body.payment.status, 'paid');
    assert.equal(back.body.payment.method, 'gcash');
    const after = await guest.get(`/api/bookings/${body.booking.id}`);
    assert.equal(after.body.booking.amountPaid, 1080); // not 2160

    // Another guest cannot check this payment
    const other = await loginAs(base, 'guest2');
    assert.equal((await other.post(`/api/payments/online/${start.body.paymentId}/verify`, {})).status, 403);
  });
});

describe('reports, users and external API routes', () => {
  test('reports are for owners only', async () => {
    const staff = await loginAs(base, 'staff');
    assert.equal((await staff.get('/api/reports/occupancy')).status, 403);
    const owner = await loginAs(base, 'owner');
    const occ = await owner.get('/api/reports/occupancy');
    assert.equal(occ.status, 200);
    assert.equal(occ.body.totalUnits, 2);
    assert.equal(occ.body.days.length, 30);
  });

  test('occupancy counts a booked night', async () => {
    const staff = await loginAs(base, 'staff');
    const today = todayInManila();
    await staff.post('/api/bookings', { guestId: ids.guest, cottageId: cottages.hut, stayType: 'overnight', guests: 2, checkIn: today, checkOut: addDays(today, 1) });
    const owner = await loginAs(base, 'owner');
    const occ = await owner.get(`/api/reports/occupancy?from=${today}&to=${today}`);
    assert.deepEqual(
      { occupied: occ.body.days[0].occupied, total: occ.body.days[0].total, rate: occ.body.days[0].rate },
      { occupied: 1, total: 2, rate: 50 },
    );
  });

  test('report range validation (400)', async () => {
    const owner = await loginAs(base, 'owner');
    assert.equal((await owner.get('/api/reports/income?from=2026-12-10&to=2026-12-01')).status, 400);
  });

  test('income CSV download', async () => {
    process.env.EXPORT_DIR = os.tmpdir();
    const owner = await loginAs(base, 'owner');
    const res = await owner.get('/api/reports/income.csv');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/csv/);
    assert.match(res.text.split('\n')[0], /^Date paid,Time,Booking,Guest,Unit/);
  });

  test('income per month and year; CSV and Excel downloads show readable data', async () => {
    process.env.EXPORT_DIR = os.tmpdir();
    const guest = await loginAs(base, 'guest');
    const { body } = await guestBooks(guest);
    const staff = await loginAs(base, 'staff');
    const paid = await staff.post(`/api/bookings/${body.booking.id}/payments`, { amount: body.booking.downPaymentRequired, method: 'cash' });
    assert.equal(paid.status, 201);
    const today = todayInManila();
    const amount = body.booking.downPaymentRequired;

    const owner = await loginAs(base, 'owner');
    const monthly = await owner.get(`/api/reports/monthly?year=${today.slice(0, 4)}`);
    assert.equal(monthly.status, 200);
    assert.equal(monthly.body.months.length, 12);
    assert.equal(monthly.body.total, amount);
    assert.equal(monthly.body.thisMonth, amount);
    assert.equal(monthly.body.months[Number(today.slice(5, 7)) - 1].byMethod.cash, amount);
    assert.ok(monthly.body.years.some((y) => y.year === Number(today.slice(0, 4)) && y.total === amount));
    assert.equal((await owner.get('/api/reports/monthly?year=abc')).status, 400);
    assert.equal((await staff.get('/api/reports/monthly')).status, 403);

    const csv = await owner.get(`/api/reports/income.csv?from=${today}&to=${today}`);
    const line = csv.text.split('\r\n')[1];
    assert.match(line, /^"(Sun|Mon|Tue|Wed|Thu|Fri|Sat), [A-Z][a-z]{2} \d{1,2}, \d{4}",\d{1,2}:\d{2} [AP]M,KS-/); // "Tue, Dec 15, 2026",9:30 AM,KS-...
    assert.match(line, /,Down payment \(30%\),Cash,Front desk,/);
    assert.ok(line.endsWith(`,${amount.toFixed(2)}`));

    const xlsx = await fetch(`${base}/api/reports/income.xlsx?from=${today}&to=${today}`, { headers: { cookie: owner.cookie } });
    assert.equal(xlsx.status, 200);
    assert.match(xlsx.headers.get('content-type'), /spreadsheetml/);
    assert.match(xlsx.headers.get('content-disposition'), /KuboStay-income_.*\.xlsx/);
    const bytes = Buffer.from(await xlsx.arrayBuffer());
    assert.equal(bytes.subarray(0, 2).toString(), 'PK'); // an .xlsx is a ZIP file
  });

  test('staff can add guest accounts but not staff accounts', async () => {
    const staff = await loginAs(base, 'staff');
    const body = { name: 'Walk In', email: 'walkin@test.ph', password: 'Walkin2026' };
    assert.equal((await staff.post('/api/users', { ...body, role: 'staff' })).status, 403);
    assert.equal((await staff.post('/api/users', body)).status, 201);
  });

  test('owner cannot delete their own account; can delete an unused one', async () => {
    const owner = await loginAs(base, 'owner');
    assert.equal((await owner.delete(`/api/users/${ids.owner}`)).status, 409);
    assert.equal((await owner.delete(`/api/users/${ids.guest2}`)).status, 204);
  });

  test('weather route returns 503 with a friendly message when Open-Meteo fails', async () => {
    mock.method(weatherService, 'getForDate', async () => {
      throw new ExternalServiceError('Weather API', 'Weather forecast is not available right now');
    });
    const res = await client(base).get('/api/weather?date=2026-12-11');
    assert.equal(res.status, 503);
    assert.deepEqual(res.body, { error: 'Weather forecast is not available right now' });
  });

  test('online payment status is public and says simulated when there is no Xendit key', async () => {
    delete process.env.XENDIT_SECRET_KEY;
    const res = await client(base).get('/api/payments/online/status');
    assert.equal(res.status, 200);
    assert.equal(res.body.mode, 'simulated');
    assert.deepEqual(res.body.methods, ['gcash', 'maya', 'card']);
  });
});

describe('payment options: pay now (cashless) or pay on arrival', () => {
  test('a guest can reserve now and pay on arrival', async () => {
    const res = await guestBooks(await loginAs(base, 'guest'), { paymentPlan: 'on_arrival' });
    assert.equal(res.status, 201);
    assert.equal(res.body.booking.paymentPlan, 'on_arrival');
    assert.equal(res.body.booking.status, 'pending');
  });

  test('an unknown payment option is a 400', async () => {
    const res = await guestBooks(await loginAs(base, 'guest'), { paymentPlan: 'later-maybe' });
    assert.equal(res.status, 400);
    assert.equal(res.body.details.field, 'paymentPlan');
  });

  test('demo checkout: guest pays the 30% with Maya and the booking is confirmed', async () => {
    mock.method(xenditService, 'isEnabled', () => false);
    const guest = await loginAs(base, 'guest');
    const { body } = await guestBooks(guest);
    const start = await guest.post(`/api/bookings/${body.booking.id}/pay-online`, { method: 'maya', amount: 1 });
    assert.equal(start.status, 201);
    assert.equal(start.body.mode, 'simulated');
    assert.equal(start.body.amount, 1080); // from the database, not the 1 sent by the browser
    assert.match(start.body.checkoutUrl, /checkout\.html\?payment=\d+$/);

    const checkout = await guest.get(`/api/payments/online/${start.body.paymentId}`);
    assert.equal(checkout.body.payment.amount, 1080);

    const paid = await guest.post(`/api/payments/online/${start.body.paymentId}/simulate`, { outcome: 'paid', method: 'maya' });
    assert.equal(paid.status, 200);
    assert.equal(paid.body.payment.status, 'paid');
    assert.equal(paid.body.payment.method, 'maya');
    assert.equal(paid.body.payment.source, 'online');
    assert.match(paid.body.payment.reference, /^TXN-/);
    assert.equal(paid.body.booking.status, 'confirmed');

    const again = await guest.post(`/api/payments/online/${start.body.paymentId}/simulate`, { outcome: 'paid' });
    assert.equal(again.status, 409); // cannot pay the same checkout twice
  });

  test('demo checkout: a failed payment leaves the booking pending', async () => {
    mock.method(xenditService, 'isEnabled', () => false);
    const guest = await loginAs(base, 'guest');
    const { body } = await guestBooks(guest);
    const start = await guest.post(`/api/bookings/${body.booking.id}/pay-online`, { method: 'card' });
    const failed = await guest.post(`/api/payments/online/${start.body.paymentId}/simulate`, { outcome: 'failed' });
    assert.equal(failed.body.payment.status, 'failed');
    assert.equal(failed.body.booking.status, 'pending');
  });

  test('a guest can pay the full balance online before arrival', async () => {
    mock.method(xenditService, 'isEnabled', () => false);
    const guest = await loginAs(base, 'guest');
    const { body } = await guestBooks(guest);
    const start = await guest.post(`/api/bookings/${body.booking.id}/pay-online`, { method: 'gcash', full: true });
    assert.equal(start.body.amount, 3600);
    const paid = await guest.post(`/api/payments/online/${start.body.paymentId}/simulate`, { outcome: 'paid' });
    assert.equal(paid.body.booking.balance, 0);
  });

  test("other guests cannot see or pay someone else's checkout", async () => {
    mock.method(xenditService, 'isEnabled', () => false);
    const { body } = await guestBooks(await loginAs(base, 'guest'));
    const start = await (await loginAs(base, 'guest')).post(`/api/bookings/${body.booking.id}/pay-online`, { method: 'gcash' });
    const other = await loginAs(base, 'guest2');
    assert.equal((await other.get(`/api/payments/online/${start.body.paymentId}`)).status, 403);
    assert.equal((await other.post(`/api/payments/online/${start.body.paymentId}/simulate`, { outcome: 'paid' })).status, 403);
  });

  test('front desk accepts Maya and card, with a reference number', async () => {
    const staff = await loginAs(base, 'staff');
    const today = todayInManila();
    const booking = (await staff.post('/api/bookings', { guestId: ids.guest, cottageId: cottages.hut, stayType: 'overnight', guests: 2, checkIn: today, checkOut: addDays(today, 1), paymentPlan: 'on_arrival' })).body.booking;
    const noRef = await staff.post(`/api/bookings/${booking.id}/payments`, { amount: 500, method: 'card' });
    assert.equal(noRef.status, 400);
    assert.match(noRef.body.error, /Card reference/);
    const maya = await staff.post(`/api/bookings/${booking.id}/payments`, { amount: booking.totalAmount, method: 'maya', reference: 'MY123' });
    assert.equal(maya.status, 201);
    assert.equal(maya.body.payment.source, 'desk');
    assert.equal(maya.body.booking.status, 'confirmed');
  });
});

describe('front desk list: filters and sorting', () => {
  test('sort by guest name, both directions', async () => {
    const staff = await loginAs(base, 'staff');
    const stay = weekdayStay();
    await guestBooks(await loginAs(base, 'guest'), { ...stay }); // Gina
    await guestBooks(await loginAs(base, 'guest2'), { cottageId: cottages.room, guests: 2, ...stay }); // Greg
    const asc = (await staff.get('/api/bookings?sort=guest&dir=asc')).body.bookings.map((b) => b.guestName);
    const desc = (await staff.get('/api/bookings?sort=guest&dir=desc')).body.bookings.map((b) => b.guestName);
    assert.deepEqual(asc, ['Gina Guest', 'Greg Guest']);
    assert.deepEqual(desc, ['Greg Guest', 'Gina Guest']);
  });

  test('an unknown sort column is ignored, never put into SQL', async () => {
    const staff = await loginAs(base, 'staff');
    const res = await staff.get('/api/bookings?sort=' + encodeURIComponent('1; DROP TABLE bookings'));
    assert.equal(res.status, 200);
    assert.equal((await staff.get('/api/bookings')).status, 200);
  });

  test('arrivals filter: only bookings that check in on that date', async () => {
    const staff = await loginAs(base, 'staff');
    const today = todayInManila();
    await staff.post('/api/bookings', { guestId: ids.guest, cottageId: cottages.hut, stayType: 'overnight', guests: 2, checkIn: today, checkOut: addDays(today, 1) });
    await guestBooks(await loginAs(base, 'guest2'));
    const res = await staff.get(`/api/bookings?checkIn=${today}`);
    assert.equal(res.body.total, 1);
    assert.equal(res.body.bookings[0].checkIn, today);
  });

  test('departing filter: day-use guests leave the same day', async () => {
    const staff = await loginAs(base, 'staff');
    const today = todayInManila();
    const day = (await staff.post('/api/bookings', { guestId: ids.guest, cottageId: cottages.hut, stayType: 'day', guests: 2, checkIn: today, paymentPlan: 'on_arrival' })).body.booking;
    const night = (await staff.post('/api/bookings', { guestId: ids.guest2, cottageId: cottages.room, stayType: 'overnight', guests: 2, checkIn: today, checkOut: addDays(today, 1) })).body.booking;
    for (const b of [day, night]) {
      await staff.post(`/api/bookings/${b.id}/payments`, { amount: b.totalAmount, method: 'cash' });
      await staff.post(`/api/bookings/${b.id}/check-in`);
    }
    const res = await staff.get(`/api/bookings?status=checked_in&departing=${today}`);
    assert.deepEqual(res.body.bookings.map((b) => b.id), [day.id]);
  });
});
