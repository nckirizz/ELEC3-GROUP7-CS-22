import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidDate, addDays, diffDays, eachDate, dayOfWeek, todayInManila, rangesOverlap,
} from '../src/utils/dates.js';

describe('date helpers', () => {
  test('accepts real calendar dates', () => {
    assert.equal(isValidDate('2026-12-11'), true);
  });

  test('rejects impossible dates and wrong formats', () => {
    assert.equal(isValidDate('2026-02-30'), false);
    assert.equal(isValidDate('12/11/2026'), false);
    assert.equal(isValidDate(''), false);
    assert.equal(isValidDate(20261211), false);
  });

  test('boundary: Feb 29 only exists in leap years', () => {
    assert.equal(isValidDate('2028-02-29'), true);
    assert.equal(isValidDate('2027-02-29'), false);
  });

  test('addDays crosses month and year ends', () => {
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  });

  test('diffDays and eachDate treat the end as exclusive', () => {
    assert.equal(diffDays('2026-12-24', '2026-12-26'), 2);
    assert.deepEqual(eachDate('2026-12-24', '2026-12-26'), ['2026-12-24', '2026-12-25']);
    assert.deepEqual(eachDate('2026-12-24', '2026-12-24'), []);
  });

  test('dayOfWeek: Dec 11 2026 is a Friday', () => {
    assert.equal(dayOfWeek('2026-12-11'), 5);
  });

  test('todayInManila uses Manila time, not the server clock', () => {
    // 20:00 UTC on Dec 10 is already Dec 11 in Manila (UTC+8)
    assert.equal(todayInManila(new Date('2026-12-10T20:00:00Z')), '2026-12-11');
  });

  test('ranges that only touch do not overlap (checkout day = next check-in)', () => {
    assert.equal(rangesOverlap('2026-12-10', '2026-12-12', '2026-12-12', '2026-12-13'), false);
    assert.equal(rangesOverlap('2026-12-10', '2026-12-12', '2026-12-11', '2026-12-13'), true);
  });
});
