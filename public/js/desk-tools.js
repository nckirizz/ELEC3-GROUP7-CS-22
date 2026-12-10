// Front desk tabs: Today (check-in / check-out), Queue (approvals, payment
// proofs, cancellations), Calendar, and the QR code scanner.
import {
  api, peso, formatDate, statusBadge, escapeHtml, toast, withBusy, todayManila, addDays,
} from './common.js';

const today = todayManila();
let ctx; // { openDetail, openNewBooking, refreshAll }
let calFrom = today;

const firstName = (name) => escapeHtml(String(name).split(' ')[0]);
const unit = (b) => `${escapeHtml(b.cottageCategory)} <span class="text-sea-700">No. ${b.cottageUnitNo}</span>`;
const dateShort = (d) => formatDate(d, { month: 'short', day: 'numeric' });

// ---------------- TODAY ----------------
function payChip(b) {
  if (b.balance === 0) return '<span class="badge bg-emerald-100 text-emerald-800">Fully paid</span>';
  if (b.amountPaid === 0) return `<span class="badge bg-amber-100 text-amber-900">Unpaid · ${peso(b.balance)}</span>`;
  return `<span class="badge bg-amber-100 text-amber-900">${peso(b.balance)} left</span>`;
}

function todayCard(b, kind) {
  const actions = [];
  if (kind === 'arrival') {
    if (b.balance > 0) actions.push(`<button class="btn-coral btn-sm" data-collect="${b.id}">Collect &amp; check in</button>`);
    if (b.status === 'confirmed') actions.push(`<button class="btn-primary btn-sm" data-act="check-in" data-id="${b.id}">Check in</button>`);
  } else if (b.balance > 0) {
    actions.push(`<button class="btn-coral btn-sm" data-collect="${b.id}">Collect ${peso(b.balance)}</button>`);
  } else {
    actions.push(`<button class="btn-primary btn-sm" data-act="check-out" data-id="${b.id}">Check out</button>`);
  }
  actions.push(`<button class="btn-ghost btn-sm" data-open="${b.id}">Details</button>`);
  const time = kind === 'arrival' ? (b.stayType === 'day' ? 'Day tour · 8 AM' : 'Check-in 2 PM')
    : kind === 'departure' ? (b.stayType === 'day' ? 'Leaves 5 PM' : 'Check-out 12 NN') : `Until ${dateShort(b.checkOut)}`;
  return `<li class="card p-4">
    <div class="flex items-start justify-between gap-2">
      <div><p class="text-lg font-semibold leading-tight">${unit(b)}</p>
        <p class="text-sm">${escapeHtml(b.guestName)} · ${b.guests} pax</p>
        <p class="text-xs text-slate-500">${time} · <span class="font-mono">${escapeHtml(b.ref)}</span></p></div>
      ${payChip(b)}
    </div>
    ${b.addons?.length || b.addonsTotal ? `<p class="mt-2 text-xs text-slate-600">🧺 Extras ${peso(b.addonsTotal)}</p>` : ''}
    <div class="mt-3 flex flex-wrap gap-2">${actions.join('')}</div>
  </li>`;
}

const emptyLine = (text) => `<li class="rounded-xl border border-dashed border-sand-300 p-4 text-center text-sm text-slate-500">${text}</li>`;

async function loadToday() {
  const q = (params) => api(`/bookings?${new URLSearchParams({ ...params, sort: 'cottage', dir: 'asc', limit: 100 })}`).then((r) => r.bookings);
  const [arrivals, inhouse, leaving] = await Promise.all([
    q({ checkIn: today, status: 'pending,confirmed' }),
    q({ status: 'checked_in' }),
    q({ status: 'checked_in', departing: today }),
  ]);
  const leavingIds = new Set(leaving.map((b) => b.id));
  const staying = inhouse.filter((b) => !leavingIds.has(b.id));
  const fill = (id, countId, list, kind, empty) => {
    document.getElementById(countId).textContent = `(${list.length})`;
    document.getElementById(id).innerHTML = list.length ? list.map((b) => todayCard(b, kind)).join('') : emptyLine(empty);
  };
  fill('today-arrivals', 'arr-count', arrivals, 'arrival', 'No more arrivals today');
  fill('today-inhouse', 'in-count', staying, 'inhouse', 'Nobody else is in-house');
  fill('today-departures', 'dep-count', leaving, 'departure', 'Nobody else leaves today');
}

// ---------------- QUEUE ----------------
async function loadQueue() {
  const data = await api('/queue');
  setQueueCount(data.counts.total);
  document.getElementById('q-proofs').innerHTML = data.proofs.length ? data.proofs.map((p) => `
    <li class="card p-4" data-proof="${p.id}">
      <div class="flex gap-3">
        <a href="${p.imageUrl}" target="_blank" rel="noopener" class="shrink-0"><img src="${p.imageUrl}" alt="Payment screenshot from ${escapeHtml(p.guestName)}" class="h-24 w-20 rounded-lg border border-sand-200 object-cover"></a>
        <div class="min-w-0 text-sm">
          <p class="font-semibold">${escapeHtml(p.guestName)}</p>
          <p><b>${peso(p.amount)}</b> by ${p.method === 'bank' ? 'bank transfer' : p.method === 'gcash' ? 'GCash' : 'Maya'}</p>
          <p class="font-mono text-xs text-slate-500">Ref ${escapeHtml(p.reference)} · ${escapeHtml(p.bookingRef)}</p>
        </div>
      </div>
      <div class="mt-3 flex flex-wrap gap-2">
        <button class="btn-primary btn-sm" data-proof-ok="${p.id}">Approve</button>
        <button class="btn-ghost btn-sm" data-ask="reject-proof-${p.id}">Reject…</button>
        <button class="btn-ghost btn-sm" data-open="${p.bookingId}">Booking</button>
      </div>
      <div class="mt-2 hidden gap-2" id="reject-proof-${p.id}"><input class="input py-1.5 text-sm" placeholder="Reason, e.g. amount not received" data-reason><button class="btn-danger btn-sm" data-proof-no="${p.id}">Reject</button></div>
    </li>`).join('') : emptyLine('No proofs waiting');

  document.getElementById('q-cancels').innerHTML = data.cancellations.length ? data.cancellations.map((c) => `
    <li class="card p-4 text-sm" data-cancel="${c.id}">
      <p class="font-semibold">${escapeHtml(c.guestName)} <span class="font-mono text-xs font-normal text-slate-500">${escapeHtml(c.bookingRef)}</span></p>
      <p>Check-in ${dateShort(c.checkIn)} · paid ${peso(c.amountPaid)}</p>
      ${c.reason ? `<p class="mt-1 text-slate-600">“${escapeHtml(c.reason)}”</p>` : ''}
      <p class="mt-2 rounded-lg bg-sand-50 p-2">Policy: <b>${c.policyPercent}% refund = ${peso(c.policyRefund)}</b></p>
      <form class="mt-2 grid grid-cols-2 gap-2" data-cancel-form="${c.id}" novalidate>
        <label class="text-xs">Refund (₱)<input class="input py-1.5" name="refundAmount" type="number" min="0" max="${c.amountPaid}" value="${c.policyRefund}"></label>
        <label class="text-xs">Paid back by<select class="input py-1.5" name="refundMethod"><option value="cash">Cash</option><option value="gcash">GCash</option><option value="maya">Maya</option><option value="bank">Bank</option><option value="card">Card</option></select></label>
        <label class="col-span-2 text-xs">Refund reference (not needed for cash)<input class="input py-1.5" name="refundReference"></label>
        <p data-form-error class="col-span-2 hidden rounded-lg bg-red-50 p-2 text-red-700" role="alert"></p>
        <div class="col-span-2 flex flex-wrap gap-2">
          <button class="btn-primary btn-sm" type="submit">Approve &amp; refund</button>
          <button class="btn-ghost btn-sm" type="button" data-ask="decline-cancel-${c.id}">Decline…</button>
        </div>
      </form>
      <div class="mt-2 hidden gap-2" id="decline-cancel-${c.id}"><input class="input py-1.5 text-sm" placeholder="Reason for the guest" data-reason><button class="btn-danger btn-sm" data-cancel-no="${c.id}">Decline</button></div>
    </li>`).join('') : emptyLine('No cancellation requests');

  document.getElementById('q-reservations').innerHTML = data.reservations.length ? data.reservations.map((b) => `
    <li class="card p-4 text-sm">
      <div class="flex items-start justify-between gap-2"><p class="font-semibold">${unit(b)}</p>${payChip(b)}</div>
      <p>${escapeHtml(b.guestName)} · ${b.guests} pax</p>
      <p class="text-xs text-slate-500">${dateShort(b.checkIn)}${b.stayType === 'overnight' ? ` – ${dateShort(b.checkOut)}` : ' · day tour'} · ${b.paymentPlan === 'on_arrival' ? 'pays on arrival' : 'paying online'}</p>
      <div class="mt-3 flex flex-wrap gap-2">
        <button class="btn-primary btn-sm" data-approve="${b.id}">Approve</button>
        <button class="btn-ghost btn-sm" data-ask="decline-res-${b.id}">Decline…</button>
        <button class="btn-ghost btn-sm" data-open="${b.id}">Details</button>
      </div>
      <div class="mt-2 hidden gap-2" id="decline-res-${b.id}"><input class="input py-1.5 text-sm" placeholder="Reason for the guest" data-reason><button class="btn-danger btn-sm" data-decline="${b.id}">Decline</button></div>
    </li>`).join('') : emptyLine('Nothing to approve');
}

function setQueueCount(n) {
  const badge = document.getElementById('queue-count');
  badge.textContent = n;
  badge.classList.toggle('hidden', !n);
}

async function queueAction(button, path, body, message) {
  await withBusy(button, '…', async () => {
    try {
      await api(path, { method: 'POST', body });
      toast(message);
      ctx.refreshAll();
    } catch (err) { toast(err.message, 'error'); }
  });
}

function reasonFor(button) {
  return button.parentElement.querySelector('[data-reason]').value.trim();
}

document.getElementById('view-queue').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.ask) {
    const box = document.getElementById(b.dataset.ask);
    box.classList.toggle('hidden');
    box.classList.toggle('flex');
    box.querySelector('input')?.focus();
  } else if (b.dataset.proofOk) queueAction(b, `/proofs/${b.dataset.proofOk}/approve`, {}, 'Proof approved and payment recorded');
  else if (b.dataset.proofNo) queueAction(b, `/proofs/${b.dataset.proofNo}/reject`, { note: reasonFor(b) }, 'Proof rejected');
  else if (b.dataset.cancelNo) queueAction(b, `/cancellations/${b.dataset.cancelNo}/decline`, { note: reasonFor(b) }, 'Request declined');
  else if (b.dataset.approve) queueAction(b, `/bookings/${b.dataset.approve}/approve`, {}, 'Reservation approved');
  else if (b.dataset.decline) queueAction(b, `/bookings/${b.dataset.decline}/decline`, { reason: reasonFor(b) }, 'Reservation declined');
});

document.getElementById('view-queue').addEventListener('submit', async (e) => {
  const form = e.target.closest('[data-cancel-form]');
  if (!form) return;
  e.preventDefault();
  const box = form.querySelector('[data-form-error]');
  box.classList.add('hidden');
  await withBusy(form.querySelector('[type=submit]'), 'Saving…', async () => {
    try {
      await api(`/cancellations/${form.dataset.cancelForm}/approve`, {
        method: 'POST',
        body: { refundAmount: Number(form.refundAmount.value), refundMethod: form.refundMethod.value, refundReference: form.refundReference.value },
      });
      toast('Booking cancelled and refund recorded');
      ctx.refreshAll();
    } catch (err) {
      box.textContent = err.message;
      box.classList.remove('hidden');
    }
  });
});

// ---------------- CALENDAR ----------------
function stateClass(b) {
  return b.state === 'pending' ? 'bg-amber-300 text-amber-950 hover:bg-amber-400' : 'bg-red-400 text-white hover:bg-red-500';
}

async function loadCalendar() {
  const span = Number(document.getElementById('cal-span').value);
  const data = await api(`/calendar?from=${calFrom}&days=${span}`);
  document.getElementById('cal-range').textContent = `${formatDate(data.from, { month: 'short', day: 'numeric' })} – ${formatDate(addDays(data.to, -1), { month: 'short', day: 'numeric', year: 'numeric' })}`;
  const head = data.days.map((d) => {
    const dow = new Date(`${d}T00:00:00`).getDay();
    const weekend = dow === 0 || dow === 6;
    return `<th class="min-w-12 px-1! text-center! ${d === data.today ? 'bg-sea-100! text-sea-900' : weekend ? 'bg-sand-100!' : ''}">
      <span class="block text-[10px] font-normal normal-case">${formatDate(d, { weekday: 'short' })}</span>${Number(d.slice(8))}</th>`;
  }).join('');
  let category = '';
  const rows = data.units.map((u) => {
    let html = '';
    if (u.category !== category) {
      category = u.category;
      html += `<tr><td colspan="${data.days.length + 1}" class="sticky left-0 bg-sand-50 py-1.5! text-xs font-semibold uppercase tracking-wide text-slate-600">${escapeHtml(category)} · ${u.capacity} pax</td></tr>`;
    }
    const mine = data.bookings.filter((b) => b.cottageId === u.id);
    let cells = '';
    for (let i = 0; i < data.days.length;) {
      const day = data.days[i];
      const b = mine.find((x) => x.checkIn <= day && x.checkOut > day);
      if (b) {
        let n = 1;
        while (i + n < data.days.length && b.checkOut > data.days[i + n]) n += 1;
        cells += `<td colspan="${n}" class="p-0.5!"><button type="button" data-open="${b.id}" title="${escapeHtml(b.ref)} · ${escapeHtml(b.guestName)} · ${b.status.replace('_', ' ')}"
          class="h-8 w-full truncate rounded-md px-1.5 text-left text-xs font-medium ${stateClass(b)}">${firstName(b.guestName)}${b.status === 'checked_in' ? ' · in' : ''}</button></td>`;
        i += n;
      } else {
        const closed = !u.active || day < data.today;
        cells += closed
          ? `<td class="p-0.5!"><span class="block h-8 rounded-md bg-slate-200" title="${u.active ? 'Past date' : 'Unit closed'}"></span></td>`
          : `<td class="p-0.5!"><button type="button" data-new-unit="${u.id}" data-new-date="${day}" title="Available: book No. ${u.unitNo} on ${day}" class="block h-8 w-full rounded-md border border-emerald-200 bg-emerald-50 hover:bg-emerald-200"><span class="sr-only">Book</span></button></td>`;
        i += 1;
      }
    }
    return `${html}<tr><th scope="row" class="sticky left-0 z-[1] bg-white px-3! py-1! text-left! text-sm font-medium normal-case tracking-normal text-slate-800">No. ${u.unitNo}${u.active ? '' : ' <span class="text-xs text-slate-500">closed</span>'}</th>${cells}</tr>`;
  }).join('');
  const foot = data.summary.map((s) => `<td class="px-1! text-center! text-xs ${s.available ? 'text-emerald-700' : 'font-semibold text-red-700'}">${s.available}</td>`).join('');
  document.getElementById('cal-grid').innerHTML = `
    <table class="data-table border-separate! border-spacing-0">
      <thead class="sticky top-0 z-[2]"><tr><th class="sticky left-0 z-[3] min-w-28 bg-sand-50">Unit</th>${head}</tr></thead>
      <tbody>${rows}</tbody>
      <tfoot class="sticky bottom-0 bg-white"><tr><th class="sticky left-0 bg-white px-3! text-left! text-xs normal-case">Free units</th>${foot}</tr></tfoot>
    </table>`;
}

document.getElementById('cal-grid').addEventListener('click', (e) => {
  const free = e.target.closest('[data-new-unit]');
  if (free) ctx.openNewBooking(Number(free.dataset.newUnit), free.dataset.newDate);
});
const span = () => Number(document.getElementById('cal-span').value);
document.getElementById('cal-prev').addEventListener('click', () => { calFrom = addDays(calFrom, -Math.min(span(), 14)); loadCalendar(); });
document.getElementById('cal-next').addEventListener('click', () => { calFrom = addDays(calFrom, Math.min(span(), 14)); loadCalendar(); });
document.getElementById('cal-today').addEventListener('click', () => { calFrom = today; loadCalendar(); });
document.getElementById('cal-span').addEventListener('change', loadCalendar);

// ---------------- QR SCAN ----------------
const scanDialog = document.getElementById('scan-dialog');
const scanForm = document.getElementById('scan-form');
const video = document.getElementById('scan-video');
let stream = null;

function stopCamera() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  video.classList.add('hidden');
}

async function openByCode(code) {
  const box = scanForm.querySelector('[data-form-error]');
  box.classList.add('hidden');
  try {
    const { booking } = await api(`/bookings/scan?code=${encodeURIComponent(code)}`);
    stopCamera();
    if (scanDialog.open) scanDialog.close();
    toast(`QR verified · ${booking.ref} · ${booking.guestName}`);
    ctx.openDetail(booking.id);
    return true;
  } catch (err) {
    box.textContent = err.message;
    box.classList.remove('hidden');
    if (!scanDialog.open) { scanDialog.showModal(); }
    return false;
  }
}

async function startCamera() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    video.srcObject = stream;
    video.classList.remove('hidden');
    await video.play();
    const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
    const tick = async () => {
      if (!stream) return;
      const found = await detector.detect(video).catch(() => []);
      if (found[0]?.rawValue && await openByCode(found[0].rawValue)) return;
      setTimeout(tick, 350);
    };
    tick();
  } catch {
    toast('The camera could not be opened. Type or scan the code instead.', 'error');
  }
}

document.getElementById('scan-btn').addEventListener('click', () => {
  scanForm.reset();
  scanForm.querySelector('[data-form-error]').classList.add('hidden');
  document.getElementById('camera-btn').classList.toggle('hidden', !('BarcodeDetector' in window && navigator.mediaDevices));
  scanDialog.showModal();
  scanForm.code.focus();
});
document.getElementById('camera-btn').addEventListener('click', startCamera);
scanForm.addEventListener('submit', (e) => { e.preventDefault(); if (scanForm.code.value.trim()) openByCode(scanForm.code.value.trim()); });
scanDialog.querySelector('[data-close]').addEventListener('click', () => { stopCamera(); scanDialog.close(); });
scanDialog.addEventListener('close', stopCamera);

// ---------------- wiring ----------------
const LOADERS = { today: loadToday, queue: loadQueue, calendar: loadCalendar };

export function initTools(context) {
  ctx = context;
  api('/queue').then((d) => setQueueCount(d.counts.total)).catch(() => {});
  // Opened from a QR code link (desk.html?scan=...): verify it right away.
  const code = new URLSearchParams(location.search).get('scan');
  if (code) {
    history.replaceState(null, '', location.pathname);
    openByCode(code);
  }
}

export function loadView(name) {
  return LOADERS[name]?.().catch((err) => toast(err.message, 'error'));
}

export function refreshQueueCount() {
  api('/queue').then((d) => setQueueCount(d.counts.total)).catch(() => {});
}
