// Cottage and room catalog.
import { getDb } from '../db/index.js';
import { cottageImageUrl } from '../utils/images.js';
import { NotFoundError, ConflictError, ValidationError } from '../utils/errors.js';
import {
  requireString, optionalString, requireNumber, requireOneOf,
} from '../utils/validate.js';

const TYPES = ['cottage', 'room', 'pavilion'];
const STAY_OPTIONS = ['day', 'overnight', 'both'];

function cottageJson(row) {
  return {
    id: row.id,
    imageUrl: cottageImageUrl(row.category || row.name, row.type),
    code: row.code,
    name: row.name,
    category: row.category || row.name,
    unitNo: row.unit_no,
    type: row.type,
    capacity: row.capacity,
    dayRate: row.day_rate,
    overnightRate: row.overnight_rate,
    description: row.description,
    isActive: Boolean(row.is_active),
    stayOptions: row.stay_options || 'both',
  };
}

function listCottages({ type, includeInactive = false } = {}) {
  const where = [];
  const params = [];
  if (!includeInactive) where.push('is_active = 1');
  if (type) {
    if (!TYPES.includes(type)) throw new ValidationError(`Type must be one of: ${TYPES.join(', ')}`);
    where.push('type = ?');
    params.push(type);
  }
  const sql = `SELECT * FROM cottages ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY type, capacity, category, unit_no, code`;
  return getDb().prepare(sql).all(...params).map(cottageJson);
}

function getCottage(id) {
  const row = getDb().prepare('SELECT * FROM cottages WHERE id = ?').get(id);
  if (!row) throw new NotFoundError('Cottage');
  return cottageJson(row);
}

function readInput(body, existing = {}) {
  const merged = { ...existing, ...body };
  const dayRate = requireNumber(merged, 'dayRate', 'Day rate', { min: 0, max: 100000, integer: true });
  const overnightRate = requireNumber(merged, 'overnightRate', 'Overnight rate', { min: 0, max: 100000, integer: true });
  if (overnightRate < dayRate) throw new ValidationError('Overnight rate should not be lower than the day rate', { field: 'overnightRate' });
  return {
    code: requireString(merged, 'code', 'Code', { max: 12 }).toUpperCase(),
    name: requireString(merged, 'name', 'Name', { min: 2, max: 60 }),
    category: optionalString(merged, 'category', 'Category', { max: 40 }) || '',
    unitNo: merged.unitNo === undefined || merged.unitNo === '' ? 1 : requireNumber(merged, 'unitNo', 'Unit number', { min: 1, max: 999, integer: true }),
    type: requireOneOf(merged, 'type', 'Type', TYPES),
    capacity: requireNumber(merged, 'capacity', 'Capacity', { min: 1, max: 100, integer: true }),
    dayRate,
    overnightRate,
    description: optionalString(merged, 'description', 'Description', { max: 300 }),
    isActive: merged.isActive === undefined ? true : Boolean(merged.isActive),
    stayOptions: merged.stayOptions === undefined || merged.stayOptions === ''
      ? (merged.type === 'room' ? 'overnight' : merged.type === 'cottage' ? 'day' : 'both')
      : requireOneOf(merged, 'stayOptions', 'Stay type', STAY_OPTIONS),
  };
}

function createCottage(body) {
  const c = readInput(body);
  const db = getDb();
  if (db.prepare('SELECT id FROM cottages WHERE code = ?').get(c.code)) throw new ConflictError(`Code ${c.code} is already used`);
  const result = db
    .prepare('INSERT INTO cottages (code, name, category, unit_no, type, capacity, day_rate, overnight_rate, description, is_active, stay_options) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(c.code, c.name, c.category, c.unitNo, c.type, c.capacity, c.dayRate, c.overnightRate, c.description, c.isActive ? 1 : 0, c.stayOptions);
  return getCottage(result.lastInsertRowid);
}

function updateCottage(id, body) {
  const existing = getCottage(id);
  const c = readInput(body, existing);
  const db = getDb();
  const clash = db.prepare('SELECT id FROM cottages WHERE code = ? AND id != ?').get(c.code, id);
  if (clash) throw new ConflictError(`Code ${c.code} is already used`);
  db.prepare('UPDATE cottages SET code = ?, name = ?, category = ?, unit_no = ?, type = ?, capacity = ?, day_rate = ?, overnight_rate = ?, description = ?, is_active = ?, stay_options = ? WHERE id = ?')
    .run(c.code, c.name, c.category, c.unitNo, c.type, c.capacity, c.dayRate, c.overnightRate, c.description, c.isActive ? 1 : 0, c.stayOptions, id);
  return getCottage(id);
}

/** A cottage with bookings is kept for the records; only unused cottages can be deleted. */
function deleteCottage(id) {
  getCottage(id);
  const used = getDb().prepare('SELECT COUNT(*) AS n FROM bookings WHERE cottage_id = ?').get(id).n;
  if (used > 0) throw new ConflictError(`This cottage has ${used} booking(s). Set it to inactive instead of deleting it.`);
  getDb().prepare('DELETE FROM cottages WHERE id = ?').run(id);
}

export { listCottages, getCottage, createCottage, updateCottage, deleteCottage, TYPES };
