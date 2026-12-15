// Front desk tools: rates and seasons, receipt with QR code, payment proofs,
// cancellation and refund requests, the reservation queue and the calendar.
import {
  describe, test, before, after, beforeEach, afterEach, mock,
} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  setupDb, mockNoHolidays, loginAs, weekdayStay, startServer, client,
} from './helpers.js';
import { getDb } from '../src/db/index.js';
import { quoteStay } from '../src/services/pricing.js';
import { SeasonRule } from '../src/models/RateRule.js';
import { addDays, todayInManila } from '../src/utils/dates.js';
import { policyFor } from '../src/services/cancellationService.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const RATES = {
  weekendPercent: 20, holidayPercent: 30, entranceFee: { day: 50, overnight: 50 }, seasons: [{ name: 'Summer peak', startMd: '03-15', endMd: '05-31', percent: 15 }],
};

let srv;
let base;
let cottages;
before(async () => { srv = await startServer(); base = srv.baseUrl; });
after(() => srv.close());
beforeEach(async () => { ({ cottages } = await setupDb()); mockNoHolidays(); });
afterEach(() => mock.restoreAll());

const book = (c, extra = {}) => c.post('/api/bookings', { cottageId: cottages.hut, stayType: 'overnight', guests: 4, ...weekdayStay(), ...extra });
const waitForEvents = () => new Promise((resolve) => { setImmediate(resolve); });

async function confirmedBooking() {
  const guest = await loginAs(base, 'guest');
  const { body } = await book(guest);
  const staff = await loginAs(base, 'staff');
  await staff.post(`/api/bookings/${body.booking.id}/payments`, { amount: 1080, method: 'cash' });
  return { guest, staff, id: body.booking.id, ref: body.booking.ref };
}

describe('rates, seasons and the entrance fee', () => {
  test('owner saves rates; the guest count now changes the price', async () => {
    const owner = await loginAs(base, 'owner');
    const saved = await owner.put('/api/rates', RATES);
    assert.equal(saved.status, 200);
    assert.equal(saved.body.seasons[0].name, 'Summer peak');
    const stay = weekdayStay();
    const four = await client(base).get(`/api/quote?cottageId=${cottages.hut}&stayType=overnight&checkIn=${stay.checkIn}&checkOut=${stay.checkOut}&guests=4`);
    assert.equal(four.body.quote.entranceFee, 200);
    assert.equal(four.body.quote.total, four.body.quote.unitTotal + 200);
    const booked = await book(await loginAs(base, 'guest'), { guests: 6 });
    assert.equal(booked.body.booking.totalAmount, 3600 + 6 * 50);
  });

  test('only the owner may change rates (403), bad values are 400', async () => {
    assert.equal((await (await loginAs(base, 'staff')).put('/api/rates', RATES)).status, 403);
    const owner = await loginAs(base, 'owner');
    assert.equal((await owner.put('/api/rates', { ...RATES, weekendPercent: -5 })).status, 400);
    const badDate = await owner.put('/api/rates', { ...RATES, seasons: [{ name: 'X', startMd: '13-01', endMd: '01-02', percent: 5 }] });
    assert.equal(badDate.status, 400);
  });

  test('a season can cross New Year, and the highest surcharge wins', () => {
    const season = new SeasonRule('Holiday season', 1.1, '12-20', '01-05');
    assert.equal(season.appliesTo('2026-12-25'), true);
    assert.equal(season.appliesTo('2027-01-03'), true);
    assert.equal(season.appliesTo('2027-01-10'), false);
    const cottage = { id: 1, day_rate: 1000, overnight_rate: 1000 };
    // 2027-04-21 is a Wednesday inside the summer season.
    const q = quoteStay({
      cottage, checkIn: '2027-04-21', checkOut: '2027-04-22', stayType: 'overnight', guests: 2, rules: [new SeasonRule('Summer', 1.15, '03-15', '05-31')], fees: { overnight: 0 },
    });
    assert.equal(q.total, 1150);
  });
});

describe('reservation receipt and QR code', () => {
  test('a confirmed booking gets a QR code; scanning it opens the booking at the desk', async () => {
    const { guest, staff, id } = await confirmedBooking();
    const receipt = await guest.get(`/api/bookings/${id}/receipt`);
    assert.equal(receipt.status, 200);
    assert.match(receipt.body.qr.svg, /^<svg/);
    assert.equal(receipt.body.payments.length, 1);
    const scanned = await staff.get(`/api/bookings/scan?code=${encodeURIComponent(receipt.body.qr.link)}`);
    assert.equal(scanned.status, 200);
    assert.equal(scanned.body.booking.id, id);
  });

  test('pending bookings have no QR yet; a made-up code is refused; guests cannot scan', async () => {
    const guest = await loginAs(base, 'guest');
    const { body } = await book(guest);
    assert.equal((await guest.get(`/api/bookings/${body.booking.id}/receipt`)).body.qr, null);
    const staff = await loginAs(base, 'staff');
    const fake = await staff.get(`/api/bookings/scan?code=${body.booking.ref}.AAAAAAAAAAAA`);
    assert.equal(fake.status, 400);
    assert.equal((await guest.get(`/api/bookings/scan?code=${body.booking.ref}.x`)).status, 403);
    assert.equal((await (await loginAs(base, 'guest2')).get(`/api/bookings/${body.booking.id}/receipt`)).status, 403);
  });
});

describe('payment proof', () => {
  test('guest sends a screenshot; desk approves it and it becomes a payment', async () => {
    const guest = await loginAs(base, 'guest');
    const { body } = await book(guest);
    const sent = await guest.post(`/api/bookings/${body.booking.id}/proofs`, { amount: 1080, method: 'gcash', reference: '1009876543210', image: PNG });
    assert.equal(sent.status, 201);
    assert.equal(sent.body.proof.reference, '1009 876 543210'); // written the way GCash shows it
    assert.equal(sent.body.proof.status, 'pending');
    const img = await fetch(`${base}${sent.body.proof.imageUrl}`, { headers: { cookie: guest.cookie } });
    assert.equal(img.headers.get('content-type'), 'image/png');
    const staff = await loginAs(base, 'staff');
    const queue = await staff.get('/api/queue');
    assert.equal(queue.body.proofs.length, 1);
    const ok = await staff.post(`/api/proofs/${sent.body.proof.id}/approve`, {});
    assert.equal(ok.status, 200);
    assert.equal(ok.body.booking.status, 'confirmed');
    assert.equal(ok.body.payment.reference, '1009 876 543210');
    assert.equal((await staff.post(`/api/proofs/${sent.body.proof.id}/approve`, {})).status, 409);
  });

  test('bad proofs: not a picture, too much, second one while waiting, reject needs a reason', async () => {
    const guest = await loginAs(base, 'guest');
    const { body } = await book(guest);
    const url = `/api/bookings/${body.booking.id}/proofs`;
    const notImage = await guest.post(url, { amount: 500, method: 'gcash', reference: '12345', image: 'data:image/png;base64,aGVsbG8=' });
    assert.equal(notImage.status, 400);
    assert.equal((await guest.post(url, { amount: 99999, method: 'gcash', reference: '12345', image: PNG })).status, 400);
    const first = await guest.post(url, { amount: 500, method: 'maya', reference: '12345', image: PNG });
    assert.equal((await guest.post(url, { amount: 500, method: 'maya', reference: '12346', image: PNG })).status, 409);
    const staff = await loginAs(base, 'staff');
    assert.equal((await staff.post(`/api/proofs/${first.body.proof.id}/reject`, {})).status, 400);
    const rejected = await staff.post(`/api/proofs/${first.body.proof.id}/reject`, { note: 'Amount not received' });
    assert.equal(rejected.body.proof.status, 'rejected');
    assert.equal((await (await loginAs(base, 'guest2')).get(`/api/proofs/${first.body.proof.id}/image`)).status, 403);
  });
});

describe('pay by GCash / Maya QR (real money, checked by the front desk)', () => {
  test('owner sets the GCash QR, name and number; guests see them; only the owner can change them', async () => {
    // Use an empty folder, so a real QR committed in public/img/payment does not count here
    process.env.PAYMENT_QR_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kubostay-qr-'));
    const before = await fetch(`${base}/api/payments/accounts`).then((r) => r.json());
    assert.equal(before.accounts.find((a) => a.wallet === 'gcash').ready, false);

    const owner = await loginAs(base, 'owner');
    const saved = await owner.put('/api/payments/accounts', { gcash: { name: 'Juan D.', number: '+639171234567', qr: PNG } });
    assert.equal(saved.status, 200);
    const gcash = saved.body.accounts.find((a) => a.wallet === 'gcash');
    assert.equal(gcash.number, '0917 123 4567');
    assert.equal(gcash.ready, true);
    const qr = await fetch(`${base}${gcash.qrUrl}`);
    assert.equal(qr.headers.get('content-type'), 'image/png');

    assert.equal((await owner.put('/api/payments/accounts', { gcash: { name: 'Juan', number: '12345' } })).status, 400);
    assert.equal((await owner.put('/api/payments/accounts', { gcash: { name: 'Juan', qr: 'data:image/png;base64,aGVsbG8=' } })).status, 400);
    assert.equal((await (await loginAs(base, 'staff')).put('/api/payments/accounts', { gcash: { name: 'X' } })).status, 403);
    assert.equal((await fetch(`${base}/api/payments/accounts/paypal/qr`)).status, 404);

    // Removing the QR keeps the account usable by number
    const removed = await owner.put('/api/payments/accounts', { gcash: { name: 'Juan D.', number: '09171234567', qr: null } });
    assert.equal(removed.body.accounts.find((a) => a.wallet === 'gcash').hasQr, false);
  });

  test('a GCash reference needs 13 digits, and one receipt cannot pay twice', async () => {
    const guest = await loginAs(base, 'guest');
    const { body } = await book(guest);
    const url = `/api/bookings/${body.booking.id}/proofs`;
    assert.equal((await guest.post(url, { amount: 500, method: 'gcash', reference: '12345', image: PNG })).status, 400);
    const sent = await guest.post(url, { amount: 500, method: 'gcash', reference: '5012 345 678901', image: PNG });
    assert.equal(sent.status, 201);
    const staff = await loginAs(base, 'staff');
    assert.equal((await staff.post(`/api/proofs/${sent.body.proof.id}/approve`, {})).status, 200);

    // Same receipt on another booking (even typed without spaces): refused
    const second = await book(guest, { cottageId: cottages.room, guests: 2 });
    const again = await guest.post(`/api/bookings/${second.body.booking.id}/proofs`, { amount: 500, method: 'gcash', reference: '5012345678901', image: PNG });
    assert.equal(again.status, 409);
    assert.match(again.body.error, /already used/);
  });
});

describe('cancellation and refunds', () => {
  test('policy: 7+ days full refund, 3-6 days half, less than 3 days none', () => {
    const today = todayInManila();
    const row = (days) => ({ check_in: addDays(today, days), amount_paid: 1000 });
    assert.equal(policyFor(row(10)).refund, 1000);
    assert.equal(policyFor(row(7)).refund, 1000);
    assert.equal(policyFor(row(6)).refund, 500);
    assert.equal(policyFor(row(3)).refund, 500);
    assert.equal(policyFor(row(2)).refund, 0);
  });

  test('guest with payments must request; desk approves with the refund and the booking is cancelled', async () => {
    const { guest, staff, id } = await confirmedBooking();
    assert.equal((await guest.post(`/api/bookings/${id}/cancel`, {})).status, 403);
    const asked = await guest.post(`/api/bookings/${id}/cancellation`, { reason: 'Typhoon warning' });
    assert.equal(asked.status, 201);
    assert.equal(asked.body.request.policyRefund, 1080); // two weeks ahead: full refund
    assert.equal((await guest.post(`/api/bookings/${id}/cancellation`, {})).status, 409);
    const queue = await staff.get('/api/queue');
    assert.equal(queue.body.cancellations.length, 1);
    const noRef = await staff.post(`/api/cancellations/${asked.body.request.id}/approve`, { refundMethod: 'gcash' });
    assert.equal(noRef.status, 400);
    const done = await staff.post(`/api/cancellations/${asked.body.request.id}/approve`, { refundMethod: 'gcash', refundReference: 'RF-1' });
    assert.equal(done.status, 200);
    assert.equal(done.body.booking.status, 'cancelled');
    assert.equal(done.body.booking.refundedAmount, 1080);
  });

  test('desk can decline (reason needed); a refund above what was paid is a 400', async () => {
    const { guest, staff, id } = await confirmedBooking();
    const asked = await guest.post(`/api/bookings/${id}/cancellation`, {});
    assert.equal((await staff.post(`/api/cancellations/${asked.body.request.id}/approve`, { refundAmount: 5000, refundMethod: 'cash' })).status, 400);
    assert.equal((await staff.post(`/api/cancellations/${asked.body.request.id}/decline`, {})).status, 400);
    const declined = await staff.post(`/api/cancellations/${asked.body.request.id}/decline`, { note: 'Please talk to us first' });
    assert.equal(declined.body.request.status, 'declined');
    assert.equal(declined.body.booking.status, 'confirmed');
  });
});

describe('refund policy set by the owner, and overnight-only rooms', () => {
  test('owner makes the policy stricter; new requests follow it', async () => {
    const owner = await loginAs(base, 'owner');
    const saved = await owner.put('/api/rates', {
      ...RATES, refundPolicy: { earlyDays: 14, earlyPercent: 50, midDays: 7, midPercent: 25, latePercent: 0 },
    });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.body.refundPolicy, { earlyDays: 14, earlyPercent: 50, midDays: 7, midPercent: 25, latePercent: 0 });
    const { guest, id } = await confirmedBooking(); // check-in about 2 weeks ahead
    const preview = await guest.get(`/api/bookings/${id}/cancellation`);
    assert.equal(preview.body.rules[0], '14 or more days before check-in: 50% refund');
    const asked = await guest.post(`/api/bookings/${id}/cancellation`, {});
    assert.ok([540, 270].includes(asked.body.request.policyRefund), 'half or a quarter of the ₱1,080 paid');
  });

  test('a refund policy that goes up closer to check-in is refused (400)', async () => {
    const owner = await loginAs(base, 'owner');
    const bad = await owner.put('/api/rates', { ...RATES, refundPolicy: { earlyDays: 7, earlyPercent: 50, midDays: 3, midPercent: 80, latePercent: 0 } });
    assert.equal(bad.status, 400);
    const order = await owner.put('/api/rates', { ...RATES, refundPolicy: { earlyDays: 3, earlyPercent: 100, midDays: 5, midPercent: 50, latePercent: 0 } });
    assert.equal(order.status, 400);
  });

  test('rooms cannot be booked for a day tour; nipa huts can', async () => {
    getDb().prepare("UPDATE cottages SET stay_options = 'overnight' WHERE id = ?").run(cottages.room);
    const guest = await loginAs(base, 'guest');
    const stay = weekdayStay();
    const room = await book(guest, { cottageId: cottages.room, guests: 2, stayType: 'day', checkIn: stay.checkIn, checkOut: undefined });
    assert.equal(room.status, 400);
    assert.equal(room.body.details.field, 'stayType');
    const hut = await book(guest, { stayType: 'day', checkIn: stay.checkIn, checkOut: undefined });
    assert.equal(hut.status, 201);
    const search = await client(base).get(`/api/availability?stayType=day&checkIn=${stay.checkIn}&guests=2`);
    const listed = search.body.cottages.find((c) => c.id === cottages.room);
    assert.equal(listed.available, false);
    assert.match(listed.reason, /overnight/);
  });
});

describe('day tours for nipa huts, overnight for rooms, and big groups', () => {
  beforeEach(() => {
    getDb().prepare("UPDATE cottages SET stay_options = 'day' WHERE id = ?").run(cottages.hut);
    getDb().prepare("UPDATE cottages SET stay_options = 'overnight' WHERE id = ?").run(cottages.room);
    // Two more rooms so a group can be split.
    const add = getDb().prepare("INSERT INTO cottages (code, name, category, unit_no, type, capacity, day_rate, overnight_rate, stay_options) VALUES (?, ?, 'Silid Pamilya', ?, 'room', 4, 1800, 3500, 'overnight')");
    add.run('SPM-01', 'Silid Pamilya No. 1', 1);
    add.run('SPM-02', 'Silid Pamilya No. 2', 2);
  });

  test('a nipa hut cannot be booked overnight (400)', async () => {
    const res = await book(await loginAs(base, 'guest'));
    assert.equal(res.status, 400);
    assert.match(res.body.error, /day tours only/);
  });

  test('a group bigger than any one unit gets 2 or 3 units suggested', async () => {
    const stay = weekdayStay();
    const q = new URLSearchParams({ stayType: 'overnight', guests: 8, ...stay });
    const res = await client(base).get(`/api/availability?${q}`);
    assert.equal(res.body.cottages.filter((c) => c.available).length, 0);
    const best = res.body.groupSuggestions[0];
    assert.equal(best.units.length, 2);
    assert.ok(best.capacity >= 8);
    assert.equal(best.units.reduce((n, u) => n + u.guests, 0), 8);
    assert.ok(best.units.every((u) => u.guests <= u.capacity));
    const small = await client(base).get(`/api/availability?${new URLSearchParams({ stayType: 'overnight', guests: 2, ...stay })}`);
    assert.deepEqual(small.body.groupSuggestions, [], 'no suggestion when one unit is enough');
  });

  test('group booking saves all units together, or none when one is taken (409)', async () => {
    const guest = await loginAs(base, 'guest');
    const stay = weekdayStay();
    const ids = getDb().prepare("SELECT id FROM cottages WHERE code IN ('SPM-01', 'SPM-02') ORDER BY code").all().map((r) => r.id);
    const ok = await guest.post('/api/bookings/group', { stayType: 'overnight', ...stay, paymentPlan: 'on_arrival', units: [{ cottageId: ids[0], guests: 4 }, { cottageId: ids[1], guests: 4 }] });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.bookings.length, 2);
    assert.match(ok.body.bookings[0].notes, /Group booking \(2 units, 8 guests\)/);
    const again = await guest.post('/api/bookings/group', { stayType: 'overnight', ...stay, units: [{ cottageId: cottages.room, guests: 2 }, { cottageId: ids[1], guests: 4 }] });
    assert.equal(again.status, 409);
    const roomBooked = getDb().prepare('SELECT COUNT(*) AS n FROM bookings WHERE cottage_id = ?').get(cottages.room).n;
    assert.equal(roomBooked, 0, 'nothing was saved for the free room either');
    assert.equal((await guest.post('/api/bookings/group', { stayType: 'overnight', ...stay, units: [{ cottageId: ids[0], guests: 4 }] })).status, 400);
  });
});

describe('reservation queue and calendar', () => {
  test('pending reservations wait for approval; approve or decline them', async () => {
    const guest = await loginAs(base, 'guest');
    const a = await book(guest, { paymentPlan: 'on_arrival' });
    const b = await book(guest, { cottageId: cottages.room, guests: 2 });
    const staff = await loginAs(base, 'staff');
    assert.equal((await staff.get('/api/queue')).body.counts.reservations, 2);
    const ok = await staff.post(`/api/bookings/${a.body.booking.id}/approve`, {});
    assert.ok(ok.body.booking.approvedAt);
    assert.equal(ok.body.booking.status, 'pending', 'approval holds the unit; payment still confirms it');
    assert.equal((await staff.post(`/api/bookings/${b.body.booking.id}/decline`, {})).status, 400);
    const no = await staff.post(`/api/bookings/${b.body.booking.id}/decline`, { reason: 'Room under repair' });
    assert.equal(no.body.booking.status, 'cancelled');
    assert.equal((await staff.get('/api/queue')).body.counts.total, 0);
    await waitForEvents();
    const staffOnly = await (await loginAs(base, 'owner')).get('/api/activity?who=staff');
    assert.ok(staffOnly.body.activity.every((x) => ['staff', 'owner'].includes(x.actorRole)));
    assert.match(staffOnly.body.activity[0].message, /declined: Room under repair/);
  });

  test('calendar shows each unit with reserved and pending stays; guests get 403', async () => {
    const guest = await loginAs(base, 'guest');
    const stay = weekdayStay();
    await book(guest);
    getDb().prepare('UPDATE cottages SET is_active = 0 WHERE id = ?').run(cottages.room);
    const staff = await loginAs(base, 'staff');
    const cal = await staff.get(`/api/calendar?from=${stay.checkIn}&days=7`);
    assert.equal(cal.status, 200);
    assert.equal(cal.body.days.length, 7);
    assert.equal(cal.body.bookings[0].state, 'pending');
    assert.equal(cal.body.units.find((u) => u.id === cottages.room).active, false);
    assert.equal(cal.body.summary[0].pending, 1);
    assert.equal((await guest.get('/api/calendar')).status, 403);
  });
});
