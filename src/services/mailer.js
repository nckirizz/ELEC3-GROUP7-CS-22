// Sends emails (the sign-up code) through Brevo's HTTP API.
// Render's free plan blocks normal email (SMTP) ports, so an HTTP API is used.
// Docs: https://developers.brevo.com/docs/send-a-transactional-email
//
// With no BREVO_API_KEY the mailer runs in DEMO mode: nothing is sent and the
// caller shows the code on screen instead (clearly labelled as a demo).

import { ExternalServiceError } from '../utils/errors.js';

const API_URL = 'https://api.brevo.com/v3/smtp/email';
const TIMEOUT_MS = 10000;

class MailService {
  #fetch;

  constructor(fetchImpl = (...args) => fetch(...args)) {
    this.#fetch = fetchImpl;
  }

  /** 'email' when a key and sender are set, otherwise 'demo'. */
  mode() {
    return process.env.BREVO_API_KEY && process.env.MAIL_FROM ? 'email' : 'demo';
  }

  async send({ to, toName, subject, text, html }) {
    let res;
    try {
      res = await this.#fetch(API_URL, {
        method: 'POST',
        headers: { 'api-key': process.env.BREVO_API_KEY, accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({
          sender: { email: process.env.MAIL_FROM, name: process.env.MAIL_FROM_NAME || 'KuboStay' },
          to: [{ email: to, name: toName }],
          subject,
          textContent: text,
          htmlContent: html,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new ExternalServiceError('Email', 'We could not send the email right now. Please try again in a minute.');
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new ExternalServiceError('Email', `We could not send the email (${data.message || res.status}). Please try again later.`);
    }
    return { sent: true };
  }
}

export const mailService = new MailService();
export { MailService };
