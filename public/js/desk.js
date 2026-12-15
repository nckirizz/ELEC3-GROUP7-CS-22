// Front desk: quick-filter tiles, a sortable table that scrolls inside the
// page, actions on every row, a unit board for today, and walk-in bookings.
import {
  api, requireUser, renderNav, peso, formatDate, statusBadge, escapeHtml, toast, withBusy, showFormError, clearFormError,
  todayManila, addDays, formData, cottageOptions,
} from './common.js';
import { initTools, loadView, refreshQueueCount } from './desk-tools.js';

const today = todayManila();
const detail = document.getElementById('detail');
const detailBody = document.getElementById('detail-body');
const rows = document.getElementById('rows');
const filterForm = document.getElementById('filter-form');
const newDialog = document.getElementById('new-dialog');
const newForm = document.getElementById('new-form');
let cottages = [];
let page = 1;
let openId = null; // booking shown in the detail dialog
let sort = { by: 'checkIn', dir: 'asc' };

const METHODS = [['cash', 'Cash'], ['gcash', 'GCash'], ['maya', 'Maya'], ['card', 'Card'], ['bank', 'Bank transfer']];

// One click on a tile shows that list.
const TILES = [
  { key: 'arrivals', label: 'Arriving today', query: { checkIn: today, status: 'pending,confirmed' }, sort: { by: 'checkIn', dir: 'asc' } },
  { key: 'inhouse', label: 'In-house now', query: { status: 'checked_in' }, sort: { by: 'cottage', dir: 'asc' } },
  { key: 'departing', label: 'Leaving today', query: { status: 'checked_in', departing: today }, sort: { by: 'cottage', dir: 'asc' } },
  { key: 'unpaid', label: 'With balance', query: { status: 'pending,confirmed,checked_in', unpaid: '1' }, sort: { by: 'checkIn', dir: 'asc' } },
  { key: 'upcoming', label: 'Upcoming', query: { status: 'pending,confirmed' }, sort: { by: 'checkIn', dir: 'asc' } },
  { key: 'all', label: 'All bookings', query: {}, sort: { by: 'checkIn', dir: 'desc' } },
];
let tile = TILES[0];

document.getElementById('today-label').textContent = formatDate(today, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

// ---------- tiles ----------
async function loadTiles() {
  const counts = await Promise.all(TILES.map((t) => api(`/bookings?${new URLSearchParams({ ...t.query, limit: 1 })}`).then((r) => r.total).catch(() => '–')));
  document.getElementById('tiles').innerHTML = TILES.map((t, i) => `
    <button type="button" data-tile="${t.key}" aria-pressed="${t === tile}"
      class="card p-3 text-left transition hover:border-sea-300 ${t === tile ? 'ring-2 ring-sea-600' : ''}">
      <span class="block text-xs text-slate-600">${t.label}</span>
      <span class="font-display text-2xl font-bold text-sea-900">${counts[i]}</span>
    </button>`).join('');
}

document.getElementById('tiles').addEventListener('click', (e) => {
  const button = e.target.closest('[data-tile]');
  if (!button) return;
  tile = TILES.find((t) => t.key === button.dataset.tile);
  sort = { ...tile.sort };
  filterForm.reset();
  page = 1;
  showView('list');
  loadTiles();
  loadRows();
});

// ---------- table ----------
function rowActions(b) {
  const actions = [];
  if (['pending', 'confirmed', 'checked_in'].includes(b.status) && b.balance > 0) actions.push(`<button class="btn-coral btn-sm" data-collect="${b.id}">Collect ${peso(b.status === 'pending' ? b.downPaymentRequired - b.amountPaid : b.balance)}</button>`);
  if (b.status === 'confirmed' && b.checkIn <= today) actions.push(`<button class="btn-primary btn-sm" data-act="check-in" data-id="${b.id}">Check in</button>`);
  if (b.status === 'checked_in' && b.balance === 0) actions.push(`<button class="btn-primary btn-sm" data-act="check-out" data-id="${b.id}">Check out</button>`);
  actions.push(`<button class="btn-ghost btn-sm" data-open="${b.id}">View</button>`);
  return actions.join(' ');
}

function planLabel(b) {
  if (b.status !== 'pending') return '';
  return b.paymentPlan === 'on_arrival'
    ? '<span class="mt-0.5 block text-[11px] text-slate-500">Pays on arrival</span>'
    : '<span class="mt-0.5 block text-[11px] text-amber-700">Online payment pending</span>';
}

async function loadRows() {
  rows.innerHTML = '<tr><td colspan="6" class="p-6 text-center text-slate-500">Loading…</td></tr>';
  const typed = Object.fromEntries(Object.entries(formData(filterForm)).filter(([, v]) => v));
  const query = { ...tile.query, ...typed, sort: sort.by, dir: sort.dir, page, limit: 50 };
  try {
    const data = await api(`/bookings?${new URLSearchParams(query)}`);
    const pages = Math.max(Math.ceil(data.total / data.limit), 1);
    document.getElementById('page-info').textContent = `${tile.label}: ${data.total} booking(s)${pages > 1 ? ` · page ${data.page} of ${pages}` : ''}`;
    document.getElementById('prev').disabled = data.page <= 1;
    document.getElementById('next').disabled = data.page >= pages;
    rows.innerHTML = data.bookings.length ? data.bookings.map((b) => `
      <tr class="hover:bg-sea-50/60">
        <td class="whitespace-nowrap">${formatDate(b.checkIn, { month: 'short', day: 'numeric' })}${b.stayType === 'overnight' ? ` – ${formatDate(b.checkOut, { month: 'short', day: 'numeric' })}` : ' <span class="text-xs text-slate-500">day</span>'}
          <span class="block font-mono text-[11px] text-slate-500">${escapeHtml(b.ref)}</span></td>
        <td>${escapeHtml(b.guestName)}<span class="block text-[11px] text-slate-500">${b.guests} pax</span></td>
        <td class="whitespace-nowrap">${escapeHtml(b.cottageCategory)} <b>No. ${b.cottageUnitNo}</b></td>
        <td>${statusBadge(b.status)}${planLabel(b)}</td>
        <td class="text-right ${b.balance && b.status !== 'cancelled' ? 'font-semibold text-coral-600' : 'text-slate-500'}">${peso(b.balance)}</td>
        <td class="whitespace-nowrap text-right">${rowActions(b)}</td>
      </tr>`).join('') : '<tr><td colspan="6" class="p-6 text-center text-slate-500">No bookings here.</td></tr>';
    document.querySelectorAll('[data-sort]').forEach((button) => {
      const th = button.closest('th');
      const on = button.dataset.sort === sort.by;
      th.setAttribute('aria-sort', on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
      button.innerHTML = `${button.textContent.replace(/[ ▲▼↕]+$/, '')} <span aria-hidden="true">${on ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}</span>`;
    });
  } catch (err) {
    rows.innerHTML = `<tr><td colspan="6" class="p-6 text-center text-red-700">${escapeHtml(err.message)}</td></tr>`;
  }
}

document.querySelectorAll('[data-sort]').forEach((button) => button.addEventListener('click', () => {
  sort = { by: button.dataset.sort, dir: sort.by === button.dataset.sort && sort.dir === 'asc' ? 'desc' : 'asc' };
  page = 1;
  loadRows();
}));

let filterTimer;
filterForm.addEventListener('input', () => {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(() => {
    if (Object.values(formData(filterForm)).some(Boolean)) tile = TILES.find((t) => t.key === 'all');
    page = 1;
    loadTiles();
    loadRows();
  }, 250);
});
filterForm.addEventListener('submit', (e) => e.preventDefault());
document.getElementById('clear-filters').addEventListener('click', () => { filterForm.reset(); page = 1; loadRows(); });
document.getElementById('prev').addEventListener('click', () => { if (page > 1) { page -= 1; loadRows(); } });
document.getElementById('next').addEventListener('click', () => { page += 1; loadRows(); });

// ---------- unit board ----------
async function loadBoard() {
  const board = document.getElementById('board');
  board.innerHTML = '<div class="card h-40 animate-pulse bg-sand-100"></div>';
  try {
    const { bookings } = await api(`/bookings?${new URLSearchParams({ date: today, status: 'pending,confirmed,checked_in', limit: 200 })}`);
    const byUnit = new Map(bookings.map((b) => [b.cottageId, b]));
    const groups = new Map();
    cottages.forEach((c) => { if (!groups.has(c.category)) groups.set(c.category, []); groups.get(c.category).push(c); });
    board.innerHTML = [...groups.entries()].map(([category, units]) => {
      const busy = units.filter((u) => byUnit.has(u.id)).length;
      return `<section class="card p-4">
        <div class="flex items-baseline justify-between"><h2 class="text-lg font-semibold">${escapeHtml(category)}</h2>
          <span class="text-xs text-slate-500"><b class="text-emerald-700">${units.length - busy} available</b> · <span class="text-red-700">${busy} taken</span> · ${units[0].capacity} pax</span></div>
        <div class="mt-3 grid grid-cols-4 gap-2 sm:grid-cols-5">${units.map((u) => {
          const b = byUnit.get(u.id);
          if (!b) return `<button type="button" data-free="${u.id}" class="rounded-lg border border-emerald-400 bg-emerald-100 p-2 text-left text-sm text-emerald-900 hover:bg-emerald-200"><b>No. ${u.unitNo}</b><span class="block text-[11px] font-medium">✓ Available</span><span class="block text-[11px]">&nbsp;</span></button>`;
          const where = b.status === 'checked_in' ? 'in-house' : 'arriving';
          return `<button type="button" data-open="${b.id}" class="rounded-lg border border-red-300 bg-red-100 p-2 text-left text-sm text-red-900 hover:bg-red-200">
            <b>No. ${u.unitNo}</b><span class="block truncate text-[11px] font-medium">${escapeHtml(b.guestName.split(' ')[0])}</span><span class="block truncate text-[11px]">${where}${b.balance ? ' · ₱ due' : ''}</span></button>`;
        }).join('')}</div></section>`;
    }).join('');
  } catch (err) {
    board.innerHTML = `<p class="text-red-700">${escapeHtml(err.message)}</p>`;
  }
}

document.getElementById('board').addEventListener('click', (e) => {
  const free = e.target.closest('[data-free]');
  if (free) openNewBooking(Number(free.dataset.free));
});

// ---------- views ----------
const VIEWS = ['today', 'queue', 'calendar', 'list', 'board'];
let currentView = 'today';

function showView(name) {
  currentView = name;
  document.querySelectorAll('[data-view]').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.view === name)));
  VIEWS.forEach((v) => document.getElementById(`view-${v}`).classList.toggle('hidden', v !== name));
  if (name === 'board') loadBoard();
  if (name === 'list') { loadTiles(); loadRows(); }
  loadView(name);
  try { sessionStorage.setItem('kubostay:desk-view', name); } catch { /* private mode */ }
}
document.querySelectorAll('[data-view]').forEach((t) => t.addEventListener('click', () => showView(t.dataset.view)));

function refreshAll() {
  if (currentView === 'list') { loadTiles(); loadRows(); }
  if (currentView === 'board') loadBoard();
  loadView(currentView);
  refreshQueueCount();
}

// ---------- booking detail ----------
document.addEventListener('click', (e) => {
  const opener = e.target.closest('[data-open], [data-collect]');
  if (opener && !detail.contains(opener)) openDetail(opener.dataset.open || opener.dataset.collect, Boolean(opener.dataset.collect));
});

async function openDetail(id, focusPayment = false) {
  openId = id;
  detailBody.innerHTML = '<p class="text-slate-500">Loading…</p>';
  if (!detail.open) detail.showModal();
  try {
    const [{ booking: b }, { payments }] = await Promise.all([api(`/bookings/${id}`), api(`/bookings/${id}/payments`)]);
    renderDetail(b, payments);
    if (focusPayment) detailBody.querySelector('#p-amount')?.focus();
  } catch (err) {
    detailBody.innerHTML = `<p class="text-red-700">${escapeHtml(err.message)}</p><button class="btn-ghost mt-4" data-close>Close</button>`;
  }
}

function renderDetail(b, payments) {
  const open = ['pending', 'confirmed', 'checked_in'].includes(b.status);
  const canCheckInNow = ['pending', 'confirmed'].includes(b.status) && b.checkIn <= today;
  const dueNow = b.status === 'pending' && b.paymentPlan !== 'on_arrival' ? b.downPaymentRequired - b.amountPaid : b.balance;
  detailBody.innerHTML = `
    <div class="flex items-start justify-between gap-3">
      <div><p class="font-mono text-xs text-slate-500">${escapeHtml(b.ref)}</p><h2 class="text-xl font-semibold">${escapeHtml(b.guestName)}</h2>
      <p class="text-sm text-slate-600">${escapeHtml(b.guestEmail)}${b.guestPhone ? ` · ${escapeHtml(b.guestPhone)}` : ''}</p></div>
      <div class="flex items-center gap-2">${statusBadge(b.status)}<button class="btn-ghost btn-sm" data-close aria-label="Close">✕</button></div>
    </div>
    <dl class="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
      <div><dt class="text-slate-500">Unit</dt><dd class="font-medium">${escapeHtml(b.cottageCategory)} No. ${b.cottageUnitNo}</dd></div>
      <div><dt class="text-slate-500">Dates</dt><dd class="font-medium">${formatDate(b.checkIn)}${b.stayType === 'overnight' ? ` → ${formatDate(b.checkOut)}` : ' (day tour)'}</dd></div>
      <div><dt class="text-slate-500">Guests</dt><dd class="font-medium">${b.guests}</dd></div>
      <div><dt class="text-slate-500">Total</dt><dd class="font-medium">${peso(b.totalAmount)}</dd></div>
      <div><dt class="text-slate-500">Paid</dt><dd class="font-medium">${peso(b.amountPaid)}</dd></div>
      <div><dt class="text-slate-500">Balance</dt><dd class="font-semibold ${b.balance ? 'text-coral-600' : 'text-sea-700'}">${peso(b.balance)}</dd></div>
      <div class="col-span-2 sm:col-span-3"><dt class="text-slate-500">Payment option</dt><dd class="font-medium">${b.paymentPlan === 'on_arrival' ? 'Pay on arrival at the front desk' : 'Pay online (GCash, Maya or card) before arrival'}</dd></div>
      ${b.addons?.length ? `<div class="col-span-2 sm:col-span-3"><dt class="text-slate-500">Extras (${peso(b.addonsTotal)})</dt><dd class="mt-1 flex flex-wrap gap-1.5">${b.addons.map((x) => `<span class="rounded-full bg-sand-100 px-2.5 py-0.5 text-xs font-medium">${x.icon} ${escapeHtml(x.name)} × ${x.quantity}</span>`).join('')}</dd></div>` : ''}
    </dl>
    ${b.notes ? `<p class="mt-3 rounded-lg bg-sand-50 p-3 text-sm">📝 ${escapeHtml(b.notes)}</p>` : ''}

    ${open && b.balance > 0 ? `
    <form id="pay-form" class="mt-4 grid gap-3 rounded-xl bg-sand-50 p-4 sm:grid-cols-3" novalidate>
      <p class="text-sm sm:col-span-3"><b>Collect payment.</b> ${b.status === 'pending' ? `At least <b>${peso(b.downPaymentRequired - b.amountPaid)}</b> (30%) confirms the booking.` : `Remaining balance: <b>${peso(b.balance)}</b>.`}</p>
      <div><label class="label" for="p-amount">Amount (₱)</label><input class="input" type="number" min="1" max="${b.balance}" id="p-amount" name="amount" value="${canCheckInNow ? b.balance : dueNow}"></div>
      <div><label class="label" for="p-method">Method</label><select class="input" id="p-method" name="method">${METHODS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>
      <div><label class="label" for="p-ref">Reference no.</label><input class="input" id="p-ref" name="reference" placeholder="not needed for cash"></div>
      <p data-form-error class="hidden rounded-lg bg-red-50 p-3 text-sm text-red-700 sm:col-span-3" role="alert"></p>
      <div class="flex flex-wrap gap-2 sm:col-span-3">
        ${canCheckInNow ? '<button class="btn-coral btn-sm" type="submit" data-then="check-in">Collect &amp; check in</button>' : ''}
        <button class="${canCheckInNow ? 'btn-ghost' : 'btn-coral'} btn-sm" type="submit" data-then="">Record payment only</button>
      </div>
    </form>` : ''}

    <div class="mt-4 flex flex-wrap gap-2">
      ${b.status === 'confirmed' ? '<button class="btn-primary btn-sm" data-act="check-in">Check in</button>' : ''}
      ${b.status === 'checked_in' ? `<button class="btn-primary btn-sm" data-act="check-out" ${b.balance ? 'disabled title="Collect the balance first"' : ''}>Check out</button>` : ''}
      ${['pending', 'confirmed'].includes(b.status) ? '<button class="btn-ghost btn-sm" data-act="edit">Edit</button><button class="btn-danger btn-sm" data-act="cancel">Cancel booking</button>' : ''}
      ${b.amountPaid === 0 ? '<button class="btn-danger btn-sm" data-act="delete">Delete</button>' : ''}
      <a class="btn-ghost btn-sm" href="/receipt.html?booking=${b.id}" target="_blank" rel="noopener">Receipt${['confirmed', 'checked_in', 'checked_out'].includes(b.status) ? ' &amp; QR' : ''}</a>
    </div>

    <form id="edit-booking" class="mt-4 hidden grid gap-3 rounded-xl border border-sand-200 p-4 sm:grid-cols-2" novalidate>
      <div><label class="label" for="eb-cottage">Unit</label><select class="input" id="eb-cottage" name="cottageId">${cottageOptions(cottages, b.cottageId)}</select></div>
      <div><label class="label" for="eb-guests">Guests</label><input class="input" type="number" min="1" id="eb-guests" name="guests" value="${b.guests}"></div>
      <div><label class="label" for="eb-in">Check-in</label><input class="input" type="date" id="eb-in" name="checkIn" value="${b.checkIn}"></div>
      <div><label class="label" for="eb-out">Check-out</label><input class="input" type="date" id="eb-out" name="checkOut" value="${b.checkOut}" ${b.stayType === 'day' ? 'disabled' : ''}></div>
      <div class="sm:col-span-2"><label class="label" for="eb-notes">Notes</label><input class="input" id="eb-notes" name="notes" value="${escapeHtml(b.notes || '')}"></div>
      <p data-form-error class="hidden rounded-lg bg-red-50 p-3 text-sm text-red-700 sm:col-span-2" role="alert"></p>
      <div class="sm:col-span-2"><button class="btn-primary btn-sm" type="submit">Save changes</button></div>
    </form>

    <h3 class="mt-6 text-base font-semibold">Payments</h3>
    ${payments.length ? `<ul class="mt-2 divide-y divide-sand-200 rounded-lg border border-sand-200 text-sm">${payments.map((p) => `
      <li class="flex flex-wrap justify-between gap-2 p-2"><span><b>${escapeHtml(p.payerAccount || p.methodName)}</b> · ${p.source === 'online' ? 'online' : 'front desk'} · ${p.kind.replace('_', ' ')}${p.receivedBy ? ` · by ${escapeHtml(p.receivedBy)}` : ''}<br><span class="font-mono text-xs text-slate-500">${escapeHtml(p.reference || '—')}</span></span>
      <span>${peso(p.amount)} <span class="text-slate-500">(${p.status})</span></span></li>`).join('')}</ul>` : '<p class="mt-1 text-sm text-slate-500">No payments yet.</p>'}`;

  const payForm = detailBody.querySelector('#pay-form');
  payForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFormError(payForm);
    const then = e.submitter?.dataset.then;
    await withBusy(e.submitter, 'Saving…', async () => {
      try {
        const res = await api(`/bookings/${b.id}/payments`, { method: 'POST', body: { ...formData(payForm), amount: Number(payForm.amount.value) } });
        if (then === 'check-in') {
          await api(`/bookings/${b.id}/check-in`, { method: 'POST' });
          toast(`Paid (${res.payment.reference}) and checked in`);
        } else {
          toast(`Payment recorded · ${res.payment.reference}`);
        }
        openDetail(b.id);
        refreshAll();
      } catch (err) { showFormError(payForm, err); }
    });
  });

  detailBody.querySelector('#edit-booking')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    clearFormError(form);
    const body = { ...formData(form), cottageId: Number(form.cottageId.value), guests: Number(form.guests.value) };
    if (b.stayType === 'day') delete body.checkOut;
    await withBusy(form.querySelector('[type=submit]'), 'Saving…', async () => {
      try {
        const { booking } = await api(`/bookings/${b.id}`, { method: 'PUT', body });
        toast(`Booking updated · total ${peso(booking.totalAmount)}`);
        openDetail(b.id);
        refreshAll();
      } catch (err) { showFormError(form, err); }
    });
  });
}

async function runAction(id, act, button) {
  const confirmText = { cancel: 'Cancel this booking and release the unit?', delete: 'Delete this booking permanently? This cannot be undone.' }[act];
  if (confirmText && !confirm(confirmText)) return;
  await withBusy(button, 'Working…', async () => {
    try {
      if (act === 'delete') {
        await api(`/bookings/${id}`, { method: 'DELETE' });
        toast('Booking deleted');
        detail.close();
      } else {
        await api(`/bookings/${id}/${act}`, { method: 'POST' });
        toast({ 'check-in': 'Guest checked in', 'check-out': 'Guest checked out', cancel: 'Booking cancelled' }[act]);
        if (detail.open) openDetail(id);
      }
      refreshAll();
    } catch (err) { toast(err.message, 'error'); }
  });
}

// Row and card buttons (Check in / Check out) work without opening the dialog.
for (const area of [rows, document.getElementById('view-today')]) {
  area.addEventListener('click', (e) => {
    const button = e.target.closest('[data-act]');
    if (button) runAction(button.dataset.id, button.dataset.act, button);
  });
}

detail.addEventListener('click', (e) => {
  if (e.target === detail || e.target.closest('[data-close]')) { detail.close(); return; }
  const button = e.target.closest('[data-act]');
  if (!button) return;
  if (button.dataset.act === 'edit') { detailBody.querySelector('#edit-booking').classList.toggle('hidden'); return; }
  runAction(openId, button.dataset.act, button);
});

// ---------- walk-in booking ----------
const guestSelect = document.getElementById('guestId');
let guestTimer;
document.getElementById('guest-search').addEventListener('input', (e) => {
  clearTimeout(guestTimer);
  guestTimer = setTimeout(async () => {
    const q = e.target.value.trim();
    if (q.length < 2) return;
    const { users } = await api(`/guests?q=${encodeURIComponent(q)}&limit=20`);
    guestSelect.innerHTML = users.length
      ? users.map((u) => `<option value="${u.id}">${escapeHtml(u.name)} · ${escapeHtml(u.email)}</option>`).join('')
      : '<option value="">No guest found</option>';
  }, 250);
});
newForm.querySelectorAll('[name="guestMode"]').forEach((r) => r.addEventListener('change', () => {
  const walkin = newForm.guestMode.value === 'walkin';
  document.getElementById('existing-guest').classList.toggle('hidden', walkin);
  document.getElementById('walkin-guest').classList.toggle('hidden', !walkin);
}));

function openNewBooking(cottageId, date = today) {
  newForm.reset();
  clearFormError(newForm);
  newForm.checkIn.value = date;
  newForm.checkIn.min = today;
  newForm.checkOut.value = addDays(date, 1);
  if (cottageId) newForm.cottageId.value = String(cottageId);
  newForm.cottageId.dispatchEvent(new Event('change'));
  document.getElementById('existing-guest').classList.remove('hidden');
  document.getElementById('walkin-guest').classList.add('hidden');
  updateQuote();
  newDialog.showModal();
}
document.getElementById('new-btn').addEventListener('click', () => openNewBooking());
newDialog.querySelector('[data-close]').addEventListener('click', () => newDialog.close());

let quoteTimer;
function updateQuote() {
  clearTimeout(quoteTimer);
  quoteTimer = setTimeout(async () => {
    const box = document.getElementById('quote-box');
    const day = newForm.stayType.value === 'day';
    newForm.checkOut.disabled = day;
    if (day || newForm.checkOut.value <= newForm.checkIn.value) newForm.checkOut.value = addDays(newForm.checkIn.value, 1);
    if (!newForm.cottageId.value || !newForm.checkIn.value) return;
    const params = new URLSearchParams({ cottageId: newForm.cottageId.value, stayType: newForm.stayType.value, checkIn: newForm.checkIn.value, checkOut: newForm.checkOut.value, guests: newForm.guests.value || 1 });
    try {
      const { quote } = await api(`/quote?${params}`);
      box.innerHTML = `<div class="flex flex-wrap justify-between gap-2"><span>${quote.lines.map((l) => `${formatDate(l.date, { month: 'short', day: 'numeric' })}: ${peso(l.amount)}${l.rule !== 'Regular rate' ? ` (${escapeHtml(l.rule)})` : ''}`).join(' · ')}</span>
        <span>${quote.entranceFee ? `Entrance ${quote.guests} × ${peso(quote.feePerGuest)} · ` : ''}Total <b>${peso(quote.total)}</b> · Down payment <b class="text-coral-600">${peso(quote.downPayment)}</b></span></div>`;
    } catch (err) { box.innerHTML = `<span class="text-red-700">${escapeHtml(err.message)}</span>`; }
  }, 200);
}
// Picking a unit sets its stay type: nipa huts are day tours, rooms are overnight.
newForm.cottageId.addEventListener('change', () => {
  const unit = cottages.find((c) => String(c.id) === newForm.cottageId.value);
  if (unit && unit.stayOptions && unit.stayOptions !== 'both') newForm.stayType.value = unit.stayOptions;
});
newForm.addEventListener('change', updateQuote);

newForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFormError(newForm);
  await withBusy(newForm.querySelector('[type=submit]'), 'Saving…', async () => {
    try {
      let guestId = newForm.guestId.value;
      if (newForm.guestMode.value === 'walkin') {
        // New walk-in guests get an account with a random password; the front desk can reset it later.
        const password = `Kubo${Math.random().toString(36).slice(2, 10)}9`;
        const { user } = await api('/users', { method: 'POST', body: { name: newForm.name.value, email: newForm.email.value, phone: newForm.phone.value, password, role: 'guest' } });
        guestId = user.id;
      }
      const { booking } = await api('/bookings', {
        method: 'POST',
        body: {
          guestId: Number(guestId) || undefined,
          cottageId: Number(newForm.cottageId.value),
          stayType: newForm.stayType.value,
          checkIn: newForm.checkIn.value,
          checkOut: newForm.checkOut.value,
          guests: Number(newForm.guests.value),
          notes: newForm.notes.value,
          paymentPlan: 'on_arrival', // walk-ins pay at the desk
        },
      });
      toast(`Booking ${booking.ref} created`);
      newDialog.close();
      refreshAll();
      openDetail(booking.id, true);
    } catch (err) { showFormError(newForm, err); }
  });
});

/** Owner's income strip: this month, this year and last year, from the monthly report. */
async function loadOwnerIncome() {
  const box = document.getElementById('owner-income');
  try {
    const m = await api('/reports/monthly');
    const month = m.months.find((x) => x.month === todayManila().slice(0, 7));
    const now = m.thisMonth ?? 0;
    const monthName = month ? month.name : 'This month';
    const cell = (label, value, sub) => `<div><p class="text-xs font-semibold uppercase tracking-wide text-slate-500">${label}</p><p class="font-display text-xl font-bold text-sea-900">${value}</p>${sub ? `<p class="text-xs text-slate-500">${sub}</p>` : ''}</div>`;
    box.innerHTML = [
      cell(`Income · ${monthName}`, peso(now), 'Received so far'),
      cell(`Income · ${m.year}`, peso(m.total), 'This year so far'),
      cell(`Income · ${m.year - 1}`, peso(m.lastYearTotal), 'Last year'),
      '<div class="flex items-center text-sm font-semibold text-sea-700 sm:justify-end">Monthly report →</div>',
    ].join('');
    box.classList.remove('hidden');
    box.classList.add('grid');
  } catch { /* not an owner, or reports unavailable: keep it hidden */ }
}

(async function init() {
  const user = await requireUser(['owner', 'staff']);
  renderNav();
  if (user.role === 'owner') loadOwnerIncome();
  cottages = (await api('/cottages')).cottages;
  newForm.cottageId.innerHTML = cottageOptions(cottages, null, (c) => `No. ${c.unitNo} · ${c.capacity} pax · ${peso(c.dayRate)}/${peso(c.overnightRate)}`);
  initTools({ openDetail, openNewBooking, refreshAll });
  let saved = 'today';
  try { saved = sessionStorage.getItem('kubostay:desk-view') || 'today'; } catch { /* private mode */ }
  showView(VIEWS.includes(saved) ? saved : 'today');
})();
