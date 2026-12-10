// 16-day weather forecast for Lingayen beach from Open-Meteo (free, no key).
// https://open-meteo.com/en/docs
// Guests see whether their chosen date looks sunny or rainy before booking.

import { ExternalServiceError, ValidationError } from '../utils/errors.js';
import { isValidDate } from '../utils/dates.js';

const LINGAYEN = { latitude: 16.0219, longitude: 120.2316 };
const API_URL = process.env.WEATHER_API_URL || 'https://api.open-meteo.com/v1/forecast';
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const TIMEOUT_MS = 5000;

// WMO weather codes used by Open-Meteo, grouped into plain words.
const WEATHER_CODES = [
  { codes: [0], label: 'Clear sky', icon: '☀️' },
  { codes: [1, 2], label: 'Partly cloudy', icon: '⛅' },
  { codes: [3], label: 'Overcast', icon: '☁️' },
  { codes: [45, 48], label: 'Fog', icon: '🌫️' },
  { codes: [51, 53, 55, 56, 57], label: 'Drizzle', icon: '🌦️' },
  { codes: [61, 63, 65, 66, 67, 80, 81, 82], label: 'Rain', icon: '🌧️' },
  { codes: [95, 96, 99], label: 'Thunderstorm', icon: '⛈️' },
];

function describeCode(code) {
  const match = WEATHER_CODES.find((group) => group.codes.includes(code));
  return match ? { label: match.label, icon: match.icon } : { label: 'Unknown', icon: '❔' };
}

class WeatherService {
  #fetch;
  #cache = null; // { savedAt, days }

  constructor(fetchImpl = (...args) => fetch(...args)) {
    this.#fetch = fetchImpl;
  }

  async getForecast() {
    if (this.#cache && Date.now() - this.#cache.savedAt < CACHE_TTL_MS) {
      return { source: 'cache', days: this.#cache.days };
    }
    const params = new URLSearchParams({
      latitude: LINGAYEN.latitude,
      longitude: LINGAYEN.longitude,
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
      timezone: 'Asia/Manila',
      forecast_days: '16',
    });
    let res;
    try {
      res = await this.#fetch(`${API_URL}?${params}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (err) {
      throw new ExternalServiceError('Weather API', 'Weather forecast is not available right now');
    }
    if (!res.ok) throw new ExternalServiceError('Weather API', 'Weather forecast is not available right now');
    const data = await res.json();
    const daily = data && data.daily;
    if (!daily || !Array.isArray(daily.time)) {
      throw new ExternalServiceError('Weather API', 'Weather forecast sent an unexpected reply');
    }
    const days = daily.time.map((date, i) => ({
      date,
      ...describeCode(daily.weather_code[i]),
      code: daily.weather_code[i],
      tempMax: daily.temperature_2m_max[i],
      tempMin: daily.temperature_2m_min[i],
      rainChance: daily.precipitation_probability_max[i],
    }));
    this.#cache = { savedAt: Date.now(), days };
    return { source: 'api', days };
  }

  /** Forecast for one date, or null when the date is outside the 16-day window. */
  async getForDate(date) {
    if (!isValidDate(date)) throw new ValidationError('Date must be YYYY-MM-DD');
    const { days, source } = await this.getForecast();
    return { source, day: days.find((d) => d.date === date) || null };
  }

  clearCache() {
    this.#cache = null;
  }
}

const weatherService = new WeatherService();

export { WeatherService, weatherService, describeCode, LINGAYEN };
