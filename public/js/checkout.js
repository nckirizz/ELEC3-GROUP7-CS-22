// KuboStay checkout for cashless payments (GCash, Maya, card).
// Without a Xendit key it runs in test mode: the guest picks one of the saved
// example accounts and the server decides the result, like a provider's test cards.
import {
  api, requireUser, renderNav, peso, formatDate, escapeHtml, toast,
} from './common.js';

const box = document.getElementById('checkout');
const paymentId = new URLSearchParams(location.search).get('payment');

const METHODS = {
  gcash: { name: 'GCash', icon: '/img/pay/gcash.svg', wait: 'Waiting for approval in your GCash app…' },
  maya: { name: 'Maya', icon: '/img/pay/maya.svg', wait: 'Waiting for approval in your Maya app…' },
  card: { name: 'Card', icon: '/img/pay/card.svg', wait: 'Contacting your bank…' },
};
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function summary(booking, payment) {
  return `
    <div class="rounded-xl bg-sand-50 p-4 text-sm">
      <div class="flex justify-between"><span class="text-slate-500">Booking</span><b class="font-mono">${escapeHtml(booking.ref)}</b></div>
      <div class="mt-1 flex justify-between"><span class="text-slate-500">Unit</span><b>${escapeHtml(booking.cottageCategory)} No. ${booking.cottageUnitNo}</b></div>
      <div class="mt-1 flex justify-between"><span class="text-slate-500">Stay</span><b>${formatDate(booking.checkIn, { month: 'short', day: 'numeric' })}${booking.stayType === 'overnight' ? ` – ${formatDate(booking.checkOut, { month: 'short', day: 'numeric' })}` : ' · day tour'}</b></div>
      <div class="mt-1 flex justify-between"><span class="text-slate-500">For</span><b>${payment.kind === 'down_payment' && payment.amount < booking.balance ? '30% down payment' : 'Full balance'}</b></div>
    </div>`;
}

function render({ payment, booking, accounts }, method) {
  if (payment.status !== 'pending') {
    if (payment.status === 'paid') return showReceipt(payment, booking);
    box.innerHTML = `<h1 class="text-2xl font-semibold">This payment is ${escapeHtml(payment.status)}</h1>
      <a class="btn-primary mt-4" href="/my-bookings.html">Back to My bookings</a>`;
    return undefined;
  }
  const options = (m) => accounts.filter((a) => a.method === m)
    .map((a) => `<option value="${a.id}">${escapeHtml(a.label)} — ${escapeHtml(a.holder)}</option>`).join('');

  box.innerHTML = `
    <div class="flex items-center justify-between">
      <p class="text-sm font-semibold text-slate-500">🔒 KuboStay secure checkout</p>
      <span class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500" title="No real money is charged in test mode">Test mode</span>
    </div>
    <p class="mt-4 text-sm text-slate-500">Amount to pay</p>
    <p class="font-display text-4xl font-bold text-sea-900">${peso(payment.amount)}</p>
    <div class="mt-4">${summary(booking, payment)}</div>

    <form id="pay-form" class="mt-6 space-y-4" novalidate>
      <fieldset>
        <legend class="label">Pay with</legend>
        <div class="grid grid-cols-3 gap-2">
          ${Object.entries(METHODS).map(([key, m]) => `
            <label class="flex cursor-pointer flex-col items-center gap-1 rounded-xl border border-slate-300 p-3 text-sm font-semibold has-checked:border-sea-700 has-checked:bg-sea-50 has-checked:ring-1 has-checked:ring-sea-700 has-focus-visible:outline-2 has-focus-visible:outline-sea-500">
              <input type="radio" name="method" value="${key}" class="sr-only" ${key === method ? 'checked' : ''}>
              <img src="${m.icon}" alt="" class="h-7 w-auto">${m.name}
            </label>`).join('')}
        </div>
      </fieldset>
      <div>
        <label class="label" for="account">Account</label>
        <select class="input" id="account" name="account">${options(method)}</select>
      </div>
      <button class="btn-coral w-full py-3 text-base" type="submit">Pay ${peso(payment.amount)}</button>
      <a class="btn-ghost w-full" href="/my-bookings.html">Cancel</a>
      <p class="text-center text-xs text-slate-500">Your full card or wallet number is never shown to or stored by KuboStay.</p>
    </form>`;

  const form = box.querySelector('#pay-form');
  form.querySelectorAll('input[name="method"]').forEach((r) => r.addEventListener('change', () => {
    form.account.innerHTML = options(r.value);
  }));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const chosen = form.method.value;
    const accountLabel = form.account.selectedOptions[0]?.textContent.split(' — ')[0];
    box.innerHTML = `
      <div class="grid place-items-center py-10 text-center" role="status">
        <img src="${METHODS[chosen].icon}" alt="" class="h-10 w-auto">
        <div class="mt-6 h-10 w-10 animate-spin rounded-full border-4 border-sea-200 border-t-sea-700" aria-hidden="true"></div>
        <p class="mt-4 font-semibold">${METHODS[chosen].wait}</p>
        <p class="mt-1 text-sm text-slate-500">${escapeHtml(accountLabel)} · ${peso(payment.amount)}</p>
        <p class="mt-4 text-xs text-slate-400">Please do not close this page.</p>
      </div>`;
    try {
      const [res] = await Promise.all([
        api(`/payments/online/${payment.id}/simulate`, { method: 'POST', body: { account: form.account.value } }),
        sleep(1800), // gives the feel of waiting for the bank or wallet
      ]);
      if (res.result.ok) showReceipt(res.payment, res.booking);
      else showFailure(res, chosen);
    } catch (err) {
      toast(err.message, 'error');
      setTimeout(() => location.reload(), 1500);
    }
  });
  return undefined;
}

function showReceipt(payment, booking) {
  box.innerHTML = `
    <div class="text-center">
      <div class="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald-100 text-3xl text-emerald-700" aria-hidden="true">✓</div>
      <h1 class="mt-3 text-2xl font-semibold">Payment successful</h1>
      <p class="text-sm text-slate-600">${booking.status === 'confirmed' ? 'Your booking is now confirmed.' : 'Thank you! Your payment was received.'}</p>
    </div>
    <div id="receipt" class="mt-6 rounded-xl border border-dashed border-slate-300 p-5 text-sm">
      <div class="flex items-center justify-between"><b class="font-display text-lg">KuboStay</b><span class="text-xs text-slate-500">Payment receipt</span></div>
      <dl class="mt-3 grid grid-cols-2 gap-y-1.5">
        <dt class="text-slate-500">Reference</dt><dd class="text-right font-mono font-semibold">${escapeHtml(payment.reference)}</dd>
        <dt class="text-slate-500">Date</dt><dd class="text-right">${new Date(`${(payment.paidAt || '').replace(' ', 'T')}Z`).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })}</dd>
        <dt class="text-slate-500">Paid with</dt><dd class="text-right">${escapeHtml(payment.payerAccount || payment.methodName)}</dd>
        <dt class="text-slate-500">Booking</dt><dd class="text-right font-mono">${escapeHtml(booking.ref)}</dd>
        <dt class="text-slate-500">Unit</dt><dd class="text-right">${escapeHtml(booking.cottageCategory)} No. ${booking.cottageUnitNo}</dd>
        <dt class="text-slate-500">Check-in</dt><dd class="text-right">${formatDate(booking.checkIn, { weekday: 'short', month: 'short', day: 'numeric' })}, ${booking.stayType === 'day' ? '8 AM' : '2 PM'}</dd>
        <dt class="border-t border-slate-200 pt-2 font-semibold">Amount paid</dt><dd class="border-t border-slate-200 pt-2 text-right text-base font-bold text-sea-900">${peso(payment.amount)}</dd>
        <dt class="text-slate-500">Balance left</dt><dd class="text-right">${peso(booking.balance)}</dd>
      </dl>
    </div>
    <div class="mt-6 grid gap-2 sm:grid-cols-2">
      <button type="button" id="print-btn" class="btn-ghost">Print receipt</button>
      <a class="btn-primary" href="/my-bookings.html?paid=${payment.id}">Go to My bookings</a>
    </div>`;
  box.querySelector('#print-btn').addEventListener('click', () => window.print());
}

function showFailure({ payment, booking, result }, method) {
  box.innerHTML = `
    <div class="text-center">
      <div class="mx-auto grid h-14 w-14 place-items-center rounded-full bg-red-100 text-3xl text-red-700" aria-hidden="true">✕</div>
      <h1 class="mt-3 text-2xl font-semibold">Payment didn't go through</h1>
      <p class="mt-1 text-sm text-slate-600">${escapeHtml(result.message)}</p>
      <p class="mt-1 text-xs text-slate-500">${escapeHtml(payment.payerAccount || '')} · ${peso(payment.amount)} · nothing was charged</p>
    </div>
    <div class="mt-6 grid gap-2 sm:grid-cols-2">
      <a class="btn-ghost" href="/my-bookings.html">Back to My bookings</a>
      <button type="button" id="retry-btn" class="btn-coral">Try another account</button>
    </div>`;
  box.querySelector('#retry-btn').addEventListener('click', async () => {
    try {
      // A failed payment cannot be reused, so a new one is started for the same amount.
      const start = await api(`/bookings/${payment.bookingId}/pay-online`, { method: 'POST', body: { method, full: booking.status !== 'pending' || payment.amount > booking.downPaymentRequired - booking.amountPaid } });
      location.href = start.checkoutUrl;
    } catch (err) { toast(err.message, 'error'); }
  });
}

(async function init() {
  await requireUser();
  renderNav();
  try {
    const data = await api(`/payments/online/${encodeURIComponent(paymentId)}`);
    if (data.mode !== 'simulated' && data.payment.status === 'pending') {
      location.href = data.payment.checkoutUrl || '/my-bookings.html';
      return;
    }
    render(data, METHODS[data.payment.method] ? data.payment.method : 'gcash');
  } catch (err) {
    box.innerHTML = `<p class="text-red-700">${escapeHtml(err.message)}</p><a class="btn-ghost mt-4" href="/my-bookings.html">Back to My bookings</a>`;
  }
})();
