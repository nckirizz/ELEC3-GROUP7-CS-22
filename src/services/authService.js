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
  return { id: row.id, name: row.name, email: row.email, phone: row.phone, role: row.role, createdAt: row.created_at };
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
  const name = requireString(body, 'name', 'Full name', { min: 2, max: 80 });
  const email = requireEmail(body);
  const phone = optionalPhone(body);
  const password = checkPassword(body.password);

  const db = getDb();
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
    throw new ConflictError('An account with this email already exists');
  }
  const hash = await bcrypt.hash(password, SALT_ROUNDS);
  const result = db
    .prepare('INSERT INTO users (name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, ?)')
    .run(name, email, phone, hash, role);
  return publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(result.lastInsertRowid));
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
  ROLES, createUser, login, signToken, userFromToken, publicUser, checkPassword, SALT_ROUNDS,
};
