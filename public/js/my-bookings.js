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
  return `<img src="${escapeHtml(b.cottageImage || `/img/cottages/${name}.svg`)}" alt=""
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
      ${b.addonsTotal ? `<p class="mt-1 text-xs text-slate-500">Stay ${peso(b.stayTotal)} + extras ${peso(b.addonsTotal)}</p>` : ''}
      ${note}
    </div>`;
}

// ---------- payment proofs and cancellation requests ----------
const proofDialog = document.getElementById('proof-dialog');
const proofForm = document.getElementById('proof-form');
const cancelDialog = document.getElementById('cancel-dialog');
const cancelForm = document.getElementById('cancel-form');
let current = null;
let wallets = []; // the resort's GCash / Maya accounts (QR, name, number)
let payAfterLoad = null; // open the QR right after booking

/** Shows the latest proof and cancellation request on each card. */
// Proofs waiting for the front desk: checked every 10 seconds, so the page
// updates by itself once the payment is approved or rejected.
const waitingProofs = new Map(); // proof id -> booking id
let proofTimer = null;

async function checkWaitingProofs() {
  proofTimer = null;
  for (const [proofId, bookingId] of waitingProofs) {
    const { proofs } = await api(`/bookings/${bookingId}/proofs`).catch(() => ({ proofs: [] }));
    const proof = proofs.find((p) => p.id === proofId);
    if (proof && proof.status !== 'pending') {
      waitingProofs.delete(proofId);
      if (proof.status === 'approved') showBanner(`Payment approved: ${peso(proof.amount)} by ${{ gcash: 'GCash', maya: 'Maya', bank: 'bank transfer' }[proof.method] || proof.method} (Ref. ${proof.reference}). Your booking is confirmed.`);
      else showBanner(`Your receipt was not accepted: ${proof.note || 'please check it and send it again.'}`, 'red');
      load();
      return;
    }
  }
  if (waitingProofs.size) proofTimer = setTimeout(checkWaitingProofs, 10000);
}

async function loadRequests(shown) {
  await Promise.all(shown.filter((b) => b.status !== 'checked_out').map(async (b) => {
    const box = list.querySelector(`[data-requests-box="${b.id}"]`);
    if (!box) return;
    const [{ proofs }, { request }] = await Promise.all([
      api(`/bookings/${b.id}/proofs`).catch(() => ({ proofs: [] })),
      api(`/bookings/${b.id}/cancellation`).catch(() => ({ request: null })),
    ]);
    const parts = [];
    const proof = proofs[0];
    if (proof?.status === 'pending') waitingProofs.set(proof.id, b.id);
    if (proof?.status === 'pending') parts.push(`<p class="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">🕑 Payment proof of ${peso(proof.amount)} sent. Waiting for the front desk to check it.</p>`);
    if (proof?.status === 'rejected') parts.push(`<p class="rounded-lg bg-red-50 p-2 text-sm text-red-800">Your payment proof was not accepted: ${escapeHtml(proof.note || '')}</p>`);
    if (proof?.status === 'approved' && b.status !== 'cancelled') parts.push(`<p class="rounded-lg bg-emerald-50 p-2 text-sm text-emerald-800">✓ Payment proof of ${peso(proof.amount)} approved.</p>`);
    if (request?.status === 'requested') parts.push(`<p class="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">🕑 Cancellation requested. Expected refund by policy: <b>${peso(request.policyRefund)}</b>.</p>`);
    if (request?.status === 'approved') parts.push(`<p class="rounded-lg bg-sand-50 p-2 text-sm">Cancelled by the front desk. Refund: <b>${peso(request.refundAmount || 0)}</b>${request.refundMethod ? ` by ${escapeHtml(request.refundMethod)}` : ''}${request.refundReference ? ` (ref ${escapeHtml(request.refundReference)})` : ''}.</p>`);
    if (request?.status === 'declined') parts.push(`<p class="rounded-lg bg-red-50 p-2 text-sm text-red-800">Cancellation request declined: ${escapeHtml(request.note || '')}</p>`);
    box.innerHTML = parts.join('');
  }));
  if (waitingProofs.size && !proofTimer) proofTimer = setTimeout(checkWaitingProofs, 10000);
}

proofForm.image.addEventListener('change', () => {
  const file = proofForm.image.files[0];
  const preview = document.getElementById('pf-preview');
  if (!file) { preview.classList.add('hidden'); return; }
  // A data: URL (not blob:) so the page's security policy allows the preview.
  readFile(file).then((src) => { preview.src = src; preview.classList.remove('hidden'); }).catch(() => {});
});

const readFile = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(new Error('Could not read the file'));
  reader.readAsDataURL(file);
});

proofForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFormError(proofForm);
  const file = proofForm.image.files[0];
  if (!file) { showFormError(proofForm, { message: 'Choose the screenshot of your payment', body: { details: { field: 'image' } } }); return; }
  if (file.size > 2.5 * 1024 * 1024) { showFormError(proofForm, { message: 'The screenshot must be 2.5 MB or smaller', body: { details: { field: 'image' } } }); return; }
  await withBusy(proofForm.querySelector('[type=submit]'), 'Sending…', async () => {
    try {
      await api(`/bookings/${current.id}/proofs`, {
        method: 'POST',
        body: { method: proofForm.method.value, amount: Number(proofForm.amount.value), reference: proofForm.reference.value, image: await readFile(file) },
      });
      proofDialog.close();
      showBanner('Receipt sent! The front desk is checking it against the account. This page updates by itself when it is approved.');
      load();
    } catch (err) { showFormError(proofForm, err); }
  });
});

cancelForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFormError(cancelForm);
  await withBusy(cancelForm.querySelector('[type=submit]'), 'Sending…', async () => {
    try {
      await api(`/bookings/${current.id}/cancellation`, { method: 'POST', body: { reason: cancelForm.reason.value } });
      cancelDialog.close();
      toast('Cancellation request sent to the front desk');
      load();
    } catch (err) { showFormError(cancelForm, err); }
  });
});

for (const d of [proofDialog, cancelDialog]) d.querySelector('[data-close]').addEventListener('click', () => d.close());

/** Amount the guest should send now: the rest of the 30% while pending, otherwise the balance. */
function amountDue(b) {
  if (b.payPart === 'full') return b.balance;
  return b.status === 'pending' ? b.downPaymentRequired - b.amountPaid : b.balance;
}

/** Step 1 of the dialog: the resort's QR, name and number, and the exact amount to send. */
function renderPayTo() {
  const method = proofForm.method.value;
  const account = wallets.find((w) => w.wallet === method);
  const due = amountDue(current);
  const label = { gcash: 'GCash', maya: 'Maya', bank: 'bank transfer' }[method];
  document.getElementById('proof-title').textContent = method === 'bank' ? 'Pay by bank transfer' : `Pay with ${label}`;
  document.getElementById('pf-ref-hint').textContent = method === 'gcash'
    ? 'The 13-digit Ref. No. at the bottom of your GCash receipt.'
    : 'The reference number on your receipt.';
  const box = document.getElementById('pay-to');
  const step = '<span class="mr-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-sea-700 text-xs text-white">1</span>';
  if (!account || !account.ready) {
    box.innerHTML = `<p class="text-sm font-semibold">${step} Send ${peso(due)}</p>
      <p class="mt-2 text-sm text-slate-600">${method === 'bank' ? 'Ask the front desk for the bank account details, then send your receipt below.' : `The resort has not added its ${label} account yet. Choose another way, or pay at the front desk on arrival.`}</p>`;
    return;
  }
  box.innerHTML = `
    <p class="text-sm font-semibold">${step} Scan with your ${label} app and pay</p>
    <div class="mt-3 flex flex-col items-center gap-4 sm:flex-row sm:items-start">
      ${account.qrUrl
        ? `<img src="${account.qrUrl}" alt="${label} QR code of ${escapeHtml(account.name)}" class="h-56 w-56 shrink-0 rounded-xl border border-sand-200 bg-white object-contain p-2">`
        : ''}
      <dl class="w-full space-y-2 text-sm">
        <div><dt class="text-xs uppercase tracking-wide text-slate-500">Amount to send</dt><dd class="font-display text-3xl font-bold text-sea-900">${peso(due)}</dd></div>
        <div><dt class="text-xs uppercase tracking-wide text-slate-500">Account name</dt><dd class="font-semibold">${escapeHtml(account.name)}</dd></div>
        ${account.number ? `<div><dt class="text-xs uppercase tracking-wide text-slate-500">${label} number</dt><dd class="flex items-center gap-2 font-mono font-semibold">${escapeHtml(account.number)} <button type="button" class="btn-ghost btn-sm" data-copy="${escapeHtml(account.number.replace(/\s/g, ''))}">Copy</button></dd></div>` : ''}
        <div><dt class="text-xs uppercase tracking-wide text-slate-500">Message (optional)</dt><dd class="font-mono">${escapeHtml(current.ref)}</dd></div>
      </dl>
    </div>
    <p class="mt-3 text-xs text-slate-600">${account.qrUrl ? `Open ${label} → <b>Pay QR</b> → scan this code (or save it and upload it from your gallery).` : `Open ${label} → <b>Send Money</b> → enter the number above.`} Check that the name matches before you pay.</p>`;
}

document.getElementById('pay-to').addEventListener('click', async (e) => {
  const copy = e.target.closest('[data-copy]');
  if (!copy) return;
  try { await navigator.clipboard.writeText(copy.dataset.copy); toast('Number copied'); } catch { /* clipboard blocked: the number is still on screen */ }
});

proofForm.addEventListener('change', (e) => {
  if (e.target.name === 'method') renderPayTo();
});

async function openProof(id, method, part) {
  current = bookings.find((b) => String(b.id) === String(id));
  if (!current) return;
  proofForm.reset();
  clearFormError(proofForm);
  document.getElementById('pf-preview').classList.add('hidden');
  document.getElementById('proof-ref').textContent = current.ref;
  const firstReady = wallets.find((w) => w.ready)?.wallet || 'gcash';
  proofForm.querySelector(`input[name="method"][value="${method || firstReady}"]`).checked = true;
  current.payPart = part; // 'full' = whole balance, otherwise what is due now
  proofForm.amount.value = amountDue(current);
  proofForm.amount.max = current.balance;
  renderPayTo();
  proofDialog.showModal();
}

async function openCancel(id) {
  current = bookings.find((b) => String(b.id) === String(id));
  cancelForm.reset();
  clearFormError(cancelForm);
  document.getElementById('cancel-ref').textContent = current.ref;
  const box = document.getElementById('cancel-policy');
  box.innerHTML = 'Checking the refund policy…';
  cancelDialog.showModal();
  try {
    const { policy, rules } = await api(`/bookings/${current.id}/cancellation`);
    box.innerHTML = `<p>You paid <b>${peso(policy.paid)}</b>. Your check-in is in <b>${policy.daysBefore} day${policy.daysBefore === 1 ? '' : 's'}</b>.</p>
      <p class="mt-1 text-base">Refund by policy: <b class="text-sea-800">${peso(policy.refund)}</b> (${policy.percent}%)</p>
      <ul class="mt-2 list-disc pl-5 text-xs text-slate-600">${rules.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ul>
      <p class="mt-2 text-xs text-slate-600">The front desk reviews your request and sends the refund.</p>`;
  } catch (err) { box.textContent = err.message; }
}

// ---------- reviews for finished stays ----------
const STAR_WORDS = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

function reviewForm(id) {
  return `<form class="rounded-xl border border-amber-200 bg-amber-50/60 p-4" data-review-form="${id}" novalidate>
    <p class="text-sm font-semibold">How was your stay?</p>
    <div class="star-input mt-1 flex flex-row-reverse justify-end gap-1 text-3xl" role="radiogroup" aria-label="Stars">
      ${[5, 4, 3, 2, 1].map((n) => `<label class="cursor-pointer" title="${STAR_WORDS[n]}">
        <input type="radio" name="rating" value="${n}" class="sr-only" aria-label="${n} star${n > 1 ? 's' : ''}, ${STAR_WORDS[n]}">★</label>`).join('')}
    </div>
    <textarea class="input mt-2" name="comment" rows="2" maxlength="600" placeholder="Tell other guests what you liked (optional)"></textarea>
    <p data-form-error class="mt-2 hidden rounded-lg bg-red-50 p-2 text-sm text-red-700" role="alert"></p>
    <button class="btn-primary btn-sm mt-2" type="submit">Post review</button>
  </form>`;
}

function reviewShown(r) {
  return `<div class="rounded-xl bg-sand-50 p-4 text-sm"><p><span class="text-amber-500">${'★'.repeat(r.rating)}</span><span class="text-slate-300">${'★'.repeat(5 - r.rating)}</span> <b>Your review</b></p>
    ${r.comment ? `<p class="mt-1 text-slate-700">“${escapeHtml(r.comment)}”</p>` : ''}</div>`;
}

async function loadReviews() {
  await Promise.all([...list.querySelectorAll('[data-review-box]')].map(async (box) => {
    try {
      const { review } = await api(`/bookings/${box.dataset.reviewBox}/review`);
      box.innerHTML = review ? reviewShown(review) : reviewForm(box.dataset.reviewBox);
    } catch { box.innerHTML = ''; }
  }));
}

list.addEventListener('submit', async (e) => {
  const reviewEl = e.target.closest('[data-review-form]');
  if (!reviewEl) return;
  e.preventDefault();
  clearFormError(reviewEl);
  const rating = reviewEl.querySelector('input[name="rating"]:checked')?.value;
  if (!rating) { showFormError(reviewEl, { message: 'Tap the stars to rate your stay' }); return; }
  await withBusy(reviewEl.querySelector('[type=submit]'), 'Posting…', async () => {
    try {
      const { review } = await api(`/bookings/${reviewEl.dataset.reviewForm}/review`, { method: 'POST', body: { rating: Number(rating), comment: reviewEl.comment.value } });
      reviewEl.outerHTML = reviewShown(review);
      toast('Thank you for your review!');
    } catch (err) { showFormError(reviewEl, err); }
  });
});

/**
 * Ways to pay from a booking card. GCash/Maya use the resort's own QR when the
 * owner has set it up (real money); otherwise, and for cards, the online checkout.
 */
function payChoices() {
  const list = [];
  for (const m of ['gcash', 'maya']) {
    if (wallets.some((w) => w.wallet === m && w.ready)) list.push({ value: `qr:${m}`, label: `${METHOD_NAMES[m]} · scan QR` });
    // Once a real QR is set up, e-wallets never go to the practice checkout
    else if (!wallets.some((w) => w.ready) && online.enabled && online.methods.includes(m)) list.push({ value: m, label: METHOD_NAMES[m] });
  }
  if (online.enabled && online.methods.includes('card')) list.push({ value: 'card', label: METHOD_NAMES.card || 'Card' });
  return list;
}

function payButtons(b) {
  const open = ['pending', 'confirmed'].includes(b.status) && b.balance > 0;
  const choices = payChoices();
  if (!open || !choices.length) return '';
  const down = b.status === 'pending' ? b.downPaymentRequired - b.amountPaid : 0;
  return `
    <div class="mt-4 rounded-xl border border-sand-200 bg-sand-50 p-3">
      <p class="text-xs font-semibold uppercase tracking-wide text-slate-500">Pay now</p>
      <div class="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Payment method">
        ${choices.map((m, i) => `<label class="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold has-checked:border-sea-700 has-checked:bg-sea-700 has-checked:text-white has-focus-visible:outline-2 has-focus-visible:outline-sea-500">
          <input type="radio" name="method-${b.id}" value="${m.value}" class="sr-only" ${i === 0 ? 'checked' : ''}>${m.label}</label>`).join('')}
      </div>
      <div class="mt-3 flex flex-wrap gap-2">
        ${down > 0 ? `<button class="btn-coral btn-sm" data-pay="${b.id}" data-full="false">Pay 30% · ${peso(down)}</button>` : ''}
        <button class="${down > 0 ? 'btn-ghost' : 'btn-coral'} btn-sm" data-pay="${b.id}" data-full="true">Pay full balance · ${peso(b.balance)}</button>
      </div>
    </div>`;
}

function card(b) {
  const nights = b.stayType === 'overnight' ? `${b.length} night${b.length > 1 ? 's' : ''}` : 'Day tour';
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
        ${editable ? `<button class="btn-ghost btn-sm" data-edit="${b.id}">Change dates</button>` : ''}
        ${editable && b.amountPaid === 0 ? `<button class="btn-danger btn-sm" data-cancel="${b.id}">Cancel booking</button>` : ''}
        ${['pending', 'confirmed'].includes(b.status) && b.amountPaid > 0 ? `<button class="btn-ghost btn-sm text-red-700!" data-request-cancel="${b.id}">Request cancellation</button>` : ''}
        ${['pending', 'confirmed', 'checked_in'].includes(b.status) && b.balance > 0 ? (wallets.some((w) => w.ready) ? (b.status === 'checked_in' ? `<button class="btn-ghost btn-sm" data-proof="${b.id}">Pay balance by GCash QR</button>` : '') : `<button class="btn-ghost btn-sm" data-proof="${b.id}">Send payment proof</button>`) : ''}
        ${b.status !== 'cancelled' ? `<a class="btn-ghost btn-sm" href="/receipt.html?booking=${b.id}">${['confirmed', 'checked_in', 'checked_out'].includes(b.status) ? 'Receipt &amp; QR code' : 'Receipt'}</a>` : ''}
        <button class="btn-ghost btn-sm" data-payments="${b.id}" aria-expanded="false">Payment history</button>
      </div>
      <div class="mt-3 hidden" data-payments-box="${b.id}"></div>
      <div class="mt-3 space-y-2 empty:hidden" data-requests-box="${b.id}"></div>
      ${b.status === 'checked_out' ? `<div class="mt-4" data-review-box="${b.id}"><div class="h-20 animate-pulse rounded-xl bg-sand-100"></div></div>` : ''}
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
  if (tab === 'past') loadReviews();
  loadRequests(shown);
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
  if (t.dataset.proof) { openProof(t.dataset.proof); return; }
  if (t.dataset.requestCancel) { openCancel(t.dataset.requestCancel); return; }
  if (t.dataset.pay) {
    const method = list.querySelector(`input[name="method-${t.dataset.pay}"]:checked`)?.value;
    if (method?.startsWith('qr:')) {
      // The resort's own GCash/Maya QR: show it with the amount
      openProof(t.dataset.pay, method.slice(3), t.dataset.full === 'true' ? 'full' : 'down');
      return;
    }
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
          <li class="flex flex-wrap justify-between gap-2 p-2"><span>${escapeHtml(p.payerAccount || p.methodName)} · ${p.source === 'online' ? 'online' : 'front desk'} · ${p.kind.replace('_', ' ')}<br><span class="font-mono text-xs text-slate-500">${escapeHtml(p.reference || '')}</span></span>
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

/**
 * Real-time payment check after returning from Xendit. Asks OUR server
 * (which asks Xendit) every 3 seconds until the payment is paid, failed or
 * expired, then refreshes the booking cards. Xendit's webhook may also mark
 * it paid in the meantime; either way the page updates by itself.
 */
async function watchPayment(paymentId, tries = 0) {
  if (tries === 0) showBanner('Checking your payment with Xendit…');
  try {
    const { payment } = await api(`/payments/online/${paymentId}/verify`, { method: 'POST' });
    if (payment.status === 'paid') {
      showBanner(`Payment received: ${peso(payment.amount)} by ${payment.payerAccount || payment.methodName} (${payment.reference}). Your booking is confirmed.`);
      load();
      return;
    }
    if (payment.status === 'expired' || payment.status === 'failed') {
      showBanner('The online payment did not go through. You can try again, or pay at the front desk on arrival.', 'red');
      load();
      return;
    }
    if (tries < 40) {
      showBanner(`Waiting for Xendit to confirm your payment… (${(tries + 1) * 3}s)`);
      setTimeout(() => watchPayment(paymentId, tries + 1), 3000);
    } else {
      showBanner('Xendit has not confirmed the payment yet. It will show here as soon as it does; you can refresh later.');
    }
  } catch (err) { showBanner(err.message, 'red'); }
}

/** After a checkout, ask OUR server for the payment result (never trust the redirect alone). */
async function verifyReturn() {
  const params = new URLSearchParams(location.search);
  const paid = params.get('paid');
  if (params.get('failed')) showBanner('The online payment did not go through. You can try again, or pay at the front desk on arrival.', 'red');
  if (params.get('payfail')) showBanner('Your unit is reserved, but the online payment could not start. Try again below, or pay on arrival.', 'red');
  if (params.get('new') && params.get('plan') === 'on_arrival') showBanner('Reserved! Pay at the front desk when you arrive (by 8 AM for a day tour, by 2 PM for an overnight stay).');
  else if (params.get('new') && !params.get('payfail')) showBanner('Booking saved!');
  if (params.get('welcome')) showBanner('Welcome to KuboStay! Your account is ready.');
  if (params.get('group')) {
    showBanner(params.get('plan') === 'pay_now'
      ? `Your ${params.get('group')} units are reserved together. Pay each unit's 30% with the Pay button on its card below.`
      : `Your ${params.get('group')} units are reserved together. Pay at the front desk when you arrive.`);
  }
  if (paid) watchPayment(paid);
  if (params.get('pay')) {
    payAfterLoad = { id: params.get('pay'), wallet: params.get('wallet') };
    showBanner('Your unit is reserved. Pay the 30% down payment with the QR to confirm it.');
  }
  if ([...params.keys()].length) history.replaceState(null, '', location.pathname);
}

(async function init() {
  const user = await requireUser(['guest']);
  renderNav();
  document.getElementById('hello').textContent = `Hi, ${user.firstName || user.name.split(' ')[0]}`;
  [online, { accounts: wallets }] = await Promise.all([
    api('/payments/online/status').catch(() => ({ enabled: false, mode: 'off', methods: [] })),
    api('/payments/accounts').catch(() => ({ accounts: [] })),
  ]);
  await verifyReturn();
  await load();
  if (payAfterLoad) openProof(payAfterLoad.id, payAfterLoad.wallet);
})();
