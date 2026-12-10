// Request handling for sign-up, login and logout.
import * as auth from '../services/authService.js';
import * as signup from '../services/signupService.js';
import { emitBookingEvent } from '../services/events.js';
import { COOKIE_NAME } from '../middleware/auth.js';

function setLoginCookie(res, user) {
  res.cookie(COOKIE_NAME, auth.signToken(user), {
    httpOnly: true, // JavaScript in the browser cannot read it
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 8 * 60 * 60 * 1000,
  });
}

/** Step 1 of sign-up: checks the form and sends a 6-digit code (202 = waiting for the code). */
export async function register(req, res) {
  res.status(202).json(await signup.startSignup(req.body || {}));
}

/** Step 2 of sign-up: the right code creates the account and logs the guest in. */
export function verifyRegistration(req, res) {
  const user = signup.verifySignup(req.body || {});
  emitBookingEvent('user.registered', null, user, user.email, { name: user.name });
  setLoginCookie(res, user);
  res.status(201).json({ user });
}

export async function resendCode(req, res) {
  res.json(await signup.resendCode(req.body || {}));
}

export async function login(req, res) {
  const user = await auth.login(req.body || {});
  setLoginCookie(res, user);
  res.json({ user });
}

export function logout(req, res) {
  res.clearCookie(COOKIE_NAME);
  res.status(204).end();
}

/** Returns { user: null } for visitors who are not logged in (not an error). */
export function me(req, res) {
  res.json({ user: req.user || null });
}
