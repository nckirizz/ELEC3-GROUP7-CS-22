// Guest's bookings: tabs, a progress tracker per booking, payment progress,
// cashless payment (GCash, Maya, card), changing dates and cancelling.
import {
  api, requireUser, renderNav, peso, formatDate, statusBadge, escapeHtml, toast, withBusy, showFormError, clearFormError, todayManila, addDays, slug, tip,
} from './common.js';

const list = document.getElementById('list');
const banner = document.getElementById('banner');
const editDialog = document.getElementById('edit-dialog');
const editForm = document.getElementById('edit-form');
let bookings = [];
let online = { enabled: false, mode: 'off', methods: [] };
let editing = null;
let tab = 'upcoming';

const METHOD_NAMES = { gcash: 'GCash', maya: 'Maya', card: 'Card' };
const STEPS = ['Reserved', 'Paid 30%', 'Checked in', 'Done'];
const STEP_OF = { pending: 0, confirmed: 1, checked_in: 2, checked_out: 3 };

function showBanner(text, tone = 'sea') {
  banner.className = `mt-4 rounded-xl p-4 text-sm ${tone === 'red' ? 'bg-red-50 text-red-800' : 'bg-sea-50 text-sea-900'}`;
  banner.textContent = text;
}

function picture(b) {
  const name = slug(b.cottageCategory);
  return `<img src="/img/cottages/${name}.jpg" data-fallbacks="/img/cottages/${name}.svg /img/cottages/default-${b.cottageType}.svg" alt=""
    class="h-40 w-full object-cover sm:h-auto sm:w-56 sm:self-stretch" loading="lazy">`;
}

function useFallbackImages() {
  list.querySelectorAll('img[data-fallbacks]').forEach((img) => img.addEventListener('error', () => {
    const [next, ...rest] = img.dataset.fallbacks.split(' ').filter(Boolean);
    if (!next) return;
    img.dataset.fallbacks = rest.join(' ');
    img.src = next;
  }));
}

/** Reserved -> Paid 30% -> Checked in -> Done */
function tracker(b) {
  if (b.status === 'cancelled') return '<p class="mt-3 text-sm font-medium text-red-700">This booking was cancelled.</p>';
  const at = STEP_OF[b.status];
  return `<ol class="mt-4 grid grid-cols-4 gap-1" aria-label="Booking progress">${STEPS.map((step, i) => `
    <li class="text-center" ${i === at ? 'aria-current="step"' : ''}>
      <div class="h-1.5 rounded-full ${i <= at ? 'bg-sea-600' : 'bg-sand-200'}"></div>
      <span class="mt-1 block text-[11px] ${i <= at ? 'font-semibold text-sea-800' : 'text-slate-500'}">${step}</span>
    </li>`).join('')}</ol>`;
}

function paymentBlock(b) {
  if (b.status === 'cancelled') return '';
  const percent = b.totalAmount ? Math.round((b.amountPaid / b.totalAmount) * 100) : 0;
  let note = '';
  if (b.status === 'pending' && b.paymentPlan === 'on_arrival') {
    note = `<p class="mt-2 text-sm text-slate-700">💵 <b>Pay on arrival</b>, by 2 PM ${tip('Pay at the front desk with cash, GCash, Maya or card when you arrive. You can also pay online below before you come.')}</p>`;
  } else if (b.status === 'pending') {
    note = `<p class="mt-2 text-sm text-amber-800">Pay the <b>${peso(b.downPaymentRequired - b.amountPaid)}</b> down payment to confirm your unit.</p>`;
  } else if (b.balance > 0 && b.status !== 'checked_out') {
    note = `<p class="mt-2 text-sm text-slate-700">Balance due at the resort ${tip('Pay the balance at the front desk, or online below before you arrive.')}</p>`;
  }
  return `
    <div class="mt-4">
      <div class="flex justify-between text-sm"><span>${peso(b.amountPaid)} of ${peso(b.totalAmount)} paid</span><b class="${b.balance ? 'text-coral-600' : 'text-sea-700'}">${b.balance ? `${peso(b.balance)} left` : 'Fully paid'}</b></div>
      <div class="mt-1 h-2 rounded-full bg-sand-100" role="progressbar" aria-valuenow="${percent}" aria-valuemin="0" aria-valuemax="100" aria-label="Paid">
        <div class="h-2 rounded-full bg-sea-600" style="width:${percent}%"></div>
      </div>
      ${note}
    </div>`;
}

function payButtons(b) {
  const open = ['pending', 'confirmed'].includes(b.status) && b.balance > 0;
  if (!open || !online.enabled) return '';
  const down = b.status === 'pending' ? b.downPaymentRequired - b.amountPaid : 0;
  return `
    <div class="mt-4 rounded-xl border border-sand-200 bg-sand-50 p-3">
      <p class="text-xs font-semibold uppercase tracking-wide text-slate-500">Pay online${online.mode === 'simulated' ? ' (demo)' : ''}</p>
      <div class="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Payment method">
        ${online.methods.map((m, i) => `<label class="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold has-checked:border-sea-700 has-checked:bg-sea-700 has-checked:text-white has-focus-visible:outline-2 has-focus-visible:outline-sea-500">
          <input type="radio" name="method-${b.id}" value="${m}" class="sr-only" ${i === 0 ? 'checked' : ''}>${METHOD_NAMES[m] || m}</label>`).join('')}
      </div>
      <div class="mt-3 flex flex-wrap gap-2">
        ${down > 0 ? `<button class="btn-coral btn-sm" data-pay="${b.id}" data-full="false">Pay 30% · ${peso(down)}</button>` : ''}
        <button class="${down > 0 ? 'btn-ghost' : 'btn-coral'} btn-sm" data-pay="${b.id}" data-full="true">Pay full balance · ${peso(b.balance)}</button>
      </div>
    </div>`;
}

function card(b) {
  const nights = b.stayType === 'overnight' ? `${b.length} night${b.length > 1 ? 's' : ''}` : 'Day use';
  const editable = b.status === 'pending';
  return `
  <article class="card flex flex-col overflow-hidden sm:flex-row" id="booking-${b.id}">
    ${picture(b)}
    <div class="flex-1 p-5">
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p class="font-mono text-xs text-slate-500">${escapeHtml(b.ref)}</p>
          <h2 class="text-xl font-semibold">${escapeHtml(b.cottageCategory)} <span class="text-sea-700">No. ${b.cottageUnitNo}</span></h2>
        </div>
        ${statusBadge(b.status)}
      </div>
      <div class="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-xl bg-sand-50 p-3 text-center">
        <div><p class="text-[11px] uppercase tracking-wide text-slate-500">Check-in</p>
          <p class="font-semibold">${formatDate(b.checkIn, { weekday: 'short', month: 'short', day: 'numeric' })}</p>
          <p class="text-xs text-slate-500">${b.stayType === 'day' ? '8 AM' : '2 PM'}</p></div>
        <div class="text-xs text-slate-500">${nights}<br>${b.guests} guest${b.guests > 1 ? 's' : ''}</div>
        <div><p class="text-[11px] uppercase tracking-wide text-slate-500">Check-out</p>
          <p class="font-semibold">${formatDate(b.stayType === 'day' ? b.checkIn : b.checkOut, { weekday: 'short', month: 'short', day: 'numeric' })}</p>
          <p class="text-xs text-slate-500">${b.stayType === 'day' ? '5 PM' : '12 NN'}</p></div>
      </div>
      ${tracker(b)}
      ${paymentBlock(b)}
      ${payButtons(b)}
      <div class="mt-4 flex flex-wrap gap-2">
        ${editable ? `<button class="btn-ghost btn-sm" data-edit="${b.id}">Change dates</button><button class="btn-danger btn-sm" data-cancel="${b.id}">Cancel booking</button>` : ''}
        <button class="btn-ghost btn-sm" data-payments="${b.id}" aria-expanded="false">Payment history</button>
      </div>
      <div class="mt-3 hidden" data-payments-box="${b.id}"></div>
    </div>
  </article>`;
}

function groups() {
  return {
    upcoming: bookings.filter((b) => ['pending', 'confirmed', 'checked_in'].includes(b.status)).sort((a, b) => a.checkIn.localeCompare(b.checkIn)),
    past: bookings.filter((b) => b.status === 'checked_out').sort((a, b) => b.checkIn.localeCompare(a.checkIn)),
    cancelled: bookings.filter((b) => b.status === 'cancelled'),
  };
}

function render() {
  const g = groups();
  document.querySelectorAll('[data-tab]').forEach((t) => {
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
    t.textContent = `${t.dataset.tab[0].toUpperCase()}${t.dataset.tab.slice(1)} (${g[t.dataset.tab].length})`;
  });
  const due = g.upcoming.reduce((sum, b) => sum + b.balance, 0);
  const next = g.upcoming[0];
  document.getElementById('summary').innerHTML = [
    ['Upcoming stays', g.upcoming.length],
    ['Next check-in', next ? formatDate(next.checkIn, { month: 'short', day: 'numeric' }) : '—'],
    ['Left to pay', peso(due)],
  ].map(([label, value]) => `<div class="card p-4"><p class="text-xs text-slate-500">${label}</p><p class="font-display text-2xl font-bold text-sea-900">${value}</p></div>`).join('');

  const shown = g[tab];
  if (!shown.length) {
    list.innerHTML = tab === 'upcoming'
      ? `<div class="card p-8 text-center"><p class="text-lg font-semibold">No upcoming stays</p>
         <p class="mt-1 text-slate-600">Find a free nipa hut or room for your beach day.</p><a class="btn-primary mt-4" href="/">Check availability</a></div>`
      : `<p class="rounded-xl border border-dashed border-sand-300 p-6 text-center text-sm text-slate-500">Nothing here.</p>`;
    return;
  }
  list.innerHTML = shown.map(card).join('');
  useFallbackImages();
}

async function load() {
  list.innerHTML = '<div class="card h-48 animate-pulse bg-sand-100"></div><div class="card h-48 animate-pulse bg-sand-100"></div>';
  try {
    bookings = (await api('/bookings?limit=200')).bookings;
    render();
  } catch (err) {
    list.innerHTML = `<p class="rounded-xl bg-red-50 p-6 text-red-700">${escapeHtml(err.message)}</p>`;
  }
}

document.querySelectorAll('[data-tab]').forEach((t) => t.addEventListener('click', () => { tab = t.dataset.tab; render(); }));

list.addEventListener('click', async (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  if (t.dataset.pay) {
    const method = list.querySelector(`input[name="method-${t.dataset.pay}"]:checked`)?.value;
    await withBusy(t, 'Opening checkout…', async () => {
      try {
        const { checkoutUrl } = await api(`/bookings/${t.dataset.pay}/pay-online`, { method: 'POST', body: { method, full: t.dataset.full === 'true' } });
        location.href = checkoutUrl;
      } catch (err) { toast(err.message, 'error'); }
    });
  } else if (t.dataset.cancel) {
    if (!confirm('Cancel this booking? The unit will be released for other guests.')) return;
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
          <li class="flex flex-wrap justify-between gap-2 p-2"><span>${escapeHtml(p.methodName)} · ${p.source === 'online' ? 'online' : 'front desk'} · ${p.kind.replace('_', ' ')}<br><span class="font-mono text-xs text-slate-500">${escapeHtml(p.reference || '')}</span></span>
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

/** After a checkout, ask OUR server for the payment result (never trust the redirect alone). */
async function verifyReturn() {
  const params = new URLSearchParams(location.search);
  const paid = params.get('paid');
  if (params.get('failed')) showBanner('The online payment did not go through. You can try again, or pay at the front desk on arrival.', 'red');
  if (params.get('payfail')) showBanner('Your unit is reserved, but the online payment could not start. Try again below, or pay on arrival.', 'red');
  if (params.get('new') && params.get('plan') === 'on_arrival') showBanner('Reserved! Pay at the front desk when you arrive (by 2 PM on your check-in day).');
  else if (params.get('new') && !params.get('payfail')) showBanner('Booking saved!');
  if (params.get('welcome')) showBanner('Welcome to KuboStay! Your account is ready.');
  if (paid) {
    showBanner('Checking your payment…');
    try {
      const { payment } = await api(`/payments/online/${paid}/verify`, { method: 'POST' });
      if (payment.status === 'paid') showBanner(`Payment received: ${peso(payment.amount)} by ${payment.methodName} (${payment.reference}). Your unit is confirmed.`);
      else showBanner(`Payment status: ${payment.status}. If you just paid, refresh in a minute.`);
    } catch (err) { showBanner(err.message, 'red'); }
  }
  if ([...params.keys()].length) history.replaceState(null, '', location.pathname);
}

(async function init() {
  const user = await requireUser(['guest']);
  renderNav();
  document.getElementById('hello').textContent = `Hi, ${user.firstName || user.name.split(' ')[0]}`;
  online = await api('/payments/online/status').catch(() => ({ enabled: false, mode: 'off', methods: [] }));
  await verifyReturn();
  load();
})();
