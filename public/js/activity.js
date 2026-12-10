// Activity feed: what happened at the resort, newest first, refreshed every 10 seconds.
import {
  api, requireUser, renderNav, peso, escapeHtml,
} from './common.js';

const feed = document.getElementById('feed');
let group = '';
let who = '';
let newestId = 0;

const LOOK = {
  'booking.created': ['📅', 'bg-sea-100'],
  'booking.updated': ['✏️', 'bg-sand-100'],
  'booking.cancel': ['✕', 'bg-red-100'],
  'booking.deleted': ['🗑️', 'bg-red-100'],
  'booking.check-in': ['🛬', 'bg-blue-100'],
  'booking.check-out': ['👋', 'bg-blue-100'],
  'payment.received': ['💵', 'bg-emerald-100'],
  'payment.online': ['💳', 'bg-emerald-100'],
  'payment.failed': ['⚠️', 'bg-amber-100'],
  'review.created': ['⭐', 'bg-amber-100'],
  'user.registered': ['🙋', 'bg-violet-100'],
  'booking.approved': ['✓', 'bg-emerald-100'],
  'booking.declined': ['✕', 'bg-red-100'],
  'booking.scanned': ['▣', 'bg-blue-100'],
  'proof.submitted': ['🧾', 'bg-amber-100'],
  'proof.approved': ['🧾', 'bg-emerald-100'],
  'proof.rejected': ['🧾', 'bg-red-100'],
  'cancellation.requested': ['↩️', 'bg-amber-100'],
  'cancellation.approved': ['↩️', 'bg-red-100'],
  'cancellation.declined': ['↩️', 'bg-sand-100'],
  'rates.updated': ['⚙️', 'bg-sand-100'],
};

/** "5 min ago", "2 h ago", "Dec 9, 3:40 PM" */
function when(utc) {
  const date = new Date(`${utc.replace(' ', 'T')}Z`);
  const mins = Math.round((Date.now() - date) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 24 * 60) return `${Math.round(mins / 60)} h ago`;
  return date.toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function item(a, fresh = false) {
  const [icon, bg] = LOOK[a.type] || ['•', 'bg-sand-100'];
  return `<li class="card flex items-start gap-3 p-3 ${fresh ? 'ring-2 ring-emerald-400' : ''}">
    <span class="grid h-9 w-9 shrink-0 place-items-center rounded-full ${bg}" aria-hidden="true">${icon}</span>
    <div class="min-w-0 flex-1">
      <p class="text-sm">${escapeHtml(a.message)}</p>
      <p class="mt-0.5 text-xs text-slate-500">${when(a.createdAt)}${a.bookingRef ? ` · <span class="font-mono">${escapeHtml(a.bookingRef)}</span>` : ''}${a.actorName ? ` · by ${escapeHtml(a.actorName)}` : ''}</p>
    </div>
    ${a.amount ? `<b class="shrink-0 text-sm ${a.type === 'payment.failed' ? 'text-slate-400 line-through' : a.type === 'cancellation.approved' ? 'text-red-700' : 'text-emerald-700'}">${a.type === 'cancellation.approved' ? '− ' : ''}${peso(a.amount)}</b>` : ''}
  </li>`;
}

function renderToday(t) {
  const tiles = [['New bookings today', t.bookings], ['Payments today', t.payments], ['Collected today', peso(t.collected)], ['Check-ins today', t.checkIns]];
  document.getElementById('today').innerHTML = tiles.map(([label, value]) => `
    <div class="card p-4"><p class="text-xs text-slate-600">${label}</p><p class="font-display text-2xl font-bold text-sea-900">${value}</p></div>`).join('');
}

async function load() {
  feed.innerHTML = '<li class="card h-16 animate-pulse bg-sand-100"></li>'.repeat(4);
  const params = new URLSearchParams({ limit: 60 });
  if (group) params.set('group', group);
  if (who) params.set('who', who);
  const data = await api(`/activity?${params}`);
  renderToday(data.today);
  newestId = data.activity[0]?.id || newestId;
  feed.innerHTML = data.activity.length ? data.activity.map((a) => item(a)).join('') : '<li class="text-slate-600">Nothing here yet.</li>';
}

/** Adds only what is new since the last check. */
async function poll() {
  if (document.hidden) return;
  const params = new URLSearchParams({ limit: 20, after: newestId });
  if (group) params.set('group', group);
  if (who) params.set('who', who);
  const data = await api(`/activity?${params}`).catch(() => null);
  if (!data) return;
  renderToday(data.today);
  if (!data.activity.length) return;
  newestId = data.activity[0].id;
  feed.insertAdjacentHTML('afterbegin', data.activity.map((a) => item(a, true)).join(''));
}

document.getElementById('who').addEventListener('change', (e) => { who = e.target.value; load(); });

document.getElementById('groups').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-group]');
  if (!btn) return;
  group = btn.dataset.group;
  document.querySelectorAll('[data-group]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
  load();
});

(async function init() {
  await requireUser(['owner', 'staff']);
  renderNav();
  await load();
  setInterval(poll, 10000);
})();
