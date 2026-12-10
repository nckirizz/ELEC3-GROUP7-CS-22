// Small input-checking helpers used by every POST/PUT route.
import { ValidationError } from './errors.js';
import { isValidDate } from './dates.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PH_MOBILE_PATTERN = /^(09|\+639)\d{9}$/;

function requireString(body, field, label, { min = 1, max = 120 } = {}) {
  const raw = body[field];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new ValidationError(`${label} is required`, { field });
  }
  const value = raw.trim();
  if (value.length < min) throw new ValidationError(`${label} must be at least ${min} characters`, { field });
  if (value.length > max) throw new ValidationError(`${label} must be at most ${max} characters`, { field });
  return value;
}

function optionalString(body, field, label, { max = 500 } = {}) {
  const raw = body[field];
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') throw new ValidationError(`${label} must be text`, { field });
  const value = raw.trim();
  if (value.length > max) throw new ValidationError(`${label} must be at most ${max} characters`, { field });
  return value;
}

function requireEmail(body, field = 'email') {
  const value = requireString(body, field, 'Email', { max: 160 }).toLowerCase();
  if (!EMAIL_PATTERN.test(value)) throw new ValidationError('Email address is not valid', { field });
  return value;
}

function optionalPhone(body, field = 'phone') {
  const raw = optionalString(body, field, 'Mobile number', { max: 20 });
  if (raw === null) return null;
  const value = raw.replace(/[\s-]/g, '');
  if (!PH_MOBILE_PATTERN.test(value)) {
    throw new ValidationError('Mobile number must look like 09171234567', { field });
  }
  return value;
}

function requireNumber(body, field, label, { min = -Infinity, max = Infinity, integer = false } = {}) {
  const raw = body[field];
  if (raw === undefined || raw === null || raw === '') throw new ValidationError(`${label} is required`, { field });
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new ValidationError(`${label} must be a number`, { field });
  if (integer && !Number.isInteger(value)) throw new ValidationError(`${label} must be a whole number`, { field });
  if (value < min) throw new ValidationError(`${label} must be at least ${min}`, { field });
  if (value > max) throw new ValidationError(`${label} must be at most ${max}`, { field });
  return value;
}

function requireDate(body, field, label) {
  const value = body[field];
  if (!value) throw new ValidationError(`${label} is required`, { field });
  if (!isValidDate(value)) throw new ValidationError(`${label} must be a real date (YYYY-MM-DD)`, { field });
  return value;
}

function requireOneOf(body, field, label, allowed) {
  const value = body[field];
  if (!allowed.includes(value)) {
    throw new ValidationError(`${label} must be one of: ${allowed.join(', ')}`, { field });
  }
  return value;
}

function requireId(value, label = 'ID') {
  const id = Number(value);
  if (!Number.isInteger(id) || id < 1) throw new ValidationError(`${label} must be a positive whole number`);
  return id;
}

export {
  requireString,
  optionalString,
  requireEmail,
  optionalPhone,
  requireNumber,
  requireDate,
  requireOneOf,
  requireId,
};
