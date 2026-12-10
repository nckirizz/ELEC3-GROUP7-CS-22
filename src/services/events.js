// Booking events. Services emit an event when something important happens
// (booking created, payment received, check-in...). A listener writes each
// event to logs/audit.log using fs.appendFile with a callback, the classic
// Node.js callback style: Node calls our function when the write finishes.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const bookingEvents = new EventEmitter();

export function auditLogPath() {
  return path.join(process.env.LOG_DIR || path.join(__dirname, '..', '..', 'logs'), 'audit.log');
}

function writeAuditLine(event) {
  const file = auditLogPath();
  const line = `${new Date().toISOString()} ${event.type} ${event.ref || ''} by ${event.by || 'system'} ${event.detail || ''}\n`;
  fs.mkdir(path.dirname(file), { recursive: true }, (mkdirErr) => {
    if (mkdirErr) return console.warn('Audit log folder error:', mkdirErr.message);
    // Callback API: the request is not blocked while the file is written.
    return fs.appendFile(file, line, (err) => {
      if (err) console.warn('Audit log write failed:', err.message);
      bookingEvents.emit('audit:written', event);
    });
  });
}

bookingEvents.on('booking', writeAuditLine);

/** Small helper so services do not repeat the event shape. */
export function emitBookingEvent(type, booking, actor, detail = '', extra = {}) {
  bookingEvents.emit('booking', {
    type, ref: booking?.ref, by: actor ? `${actor.role}#${actor.id}` : 'system', detail,
    booking, actorId: actor?.id ?? null, ...extra,
  });
}
