// Sign-up with a one-time code (OTP) sent to the guest's email.
//  1. startSignup: checks the form, saves it with a hashed 6-digit code, emails the code.
//  2. verifySignup: checks the code and only then creates the account.
// Rules: the code expires after 10 minutes, 5 wrong tries cancel it,
// and a new code can be sent at most once every 30 seconds.

import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { getDb } from '../db/index.js';
import {
  readNewUser, insertUser, SALT_ROUNDS, jwtSecret,
} from './authService.js';
import { mailService } from './mailer.js';
import { requireEmail } from '../utils/validate.js';
import {
  ValidationError, TooManyRequestsError, ConflictError,
} from '../utils/errors.js';

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_AFTER_MS = 30 * 1000;
const MAX_ATTEMPTS = 5;

const hashCode = (email, code) => crypto.createHmac('sha256', jwtSecret()).update(`${email}:${code}`).digest('hex');
const newCode = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');

async function deliver(row, code) {
  const mode = mailService.mode();
  if (mode === 'email') {
    await mailService.send({
      to: row.email,
      toName: `${row.first_name} ${row.last_name}`,
      subject: `${code} is your KuboStay code`,
      text: `Hi ${row.first_name},\n\nYour KuboStay sign-up code is ${code}. It expires in 10 minutes.\n\nIf you did not sign up, you can ignore this email.`,
      html: `<p>Hi ${row.first_name},</p><p>Your KuboStay sign-up code is</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${code}</p><p>It expires in 10 minutes. If you did not sign up, you can ignore this email.</p>`,
    });
    return { delivery: 'email' };
  }
  // Demo mode (no email service set up): the code is returned so the screen can show it.
  console.log(`[signup] DEMO code for ${row.email}: ${code}`);
  return { delivery: 'demo', demoCode: code };
}

function publicState(row, extra) {
  return {
    email: row.email,
    expiresInSeconds: Math.round((row.expires_at - Date.now()) / 1000),
    resendInSeconds: Math.max(0, Math.ceil((row.sent_at + RESEND_AFTER_MS - Date.now()) / 1000)),
    ...extra,
  };
}

async function startSignup(body) {
  const user = readNewUser(body); // validation + "email already used" check
  const passwordHash = await bcrypt.hash(user.password, SALT_ROUNDS);
  const db = getDb();
  const existing = db.prepare('SELECT sent_at FROM signup_codes WHERE email = ?').get(user.email);
  if (existing && Date.now() - existing.sent_at < RESEND_AFTER_MS) {
    throw new TooManyRequestsError('A code was just sent. Please wait a few seconds before asking again.');
  }
  const code = newCode();
  const now = Date.now();
  db.prepare(`INSERT OR REPLACE INTO signup_codes
      (email, first_name, last_name, phone, password_hash, code_hash, attempts, expires_at, sent_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
    .run(user.email, user.firstName, user.lastName, user.phone, passwordHash, hashCode(user.email, code), now + CODE_TTL_MS, now);
  const row = db.prepare('SELECT * FROM signup_codes WHERE email = ?').get(user.email);
  try {
    return publicState(row, await deliver(row, code));
  } catch (err) {
    db.prepare('DELETE FROM signup_codes WHERE email = ?').run(user.email); // let them try again right away
    throw err;
  }
}

function pendingRow(email) {
  const row = getDb().prepare('SELECT * FROM signup_codes WHERE email = ?').get(email);
  if (!row) throw new ValidationError('No sign-up is waiting for this email. Please fill in the form again.', { field: 'email' });
  return row;
}

async function resendCode(body) {
  const email = requireEmail(body);
  const row = pendingRow(email);
  if (Date.now() - row.sent_at < RESEND_AFTER_MS) {
    throw new TooManyRequestsError('Please wait a few seconds before asking for a new code.', { resendInSeconds: publicState(row).resendInSeconds });
  }
  const code = newCode();
  const now = Date.now();
  getDb().prepare('UPDATE signup_codes SET code_hash = ?, attempts = 0, expires_at = ?, sent_at = ? WHERE email = ?')
    .run(hashCode(email, code), now + CODE_TTL_MS, now, email);
  const fresh = pendingRow(email);
  return publicState(fresh, await deliver(fresh, code));
}

function verifySignup(body) {
  const email = requireEmail(body);
  const code = String(body.code ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) throw new ValidationError('Enter the 6-digit code', { field: 'code' });
  const db = getDb();
  const row = pendingRow(email);
  if (Date.now() > row.expires_at) {
    throw new ValidationError('This code has expired. Tap "Send a new code".', { field: 'code', expired: true });
  }
  const expected = Buffer.from(row.code_hash, 'hex');
  const given = Buffer.from(hashCode(email, code), 'hex');
  if (!crypto.timingSafeEqual(expected, given)) {
    const attempts = row.attempts + 1;
    if (attempts >= MAX_ATTEMPTS) {
      db.prepare('DELETE FROM signup_codes WHERE email = ?').run(email);
      throw new TooManyRequestsError('Too many wrong codes. Please fill in the form again.', { restart: true });
    }
    db.prepare('UPDATE signup_codes SET attempts = ? WHERE email = ?').run(attempts, email);
    throw new ValidationError(`Wrong code. ${MAX_ATTEMPTS - attempts} tries left.`, { field: 'code', triesLeft: MAX_ATTEMPTS - attempts });
  }
  // Someone may have registered this email (e.g. at the front desk) while the code was pending.
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
    db.prepare('DELETE FROM signup_codes WHERE email = ?').run(email);
    throw new ConflictError('An account with this email already exists');
  }
  const user = insertUser({ firstName: row.first_name, lastName: row.last_name, email, phone: row.phone }, row.password_hash, 'guest');
  db.prepare('DELETE FROM signup_codes WHERE email = ?').run(email);
  return user;
}

export {
  startSignup, resendCode, verifySignup, CODE_TTL_MS, RESEND_AFTER_MS, MAX_ATTEMPTS,
};
