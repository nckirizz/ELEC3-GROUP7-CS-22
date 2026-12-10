import * as users from '../services/userService.js';

export function listGuests(req, res) {
  res.json({ users: users.listUsers({ role: 'guest', q: req.query.q, limit: req.query.limit }) });
}

export function list(req, res) {
  res.json({ users: users.listUsers(req.query) });
}

/** Staff may add guest accounts (walk-ins); only owners may add staff or owners. */
export async function create(req, res) {
  const role = req.body?.role || 'guest';
  res.status(201).json({ user: await users.createUserAs(req.user, req.body || {}, role) });
}

export function update(req, res) {
  res.json({ user: users.updateUser(req.id, req.body || {}) });
}

export function remove(req, res) {
  users.deleteUser(req.user, req.id);
  res.status(204).end();
}
