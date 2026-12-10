import * as cottages from '../services/cottageService.js';

export function list(req, res) {
  const includeInactive = req.query.all === '1' && req.user?.role === 'owner';
  res.json({ cottages: cottages.listCottages({ type: req.query.type, includeInactive }) });
}

export function show(req, res) {
  res.json({ cottage: cottages.getCottage(req.id) });
}

export function create(req, res) {
  res.status(201).json({ cottage: cottages.createCottage(req.body || {}) });
}

export function update(req, res) {
  res.json({ cottage: cottages.updateCottage(req.id, req.body || {}) });
}

export function remove(req, res) {
  cottages.deleteCottage(req.id);
  res.status(204).end();
}
