// Printable reservation receipt with the check-in QR code.
import {
  api, requireUser, renderNav, peso, formatDate, escapeHtml, statusBadge,
} from './common.js';

const box = document.getElementById('receipt');
const id = new URLSearchParams(location.search).get('booking');

const row = (label, value, strong = false) => `<div class="flex justify-between gap-4 py-1"><dt class="text-slate-500">${label}</dt><dd class="text-right ${strong ? 'font-semibold' : ''}">${value}</dd></div>`;
const when = (utc) => new Date(`${String(utc).replace(' ', 'T')}Z`).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });

function render({ booking: b, payments, qr, issuedAt }) {
  const nights = b.stayType === 'overnight' ? `${b.length} night${b.length > 1 ? 's' : ''}` : 'Day tour';
  box.innerHTML = `
    <header class="flex flex-wrap items-start justify-between gap-4 border-b border-dashed border-slate-300 pb-5">
      <div>
        <p class="font-display text-2xl font-bold text-sea-900">KuboStay</p>
        <p class="text-sm text-slate-600">Lingayen beach, Pangasinan</p>
        <p class="mt-3 text-xs uppercase tracking-widest text-slate-500">Reservation receipt</p>
        <p class="font-mono text-xl font-bold">${escapeHtml(b.ref)}</p>
        <div class="mt-1">${statusBadge(b.status)}</div>
      </div>
      ${qr ? `<figure class="text-center"><div class="w-36 [&_svg]:h-auto [&_svg]:w-full" aria-label="Check-in QR code">${qr.svg}</div>
        <figcaption class="mt-1 max-w-36 text-[11px] text-slate-500">Show this at the front desk</figcaption></figure>`
    : '<p class="max-w-48 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">The check-in QR code appears here once the 30% down payment is paid.</p>'}
    </header>

    <section class="grid gap-6 py-5 sm:grid-cols-2">
      <dl class="text-sm"><p class="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Guest</p>
        ${row('Name', escapeHtml(b.guestName), true)}${row('Email', escapeHtml(b.guestEmail))}${b.guestPhone ? row('Mobile', escapeHtml(b.guestPhone)) : ''}${row('Guests', b.guests)}</dl>
      <dl class="text-sm"><p class="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Stay</p>
        ${row('Unit', `${escapeHtml(b.cottageCategory)} No. ${b.cottageUnitNo}`, true)}
        ${row('Check-in', `${formatDate(b.checkIn, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}, ${b.stayType === 'day' ? '8 AM' : '2 PM'}`)}
        ${row('Check-out', `${formatDate(b.stayType === 'day' ? b.checkIn : b.checkOut, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}, ${b.stayType === 'day' ? '5 PM' : '12 NN'}`)}
        ${row('Length', nights)}</dl>
    </section>

    <section class="border-t border-dashed border-slate-300 py-5 text-sm">
      <p class="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Charges</p>
      <dl>
        ${row(`${escapeHtml(b.cottageCategory)} · ${nights} (with entrance fees)`, peso(b.stayTotal))}
        ${(b.addons || []).map((a) => row(`${escapeHtml(a.name)} × ${a.quantity}`, peso(a.subtotal))).join('')}
        <div class="mt-1 border-t border-slate-200 pt-1">${row('Total', peso(b.totalAmount), true)}</div>
        ${row('30% down payment', peso(b.downPaymentRequired))}
      </dl>
    </section>

    <section class="border-t border-dashed border-slate-300 py-5 text-sm">
      <p class="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Payments</p>
      ${payments.length ? `<table class="w-full"><tbody>${payments.map((p) => `
        <tr class="border-b border-sand-100"><td class="py-1.5">${when(p.paidAt || p.createdAt)}<br><span class="text-xs text-slate-500">${escapeHtml(p.payerAccount || p.methodName)} · ${p.source === 'online' ? 'online' : 'front desk'}</span></td>
        <td class="font-mono text-xs">${escapeHtml(p.reference || '')}</td><td class="text-right">${peso(p.amount)}</td></tr>`).join('')}</tbody></table>`
    : '<p class="text-slate-500">No payments yet.</p>'}
      <dl class="mt-2">${row('Paid', peso(b.amountPaid))}${b.refundedAmount ? row('Refunded', `− ${peso(b.refundedAmount)}`) : ''}${row('Balance', peso(b.balance), true)}</dl>
    </section>

    <footer class="border-t border-dashed border-slate-300 pt-4 text-xs text-slate-500">
      ${qr ? `<p>Check-in code: <span class="font-mono">${escapeHtml(qr.code)}</span></p>` : ''}
      <p>Issued ${new Date(issuedAt).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })}. Day tour (nipa huts) 8 AM – 5 PM · Overnight 2 PM to 12 noon the next day.</p>
    </footer>`;
  document.title = `Receipt ${b.ref} · KuboStay`;
}

document.getElementById('print-btn').addEventListener('click', () => window.print());

(async function init() {
  const user = await requireUser();
  renderNav();
  if (user.role !== 'guest') document.getElementById('back-link').href = '/desk.html';
  try {
    render(await api(`/bookings/${encodeURIComponent(id)}/receipt`));
  } catch (err) {
    box.innerHTML = `<p class="text-red-700">${escapeHtml(err.message)}</p>`;
  }
})();
