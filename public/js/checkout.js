// Demo checkout (used when no Xendit test key is set). It shows what the
// guest would see, then tells our server the payment succeeded or failed.
import {
  api, requireUser, renderNav, peso, formatDate, escapeHtml, toast, withBusy,
} from './common.js';

const box = document.getElementById('checkout');
const paymentId = new URLSearchParams(location.search).get('payment');

const METHODS = {
  gcash: { name: 'GCash', step: 'You would be sent to the GCash app to approve the payment.' },
  maya: { name: 'Maya', step: 'You would be sent to the Maya app to approve the payment.' },
  card: { name: 'Credit/debit card', step: "You would enter your card on the payment provider's secure page, never on KuboStay." },
};

function render({ payment, booking }, method) {
  if (payment.status !== 'pending') {
    box.innerHTML = `<h1 class="text-2xl font-semibold">This payment is ${escapeHtml(payment.status)}</h1>
      <a class="btn-primary mt-4" href="/my-bookings.html">Back to My bookings</a>`;
    return;
  }
  box.innerHTML = `
    <p class="text-sm text-slate-500">${escapeHtml(booking.ref)} · ${payment.kind === 'down_payment' ? '30% down payment' : 'Balance'}</p>
    <h1 class="mt-1 text-2xl font-semibold">${escapeHtml(booking.cottageName)}</h1>
    <p class="text-sm text-slate-600">${formatDate(booking.checkIn, { weekday: 'short', month: 'short', day: 'numeric' })}${booking.stayType === 'overnight' ? ` → ${formatDate(booking.checkOut, { weekday: 'short', month: 'short', day: 'numeric' })}` : ' · day use'}</p>
    <p class="mt-4 font-display text-4xl font-bold text-sea-900">${peso(payment.amount)}</p>

    <fieldset class="mt-5">
      <legend class="label">Pay with</legend>
      <div class="grid grid-cols-3 gap-2">
        ${Object.entries(METHODS).map(([key, m]) => `
          <label class="cursor-pointer rounded-xl border border-slate-300 p-3 text-center text-sm font-semibold has-checked:border-sea-700 has-checked:bg-sea-50 has-focus-visible:outline-2 has-focus-visible:outline-sea-500">
            <input type="radio" name="method" value="${key}" class="sr-only" ${key === method ? 'checked' : ''}>${m.name}
          </label>`).join('')}
      </div>
      <p id="method-step" class="mt-2 text-sm text-slate-600">${METHODS[method].step}</p>
    </fieldset>

    <div class="mt-6 grid gap-2">
      <button class="btn-coral py-3 text-base" data-outcome="paid">Pay ${peso(payment.amount)} (simulate success)</button>
      <button class="btn-ghost" data-outcome="failed">Simulate a failed payment</button>
      <a class="btn-ghost" href="/my-bookings.html">Cancel and go back</a>
    </div>`;
  box.querySelectorAll('input[name="method"]').forEach((input) => input.addEventListener('change', () => {
    document.getElementById('method-step').textContent = METHODS[input.value].step;
  }));
  box.querySelectorAll('[data-outcome]').forEach((button) => button.addEventListener('click', () => withBusy(button, 'Processing…', async () => {
    const chosen = box.querySelector('input[name="method"]:checked').value;
    try {
      await api(`/payments/online/${payment.id}/simulate`, { method: 'POST', body: { outcome: button.dataset.outcome, method: chosen } });
      location.href = button.dataset.outcome === 'paid' ? `/my-bookings.html?paid=${payment.id}` : `/my-bookings.html?failed=${payment.id}`;
    } catch (err) { toast(err.message, 'error'); }
  })));
}

(async function init() {
  await requireUser();
  renderNav();
  try {
    const data = await api(`/payments/online/${encodeURIComponent(paymentId)}`);
    if (data.mode !== 'simulated') {
      box.innerHTML = '<p>Online payments use the real Xendit test checkout now.</p><a class="btn-primary mt-4" href="/my-bookings.html">Back to My bookings</a>';
      return;
    }
    render(data, METHODS[data.payment.method] ? data.payment.method : 'gcash');
  } catch (err) {
    box.innerHTML = `<p class="text-red-700">${escapeHtml(err.message)}</p><a class="btn-ghost mt-4" href="/my-bookings.html">Back to My bookings</a>`;
  }
})();
