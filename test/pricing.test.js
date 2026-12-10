import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { RateRule, WeekendRule, HolidayRule } from '../src/models/RateRule.js';
import { quoteStay as realQuote, MAX_NIGHTS, DEFAULT_RULES } from '../src/services/pricing.js';

// Fixed rules (weekend +20%, holiday +30%, no entrance fee) so these tests do
// not depend on the rates saved in whatever database is open.
const quoteStay = (args) => realQuote({ rules: DEFAULT_RULES, fees: { day: 0, overnight: 0 }, ...args });
import { ValidationError } from '../src/utils/errors.js';

const hut = { id: 1, day_rate: 800, overnight_rate: 1800 };

describe('rate rules (classes, inheritance, polymorphism)', () => {
  test('RateRule is a base class and cannot be used directly', () => {
    assert.throws(() => new RateRule('x', 1.1), TypeError);
  });

  test('a subclass that forgets appliesTo() fails loudly', () => {
    class BrokenRule extends RateRule {}
    assert.throws(() => new BrokenRule('Broken', 1.1).appliesTo('2026-12-11'), /must override appliesTo/);
  });

  test('WeekendRule: Friday and Saturday nights for overnight stays', () => {
    const rule = new WeekendRule();
    assert.equal(rule.appliesTo('2026-12-11', { stayType: 'overnight' }), true); // Fri
    assert.equal(rule.appliesTo('2026-12-13', { stayType: 'overnight' }), false); // Sun night
  });

  test('WeekendRule: Saturday and Sunday for day use', () => {
    const rule = new WeekendRule();
    assert.equal(rule.appliesTo('2026-12-13', { stayType: 'day' }), true); // Sun
    assert.equal(rule.appliesTo('2026-12-11', { stayType: 'day' }), false); // Fri
  });

  test('HolidayRule uses the holiday set', () => {
    const rule = new HolidayRule();
    assert.equal(rule.appliesTo('2026-12-25', { holidays: new Set(['2026-12-25']) }), true);
    assert.equal(rule.appliesTo('2026-12-24', { holidays: new Set(['2026-12-25']) }), false);
  });

  test('inherited apply() and label() work the same for every rule', () => {
    const rules = [new WeekendRule(1.2), new HolidayRule(1.3)];
    assert.deepEqual(rules.map((r) => r.apply(1000)), [1200, 1300]);
    assert.deepEqual(rules.map((r) => r.label()), ['Weekend rate (+20%)', 'Holiday rate (+30%)']);
  });
});

describe('quoteStay', () => {
  test('positive: weekday nights cost the regular rate', () => {
    const q = quoteStay({ cottage: hut, checkIn: '2026-12-14', checkOut: '2026-12-16', stayType: 'overnight' });
    assert.equal(q.total, 3600);
    assert.equal(q.downPayment, 1080);
    assert.ok(q.lines.every((l) => l.rule === 'Regular rate'));
  });

  test('a Friday night gets the weekend rate', () => {
    const q = quoteStay({ cottage: hut, checkIn: '2026-12-11', checkOut: '2026-12-12', stayType: 'overnight' });
    assert.equal(q.total, 2160);
  });

  test('holiday beats weekend when both apply (highest surcharge wins)', () => {
    // Dec 25, 2026 is a Friday and Christmas
    const q = quoteStay({
      cottage: hut, checkIn: '2026-12-25', checkOut: '2026-12-26', stayType: 'overnight', holidays: new Set(['2026-12-25']),
    });
    assert.equal(q.lines[0].rule, 'Holiday rate (+30%)');
    assert.equal(q.total, 2340);
  });

  test('day use uses the day rate for one date', () => {
    const q = quoteStay({ cottage: hut, checkIn: '2026-12-14', checkOut: '2026-12-15', stayType: 'day' });
    assert.equal(q.total, 800);
    assert.equal(q.length, 1);
  });

  test('negative: check-out before check-in is rejected', () => {
    assert.throws(() => quoteStay({ cottage: hut, checkIn: '2026-12-15', checkOut: '2026-12-14', stayType: 'overnight' }), ValidationError);
  });

  test('negative: day use longer than one day is rejected', () => {
    assert.throws(() => quoteStay({ cottage: hut, checkIn: '2026-12-14', checkOut: '2026-12-16', stayType: 'day' }), /one date only/);
  });

  test('boundary: exactly the maximum nights is allowed, one more is not', () => {
    assert.equal(quoteStay({ cottage: hut, checkIn: '2027-01-04', checkOut: '2027-01-18', stayType: 'overnight' }).length, MAX_NIGHTS);
    assert.throws(() => quoteStay({ cottage: hut, checkIn: '2027-01-04', checkOut: '2027-01-19', stayType: 'overnight' }), /limited to/);
  });
});
