import {
  api, requireUser, renderNav, peso, formatDate, statusBadge, escapeHtml, toast, withBusy, showFormError, clearFormError, todayManila, addDays, formData,
} from './common.js';

const today = todayManila();
const detail = document.getElementById('detail');
const detailBody = document.getElementById('detail-body');
let page = 1;
let cottages = [];

document.getElementById('today-label').textContent = formatDate(today, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

// ---------- tabs ----------
function showTab(name) {
  document.querySelectorAll('[data-tab]').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === name)));
  ['today', 'all', 'new'].forEach((n) => document.getElementById(`panel-${n}`).classList.toggle('hidden', n !== name));
  if (name === 'today') loadToday();
  if (name === 'all') loadAll();
}
document.querySelectorAll('[data-tab]').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));

// ---------- today ----------
function miniCard(b, action) {
  return `<button class="card w-full p-3 text-left hover:border-sea-300" data-open="${b.id}">
    <div class="flex items-start justify-between gap-2"><div>
      <p class="font-semibold">${escapeHtml(b.guestName)}</p>
      <p class="text-sm text-slate-600">${escapeHtml(b.cottageName)} · ${b.guests} pax</p>
      <p class="text-xs text-slate-500">${escapeHtml(b.ref)} · ${formatDate(b.checkIn, { month: 'short', day: 'numeric' })}${b.stayType === 'overnight' ? ` → ${formatDate(b.checkOut, { month: 'short', day: 'numeric' })}` : ' day use'}</p>
    </div>${statusBadge(b.status)}</div>
    ${action ? `<p class="mt-2 text-xs font-semibold text-sea-700">${action}</p>` : ''}
  </button>`;
}

function empty(text) {
  return `<p class="rounded-xl border border-dashed border-sand-300 p-4 text-sm text-slate-500">${text}</p>`;
}

async function loadToday() {
  ['arrivals', 'inhouse', 'pendings'].forEach((id) => { document.getElementById(id).innerHTML = '<div class="card h-20 animate-pulse bg-sand-100"></div>'; });
  try {
    const { bookings } = await api('/bookings?status=pending,confirmed,checked_in&limit=200');
    const arrivals = bookings.filter((b) => b.checkIn === today && b.status !== 'checked_in');
    const inhouse = bookings.filter((b) => b.status === 'checked_in');
    const pendings = bookings.filter((b) => b.status === 'pending').sort((a, b) => a.checkIn.localeCompare(b.checkIn));
    const departures = inhouse.filter((b) => (b.stayType === 'day' ? b.checkIn <= today : b.checkOut <= today));
    document.getElementById('stats').innerHTML = [
      ['Arriving today', arrivals.length], ['In-house now', inhouse.length], ['Checking out today', departures.length], ['Pending down payment', pendings.length],
    ].map(([label, n]) => `<div class="card p-4"><p class="text-sm text-slate-600">${label}</p><p class="font-display text-3xl font-bold text-sea-900">${n}</p></div>`).join('');
    document.getElementById('arrivals').innerHTML = arrivals.length ? arrivals.map((b) => miniCard(b, b.status === 'confirmed' ? 'Ready to check in →' : 'Collect down payment first →')).join('') : empty('No arrivals today.');
    document.getElementById('inhouse').innerHTML = inhouse.length ? inhouse.map((b) => miniCard(b, b.balance ? `Balance ${peso(b.balance)} before check-out` : 'Fully paid · ready to check out')).join('') : empty('No guests checked in.');
    document.getElementById('pendings').innerHTML = pendings.length ? pendings.slice(0, 12).map((b) => miniCard(b, `Down payment ${peso(b.downPaymentRequired - b.amountPaid)} due`)).join('') : empty('No pending bookings.');
  } catch (err) {
    toast(err.message, 'error');
  }
}

// ---------- all bookings ----------
const filterForm = document.getElementById('filter-form');
let filterTimer;
filterForm.addEventListener('input', () => {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(() => { page = 1; loadAll(); }, 250);
});
filterForm.addEventListener('submit', (e) => e.preventDefault());
document.getElementById('prev').addEventListener('click', () => { if (page > 1) { page -= 1; loadAll(); } });
document.getElementById('next').addEventListener('click', () => { page += 1; loadAll(); });

async function loadAll() {
  const rows = document.getElementById('all-rows');
  rows.innerHTML = '<tr><td colspan="7" class="p-6 text-center text-slate-500">Loading…</td></tr>';
  const params = new URLSearchParams({ ...formData(filterForm), page, limit: 20 });
  [...params.keys()].forEach((k) => { if (!params.get(k)) params.delete(k); });
  try {
    const data = await api(`/bookings?${params}`);
    const pages = Math.max(Math.ceil(data.total / data.limit), 1);
    if (page > pages) { page = pages; }
    document.getElementById('page-info').textContent = `${data.total} booking(s) · page ${data.page} of ${pages}`;
    document.getElementById('prev').disabled = data.page <= 1;
    document.getElementById('next').disabled = data.page >= pages;
    rows.innerHTML = data.bookings.length ? data.bookings.map((b) => `
      <tr class="cursor-pointer hover:bg-sea-50" data-open="${b.id}" tabindex="0">
        <td class="font-mono text-xs">${escapeHtml(b.ref)}</td>
        <td>${escapeHtml(b.guestName)}</td>
        <td>${escapeHtml(b.cottageName)}</td>
        <td class="whitespace-nowrap">${formatDate(b.checkIn, { month: 'short', day: 'numeric' })}${b.stayType === 'overnight' ? ` – ${formatDate(b.checkOut, { month: 'short', day: 'numeric' })}` : ' (day)'}</td>
        <td>${statusBadge(b.status)}</td>
        <td class="text-right">${peso(b.totalAmount)}</td>
        <td class="text-right ${b.balance && b.status !== 'cancelled' ? 'font-semibold text-coral-600' : ''}">${peso(b.balance)}</td>
      </tr>`).join('') : '<tr><td colspan="7" class="p-6 text-center text-slate-500">No bookings match.</td></tr>';
  } catch (err) {
    rows.innerHTML = `<tr><td colspan="7" class="p-6 text-center text-red-700">${escapeHtml(err.message)}</td></tr>`;
  }
}

// ---------- booking detail ----------
document.addEventListener('click', (e) => {
  const opener = e.target.closest('[data-open]');
  if (opener && !detail.contains(opener)) openDetail(opener.dataset.open);
});
document.addEventListener('keydown', (e) => {
  const opener = e.target.closest?.('tr[data-open]');
  if (opener && e.key === 'Enter') openDetail(opener.dataset.open);
});

let openId = null; // which booking the dialog is showing

async function openDetail(id) {
  openId = id;
  detailBody.innerHTML = '<p class="text-slate-500">Loading…</p>';
  if (!detail.open) detail.showModal();
  try {
    const [{ booking: b }, { payments }] = await Promise.all([api(`/bookings/${id}`), api(`/bookings/${id}/payments`)]);
    renderDetail(b, payments);
  } catch (err) {
    detailBody.innerHTML = `<p class="text-red-700">${escapeHtml(err.message)}</p><button class="btn-ghost mt-4" data-close>Close</button>`;
  }
}

function renderDetail(b, payments) {
  const open = ['pending', 'confirmed', 'checked_in'].includes(b.status);
  const dueNow = b.status === 'pending' ? b.downPaymentRequired - b.amountPaid : b.balance;
  detailBody.innerHTML = `
    <div class="flex items-start justify-between gap-3">
      <div><p class="font-mono text-xs text-slate-500">${escapeHtml(b.ref)}</p><h2 class="text-xl font-semibold">${escapeHtml(b.guestName)}</h2>
      <p class="text-sm text-slate-600">${escapeHtml(b.guestEmail)}${b.guestPhone ? ` · ${escapeHtml(b.guestPhone)}` : ''}</p></div>
      <div class="flex items-center gap-2">${statusBadge(b.status)}<button class="btn-ghost btn-sm" data-close aria-label="Close">✕</button></div>
    </div>
    <dl class="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
      <div><dt class="text-slate-500">Cottage</dt><dd class="font-medium">${escapeHtml(b.cottageName)}</dd></div>
      <div><dt class="text-slate-500">Dates</dt><dd class="font-medium">${formatDate(b.checkIn)}${b.stayType === 'overnight' ? ` → ${formatDate(b.checkOut)}` : ' (day use)'}</dd></div>
      <div><dt class="text-slate-500">Guests</dt><dd class="font-medium">${b.guests}</dd></div>
      <div><dt class="text-slate-500">Total</dt><dd class="font-medium">${peso(b.totalAmount)}</dd></div>
      <div><dt class="text-slate-500">Paid</dt><dd class="font-medium">${peso(b.amountPaid)}</dd></div>
      <div><dt class="text-slate-500">Balance</dt><dd class="font-semibold ${b.balance ? 'text-coral-600' : 'text-sea-700'}">${peso(b.balance)}</dd></div>
    </dl>
    ${b.notes ? `<p class="mt-3 rounded-lg bg-sand-50 p-3 text-sm">📝 ${escapeHtml(b.notes)}</p>` : ''}

    <div class="mt-4 flex flex-wrap gap-2">
      ${b.status === 'confirmed' ? `<button class="btn-primary btn-sm" data-act="check-in">Check in</button>` : ''}
      ${b.status === 'checked_in' ? `<button class="btn-primary btn-sm" data-act="check-out" ${b.balance ? 'disabled title="Collect the balance first"' : ''}>Check out</button>` : ''}
      ${['pending', 'confirmed'].includes(b.status) ? '<button class="btn-ghost btn-sm" data-act="edit">Edit</button><button class="btn-danger btn-sm" data-act="cancel">Cancel booking</button>' : ''}
      ${b.amountPaid === 0 ? '<button class="btn-danger btn-sm" data-act="delete">Delete</button>' : ''}
    </div>

    <form id="edit-booking" class="mt-4 hidden grid gap-3 rounded-xl border border-sand-200 p-4 sm:grid-cols-2" novalidate>
      <div><label class="label" for="eb-cottage">Cottage</label><select class="input" id="eb-cottage" name="cottageId">${cottages.map((c) => `<option value="${c.id}" ${c.id === b.cottageId ? 'selected' : ''}>${escapeHtml(c.name)} (${c.capacity} pax)</option>`).join('')}</select></div>
      <div><label class="label" for="eb-guests">Guests</label><input class="input" type="number" min="1" id="eb-guests" name="guests" value="${b.guests}"></div>
      <div><label class="label" for="eb-in">Check-in</label><input class="input" type="date" id="eb-in" name="checkIn" value="${b.checkIn}"></div>
      <div><label class="label" for="eb-out">Check-out</label><input class="input" type="date" id="eb-out" name="checkOut" value="${b.checkOut}" ${b.stayType === 'day' ? 'disabled' : ''}></div>
      <div class="sm:col-span-2"><label class="label" for="eb-notes">Notes</label><input class="input" id="eb-notes" name="notes" value="${escapeHtml(b.notes || '')}"></div>
      <p data-form-error class="hidden rounded-lg bg-red-50 p-3 text-sm text-red-700 sm:col-span-2" role="alert"></p>
      <div class="sm:col-span-2"><button class="btn-primary btn-sm" type="submit">Save changes</button></div>
    </form>

    <h3 class="mt-6 text-base font-semibold">Payments</h3>
    ${payments.length ? `<ul class="mt-2 divide-y divide-sand-200 rounded-lg border border-sand-200 text-sm">${payments.map((p) => `
      <li class="flex flex-wrap justify-between gap-2 p-2"><span><b>${escapeHtml(p.reference || '—')}</b> · ${p.method.toUpperCase()} · ${p.kind.replace('_', ' ')}${p.receivedBy ? ` · by ${escapeHtml(p.receivedBy)}` : ''}</span>
      <span>${peso(p.amount)} <span class="text-slate-500">(${p.status})</span></span></li>`).join('')}</ul>` : '<p class="mt-1 text-sm text-slate-500">No payments yet.</p>'}

    ${open && b.balance > 0 ? `
    <form id="pay-form" class="mt-4 grid gap-3 rounded-xl bg-sand-50 p-4 sm:grid-cols-3" novalidate>
      <p class="text-sm sm:col-span-3">${b.status === 'pending' ? `Down payment due: <b>${peso(dueNow)}</b> (confirms the booking)` : `Remaining balance: <b>${peso(dueNow)}</b>`}</p>
      <div><label class="label" for="p-amount">Amount (₱)</label><input class="input" type="number" min="1" max="${b.balance}" id="p-amount" name="amount" value="${dueNow}"></div>
      <div><label class="label" for="p-method">Method</label><select class="input" id="p-method" name="method"><option value="cash">Cash</option><option value="gcash">GCash</option><option value="bank">Bank transfer</option></select></div>
      <div><label class="label" for="p-ref">Reference no.</label><input class="input" id="p-ref" name="reference" placeholder="for GCash / bank"></div>
      <p data-form-error class="hidden rounded-lg bg-red-50 p-3 text-sm text-red-700 sm:col-span-3" role="alert"></p>
      <div class="sm:col-span-3"><button class="btn-coral btn-sm" type="submit">Record payment</button></div>
    </form>` : ''}`;

  detailBody.querySelector('#pay-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    clearFormError(form);
    await withBusy(form.querySelector('[type=submit]'), 'Saving…', async () => {
      try {
        const res = await api(`/bookings/${b.id}/payments`, { method: 'POST', body: { ...formData(form), amount: Number(form.amount.value) } });
        toast(`Payment recorded · ${res.payment.reference}`);
        refreshAfterChange(b.id);
      } catch (err) { showFormError(form, err); }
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
        refreshAfterChange(b.id);
      } catch (err) { showFormError(form, err); }
    });
  });
}

function refreshAfterChange(id) {
  openDetail(id);
  loadToday();
  if (!document.getElementById('panel-all').classList.contains('hidden')) loadAll();
}

detail.addEventListener('click', async (e) => {
  if (e.target === detail || e.target.closest('[data-close]')) { detail.close(); return; }
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const id = openId;
  const act = btn.dataset.act;
  if (act === 'edit') { detailBody.querySelector('#edit-booking').classList.toggle('hidden'); return; }
  const confirmText = { cancel: 'Cancel this booking and release the cottage?', delete: 'Delete this booking permanently? This cannot be undone.' }[act];
  if (confirmText && !confirm(confirmText)) return;
  await withBusy(btn, 'Working…', async () => {
    try {
      if (act === 'delete') {
        await api(`/bookings/${id}`, { method: 'DELETE' });
        toast('Booking deleted');
        detail.close();
        loadToday();
        loadAll();
        return;
      }
      await api(`/bookings/${id}/${act}`, { method: 'POST' });
      toast({ 'check-in': 'Guest checked in', 'check-out': 'Guest checked out', cancel: 'Booking cancelled' }[act]);
      refreshAfterChange(id);
    } catch (err) { toast(err.message, 'error'); }
  });
});


// ---------- new booking ----------
const newForm = document.getElementById('new-form');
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
    updateQuote();
  }, 250);
});
newForm.querySelectorAll('[name="guestMode"]').forEach((r) => r.addEventListener('change', () => {
  const walkin = newForm.guestMode.value === 'walkin';
  document.getElementById('existing-guest').classList.toggle('hidden', walkin);
  document.getElementById('walkin-guest').classList.toggle('hidden', !walkin);
}));

newForm.checkIn.value = today;
newForm.checkIn.min = today;
newForm.checkOut.value = addDays(today, 1);

let quoteTimer;
function updateQuote() {
  clearTimeout(quoteTimer);
  quoteTimer = setTimeout(async () => {
    const box = document.getElementById('quote-box');
    const day = newForm.stayType.value === 'day';
    newForm.checkOut.disabled = day;
    if (day || newForm.checkOut.value <= newForm.checkIn.value) newForm.checkOut.value = addDays(newForm.checkIn.value, 1);
    if (!newForm.cottageId.value || !newForm.checkIn.value) return;
    const params = new URLSearchParams({ cottageId: newForm.cottageId.value, stayType: newForm.stayType.value, checkIn: newForm.checkIn.value, checkOut: newForm.checkOut.value });
    try {
      const { quote } = await api(`/quote?${params}`);
      box.innerHTML = `<div class="flex flex-wrap justify-between gap-2"><span>${quote.lines.map((l) => `${formatDate(l.date, { month: 'short', day: 'numeric' })}: ${peso(l.amount)}${l.rule !== 'Regular rate' ? ` (${escapeHtml(l.rule)})` : ''}`).join(' · ')}</span>
        <span>Total <b>${peso(quote.total)}</b> · Down payment <b class="text-coral-600">${peso(quote.downPayment)}</b></span></div>`;
    } catch (err) { box.innerHTML = `<span class="text-red-700">${escapeHtml(err.message)}</span>`; }
  }, 200);
}
newForm.addEventListener('change', updateQuote);

newForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFormError(newForm);
  await withBusy(newForm.querySelector('[type=submit]'), 'Saving…', async () => {
    try {
      let guestId = newForm.guestId.value;
      if (newForm.guestMode.value === 'walkin') {
        // Walk-in guests get an account with a random password; they can reset it with the front desk later.
        const password = `Kubo${Math.random().toString(36).slice(2, 10)}9`;
        const { user } = await api('/users', { method: 'POST', body: { name: newForm.name.value, email: newForm.email.value, phone: newForm.phone.value, password, role: 'guest' } });
        guestId = user.id;
      }
      const body = {
        guestId: Number(guestId) || undefined,
        cottageId: Number(newForm.cottageId.value),
        stayType: newForm.stayType.value,
        checkIn: newForm.checkIn.value,
        checkOut: newForm.checkOut.value,
        guests: Number(newForm.guests.value),
        notes: newForm.notes.value,
      };
      const { booking } = await api('/bookings', { method: 'POST', body });
      toast(`Booking ${booking.ref} created`);
      newForm.reset();
      newForm.checkIn.value = today;
      newForm.checkOut.value = addDays(today, 1);
      openDetail(booking.id);
    } catch (err) { showFormError(newForm, err); }
  });
});

(async function init() {
  await requireUser(['owner', 'staff']);
  renderNav();
  cottages = (await api('/cottages')).cottages;
  newForm.cottageId.innerHTML = cottages.map((c) => `<option value="${c.id}">${escapeHtml(c.name)} · ${c.capacity} pax · ${peso(c.dayRate)}/${peso(c.overnightRate)}</option>`).join('');
  updateQuote();
  loadToday();
})();
