// Mounts one router per resource under /api.
import { Router } from 'express';
import auth from './auth.js';
import cottages from './cottages.js';
import availability from './availability.js';
import bookings from './bookings.js';
import payments from './payments.js';
import reports from './reports.js';
import users from './users.js';
import guests from './guests.js';
import holidays from './holidays.js';
import weather from './weather.js';
import reviews from './reviews.js';
import extras from './extras.js';
import desk from './desk.js';
import { todayInManila } from '../utils/dates.js';

const api = Router();
api.get('/health', (req, res) => res.json({ status: 'ok', today: todayInManila() }));
api.use('/auth', auth);
api.use('/cottages', cottages);
api.use('/', availability); // /api/availability and /api/quote
api.use('/bookings', bookings);
api.use('/payments', payments);
api.use('/reports', reports);
api.use('/users', users);
api.use('/guests', guests);
api.use('/holidays', holidays);
api.use('/weather', weather);
api.use('/reviews', reviews);
api.use('/', extras); // /api/addons and /api/activity
api.use('/', desk); // /api/rates, /api/queue, /api/calendar, /api/proofs, /api/cancellations
export default api;
