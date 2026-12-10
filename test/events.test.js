// The booking EventEmitter and its fs.appendFile callback listener.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

process.env.LOG_DIR = await fs.mkdtemp(path.join(os.tmpdir(), 'kubostay-log-'));
const { bookingEvents, emitBookingEvent, auditLogPath } = await import('../src/services/events.js');

test('emitting a booking event writes a line to the audit log', async () => {
  const written = once(bookingEvents, 'audit:written'); // resolves when the callback has run
  emitBookingEvent('booking.created', { ref: 'KS-TEST1' }, { role: 'guest', id: 7 }, 'NIPA-01 2026-12-14');
  await written;
  const log = await fs.readFile(auditLogPath(), 'utf8');
  assert.match(log, /booking\.created KS-TEST1 by guest#7 NIPA-01 2026-12-14/);
});
