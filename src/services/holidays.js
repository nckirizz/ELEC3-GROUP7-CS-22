// Philippine public holidays from the Nager.Date API (free, no key).
// https://date.nager.at  — note: Nager.Date announced v3 ends 31 January 2027.
// Results are cached per year because holidays do not change during the year.
// If the API is down, we fall back to a built-in list so bookings never stop.

import { ExternalServiceError } from '../utils/errors.js';

const API_BASE = process.env.HOLIDAY_API_BASE || 'https://date.nager.at/api/v3';
const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const TIMEOUT_MS = 5000;

// Backup list (regular holidays) used only when the API cannot be reached.
const FALLBACK = {
  2026: [
    ['2026-01-01', "New Year's Day"], ['2026-04-02', 'Maundy Thursday'], ['2026-04-03', 'Good Friday'],
    ['2026-04-09', 'Day of Valor'], ['2026-05-01', 'Labor Day'], ['2026-06-12', 'Independence Day'],
    ['2026-08-31', 'National Heroes Day'], ['2026-11-30', 'Bonifacio Day'], ['2026-12-25', 'Christmas Day'],
    ['2026-12-30', 'Rizal Day'],
  ],
  2027: [
    ['2027-01-01', "New Year's Day"], ['2027-03-25', 'Maundy Thursday'], ['2027-03-26', 'Good Friday'],
    ['2027-04-09', 'Day of Valor'], ['2027-05-01', 'Labor Day'], ['2027-06-12', 'Independence Day'],
    ['2027-08-30', 'National Heroes Day'], ['2027-11-30', 'Bonifacio Day'], ['2027-12-25', 'Christmas Day'],
    ['2027-12-30', 'Rizal Day'],
  ],
};

class HolidayService {
  #cache = new Map(); // year -> { savedAt, holidays }
  #pending = new Map(); // year -> Promise still waiting for the API
  #fetch;

  constructor(fetchImpl = (...args) => fetch(...args)) {
    this.#fetch = fetchImpl;
  }

  /** Calls the API. Throws ExternalServiceError on timeout, network error or a non-200 reply. */
  async fetchFromApi(year) {
    let res;
    try {
      res = await this.#fetch(`${API_BASE}/PublicHolidays/${year}/PH`, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { Accept: 'application/json' },
      });
    } catch (err) {
      throw new ExternalServiceError('Holiday API', `Holiday API did not answer (${err.name})`);
    }
    if (!res.ok) throw new ExternalServiceError('Holiday API', `Holiday API replied with status ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data)) throw new ExternalServiceError('Holiday API', 'Holiday API sent an unexpected reply');
    return data.map((h) => ({ date: h.date, name: h.name, localName: h.localName }));
  }

  /**
   * Holidays for one year: { year, source: 'api' | 'cache' | 'fallback', holidays: [...] }
   * Written as a .then() / .catch() / .finally() chain. If two requests ask
   * for the same year at the same moment, both wait on the same Promise
   * (stored in #pending) instead of calling the API twice.
   */
  getHolidays(year) {
    const cached = this.#cache.get(year);
    if (cached && Date.now() - cached.savedAt < CACHE_TTL_MS) {
      return Promise.resolve({ year, source: 'cache', holidays: cached.holidays });
    }
    if (this.#pending.has(year)) return this.#pending.get(year);

    const request = this.fetchFromApi(year)
      .then((holidays) => {
        this.#cache.set(year, { savedAt: Date.now(), holidays });
        return { year, source: 'api', holidays };
      })
      .catch((err) => {
        const backup = (FALLBACK[year] || []).map(([date, name]) => ({ date, name, localName: name }));
        return { year, source: 'fallback', holidays: backup, warning: err.message };
      })
      .finally(() => {
        this.#pending.delete(year); // done, success or not
      });
    this.#pending.set(year, request);
    return request;
  }

  /** Set of holiday dates covering every year touched by the range. */
  async getHolidaySet(startDate, endDate) {
    const firstYear = Number(startDate.slice(0, 4));
    const lastYear = Number(endDate.slice(0, 4));
    const years = [];
    for (let y = firstYear; y <= lastYear; y += 1) years.push(y);
    // Fetch the years at the same time instead of one after another.
    const results = await Promise.all(years.map((y) => this.getHolidays(y)));
    return new Set(results.flatMap((r) => r.holidays.map((h) => h.date)));
  }

  clearCache() {
    this.#cache.clear();
    this.#pending.clear();
  }
}

const holidayService = new HolidayService();

export { HolidayService, holidayService, FALLBACK };
