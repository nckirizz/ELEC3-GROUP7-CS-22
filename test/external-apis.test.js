// External API services are tested with fake fetch functions (mock.fn), so
// the tests never depend on the internet and never hit rate limits.
import { describe, test, afterEach } from 'node:test';
import { mock } from 'node:test';
import assert from 'node:assert/strict';
import { HolidayService } from '../src/services/holidays.js';
import { WeatherService } from '../src/services/weather.js';
import { XenditService } from '../src/services/xendit.js';
import { ExternalServiceError, ValidationError } from '../src/utils/errors.js';

const okJson = (data, status = 200) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(data) });

describe('HolidayService (Nager.Date)', () => {
  const sample = [{ date: '2026-12-25', name: 'Christmas Day', localName: 'Araw ng Pasko', types: ['Public'] }];

  test('resolved Promise: returns holidays from the API', async () => {
    const fakeFetch = mock.fn(() => okJson(sample));
    const result = await new HolidayService(fakeFetch).getHolidays(2026);
    assert.equal(result.source, 'api');
    assert.deepEqual(result.holidays, [{ date: '2026-12-25', name: 'Christmas Day', localName: 'Araw ng Pasko' }]);
    assert.match(fakeFetch.mock.calls[0].arguments[0], /PublicHolidays\/2026\/PH$/);
  });

  test('caches the year so the API is called once', async () => {
    const fakeFetch = mock.fn(() => okJson(sample));
    const service = new HolidayService(fakeFetch);
    await service.getHolidays(2026);
    const second = await service.getHolidays(2026);
    assert.equal(second.source, 'cache');
    assert.equal(fakeFetch.mock.callCount(), 1);
  });

  test('two requests at the same time share one API call', async () => {
    const fakeFetch = mock.fn(() => okJson(sample));
    const service = new HolidayService(fakeFetch);
    await Promise.all([service.getHolidays(2026), service.getHolidays(2026)]);
    assert.equal(fakeFetch.mock.callCount(), 1);
  });

  test('falls back to the built-in list when the API is down', async () => {
    const service = new HolidayService(() => Promise.reject(new Error('ECONNRESET')));
    const result = await service.getHolidays(2026);
    assert.equal(result.source, 'fallback');
    assert.ok(result.holidays.some((h) => h.date === '2026-12-25'));
    assert.match(result.warning, /did not answer/);
  });

  test('rejected Promise: a non-200 reply raises ExternalServiceError', async () => {
    const service = new HolidayService(() => okJson({}, 500));
    await assert.rejects(service.fetchFromApi(2026), ExternalServiceError);
  });

  test('getHolidaySet covers every year in a range that crosses New Year', async () => {
    const fakeFetch = mock.fn((url) => okJson(url.includes('2026') ? sample : [{ date: '2027-01-01', name: 'New Year', localName: 'Bagong Taon' }]));
    const set = await new HolidayService(fakeFetch).getHolidaySet('2026-12-30', '2027-01-02');
    assert.deepEqual([...set].sort(), ['2026-12-25', '2027-01-01']);
    assert.equal(fakeFetch.mock.callCount(), 2);
  });
});

describe('WeatherService (Open-Meteo)', () => {
  const daily = {
    daily: {
      time: ['2026-12-11', '2026-12-12'],
      weather_code: [0, 63],
      temperature_2m_max: [31.2, 29],
      temperature_2m_min: [24.1, 23.5],
      precipitation_probability_max: [5, 80],
    },
  };

  test('maps weather codes to plain words', async () => {
    const result = await new WeatherService(() => okJson(daily)).getForecast();
    assert.equal(result.days[0].label, 'Clear sky');
    assert.equal(result.days[0].rainChance, 5);
    assert.equal(result.days[1].label, 'Rain');
  });

  test('getForDate returns null outside the forecast window', async () => {
    const result = await new WeatherService(() => okJson(daily)).getForDate('2027-03-01');
    assert.equal(result.day, null);
  });

  test('rejects a badly formatted date', async () => {
    await assert.rejects(new WeatherService(() => okJson(daily)).getForDate('tomorrow'), ValidationError);
  });

  test('a timeout becomes a friendly ExternalServiceError', async () => {
    const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    await assert.rejects(new WeatherService(() => Promise.reject(timeout)).getForecast(), { message: 'Weather forecast is not available right now' });
  });

  test('an unexpected reply shape is an error, not a crash', async () => {
    await assert.rejects(new WeatherService(() => okJson({ nope: true })).getForecast(), ExternalServiceError);
  });
});

describe('XenditService (test mode only)', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; });

  test('is inactive without a key', () => {
    delete process.env.XENDIT_SECRET_KEY;
    const service = new XenditService();
    assert.equal(service.isEnabled(), false);
    assert.equal(service.status().mode, 'inactive');
  });

  test('refuses live keys', () => {
    process.env.XENDIT_SECRET_KEY = 'xnd_production_abc';
    assert.equal(new XenditService().status().mode, 'blocked');
  });

  test('creates an invoice with basic auth and the amount we give it', async () => {
    process.env.XENDIT_SECRET_KEY = 'xnd_development_abc';
    const fakeFetch = mock.fn(() => okJson({ id: 'inv_1', invoice_url: 'https://checkout-staging.xendit.co/inv_1' }));
    const invoice = await new XenditService(fakeFetch).createInvoice({ externalId: 'KS-1-P1', amount: 1080 });
    const [url, options] = fakeFetch.mock.calls[0].arguments;
    assert.equal(url, 'https://api.xendit.co/v2/invoices');
    assert.equal(options.headers.Authorization, `Basic ${Buffer.from('xnd_development_abc:').toString('base64')}`);
    const sent = JSON.parse(options.body);
    assert.equal(sent.amount, 1080);
    assert.equal(sent.currency, 'PHP');
    assert.equal(invoice.id, 'inv_1');
  });

  test('an error reply from Xendit becomes ExternalServiceError', async () => {
    process.env.XENDIT_SECRET_KEY = 'xnd_development_abc';
    const service = new XenditService(() => okJson({ message: 'API key invalid' }, 401));
    await assert.rejects(service.getInvoice('inv_1'), /API key invalid/);
  });

  test('webhook token must match exactly', () => {
    process.env.XENDIT_WEBHOOK_TOKEN = 'secret-token';
    const service = new XenditService();
    assert.equal(service.verifyWebhookToken('secret-token'), true);
    assert.equal(service.verifyWebhookToken('wrong'), false);
    assert.equal(service.verifyWebhookToken(undefined), false);
  });
});
