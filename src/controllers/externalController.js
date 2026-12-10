// Our own endpoints that wrap the external APIs, so the browser never calls them directly.
import { holidayService } from '../services/holidays.js';
import { weatherService } from '../services/weather.js';
import { todayInManila } from '../utils/dates.js';
import { ValidationError } from '../utils/errors.js';

export async function holidays(req, res) {
  const year = Number(req.query.year || todayInManila().slice(0, 4));
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new ValidationError('Year must be between 2000 and 2100');
  res.json(await holidayService.getHolidays(year));
}

export async function weather(req, res) {
  if (req.query.date) return res.json(await weatherService.getForDate(req.query.date));
  return res.json(await weatherService.getForecast());
}
