import {
  api, renderNav, peso, formatDate, todayManila, addDays, escapeHtml, showFormError, clearFormError, withBusy, toast,
} from './common.js';

const form = document.getElementById('search-form');
const results = document.getElementById('results');
const title = document.getElementById('results-title');
const dateInfo = document.getElementById('date-info');
const dialog = document.getElementById('book-dialog');
const bookForm = document.getElementById('book-form');

const TYPE_LABEL = { cottage: 'Nipa hut', room: 'Room', pavilion: 'Pavilion' };
let user = null;
let lastSearch = null; // { stayType, checkIn, checkOut, guests }
let items = [];
let typeFilter = '';
let selected = null;

const today = todayManila();
form.checkIn.min = today;
form.checkIn.value = addDays(today, 1);
form.checkOut.value = addDays(today, 2);

function stayType() {
  return form.querySelector('input[name="stayType"]:checked').value;
}

function syncCheckout() {
  const day = stayType() === 'day';
  form.checkOut.disabled = day;
  document.getElementById('checkout-wrap').classList.toggle('opacity-50', day);
  if (day || form.checkOut.value <= form.checkIn.value) form.checkOut.value = addDays(form.checkIn.value, 1);
  form.checkOut.min = addDays(form.checkIn.value, 1);
}
form.addEventListener('change', syncCheckout);
syncCheckout();

function cardHtml(c) {
  const quote = c.quote;
  const unit = lastSearch ? (lastSearch.stayType === 'day' ? 'day use' : `${quote.length} night${quote.length > 1 ? 's' : ''}`) : '';
  const surcharge = quote && quote.lines.some((l) => l.rule !== 'Regular rate');
  return `
    <article class="card flex flex-col p-5 ${c.available === false ? 'opacity-70' : ''}">
      <div class="flex items-start justify-between gap-3">
        <div>
          <p class="text-xs font-semibold uppercase tracking-wide text-sea-600">${TYPE_LABEL[c.type]} · ${escapeHtml(c.code)}</p>
          <h3 class="mt-1 text-lg font-semibold">${escapeHtml(c.name)}</h3>
        </div>
        ${c.available === undefined ? '' : c.available
          ? '<span class="badge bg-sea-100 text-sea-800">Available</span>'
          : '<span class="badge bg-slate-200 text-slate-700">Not available</span>'}
      </div>
      <p class="mt-2 flex-1 text-sm text-slate-600">${escapeHtml(c.description || '')}</p>
      <p class="mt-3 text-sm text-slate-600">Up to <b>${c.capacity}</b> guests</p>
      ${quote ? `
        <div class="mt-3 rounded-lg bg-sand-50 p-3 text-sm">
          <div class="flex justify-between"><span>${unit}</span><b class="text-base text-sea-900">${peso(quote.total)}</b></div>
          <div class="flex justify-between text-slate-600"><span>30% down payment</span><span>${peso(quote.downPayment)}</span></div>
          ${surcharge ? `<details class="mt-1 text-xs text-slate-600"><summary class="cursor-pointer text-coral-600">Includes weekend/holiday rates</summary>
            <ul class="mt-1 space-y-0.5">${quote.lines.map((l) => `<li class="flex justify-between"><span>${formatDate(l.date, { weekday: 'short', month: 'short', day: 'numeric' })} · ${escapeHtml(l.rule)}</span><span>${peso(l.amount)}</span></li>`).join('')}</ul></details>` : ''}
        </div>
        ${c.available ? `<button class="btn-primary mt-4" data-book="${c.id}">Book ${escapeHtml(c.name)}</button>`
          : `<p class="mt-4 text-sm font-medium text-slate-600">${escapeHtml(c.reason || '')}</p>`}`
        : `<div class="mt-3 flex justify-between rounded-lg bg-sand-50 p-3 text-sm"><span>Day use <b>${peso(c.dayRate)}</b></span><span>Overnight <b>${peso(c.overnightRate)}</b></span></div>`}
    </article>`;
}

function render() {
  const list = items.filter((c) => !typeFilter || c.type === typeFilter);
  if (lastSearch) list.sort((a, b) => Number(b.available) - Number(a.available));
  results.innerHTML = list.length
    ? list.map(cardHtml).join('')
    : '<p class="col-span-full rounded-xl bg-white p-6 text-center text-slate-600">Nothing matches this filter.</p>';
}

function skeleton() {
  results.innerHTML = Array.from({ length: 6 }, () => '<div class="card h-56 animate-pulse bg-sand-100"></div>').join('');
}

async function loadCatalog() {
  skeleton();
  try {
    items = (await api('/cottages')).cottages;
    render();
  } catch (err) {
    results.innerHTML = `<p class="col-span-full rounded-xl bg-red-50 p-6 text-red-700">${escapeHtml(err.message)}</p>`;
  }
}

async function loadDateInfo(search) {
  dateInfo.innerHTML = '<div class="card h-20 animate-pulse bg-sand-100"></div><div class="card h-20 animate-pulse bg-sand-100"></div>';
  const [weather, holidays] = await Promise.allSettled([
    api(`/weather?date=${search.checkIn}`),
    api(`/holidays?year=${search.checkIn.slice(0, 4)}`),
  ]);

  let weatherHtml;
  if (weather.status === 'fulfilled' && weather.value.day) {
    const d = weather.value.day;
    weatherHtml = `<div class="text-3xl" aria-hidden="true">${d.icon}</div><div><p class="font-semibold">${d.label} on ${formatDate(search.checkIn, { weekday: 'long', month: 'short', day: 'numeric' })}</p>
      <p class="text-sm text-slate-600">${Math.round(d.tempMin)}–${Math.round(d.tempMax)}°C · ${d.rainChance ?? 0}% chance of rain</p></div>`;
  } else if (weather.status === 'fulfilled') {
    weatherHtml = '<div><p class="font-semibold">Forecast not out yet</p><p class="text-sm text-slate-600">Weather is available up to 16 days ahead.</p></div>';
  } else {
    weatherHtml = `<div><p class="font-semibold">Weather unavailable</p><p class="text-sm text-slate-600">${escapeHtml(weather.reason.message)}. You can still book.</p></div>`;
  }

  let holidayHtml = '<div><p class="font-semibold">No holidays on your dates</p><p class="text-sm text-slate-600">Regular and weekend rates apply.</p></div>';
  if (holidays.status === 'fulfilled') {
    const hits = holidays.value.holidays.filter((h) => h.date >= search.checkIn && h.date < search.checkOut);
    if (hits.length) {
      holidayHtml = `<div class="text-3xl" aria-hidden="true">🎉</div><div><p class="font-semibold">${hits.map((h) => escapeHtml(h.name)).join(', ')}</p><p class="text-sm text-slate-600">Holiday rate (+30%) applies on ${hits.map((h) => formatDate(h.date, { month: 'short', day: 'numeric' })).join(', ')}.</p></div>`;
    }
  }
  dateInfo.innerHTML = `<div class="card flex items-center gap-4 p-4">${weatherHtml}</div><div class="card flex items-center gap-4 p-4">${holidayHtml}</div>`;
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFormError(form);
  const search = {
    stayType: stayType(),
    checkIn: form.checkIn.value,
    checkOut: stayType() === 'day' ? addDays(form.checkIn.value, 1) : form.checkOut.value,
    guests: form.guests.value,
  };
  if (!search.checkIn) return showFormError(form, { message: 'Choose a check-in date', body: { details: { field: 'checkIn' } } });
  const btn = form.querySelector('button[type="submit"]');
  await withBusy(btn, 'Checking…', async () => {
    try {
      skeleton();
      const params = new URLSearchParams(search);
      const data = await api(`/availability?${params}`);
      lastSearch = search;
      items = data.cottages;
      const free = items.filter((c) => c.available).length;
      title.textContent = `${free} of ${items.length} available · ${formatDate(search.checkIn)}${search.stayType === 'overnight' ? ` to ${formatDate(search.checkOut)}` : ' (day use)'}`;
      render();
      loadDateInfo(search);
      title.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      showFormError(form, err);
      loadCatalog();
    }
  });
});

document.querySelectorAll('[data-type]').forEach((tab) => {
  tab.addEventListener('click', () => {
    typeFilter = tab.dataset.type;
    document.querySelectorAll('[data-type]').forEach((t) => t.setAttribute('aria-selected', String(t === tab)));
    render();
  });
});

results.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-book]');
  if (!btn) return;
  if (!user) {
    sessionStorage.setItem('kubostay:search', JSON.stringify(lastSearch));
    location.href = `/login.html?next=${encodeURIComponent('/')}`;
    return;
  }
  if (user.role !== 'guest') {
    toast('Front desk and owners book for guests from the Front desk page.', 'error');
    return;
  }
  selected = items.find((c) => String(c.id) === btn.dataset.book);
  const q = selected.quote;
  document.getElementById('book-summary').innerHTML = `
    <p class="text-base font-semibold">${escapeHtml(selected.name)}</p>
    <p>${formatDate(q.checkIn)}${q.stayType === 'overnight' ? ` → ${formatDate(q.checkOut)} (${q.length} night${q.length > 1 ? 's' : ''})` : ' · day use'} · ${lastSearch.guests} guest(s)</p>
    <div class="rounded-lg bg-sand-50 p-3">
      <div class="flex justify-between"><span>Total</span><b>${peso(q.total)}</b></div>
      <div class="flex justify-between"><span>Down payment to confirm (30%)</span><b class="text-coral-600">${peso(q.downPayment)}</b></div>
    </div>
    <p class="text-xs text-slate-500">Your booking stays <b>pending</b> until the down payment is paid online or at the front desk. The balance is paid on check-in day.</p>`;
  clearFormError(bookForm);
  dialog.showModal();
});

dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());

bookForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFormError(bookForm);
  await withBusy(document.getElementById('book-submit'), 'Booking…', async () => {
    try {
      const { booking } = await api('/bookings', {
        method: 'POST',
        body: { cottageId: selected.id, ...lastSearch, guests: Number(lastSearch.guests), notes: bookForm.notes.value },
      });
      location.href = `/my-bookings.html?new=${booking.id}`;
    } catch (err) {
      showFormError(bookForm, err);
    }
  });
});

(async function init() {
  user = await renderNav();
  const saved = sessionStorage.getItem('kubostay:search');
  if (saved && user) {
    sessionStorage.removeItem('kubostay:search');
    const s = JSON.parse(saved);
    if (s) {
      form.querySelector(`input[name="stayType"][value="${s.stayType}"]`).checked = true;
      form.checkIn.value = s.checkIn;
      form.checkOut.value = s.checkOut;
      form.guests.value = s.guests;
      syncCheckout();
      form.requestSubmit();
      return;
    }
  }
  loadCatalog();
})();
