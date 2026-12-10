// The SAME booking checks run against both versions.
// Expected: the engineered version passes all; the AI slop version fails most.
// Run with: npm run test:slop   (not part of npm test on purpose)
import { describe, test, before, after, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  setupDb, mockNoHolidays, loginAs, weekdayStay, startServer, client,
} from '../test/helpers.js';
import { todayInManila, addDays } from '../src/utils/dates.js';

const require = createRequire(import.meta.url);
const slop = require('./server.cjs');

const versions = {
  engineered: {
    async start() { return startServer(); },
    async reset(base) {
      const { cottages } = await setupDb();
      mockNoHolidays();
      return { cottageId: cottages.room, guest: await loginAs(base, 'guest'), anonymous: client(base), extra: { stayType: 'overnight' } };
    },
  },
  'ai-slop': {
    async start() { return startServer(slop.app); },
    async reset(base) {
      slop._reset();
      const c = client(base); // the slop has no login at all
      return { cottageId: 1, guest: c, anonymous: c, extra: { name: 'Gina Guest' } };
    },
  },
};

for (const [name, version] of Object.entries(versions)) {
  describe(`${name} version`, () => {
    let srv;
    let v;
    const stay = weekdayStay();
    before(async () => { srv = await version.start(); });
    after(() => srv.close());
    beforeEach(async () => { v = await version.reset(srv.baseUrl); });
    afterEach(() => mock.restoreAll());

    const book = (who, more = {}) => v[who].post('/api/bookings', { cottageId: v.cottageId, guests: 2, ...stay, ...v.extra, ...more });

    test('valid booking returns 201 Created', async () => {
      assert.equal((await book('guest')).status, 201);
    });
    test('blocks a double booking with 409', async () => {
      await book('guest');
      assert.equal((await book('guest')).status, 409);
    });
    test('rejects a missing check-in date with 400', async () => {
      assert.equal((await book('guest', { checkIn: '' })).status, 400);
    });
    test('rejects check-out before check-in with 400', async () => {
      assert.equal((await book('guest', { checkIn: stay.checkOut, checkOut: stay.checkIn })).status, 400);
    });
    test('rejects more guests than the cottage holds with 400', async () => {
      assert.equal((await book('guest', { guests: 50 })).status, 400);
    });
    test('rejects a date in the past with 400', async () => {
      assert.equal((await book('guest', { checkIn: addDays(todayInManila(), -3), checkOut: addDays(todayInManila(), -2) })).status, 400);
    });
    test('unknown cottage gives 404, not a crash', async () => {
      assert.equal((await book('guest', { cottageId: 999 })).status, 404);
    });
    test('booking requires login (401)', async () => {
      assert.equal((await book('anonymous')).status, 401);
    });
    test('errors use one JSON format { error }', async () => {
      const res = await book('guest', { guests: 'many' });
      assert.equal(typeof res.body?.error, 'string');
    });
    test('new bookings stay pending until the down payment is paid', async () => {
      const res = await book('guest');
      assert.equal(res.body?.booking?.status, 'pending');
    });
  });
}
