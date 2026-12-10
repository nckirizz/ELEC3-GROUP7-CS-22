// Shared helpers for every page: API calls, navigation bar, formatting, toasts.

export const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH')}`;

export function formatDate(d, opts = { month: 'short', day: 'numeric', year: 'numeric' }) {
  if (!d) return '';
  return new Date(`${d}T00:00:00`).toLocaleDateString('en-PH', opts);
}

export function todayManila() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
}

export function addDays(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "Kubo Pamilya" -> "kubo-pamilya" (used for picture file names). */
export function slug(text) {
  return String(text).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/** <option>s grouped by cottage type, e.g. <optgroup label="Kubo Pamilya"> No. 1 ... No. 10. */
export function cottageOptions(cottages, selectedId, label = (c) => `No. ${c.unitNo} · ${c.capacity} pax`) {
  const groups = new Map();
  for (const c of cottages) {
    const key = c.category || c.name;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  return [...groups.entries()].map(([category, units]) => `<optgroup label="${escapeHtml(category)}">${units
    .map((c) => `<option value="${c.id}" ${c.id === selectedId ? 'selected' : ''}>${escapeHtml(category)} ${escapeHtml(label(c))}</option>`).join('')}</optgroup>`).join('');
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export class ApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/** fetch wrapper: sends JSON, throws ApiError with the server's { error } message. */
export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError('Cannot reach the server. Check your connection.', 0);
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || `Request failed (${res.status})`, res.status, data);
  return data;
}

export const STATUS_STYLES = {
  pending: ['bg-amber-100 text-amber-800', 'Pending'],
  confirmed: ['bg-sea-100 text-sea-800', 'Confirmed'],
  checked_in: ['bg-blue-100 text-blue-800', 'Checked in'],
  checked_out: ['bg-slate-100 text-slate-700', 'Checked out'],
  cancelled: ['bg-red-100 text-red-700', 'Cancelled'],
};

export function statusBadge(status) {
  const [cls, label] = STATUS_STYLES[status] || ['bg-slate-100 text-slate-700', status];
  return `<span class="badge ${cls}">${label}</span>`;
}

let toastTimer;
export function toast(message, type = 'success') {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.className = 'fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-xl px-4 py-3 text-sm font-medium shadow-lg transition';
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.classList.remove('hidden', 'bg-sea-800', 'bg-red-700', 'text-white');
  el.classList.add(type === 'error' ? 'bg-red-700' : 'bg-sea-800', 'text-white');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 4000);
}

/** Shows a server validation error next to the matching form field when possible. */
export function showFormError(form, err) {
  form.querySelectorAll('.field-error').forEach((n) => n.remove());
  form.querySelectorAll('[aria-invalid]').forEach((n) => n.removeAttribute('aria-invalid'));
  const field = err.body?.details?.field;
  const input = field ? form.querySelector(`[name="${field}"]`) : null;
  if (input) {
    input.setAttribute('aria-invalid', 'true');
    const p = document.createElement('p');
    p.className = 'field-error';
    p.textContent = err.message;
    input.insertAdjacentElement('afterend', p);
    input.focus();
  }
  const box = form.querySelector('[data-form-error]');
  if (box) {
    box.textContent = err.message;
    box.classList.remove('hidden');
  } else if (!input) {
    toast(err.message, 'error');
  }
}

export function clearFormError(form) {
  form.querySelectorAll('.field-error').forEach((n) => n.remove());
  form.querySelectorAll('[aria-invalid]').forEach((n) => n.removeAttribute('aria-invalid'));
  const box = form.querySelector('[data-form-error]');
  if (box) box.classList.add('hidden');
}

/** Disables a button and shows a busy label while a promise runs. */
export async function withBusy(button, label, task) {
  const original = button.innerHTML;
  button.disabled = true;
  button.innerHTML = `<span class="inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent"></span> ${label}`;
  try {
    return await task();
  } finally {
    button.disabled = false;
    button.innerHTML = original;
  }
}

export function formData(form) {
  return Object.fromEntries(new FormData(form).entries());
}

// ---------- session and navigation ----------
let currentUser;

export async function getUser() {
  if (currentUser !== undefined) return currentUser;
  try {
    currentUser = (await api('/auth/me')).user;
  } catch {
    currentUser = null;
  }
  return currentUser;
}

/** Sends visitors who are not logged in (or have the wrong role) to the login page. */
export async function requireUser(roles) {
  const user = await getUser();
  if (!user) {
    location.href = `/login.html?next=${encodeURIComponent(location.pathname + location.search)}`;
    throw new Error('redirecting');
  }
  if (roles && !roles.includes(user.role)) {
    location.href = homeFor(user);
    throw new Error('redirecting');
  }
  return user;
}

export function homeFor(user) {
  if (!user) return '/';
  if (user.role === 'guest') return '/my-bookings.html';
  return '/desk.html';
}

const NAV = [
  { href: '/', label: 'Book a cottage', roles: null },
  { href: '/about.html', label: 'About', roles: null },
  { href: '/my-bookings.html', label: 'My bookings', roles: ['guest'] },
  { href: '/desk.html', label: 'Front desk', roles: ['staff', 'owner'] },
  { href: '/cottages.html', label: 'Cottages', roles: ['owner'] },
  { href: '/reports.html', label: 'Reports', roles: ['owner'] },
  { href: '/users.html', label: 'Users', roles: ['owner'] },
  { href: '/activity.html', label: 'Activity', roles: ['staff', 'owner'] },
  { href: '/project.html', label: "How it's built", roles: null },
];

export async function renderNav() {
  const header = document.getElementById('site-header');
  if (!header) return null;
  const user = await getUser();
  const here = location.pathname === '/index.html' ? '/' : location.pathname;
  const links = NAV.filter((l) => !l.roles || (user && l.roles.includes(user.role)))
    .map((l) => {
      const active = l.href === here;
      return `<a href="${l.href}" class="rounded-lg px-3 py-2 text-sm font-medium ${active ? 'bg-sea-100 text-sea-900' : 'text-slate-600 hover:bg-sand-100'}" ${active ? 'aria-current="page"' : ''}>${l.label}</a>`;
    })
    .join('');
  const account = user
    ? `<span class="hidden text-sm text-slate-600 sm:inline">${escapeHtml(user.name)} · <span class="capitalize">${user.role === 'staff' ? 'front desk' : user.role}</span></span>
       <button id="logout-btn" class="btn-ghost btn-sm">Log out</button>`
    : `<a href="/login.html" class="btn-ghost btn-sm">Log in</a><a href="/register.html" class="btn-primary btn-sm">Sign up</a>`;

  header.innerHTML = `
    <div class="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 sm:px-6 lg:px-8 py-3">
      <a href="/" class="flex items-center gap-2">
        <span aria-hidden="true" class="grid h-9 w-9 place-items-center rounded-xl bg-sea-700 font-display text-lg font-bold text-sand-100">K</span>
        <span class="font-display text-xl font-semibold text-sea-950">KuboStay</span>
      </a>
      <button id="nav-toggle" class="btn-ghost btn-sm md:hidden" aria-expanded="false" aria-controls="nav-links">Menu</button>
      <nav id="nav-links" class="hidden w-full flex-col gap-1 md:flex md:w-auto md:flex-row md:items-center" aria-label="Main">
        ${links}
        <div class="mt-2 flex items-center gap-2 md:ml-3 md:mt-0">${account}</div>
      </nav>
    </div>`;
  header.querySelector('#nav-toggle').addEventListener('click', (e) => {
    const nav = header.querySelector('#nav-links');
    const open = nav.classList.toggle('hidden') === false;
    nav.classList.toggle('flex', open);
    e.currentTarget.setAttribute('aria-expanded', String(open));
  });
  header.querySelector('#logout-btn')?.addEventListener('click', async () => {
    await api('/auth/logout', { method: 'POST' });
    location.href = '/';
  });
  return user;
}

// Small "?" icon; hover, tap or Tab to it to read the explanation.
export function tip(text, side = '') {
  const safe = escapeHtml(text);
  return `<span class="help-tip${side === 'left' ? ' tip-left' : ''}" tabindex="0" role="img" aria-label="${safe}" data-tip="${safe}">?</span>`;
}
