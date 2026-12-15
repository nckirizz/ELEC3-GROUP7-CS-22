// Xendit online payments, TEST MODE ONLY.
// The guest pays the down payment on Xendit's hosted checkout page (GCash,
// Maya, cards), so card and e-wallet details never touch our server.
// We only mark a payment as paid after asking Xendit directly for the
// invoice status (we never trust the browser redirect alone).
// Docs: https://developers.xendit.co/api-reference/#create-invoice

import crypto from 'node:crypto';
import { ExternalServiceError } from '../utils/errors.js';

const API_BASE = 'https://api.xendit.co';
const TIMEOUT_MS = 10000;

class XenditService {
  #fetch;

  constructor(fetchImpl = (...args) => fetch(...args)) {
    this.#fetch = fetchImpl;
  }

  get secretKey() {
    return process.env.XENDIT_SECRET_KEY || '';
  }

  /** Online payment is switched on only when a TEST secret key is set. */
  isEnabled() {
    return this.secretKey.startsWith('xnd_development_');
  }

  status() {
    if (this.isEnabled()) return { enabled: true, mode: 'test', provider: 'Xendit' };
    if (this.secretKey) return { enabled: false, mode: 'blocked', provider: 'Xendit', reason: 'Only Xendit TEST keys (xnd_development_...) are allowed' };
    return { enabled: false, mode: 'inactive', provider: 'Xendit', reason: 'XENDIT_SECRET_KEY is not set' };
  }

  async #request(method, path, body) {
    const auth = Buffer.from(`${this.secretKey}:`).toString('base64');
    let res;
    try {
      res = await this.#fetch(`${API_BASE}${path}`, {
        method,
        headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new ExternalServiceError('Xendit', 'Online payment is not reachable right now. Please try again or pay at the front desk.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new ExternalServiceError('Xendit', `Online payment failed: ${data.message || res.status}`);
    }
    return data;
  }

  /** Creates a hosted checkout invoice. The amount must come from our database. */
  async createInvoice({ externalId, amount, description, payerEmail, successUrl, failureUrl, paymentMethods }) {
    const body = {
      external_id: externalId,
      amount,
      currency: 'PHP',
      description,
      payer_email: payerEmail,
      success_redirect_url: successUrl,
      failure_redirect_url: failureUrl,
      invoice_duration: 3600,
    };
    if (paymentMethods && paymentMethods.length) {
      try {
        // Open Xendit's page on the method the guest picked on our site
        return await this.#request('POST', '/v2/invoices', { ...body, payment_methods: paymentMethods });
      } catch {
        // That channel is not available on this Xendit account: show all methods instead
      }
    }
    return this.#request('POST', '/v2/invoices', body);
  }

  async getInvoice(invoiceId) {
    return this.#request('GET', `/v2/invoices/${encodeURIComponent(invoiceId)}`);
  }

  /** Webhook check: Xendit sends our callback token in the x-callback-token header. */
  verifyWebhookToken(received) {
    const expected = process.env.XENDIT_WEBHOOK_TOKEN || '';
    if (!expected || typeof received !== 'string') return false;
    const a = Buffer.from(received);
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
}

const xenditService = new XenditService();

export { XenditService, xenditService };
