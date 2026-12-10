// User management for the owner (and walk-in guest accounts for staff).
import { getDb } from '../db/index.js';
import {
  createUser, publicUser, readName, ROLES,
} from './authService.js';
import {
  ForbiddenError, NotFoundError, ConflictError, ValidationError,
} from '../utils/errors.js';
import { requireEmail, optionalPhone } from '../utils/validate.js';

function listUsers({ role, q, limit } = {}) {
  const where = [];
  const params = [];
  if (role) {
    if (!ROLES.includes(role)) throw new ValidationError(`Role must be one of: ${ROLES.join(', ')}`);
    where.push('role = ?');
    params.push(role);
  }
  if (q) {
    where.push('(name LIKE ? OR email LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }
  const max = Math.min(Math.max(Number(limit) || 200, 1), 500);
  const sql = `SELECT * FROM users ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY role, name LIMIT ?`;
  return getDb().prepare(sql).all(...params, max).map(publicUser);
}

async function createUserAs(actor, body, role) {
  if (!ROLES.includes(role)) throw new ValidationError(`Role must be one of: ${ROLES.join(', ')}`);
  if (actor.role === 'staff' && role !== 'guest') throw new ForbiddenError('Front desk staff can only add guest accounts');
  return createUser(body, role);
}

function updateUser(id, body) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!row) throw new NotFoundError('User');
  const merged = { email: row.email, phone: row.phone, ...body };
  if (merged.firstName === undefined && merged.lastName === undefined && merged.name === undefined) merged.name = row.name;
  const { name, firstName, lastName } = readName(merged);
  const email = requireEmail(merged);
  const phone = optionalPhone(merged);
  const clash = db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(email, id);
  if (clash) throw new ConflictError('Another account already uses this email');
  db.prepare('UPDATE users SET name = ?, first_name = ?, last_name = ?, email = ?, phone = ? WHERE id = ?').run(name, firstName, lastName, email, phone, id);
  return publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id));
}

function deleteUser(actor, id) {
  if (actor.id === id) throw new ConflictError('You cannot delete your own account');
  const db = getDb();
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!row) throw new NotFoundError('User');
  const used = db.prepare('SELECT COUNT(*) AS n FROM bookings WHERE guest_id = ? OR created_by = ?').get(id, id).n
    + db.prepare('SELECT COUNT(*) AS n FROM payments WHERE received_by = ?').get(id).n;
  if (used > 0) throw new ConflictError('This account has bookings or payments on record and cannot be deleted');
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
}

export { listUsers, createUserAs, updateUser, deleteUser };
