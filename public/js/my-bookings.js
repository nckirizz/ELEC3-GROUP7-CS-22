import {
  api, requireUser, renderNav, peso, formatDate, statusBadge, escapeHtml, toast, withBusy, showFormError, clearFormError, todayManila, addDays,
} from './common.js';

const list = document.getElementById('list');
const banner = document.getElementById('banner');
const editDialog = document.getElementById('edit-dialog');
const editForm = document.getElementById('edit-form');
let bookings = [];
let online = { enabled: false };
let editing = null;

function showBanner(text, tone = 'sea') {
  banner.className = `mt-4 rounded-xl p-4 text-sm ${tone === 'red' ? 'bg-red-50 text-red-800' : 'bg-sea-50 text-sea-900'}`;
  banner.textContent = text;
}

function bookingCard(b) {
  const pending = b.status === 'pending';
  const due = Math.max(b.downPaymentRequired - b.amountPaid, 0);
  return `
  <article class="card p-5" id="booking-${b.id}">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p class="text-xs font-semibold uppercase tracking-wide text-slate-500">${escapeHtml(b.ref)}</p>
        <h2 class="text-lg font-semibold">${escapeHtml(b.cottageName)}</h2>
        <p class="text-sm text-slate-600">${formatDate(b.checkIn, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
          ${b.stayType === 'overnight' ? ` → ${formatDate(b.checkOut, { weekday: 'short', month: 'short', day: 'numeric' })} · ${b.length} night${b.length > 1 ? 's' : ''}` : ' · day use'}
          · ${b.guests} guest(s)</p>
      </div>
      ${statusBadge(b.status)}
    </div>
    <dl class="mt-4 grid grid-cols-3 gap-2 rounded-lg bg-sand-50 p-3 text-sm">
      <div><dt class="text-slate-500">Total</dt><dd class="font-semibold">${peso(b.totalAmount)}</dd></div>
      <div><dt class="text-slate-500">Paid</dt><dd class="font-semibold">${peso(b.amountPaid)}</dd></div>
      <div><dt class="text-slate-500">Balance</dt><dd class="font-semibold ${b.balance ? 'text-coral-600' : 'text-sea-700'}">${peso(b.balance)}</dd></div>
    </dl>
    ${pending ? `<p class="mt-3 text-sm text-amber-800">Down payment of <b>${peso(due)}</b> needed to confirm this booking.</p>` : ''}
    <div class="mt-4 flex flex-wrap gap-2">
      ${pending && online.enabled ? `<button class="btn-coral btn-sm" data-pay="${b.id}">Pay ${peso(due)} online (test mode)</button>` : ''}
      ${pending && !online.enabled ? '<span class="text-xs text-slate-500">Online payment is off. Pay the down payment at the front desk or via GCash with the staff.</span>' : ''}
      ${pending ? `<button class="btn-ghost btn-sm" data-edit="${b.id}">Change dates</button><button class="btn-danger btn-sm" data-cancel="${b.id}">Cancel</button>` : ''}
      <button class="btn-ghost btn-sm" data-payments="${b.id}" aria-expanded="false">Payments</button>
    </div>
    <div class="mt-3 hidden" data-payments-box="${b.id}"></div>
  </article>`;
}

async function load() {
  list.innerHTML = '<div class="card h-40 animate-pulse bg-sand-100"></div><div class="card h-40 animate-pulse bg-sand-100"></div>';
  try {
    const data = await api('/bookings?limit=100');
    bookings = data.bookings;
    if (!bookings.length) {
      list.innerHTML = `<div class="card p-8 text-center"><p class="text-lg font-semibold">No bookings yet</p>
        <p class="mt-1 text-slate-600">Find a free nipa hut or room for your beach day.</p><a class="btn-primary mt-4" href="/">Check availability</a></div>`;
      return;
    }
    const upcoming = bookings.filter((b) => ['pending', 'confirmed', 'checked_in'].includes(b.status));
    const past = bookings.filter((b) => !upcoming.includes(b));
    list.innerHTML = `
      ${upcoming.length ? `<h2 class="text-sm font-semibold uppercase tracking-wide text-slate-500">Upcoming</h2>${upcoming.map(bookingCard).join('')}` : ''}
      ${past.length ? `<h2 class="pt-4 text-sm font-semibold uppercase tracking-wide text-slate-500">Past and cancelled</h2>${past.map(bookingCard).join('')}` : ''}`;
  } catch (err) {
    list.innerHTML = `<p class="rounded-xl bg-red-50 p-6 text-red-700">${escapeHtml(err.message)}</p>`;
  }
}

list.addEventListener('click', async (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  if (t.dataset.pay) {
    await withBusy(t, 'Opening checkout…', async () => {
      try {
        const { checkoutUrl } = await api(`/bookings/${t.dataset.pay}/pay-online`, { method: 'POST' });
        location.href = checkoutUrl;
      } catch (err) { toast(err.message, 'error'); }
    });
  } else if (t.dataset.cancel) {
    if (!confirm('Cancel this booking? The cottage will be released for other guests.')) return;
    try {
      await api(`/bookings/${t.dataset.cancel}/cancel`, { method: 'POST' });
      toast('Booking cancelled');
      load();
    } catch (err) { toast(err.message, 'error'); }
  } else if (t.dataset.edit) {
    editing = bookings.find((b) => String(b.id) === t.dataset.edit);
    document.getElementById('edit-ref').textContent = editing.ref;
    editForm.checkIn.value = editing.checkIn;
    editForm.checkIn.min = todayManila();
    editForm.checkOut.value = editing.checkOut;
    editForm.checkOut.disabled = editing.stayType === 'day';
    editForm.guests.value = editing.guests;
    clearFormError(editForm);
    editDialog.showModal();
  } else if (t.dataset.payments) {
    const box = list.querySelector(`[data-payments-box="${t.dataset.payments}"]`);
    const open = box.classList.toggle('hidden') === false;
    t.setAttribute('aria-expanded', String(open));
    if (!open) return;
    box.innerHTML = '<p class="text-sm text-slate-500">Loading…</p>';
    try {
      const { payments } = await api(`/bookings/${t.dataset.payments}/payments`);
      box.innerHTML = payments.length
        ? `<ul class="divide-y divide-sand-200 rounded-lg border border-sand-200 text-sm">${payments.map((p) => `
          <li class="flex flex-wrap justify-between gap-2 p-2"><span>${escapeHtml(p.reference || 'Awaiting payment')} · ${p.method.toUpperCase()} · ${p.kind.replace('_', ' ')}</span>
          <span class="font-semibold">${peso(p.amount)} <span class="font-normal text-slate-500">(${p.status})</span></span></li>`).join('')}</ul>`
        : '<p class="text-sm text-slate-500">No payments yet.</p>';
    } catch (err) { box.innerHTML = `<p class="text-sm text-red-700">${escapeHtml(err.message)}</p>`; }
  }
});

editForm.checkIn.addEventListener('change', () => {
  if (editing?.stayType === 'day' || editForm.checkOut.value <= editForm.checkIn.value) {
    editForm.checkOut.value = addDays(editForm.checkIn.value, 1);
  }
});
editDialog.querySelector('[data-close]').addEventListener('click', () => editDialog.close());
editForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFormError(editForm);
  await withBusy(editForm.querySelector('[type=submit]'), 'Saving…', async () => {
    try {
      const body = { checkIn: editForm.checkIn.value, guests: Number(editForm.guests.value) };
      if (editing.stayType === 'overnight') body.checkOut = editForm.checkOut.value;
      const { booking } = await api(`/bookings/${editing.id}`, { method: 'PUT', body });
      editDialog.close();
      toast(`Updated. New total: ${peso(booking.totalAmount)}`);
      load();
    } catch (err) { showFormError(editForm, err); }
  });
});

/** After Xendit redirects back, ask OUR server to check the invoice with Xendit. */
async function verifyReturn() {
  const params = new URLSearchParams(location.search);
  const paid = params.get('paid');
  if (params.get('failed')) showBanner('The online payment was not completed. You can try again or pay at the front desk.', 'red');
  if (params.get('new')) showBanner('Booking saved! It is pending until the down payment is paid.');
  if (params.get('welcome')) showBanner('Welcome to KuboStay! Your account is ready.');
  if (!paid) return;
  showBanner('Checking your payment with Xendit…');
  try {
    const { payment } = await api(`/payments/online/${paid}/verify`, { method: 'POST' });
    if (payment.status === 'paid') showBanner(`Payment received (${payment.reference}). Your booking is confirmed.`);
    else showBanner(`Payment status: ${payment.status}. If you just paid, refresh in a minute.`);
  } catch (err) { showBanner(err.message, 'red'); }
  history.replaceState(null, '', location.pathname);
}

(async function init() {
  await requireUser(['guest']);
  renderNav();
  online = await api('/payments/online/status').catch(() => ({ enabled: false }));
  await verifyReturn();
  load();
})();
