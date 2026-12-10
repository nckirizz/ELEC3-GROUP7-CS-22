// New features: payment test accounts, add-ons, reviews and the activity feed.
import {
  describe, test, before, after, beforeEach, afterEach, mock,
} from 'node:test';
import assert from 'node:assert/strict';
import {
  setupDb, mockNoHolidays, loginAs, weekdayStay, startServer, client,
} from './helpers.js';
import { xenditService } from '../src/services/xendit.js';
import { getDb } from '../src/db/index.js';

let srv;
let base;
let cottages;

before(async () => {
  srv = await startServer();
  base = srv.baseUrl;
});
after(() => srv.close());
beforeEach(async () => {
  ({ cottages } = await setupDb());
  mockNoHolidays();
  mock.method(xenditService, 'isEnabled', () => false); // test-mode checkout
});
afterEach(() => mock.restoreAll());

const addonId = (code) => getDb().prepare('SELECT id FROM addons WHERE code = ?').get(code).id;
const waitForEvents = () => new Promise((resolve) => { setImmediate(resolve); });

function book(c, overrides = {}) {
  return c.post('/api/bookings', { cottageId: cottages.hut, stayType: 'overnight', guests: 4, ...weekdayStay(), ...overrides });
}

describe('checkout with saved cards and e-wallets', () => {
  async function startPayment() {
    const guest = await loginAs(base, 'guest');
    const { body } = await book(guest);
    const start = await guest.post(`/api/bookings/${body.booking.id}/pay-online`, { method: 'card' });
    return { guest, paymentId: start.body.paymentId, bookingId: body.booking.id };
  }

  test('checkout lists the example accounts without their results', async () => {
    const { guest, paymentId } = await startPayment();
    const res = await guest.get(`/api/payments/online/${paymentId}`);
    assert.equal(res.status, 200);
    assert.ok(res.body.accounts.some((a) => a.id === 'visa-4242' && a.label === 'Visa •••• 4242'));
    assert.ok(res.body.accounts.every((a) => a.outcome === undefined), 'the browser is not told which accounts fail');
  });

  test('a good card pays: TXN reference, masked card saved, booking confirmed', async () => {
    const { guest, paymentId } = await startPayment();
    const res = await guest.post(`/api/payments/online/${paymentId}/simulate`, { account: 'visa-4242' });
    assert.equal(res.status, 200);
    assert.equal(res.body.result.ok, true);
    assert.equal(res.body.payment.status, 'paid');
    assert.equal(res.body.payment.method, 'card');
    assert.equal(res.body.payment.payerAccount, 'Visa •••• 4242');
    assert.match(res.body.payment.reference, /^TXN-[0-9A-F]{8}$/);
    assert.equal(res.body.booking.status, 'confirmed');
  });

  test('the declining card fails with a reason and the booking stays pending', async () => {
    const { guest, paymentId } = await startPayment();
    const res = await guest.post(`/api/payments/online/${paymentId}/simulate`, { account: 'visa-0002' });
    assert.equal(res.body.result.ok, false);
    assert.match(res.body.result.message, /declined/);
    assert.equal(res.body.payment.status, 'failed');
    assert.equal(res.body.booking.status, 'pending');
    assert.equal(res.body.booking.amountPaid, 0);
  });

  test('a low-balance e-wallet fails; an unknown account is a 400', async () => {
    const { guest, paymentId } = await startPayment();
    const bad = await guest.post(`/api/payments/online/${paymentId}/simulate`, { account: 'nope' });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.details.field, 'account');
    const low = await guest.post(`/api/payments/online/${paymentId}/simulate`, { account: 'gcash-1100' });
    assert.equal(low.body.payment.method, 'gcash');
    assert.match(low.body.result.message, /balance/);
  });
});

describe('add-ons', () => {
  test('GET /api/addons lists the extras with prices (public)', async () => {
    const res = await client(base).get('/api/addons');
    assert.equal(res.status, 200);
    assert.ok(res.body.addons.length >= 5);
    assert.ok(res.body.addons.find((a) => a.code === 'GRILL' && a.price === 150));
  });

  test('extras are priced by the server and added to the total and the 30%', async () => {
    const guest = await loginAs(base, 'guest');
    const res = await book(guest, { addons: [{ id: addonId('GRILL'), quantity: 2 }, { id: addonId('VEST'), quantity: 4, price: 1 }] });
    assert.equal(res.status, 201);
    const b = res.body.booking;
    assert.equal(b.addonsTotal, 2 * 150 + 4 * 50);
    assert.equal(b.stayTotal, 3600);
    assert.equal(b.totalAmount, 3600 + 500);
    assert.equal(b.downPaymentRequired, Math.ceil(4100 * 0.3));
    assert.deepEqual(b.addons.map((a) => [a.code, a.quantity, a.subtotal]), [['GRILL', 2, 300], ['VEST', 4, 200]]);
    const shown = await guest.get(`/api/bookings/${b.id}`);
    assert.equal(shown.body.booking.addons.length, 2, 'GET /api/bookings/:id includes the extras');
  });

  test('bad add-ons are a 400 (unknown, over the limit, listed twice)', async () => {
    const guest = await loginAs(base, 'guest');
    assert.equal((await book(guest, { addons: [{ id: 9999, quantity: 1 }] })).status, 400);
    const tooMany = await book(guest, { addons: [{ id: addonId('VIDEOKE'), quantity: 2 }] });
    assert.equal(tooMany.status, 400);
    assert.match(tooMany.body.error, /0 to 1/);
    const twice = await book(guest, { addons: [{ id: addonId('ICE'), quantity: 1 }, { id: addonId('ICE'), quantity: 1 }] });
    assert.equal(twice.status, 400);
  });

  test('changing dates keeps the extras; sending a new list replaces them', async () => {
    const guest = await loginAs(base, 'guest');
    const { body } = await book(guest, { addons: [{ id: addonId('FAN'), quantity: 1 }] });
    const moved = await guest.put(`/api/bookings/${body.booking.id}`, weekdayStay(3));
    assert.equal(moved.status, 200);
    assert.equal(moved.body.booking.addonsTotal, 100);
    const cleared = await guest.put(`/api/bookings/${body.booking.id}`, { addons: [] });
    assert.equal(cleared.body.booking.addonsTotal, 0);
    assert.equal(cleared.body.booking.totalAmount, 3600);
  });
});

describe('reviews', () => {
  async function finishedStay() {
    const guest = await loginAs(base, 'guest');
    const { body } = await book(guest);
    getDb().prepare("UPDATE bookings SET status = 'checked_out' WHERE id = ?").run(body.booking.id);
    return { guest, id: body.booking.id };
  }

  test('a guest reviews a finished stay once (201, then 409)', async () => {
    const { guest, id } = await finishedStay();
    const res = await guest.post(`/api/bookings/${id}/review`, { rating: 5, comment: 'Ang ganda!' });
    assert.equal(res.status, 201);
    assert.equal(res.body.review.rating, 5);
    assert.equal(res.body.review.guestName, 'Gina G.');
    assert.equal((await guest.post(`/api/bookings/${id}/review`, { rating: 4 })).status, 409);
    const mine = await guest.get(`/api/bookings/${id}/review`);
    assert.equal(mine.body.review.comment, 'Ang ganda!');
  });

  test('no review before check-out (409), wrong stars (400), someone else\'s stay (403)', async () => {
    const guest = await loginAs(base, 'guest');
    const { body } = await book(guest);
    assert.equal((await guest.post(`/api/bookings/${body.booking.id}/review`, { rating: 5 })).status, 409);
    getDb().prepare("UPDATE bookings SET status = 'checked_out' WHERE id = ?").run(body.booking.id);
    assert.equal((await guest.post(`/api/bookings/${body.booking.id}/review`, { rating: 6 })).status, 400);
    assert.equal((await guest.post(`/api/bookings/${body.booking.id}/review`, { rating: 3.5 })).status, 400);
    const other = await loginAs(base, 'guest2');
    assert.equal((await other.post(`/api/bookings/${body.booking.id}/review`, { rating: 1 })).status, 403);
  });

  test('summary gives the average per type and the star counts', async () => {
    const { guest, id } = await finishedStay();
    await guest.post(`/api/bookings/${id}/review`, { rating: 4, comment: 'Nice' });
    const res = await client(base).get('/api/reviews/summary');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.overall, { average: 4, count: 1 });
    assert.equal(res.body.stars[4], 1);
    const list = await client(base).get('/api/reviews?limit=5');
    assert.equal(list.body.reviews.length, 1);
  });
});

describe('activity feed', () => {
  test('booking, payment and check-in show up as readable lines, newest first', async () => {
    const guest = await loginAs(base, 'guest');
    const { body } = await book(guest);
    const staff = await loginAs(base, 'staff');
    await staff.post(`/api/bookings/${body.booking.id}/payments`, { amount: 1080, method: 'cash' });
    await waitForEvents();
    const res = await staff.get('/api/activity');
    assert.equal(res.status, 200);
    assert.equal(res.body.activity[0].type, 'payment.received');
    assert.match(res.body.activity[0].message, /₱1,080 Cash received at the front desk from Gina Guest/);
    assert.match(res.body.activity[0].actorName, /Sam Staff \(staff\)/);
    assert.match(res.body.activity[1].message, /Gina Guest booked/);
    assert.equal(res.body.today.collected, 1080);
  });

  test('group filter and "after" for live updates', async () => {
    const guest = await loginAs(base, 'guest');
    await book(guest);
    await waitForEvents();
    const owner = await loginAs(base, 'owner');
    const payments = await owner.get('/api/activity?group=payments');
    assert.equal(payments.body.activity.length, 0);
    const all = await owner.get('/api/activity');
    const newest = all.body.activity[0].id;
    assert.equal((await owner.get(`/api/activity?after=${newest}`)).body.activity.length, 0);
  });

  test('guests cannot see the activity feed (403), logged-out users get 401', async () => {
    assert.equal((await (await loginAs(base, 'guest')).get('/api/activity')).status, 403);
    assert.equal((await client(base).get('/api/activity')).status, 401);
  });
});
