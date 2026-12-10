// Accounts, password hashing and login tokens.
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { getDb } from '../db/index.js';
import {
  AuthError, ConflictError, ValidationError,
} from '../utils/errors.js';
import {
  requireString, requireEmail, optionalPhone,
} from '../utils/validate.js';
import { splitName, joinName } from '../utils/names.js';

const ROLES = ['owner', 'staff', 'guest'];
const TOKEN_TTL = '8h';
const SALT_ROUNDS = 10;

function jwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret && process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be set in production');
  }
  return secret || 'dev-only-secret-change-me';
}

function publicUser(row) {
  const fallback = splitName(row.name);
  return {
    id: row.id,
    name: row.name,
    firstName: row.first_name || fallback.firstName,
    lastName: row.last_name || fallback.lastName,
    email: row.email,
    phone: row.phone,
    role: row.role,
    createdAt: row.created_at,
  };
}

const NAME_PATTERN = /^[\p{L}][\p{L} .'-]*$/u; // letters, spaces, dots, apostrophes, dashes

function checkNamePart(body, field, label) {
  const value = requireString(body, field, label, { min: 1, max: 40 }).replace(/\s+/g, ' ');
  if (!NAME_PATTERN.test(value)) throw new ValidationError(`${label} can only have letters, spaces, dots, apostrophes and dashes`, { field });
  return value;
}

/**
 * Reads the name from a request. The sign-up form sends firstName and lastName;
 * older clients (and the owner's Users page) may send one full name instead.
 */
function readName(body) {
  if (body.firstName !== undefined || body.lastName !== undefined) {
    const firstName = checkNamePart(body, 'firstName', 'First name');
    const lastName = checkNamePart(body, 'lastName', 'Last name');
    return { firstName, lastName, name: joinName(firstName, lastName) };
  }
  const name = requireString(body, 'name', 'Full name', { min: 2, max: 80 });
  return { ...splitName(name), name };
}

/** Checks every sign-up field and that the email is not taken yet. */
function readNewUser(body) {
  const names = readName(body);
  const email = requireEmail(body);
  const phone = optionalPhone(body);
  const password = checkPassword(body.password);
  if (getDb().prepare('SELECT id FROM users WHERE email = ?').get(email)) {
    throw new ConflictError('An account with this email already exists');
  }
  return { ...names, email, phone, password };
}

/** Saves a user whose password is already hashed. */
function insertUser({ firstName, lastName, email, phone }, passwordHash, role) {
  const db = getDb();
  const result = db
    .prepare('INSERT INTO users (name, first_name, last_name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(joinName(firstName, lastName), firstName, lastName, email, phone, passwordHash, role);
  return publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(result.lastInsertRowid));
}

function checkPassword(password) {
  if (typeof password !== 'string' || password.length < 8) {
    throw new ValidationError('Password must be at least 8 characters', { field: 'password' });
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw new ValidationError('Password must have at least one letter and one number', { field: 'password' });
  }
  return password;
}

/** Creates a user. hash() returns a Promise, so this function is async. */
async function createUser(body, role = 'guest') {
  if (!ROLES.includes(role)) throw new ValidationError('Unknown role');
  const user = readNewUser(body);
  const hash = await bcrypt.hash(user.password, SALT_ROUNDS);
  return insertUser(user, hash, role);
}

async function login(body) {
  const email = requireEmail(body);
  if (typeof body.password !== 'string' || !body.password) throw new ValidationError('Password is required', { field: 'password' });
  const row = getDb().prepare('SELECT * FROM users WHERE email = ?').get(email);
  // Same message for "no such user" and "wrong password" so attackers cannot guess emails.
  const ok = row ? await bcrypt.compare(body.password, row.password_hash) : false;
  if (!ok) throw new AuthError('Email or password is incorrect');
  return publicUser(row);
}

function signToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, jwtSecret(), { expiresIn: TOKEN_TTL });
}

/** Reads the token and loads the current user, or returns null. */
function userFromToken(token) {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, jwtSecret());
    const row = getDb().prepare('SELECT * FROM users WHERE id = ?').get(payload.sub);
    return row ? publicUser(row) : null;
  } catch {
    return null;
  }
}

export {
  ROLES, createUser, readName, readNewUser, insertUser, jwtSecret, login, signToken, userFromToken, publicUser, checkPassword, SALT_ROUNDS,
};
