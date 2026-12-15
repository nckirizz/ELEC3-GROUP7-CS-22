// Payment accounts the guest pays into by QR (GCash and Maya).
//
// Real money: the guest scans the resort's own GCash/Maya QR in their app and
// pays. GCash does not tell other systems that a payment arrived, so the guest
// types the reference number and uploads the receipt, and the front desk
// checks it against the GCash history and approves it (see proofService).
//
// Where the account details come from, first match wins:
//   1. what the owner saved in Cottages > Payment accounts (settings table)
//   2. environment variables GCASH_NAME, GCASH_NUMBER, MAYA_NAME, MAYA_NUMBER
//   3. a QR picture committed at public/img/payment/gcash-qr.png (or .jpg)
// 2 and 3 survive a fresh database (for example after a Render redeploy).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDb } from '../db/index.js';
import { ValidationError, NotFoundError } from '../utils/errors.js';
import { readImage } from './proofService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Folder with committed QR pictures (tests point PAYMENT_QR_DIR to an empty folder)
const qrDir = () => process.env.PAYMENT_QR_DIR || path.join(__dirname, '..', '..', 'public', 'img', 'payment');
const WALLETS = { gcash: 'GCash', maya: 'Maya' };
const MAX_QR_BYTES = 1.5 * 1024 * 1024;

function setting(key) {
  return getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null;
}

function saveSetting(key, value) {
  const db = getDb();
  if (value === null) db.prepare('DELETE FROM settings WHERE key = ?').run(key);
  else db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

/** QR picture committed in the project, if any */
function qrFile(wallet) {
  for (const ext of ['png', 'jpg', 'jpeg', 'webp']) {
    const file = path.join(qrDir(), `${wallet}-qr.${ext}`);
    if (fs.existsSync(file)) return { file, mime: ext === 'jpg' ? 'image/jpeg' : `image/${ext}` };
  }
  return null;
}

/** "0917 123 4567" -> "0917 123 4567" (keeps it readable), checks it is a PH mobile number */
function readNumber(value, label) {
  const digits = String(value ?? '').replace(/[\s-]/g, '');
  if (digits === '') return '';
  const local = digits.startsWith('+63') ? `0${digits.slice(3)}` : digits;
  if (!/^09\d{9}$/.test(local)) throw new ValidationError(`${label} number must be a PH mobile number like 0917 123 4567`, { field: `${label.toLowerCase()}Number` });
  return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
}

function account(wallet) {
  const upper = wallet.toUpperCase();
  const name = setting(`${wallet}_name`) ?? process.env[`${upper}_NAME`] ?? '';
  let number = setting(`${wallet}_number`) ?? process.env[`${upper}_NUMBER`] ?? '';
  try { number = readNumber(number, WALLETS[wallet]); } catch { /* keep it as typed */ }
  const hasQr = Boolean(setting(`${wallet}_qr`)) || Boolean(qrFile(wallet));
  const version = (setting(`${wallet}_qr_version`) || '1');
  return {
    wallet,
    label: WALLETS[wallet],
    name,
    number,
    hasQr,
    qrUrl: hasQr ? `/api/payments/accounts/${wallet}/qr?v=${version}` : null,
    // Ready when a guest can actually pay: a name, and a QR or a number
    ready: Boolean(name && (hasQr || number)),
  };
}

function listAccounts() {
  return Object.keys(WALLETS).map(account);
}

function qrImage(wallet) {
  if (!WALLETS[wallet]) throw new NotFoundError('Payment account');
  const saved = setting(`${wallet}_qr`);
  if (saved) return readImage(saved);
  const file = qrFile(wallet);
  if (file) return { mime: file.mime, bytes: fs.readFileSync(file.file) };
  throw new NotFoundError('QR code');
}

/**
 * Owner saves the accounts. body: { gcash: { name, number, qr }, maya: {...} }
 * qr: a data URL to set a new picture, null to remove it, left out to keep it.
 */
function updateAccounts(body = {}) {
  const changes = [];
  for (const wallet of Object.keys(WALLETS)) {
    const input = body[wallet];
    if (input === undefined) continue;
    if (typeof input !== 'object' || input === null) throw new ValidationError(`${WALLETS[wallet]} details are missing`);
    const name = String(input.name ?? '').trim();
    if (name.length > 60) throw new ValidationError(`${WALLETS[wallet]} account name is too long (60 characters at most)`, { field: `${wallet}Name` });
    const number = readNumber(input.number, WALLETS[wallet]);
    let qr;
    if (input.qr) {
      try {
        ({ bytes: qr } = readImage(input.qr));
      } catch {
        throw new ValidationError(`The ${WALLETS[wallet]} QR must be a PNG, JPG or WebP picture`, { field: `${wallet}Qr` });
      }
      if (qr.length > MAX_QR_BYTES) throw new ValidationError(`The ${WALLETS[wallet]} QR picture must be 1.5 MB or smaller`, { field: `${wallet}Qr` });
    }
    changes.push({ wallet, name, number, qr: input.qr === null ? null : input.qr });
  }
  // Everything is checked first, then saved together
  getDb().transaction(() => {
    for (const c of changes) {
      saveSetting(`${c.wallet}_name`, c.name);
      saveSetting(`${c.wallet}_number`, c.number);
      if (c.qr === null) saveSetting(`${c.wallet}_qr`, null);
      if (c.qr) {
        saveSetting(`${c.wallet}_qr`, c.qr);
        saveSetting(`${c.wallet}_qr_version`, String(Date.now()));
      }
    }
  })();
  return listAccounts();
}

export { listAccounts, qrImage, updateAccounts, WALLETS };
