import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Booking } from '../src/models/Booking.js';
import {
  ConflictError, ValidationError, AuthError, ForbiddenError, NotFoundError, BookingConflictError, ExternalServiceError, AppError,
} from '../src/utils/errors.js';

function makeBooking(overrides = {}) {
  return new Booking({
    id: 1, ref: 'KS-TEST', guest_id: 3, cottage_id: 1, check_in: '2026-12-14', check_out: '2026-12-16',
    stay_type: 'overnight', guests: 4, total_amount: 3600, amount_paid: 0, status: 'pending', ...overrides,
  });
}

describe('Booking model', () => {
  test('computes length, down payment and balance', () => {
    const b = makeBooking({ amount_paid: 500 });
    assert.equal(b.length, 2);
    assert.equal(b.downPaymentRequired, 1080);
    assert.equal(b.balance, 3100);
  });

  test('down payment rounds up to the next peso', () => {
    assert.equal(Booking.computeDownPayment(1001), 301);
  });

  test('a partial payment keeps the booking pending', () => {
    assert.equal(makeBooking().applyPayment(500), 'pending');
  });

  test('boundary: paying exactly 30% confirms the booking', () => {
    assert.equal(makeBooking().applyPayment(1080), 'confirmed');
  });

  test('paying more than the balance is refused', () => {
    assert.throws(() => makeBooking().applyPayment(3601), ConflictError);
  });

  test('no payments on a cancelled booking', () => {
    assert.throws(() => makeBooking({ status: 'cancelled' }).applyPayment(100), /cancelled/);
  });

  test('check-in needs the down payment first', () => {
    assert.throws(() => makeBooking().checkInOn('2026-12-14'), /down payment/);
  });

  test('check-in is refused before the check-in date', () => {
    assert.throws(() => makeBooking({ status: 'confirmed' }).checkInOn('2026-12-13'), /before/);
  });

  test('check-in on the day works', () => {
    assert.equal(makeBooking({ status: 'confirmed' }).checkInOn('2026-12-14'), 'checked_in');
  });

  test('check-out is refused while a balance remains', () => {
    assert.throws(() => makeBooking({ status: 'checked_in', amount_paid: 1080 }).checkOutNow(), /remaining balance/);
  });

  test('check-out works when fully paid', () => {
    assert.equal(makeBooking({ status: 'checked_in', amount_paid: 3600 }).checkOutNow(), 'checked_out');
  });

  test('cannot cancel a guest who is already checked in', () => {
    assert.throws(() => makeBooking({ status: 'checked_in' }).cancel(), ConflictError);
  });

  test('status is private and cannot be overwritten from outside', () => {
    const b = makeBooking();
    assert.throws(() => { b.status = 'checked_out'; }, TypeError); // ES modules are always strict mode
    assert.equal(b.status, 'pending');
  });
});

describe('custom errors', () => {
  const cases = [
    [ValidationError, 400], [AuthError, 401], [ForbiddenError, 403], [NotFoundError, 404],
    [BookingConflictError, 409], [ConflictError, 409],
  ];
  for (const [ErrorClass, status] of cases) {
    test(`${ErrorClass.name} has status ${status} and extends AppError`, () => {
      const err = new ErrorClass('Something');
      assert.ok(err instanceof AppError);
      assert.ok(err instanceof Error);
      assert.equal(err.status, status);
      assert.ok('error' in err.toJSON());
    });
  }

  test('ExternalServiceError is a 503 with the service name', () => {
    const err = new ExternalServiceError('Weather API');
    assert.equal(err.status, 503);
    assert.equal(err.service, 'Weather API');
    assert.match(err.message, /not available/);
  });

  test('details are included only when given', () => {
    assert.deepEqual(new ValidationError('Bad', { field: 'email' }).toJSON(), { error: 'Bad', details: { field: 'email' } });
    assert.deepEqual(new ValidationError('Bad').toJSON(), { error: 'Bad' });
  });
});
