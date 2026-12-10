// Booking domain model. Wraps one row of the bookings table and holds the
// rules about what may happen to a booking next (status changes).

import { diffDays } from '../utils/dates.js';
import { ConflictError } from '../utils/errors.js';

const STATUSES = ['pending', 'confirmed', 'checked_in', 'checked_out', 'cancelled'];
const DOWN_PAYMENT_RATE = 0.3; // 30% down payment confirms a booking

class Booking {
  // Private field: the status can only change through the methods below,
  // never by assigning booking.status = '...' from outside.
  #status;

  constructor(row) {
    this.id = row.id;
    this.ref = row.ref;
    this.guestId = row.guest_id;
    this.cottageId = row.cottage_id;
    this.checkIn = row.check_in;
    this.checkOut = row.check_out;
    this.stayType = row.stay_type;
    this.guests = row.guests;
    this.totalAmount = row.total_amount;
    this.amountPaid = row.amount_paid || 0;
    this.#status = row.status;
  }

  get status() {
    return this.#status;
  }

  /** Nights for an overnight stay; a day trip counts as 1 day. */
  get length() {
    return diffDays(this.checkIn, this.checkOut);
  }

  get downPaymentRequired() {
    return Booking.computeDownPayment(this.totalAmount);
  }

  get balance() {
    return Math.max(this.totalAmount - this.amountPaid, 0);
  }

  get isFullyPaid() {
    return this.balance === 0;
  }

  static computeDownPayment(total) {
    return Math.ceil(total * DOWN_PAYMENT_RATE);
  }

  /** After a payment is recorded, a pending booking becomes confirmed once the down payment is met. */
  applyPayment(amount) {
    if (this.#status === 'cancelled' || this.#status === 'checked_out') {
      throw new ConflictError(`Cannot take a payment for a ${this.#status.replace('_', ' ')} booking`);
    }
    if (amount > this.balance) {
      throw new ConflictError(`Payment of ₱${amount} is more than the balance of ₱${this.balance}`);
    }
    this.amountPaid += amount;
    if (this.#status === 'pending' && this.amountPaid >= this.downPaymentRequired) {
      this.#status = 'confirmed';
    }
    return this.#status;
  }

  checkInOn(today) {
    if (this.#status !== 'confirmed') {
      const reason = this.#status === 'pending' ? 'the down payment has not been paid yet' : `it is ${this.#status.replace('_', ' ')}`;
      throw new ConflictError(`Cannot check in: ${reason}`);
    }
    if (today < this.checkIn) throw new ConflictError(`Cannot check in before ${this.checkIn}`);
    if (today >= this.checkOut && this.stayType === 'overnight') {
      throw new ConflictError('Cannot check in: the stay dates have already passed');
    }
    this.#status = 'checked_in';
    return this.#status;
  }

  checkOutNow() {
    if (this.#status !== 'checked_in') throw new ConflictError('Only checked-in guests can check out');
    if (!this.isFullyPaid) throw new ConflictError(`Collect the remaining balance of ₱${this.balance} before check-out`);
    this.#status = 'checked_out';
    return this.#status;
  }

  cancel() {
    if (this.#status === 'checked_in' || this.#status === 'checked_out') {
      throw new ConflictError(`Cannot cancel a booking that is ${this.#status.replace('_', ' ')}`);
    }
    if (this.#status === 'cancelled') throw new ConflictError('Booking is already cancelled');
    this.#status = 'cancelled';
    return this.#status;
  }

  canBeEdited() {
    return this.#status === 'pending' || this.#status === 'confirmed';
  }
}

export { Booking, STATUSES, DOWN_PAYMENT_RATE };
