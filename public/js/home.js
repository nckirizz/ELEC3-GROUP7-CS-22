import {
  api, renderNav, peso, formatDate, todayManila, addDays, escapeHtml, showFormError, clearFormError, withBusy, toast, slug,
} from './common.js';

const form = document.getElementById('search-form');
const results = document.getElementById('results');
const title = document.getElementById('results-title');
const dateInfo = document.getElementById('date-info');
const dialog = document.getElementById('book-dialog');
const bookForm = document.getElementById('book-form');

const TYPE_LABEL = { cottage: 'Nipa hut', room: 'Room', pavilion: 'Pavilion' };
// Each card is a cottage TYPE (e.g. Kubo Pamilya) with its numbered units.
let user = null;
let lastSearch = null; // { stayType, checkIn, checkOut, guests }
let items = [];
let typeFilter = '';
let selected = null;
let online = { enabled: false, mode: 'off' };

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

/** Groups units by category: "Kubo Pamilya" -> its 10 numbered huts. */
function groupByCategory(list) {
  const groups = new Map();
  for (const unit of list) {
    const key = unit.category || unit.name;
    if (!groups.has(key)) groups.set(key, { category: key, type: unit.type, capacity: unit.capacity, description: unit.description, first: unit, units: [] });
    groups.get(key).units.push(unit);
  }
  for (const g of groups.values()) g.units.sort((a, b) => (a.unitNo || 0) - (b.unitNo || 0));
  return [...groups.values()];
}

const chosenUnit = new Map(); // category -> unit id the guest tapped

function unitChips(g) {
  if (!lastSearch) {
    return `<div class="mt-3 flex flex-wrap gap-1.5" aria-label="Units">${g.units.map((u) => `<span class="rounded-md border border-sand-200 bg-sand-50 px-2 py-1 text-xs text-slate-600">No. ${u.unitNo}</span>`).join('')}</div>
      <p class="mt-2 text-xs text-slate-500">Pick your dates to see which ones are free.</p>`;
  }
  const chosen = chosenUnit.get(g.category);
  return `<div class="mt-3" role="group" aria-label="Choose a unit of ${escapeHtml(g.category)}">
    <p class="mb-1.5 text-xs font-medium text-slate-600">Choose a unit:</p>
    <div class="flex flex-wrap gap-1.5">${g.units.map((u) => {
      if (!u.available) {
        return `<button type="button" disabled title="${escapeHtml(u.reason || 'Booked')}" class="cursor-not-allowed rounded-md border border-slate-200 bg-slate-100 px-2 py-1 text-xs text-slate-400 line-through">No. ${u.unitNo}</button>`;
      }
      const on = u.id === chosen;
      return `<button type="button" data-unit="${u.id}" data-category="${escapeHtml(g.category)}" aria-pressed="${on}"
        class="rounded-md border px-2 py-1 text-xs font-semibold ${on ? 'border-sea-700 bg-sea-700 text-white' : 'border-sea-300 bg-sea-50 text-sea-800 hover:bg-sea-100'}">No. ${u.unitNo}</button>`;
    }).join('')}</div>
    <p class="mt-1.5 flex gap-3 text-[11px] text-slate-500"><span><span class="mr-1 inline-block h-2 w-2 rounded-sm bg-sea-300"></span>Free</span><span><span class="mr-1 inline-block h-2 w-2 rounded-sm bg-slate-300"></span>Booked</span></p>
  </div>`;
}

function cardHtml(g) {
  const free = g.units.filter((u) => u.available);
  const sample = free[0] || g.first;
  const quote = sample.quote;
  const unit = lastSearch ? (lastSearch.stayType === 'day' ? 'day use' : `${quote.length} night${quote.length > 1 ? 's' : ''}`) : '';
  const surcharge = quote && quote.lines.some((l) => l.rule !== 'Regular rate');
  if (lastSearch && free.length && !free.some((u) => u.id === chosenUnit.get(g.category))) chosenUnit.set(g.category, free[0].id);
  const chosen = g.units.find((u) => u.id === chosenUnit.get(g.category));
  const tooSmall = lastSearch && g.capacity < Number(lastSearch.guests);
  let badge = `<span class="badge bg-sand-100 text-slate-700">${g.units.length} unit${g.units.length > 1 ? 's' : ''}</span>`;
  if (lastSearch) {
    badge = free.length
      ? `<span class="badge bg-sea-100 text-sea-800">${free.length} of ${g.units.length} free</span>`
      : `<span class="badge bg-slate-200 text-slate-700">${tooSmall ? 'Too small' : 'Fully booked'}</span>`;
  }
  return `
    <article class="card flex flex-col overflow-hidden ${lastSearch && !free.length ? 'opacity-70' : ''}">
      ${cottageImage(g)}
      <div class="flex flex-1 flex-col p-5">
      <div class="flex items-start justify-between gap-3">
        <div>
          <p class="text-xs font-semibold uppercase tracking-wide text-sea-600">${TYPE_LABEL[g.type]} · up to ${g.capacity} guests</p>
          <h3 class="mt-1 text-lg font-semibold">${escapeHtml(g.category)}</h3>
        </div>
        ${badge}
      </div>
      <p class="mt-2 flex-1 text-sm text-slate-600">${escapeHtml(g.description || '')}</p>
      ${quote ? `
        <div class="mt-3 rounded-lg bg-sand-50 p-3 text-sm">
          <div class="flex justify-between"><span>${unit}</span><b class="text-base text-sea-900">${peso(quote.total)}</b></div>
          <div class="flex justify-between text-slate-600"><span>30% down payment</span><span>${peso(quote.downPayment)}</span></div>
          ${surcharge ? `<details class="mt-1 text-xs text-slate-600"><summary class="cursor-pointer text-coral-600">Includes weekend/holiday rates</summary>
            <ul class="mt-1 space-y-0.5">${quote.lines.map((l) => `<li class="flex justify-between"><span>${formatDate(l.date, { weekday: 'short', month: 'short', day: 'numeric' })} · ${escapeHtml(l.rule)}</span><span>${peso(l.amount)}</span></li>`).join('')}</ul></details>` : ''}
        </div>`
        : `<div class="mt-3 flex justify-between rounded-lg bg-sand-50 p-3 text-sm"><span>Day use <b>${peso(sample.dayRate)}</b></span><span>Overnight <b>${peso(sample.overnightRate)}</b></span></div>`}
      ${unitChips(g)}
      ${lastSearch ? (chosen
        ? `<button class="btn-primary mt-4" data-book="${chosen.id}">Book ${escapeHtml(g.category)} No. ${chosen.unitNo}</button>`
        : `<p class="mt-4 text-sm font-medium text-slate-600">${tooSmall ? `Fits up to ${g.capacity} guests` : 'All units are booked for these dates'}</p>`) : ''}
      </div>
    </article>`;
}

/**
 * Picture for a cottage type. Order tried: a real photo (kubo-pamilya.jpg),
 * then the drawn illustration (kubo-pamilya.svg), then a drawing for its type.
 */
function cottageImage(c, extraClass = '') {
  const category = c.category || c.name;
  const name = slug(category);
  const alt = `${category}, a ${TYPE_LABEL[c.type].toLowerCase()} by the beach for up to ${c.capacity} guests`;
  const fallbacks = [`/img/cottages/${name}.svg`, `/img/cottages/default-${c.type}.svg`].join(' ');
  return `<img src="/img/cottages/${name}.jpg" data-fallbacks="${fallbacks}"
    alt="${escapeHtml(alt)}" width="400" height="260" loading="lazy" class="aspect-[400/260] w-full bg-sea-100 object-cover ${extraClass}">`;
}

/** When a picture is missing, try the next one in data-fallbacks. */
function useFallbackImages(container) {
  container.querySelectorAll('img[data-fallbacks]').forEach((img) => {
    img.addEventListener('error', () => {
      const [next, ...rest] = img.dataset.fallbacks.split(' ').filter(Boolean);
      if (!next) return;
      img.dataset.fallbacks = rest.join(' ');
      img.src = next;
    });
  });
}

function render() {
  const groups = groupByCategory(items.filter((c) => !typeFilter || c.type === typeFilter));
  if (lastSearch) groups.sort((a, b) => Number(b.units.some((u) => u.available)) - Number(a.units.some((u) => u.available)));
  results.innerHTML = groups.length
    ? groups.map(cardHtml).join('')
    : '<p class="col-span-full rounded-xl bg-white p-6 text-center text-slate-600">Nothing matches this filter.</p>';
  useFallbackImages(results);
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
      title.textContent = `${free} of ${items.length} units free · ${formatDate(search.checkIn)}${search.stayType === 'overnight' ? ` to ${formatDate(search.checkOut)}` : ' (day use)'}`;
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
  const chip = e.target.closest('[data-unit]');
  if (chip) {
    chosenUnit.set(chip.dataset.category, Number(chip.dataset.unit));
    render();
    results.querySelector(`[data-unit="${chip.dataset.unit}"]`)?.focus();
    return;
  }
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
    ${cottageImage(selected, 'rounded-xl max-h-40')}
    <p class="text-base font-semibold">${escapeHtml(selected.name)}</p>
    <p>${formatDate(q.checkIn)}${q.stayType === 'overnight' ? ` → ${formatDate(q.checkOut)} (${q.length} night${q.length > 1 ? 's' : ''})` : ' · day use'} · ${lastSearch.guests} guest(s)</p>
    <div class="rounded-lg bg-sand-50 p-3">
      <div class="flex justify-between"><span>Total</span><b>${peso(q.total)}</b></div>
      <div class="flex justify-between"><span>Down payment to confirm (30%) <span class="help-tip" tabindex="0" role="img" aria-label="The 30% down payment confirms your unit. The balance is paid at the front desk." data-tip="The 30% down payment confirms your unit. The balance is paid at the front desk.">?</span></span><b class="text-coral-600">${peso(q.downPayment)}</b></div>
    </div>`;
  // Online payment off? Only "pay on arrival" is possible.
  const payNow = bookForm.querySelector('input[value="pay_now"]');
  document.getElementById('pay-now-option').classList.toggle('hidden', !online.enabled);
  if (!online.enabled) bookForm.querySelector('input[value="on_arrival"]').checked = true;
  else payNow.checked = true;
  const note = document.getElementById('pay-mode-note');
  note.classList.toggle('hidden', online.mode !== 'simulated');
  clearFormError(bookForm);
  useFallbackImages(document.getElementById('book-summary'));
  dialog.showModal();
});

dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());

bookForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFormError(bookForm);
  await withBusy(document.getElementById('book-submit'), 'Booking…', async () => {
    try {
      const paymentPlan = bookForm.querySelector('input[name="paymentPlan"]:checked').value;
      const { booking } = await api('/bookings', {
        method: 'POST',
        body: { cottageId: selected.id, ...lastSearch, guests: Number(lastSearch.guests), notes: bookForm.notes.value, paymentPlan },
      });
      if (paymentPlan === 'on_arrival') {
        location.href = `/my-bookings.html?new=${booking.id}&plan=on_arrival`;
        return;
      }
      // Pay now: open the checkout for the 30% down payment.
      const method = bookForm.querySelector('input[name="method"]:checked').value;
      try {
        const { checkoutUrl } = await api(`/bookings/${booking.id}/pay-online`, { method: 'POST', body: { method } });
        location.href = checkoutUrl;
      } catch (err) {
        location.href = `/my-bookings.html?new=${booking.id}&payfail=1`;
      }
    } catch (err) {
      showFormError(bookForm, err);
    }
  });
});

(async function init() {
  user = await renderNav();
  online = await api('/payments/online/status').catch(() => ({ enabled: false, mode: 'off' }));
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
