// Add-ons (extras) and the activity feed.
import { listAddons } from '../services/bookingService.js';
import { listActivity } from '../services/activityService.js';

export function addons(req, res) {
  res.json({ addons: listAddons() });
}

export function activity(req, res) {
  res.json(listActivity(req.query));
}
