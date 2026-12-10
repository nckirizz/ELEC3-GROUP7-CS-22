import {
  api, renderNav, peso, formatDate, todayManila, addDays, escapeHtml, showFormError, clearFormError, withBusy, toast, slug, tip,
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
let addons = []; // extras the guest can add (grill set, videoke...)
let ratings = { byCategory: {} }; // average stars per type
const addonQty = new Map(); // addon id -> quantity in the open booking box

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
  // Spell out the real dates and times, so "12 NN" is clearly the next day.
  const long = { weekday: 'short', month: 'short', day: 'numeric' };
  const box = document.getElementById('stay-summary');
  if (!form.checkIn.value) { box.textContent = ''; return; }
  if (day) {
    box.innerHTML = `<b>Day tour:</b> ${formatDate(form.checkIn.value, long)}, 8 AM to 5 PM. Nipa huts only (rooms are overnight).`;
  } else {
    const n = Math.max(1, Math.round((new Date(form.checkOut.value) - new Date(form.checkIn.value)) / 86400000));
    box.innerHTML = `<b>Check in</b> ${formatDate(form.checkIn.value, long)}, 2 PM → <b>check out</b> ${formatDate(form.checkOut.value, long)}, 12 noon · ${n} night${n > 1 ? 's' : ''}`;
  }
}
form.addEventListener('change', (e) => {
  syncCheckout();
  if (e.target.name === 'kind') setType(e.target.value);
  if (['budget', 'sort', 'onlyFree'].includes(e.target.name)) render();
});
syncCheckout();

form.querySelectorAll('[data-step]').forEach((btn) => btn.addEventListener('click', () => {
  const next = Math.min(100, Math.max(1, (Number(form.guests.value) || 1) + Number(btn.dataset.step)));
  form.guests.value = next;
}));

/** Keeps the "Looking for" select and the All / Nipa huts / Rooms tabs in step. */
function setType(type) {
  typeFilter = type;
  form.kind.value = type;
  document.querySelectorAll('[data-type]').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.type === type)));
  render();
}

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
        return `<button type="button" disabled title="${escapeHtml(u.reason || 'Booked')}" class="cursor-not-allowed rounded-md border border-red-200 bg-red-50 px-2 py-1 text-xs text-red-400 line-through">No. ${u.unitNo}</button>`;
      }
      const on = u.id === chosen;
      return `<button type="button" data-unit="${u.id}" data-category="${escapeHtml(g.category)}" aria-pressed="${on}"
        class="rounded-md border px-2 py-1 text-xs font-semibold ${on ? 'border-sea-700 bg-sea-700 text-white' : 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'}">No. ${u.unitNo}</button>`;
    }).join('')}</div>
    <p class="mt-1.5 flex gap-3 text-[11px] text-slate-500"><span><span class="mr-1 inline-block h-2 w-2 rounded-sm bg-emerald-400"></span>Free</span><span><span class="mr-1 inline-block h-2 w-2 rounded-sm bg-red-300"></span>Taken</span><span><span class="mr-1 inline-block h-2 w-2 rounded-sm bg-sea-700"></span>Your pick</span></p>
  </div>`;
}

function cardHtml(g) {
  const free = g.units.filter((u) => u.available);
  const sample = free[0] || g.first;
  const quote = sample.quote;
  const unit = lastSearch ? (lastSearch.stayType === 'day' ? 'day tour' : `${quote.length} night${quote.length > 1 ? 's' : ''}`) : '';
  const surcharge = quote && quote.lines.some((l) => l.rule !== 'Regular rate');
  if (lastSearch && free.length && !free.some((u) => u.id === chosenUnit.get(g.category))) chosenUnit.set(g.category, free[0].id);
  const chosen = g.units.find((u) => u.id === chosenUnit.get(g.category));
  const tooSmall = lastSearch && g.capacity < Number(lastSearch.guests);
  let badge = `<span class="badge bg-sand-100 text-slate-700">${g.units.length} unit${g.units.length > 1 ? 's' : ''}</span>`;
  const blocked = lastSearch && !free.length;
  if (lastSearch) {
    badge = free.length
      ? `<span class="badge bg-emerald-100 text-emerald-800">${free.length} of ${g.units.length} free</span>`
      : `<span class="badge ${tooSmall ? 'bg-amber-100 text-amber-900' : 'bg-red-100 text-red-800'}">${tooSmall ? 'Too small' : 'Fully booked'}</span>`;
  }
  const bigger = tooSmall ? groupByCategory(items).filter((x) => x.capacity >= Number(lastSearch.guests)).map((x) => x.category) : [];
  const ribbon = !blocked ? '' : tooSmall
    ? `<div class="absolute inset-x-0 bottom-0 bg-amber-500/95 px-4 py-2 text-sm font-semibold text-white">👥 Too small for ${lastSearch.guests} guests · fits ${g.capacity}</div>`
    : `<div class="absolute inset-x-0 bottom-0 bg-red-600/95 px-4 py-2 text-sm font-semibold text-white">✕ Fully booked on these dates</div>`;
  const whyNot = !blocked ? '' : tooSmall
    ? `<div class="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><b>Can't book:</b> your group of ${lastSearch.guests} is bigger than this type (up to ${g.capacity}).${bigger.length ? ` Try <b>${bigger.map(escapeHtml).join('</b> or <b>')}</b>.` : ' Try splitting into two units.'}</div>`
    : `<div class="mt-4 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800"><b>Can't book:</b> all ${g.units.length} units are taken for these dates. Try other dates or another type.</div>`;
  return `
    <article class="card flex flex-col overflow-hidden ${blocked ? (tooSmall ? 'border-amber-300' : 'border-red-300') : ''}">
      <div class="relative ${blocked ? '[&_img]:grayscale-[60%]' : ''}">${cottageImage(g)}${ribbon}</div>
      <div class="flex flex-1 flex-col p-5">
      <div class="flex items-start justify-between gap-3">
        <div>
          <p class="text-xs font-semibold uppercase tracking-wide text-sea-600">${TYPE_LABEL[g.type]} · up to ${g.capacity} guests</p>
          <h3 class="mt-1 text-lg font-semibold">${escapeHtml(g.category)}</h3>
          ${starsLine(ratings.byCategory[g.category])}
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
        : `<div class="mt-3 flex justify-between rounded-lg bg-sand-50 p-3 text-sm">${g.type === 'room'
          ? `<span>Overnight only</span><span><b>${peso(sample.overnightRate)}</b> a night</span>`
          : `<span>Day tour <b>${peso(sample.dayRate)}</b></span><span>Overnight <b>${peso(sample.overnightRate)}</b></span>`}</div>`}
      ${tooSmall ? '' : unitChips(g)}
      ${lastSearch ? (chosen
        ? `<button class="btn-primary mt-4" data-book="${chosen.id}">Book ${escapeHtml(g.category)} No. ${chosen.unitNo}</button>`
        : whyNot) : ''}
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

/** Rate per day or per night of a type, for the budget filter and sorting. */
function rateOf(g) {
  const st = lastSearch ? lastSearch.stayType : stayType();
  return Number(st === 'day' ? g.first.dayRate : g.first.overnightRate) || 0;
}
const canBook = (g) => g.units.some((u) => u.available);

/** "★ 4.6 · 23 reviews" under the cottage name. */
function starsLine(r) {
  if (!r) return '<p class="text-xs text-slate-400">No reviews yet</p>';
  return `<p class="flex items-center gap-1 text-sm"><span class="text-amber-500" aria-hidden="true">${'★'.repeat(Math.round(r.average))}${'☆'.repeat(5 - Math.round(r.average))}</span>
    <b>${r.average.toFixed(1)}</b><a href="/about.html#reviews" class="text-slate-500 underline-offset-2 hover:underline">${r.count} review${r.count > 1 ? 's' : ''}</a></p>`;
}

function render() {
  const budget = Number(form.budget.value) || Infinity;
  const onlyFree = form.onlyFree.checked && lastSearch;
  // Rooms are overnight only, so a day-tour search shows nipa huts only.
  const dayTour = lastSearch?.stayType === 'day';
  let groups = groupByCategory(items.filter((c) => (!typeFilter || c.type === typeFilter) && !(dayTour && c.type === 'room')));
  const all = groups.length;
  groups = groups.filter((g) => rateOf(g) <= budget && (!onlyFree || canBook(g)));
  const sorters = {
    'price-asc': (a, b) => rateOf(a) - rateOf(b),
    'price-desc': (a, b) => rateOf(b) - rateOf(a),
    'size-desc': (a, b) => b.capacity - a.capacity,
  };
  if (sorters[form.sort.value]) groups.sort(sorters[form.sort.value]);
  // Bookable types always come first once dates are chosen.
  if (lastSearch) groups.sort((a, b) => Number(canBook(b)) - Number(canBook(a)));
  const hidden = all - groups.length;
  results.innerHTML = (groups.length
    ? groups.map(cardHtml).join('')
    : '<p class="col-span-full rounded-xl bg-white p-6 text-center text-slate-600">Nothing matches your choices. Try a higher budget or another type.</p>')
    + (hidden && groups.length ? `<p class="col-span-full text-center text-sm text-slate-500">${hidden} type${hidden > 1 ? 's' : ''} hidden by your budget or filters.</p>` : '')
    + (dayTour ? '<p class="col-span-full text-center text-sm text-slate-500">Rooms are for overnight stays only (2 PM to 12 noon the next day). Choose Overnight to see them.</p>' : '');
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
      title.textContent = `${free} of ${items.length} units free · ${formatDate(search.checkIn)}${search.stayType === 'overnight' ? ` to ${formatDate(search.checkOut)}` : ' (day tour)'}`;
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
  tab.addEventListener('click', () => setType(tab.dataset.type));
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
    <p>${q.stayType === 'overnight'
    ? `<b>Check in</b> ${formatDate(q.checkIn, { weekday: 'short', month: 'short', day: 'numeric' })}, 2 PM → <b>check out</b> ${formatDate(q.checkOut, { weekday: 'short', month: 'short', day: 'numeric' })}, 12 noon (${q.length} night${q.length > 1 ? 's' : ''})`
    : `<b>Day tour</b> ${formatDate(q.checkIn, { weekday: 'short', month: 'short', day: 'numeric' })}, 8 AM to 5 PM`} · ${lastSearch.guests} guest(s)</p>
    <div id="book-totals" class="rounded-lg bg-sand-50 p-3"></div>`;
  addonQty.clear();
  renderAddons();
  updateTotals();
  // Online payment off? Only "pay on arrival" is possible.
  const payNow = bookForm.querySelector('input[value="pay_now"]');
  document.getElementById('pay-now-option').classList.toggle('hidden', !online.enabled);
  if (!online.enabled) bookForm.querySelector('input[value="on_arrival"]').checked = true;
  else payNow.checked = true;
  clearFormError(bookForm);
  useFallbackImages(document.getElementById('book-summary'));
  dialog.showModal();
});

dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());

// ---------- extras in the booking box ----------
function renderAddons() {
  const list = document.getElementById('addons-list');
  list.innerHTML = addons.map((a) => {
    const qty = addonQty.get(a.id) || 0;
    return `<li class="flex items-center gap-3 py-2 ${qty ? '' : 'opacity-90'}">
      <span class="text-xl" aria-hidden="true">${a.icon}</span>
      <span class="flex-1 text-sm"><b class="block">${escapeHtml(a.name)}</b><span class="text-xs text-slate-500">${peso(a.price)}${a.maxQty > 1 ? ' each' : ''} · ${escapeHtml(a.description)}</span></span>
      <span class="flex items-center gap-1">
        <button type="button" class="grid h-7 w-7 place-items-center rounded-full border border-slate-300 font-bold text-sea-800 hover:bg-sea-50 disabled:opacity-30" data-addon="${a.id}" data-delta="-1" aria-label="Less ${escapeHtml(a.name)}" ${qty ? '' : 'disabled'}>−</button>
        <span class="w-6 text-center text-sm font-semibold" aria-live="polite">${qty}</span>
        <button type="button" class="grid h-7 w-7 place-items-center rounded-full border border-sea-600 font-bold text-sea-800 hover:bg-sea-50 disabled:opacity-30" data-addon="${a.id}" data-delta="1" aria-label="More ${escapeHtml(a.name)}" ${qty >= a.maxQty ? 'disabled' : ''}>+</button>
      </span>
    </li>`;
  }).join('');
}

function extrasTotal() {
  return addons.reduce((sum, a) => sum + a.price * (addonQty.get(a.id) || 0), 0);
}

/** Stay + extras, and the 30% down payment (rounded up like the server). */
function updateTotals() {
  const q = selected.quote;
  const extras = extrasTotal();
  const total = q.total + extras;
  const down = Math.ceil(total * 0.3);
  document.getElementById('book-totals').innerHTML = `
    <div class="flex justify-between"><span>${escapeHtml(selected.category || selected.name)} · ${q.stayType === 'day' ? 'day tour' : `${q.length} night${q.length > 1 ? 's' : ''}`}</span><span>${peso(q.unitTotal ?? q.total)}</span></div>
    ${q.entranceFee ? `<div class="flex justify-between"><span>Entrance fee ${q.guests} × ${peso(q.feePerGuest)}</span><span>${peso(q.entranceFee)}</span></div>` : ''}
    ${extras ? `<div class="flex justify-between"><span>Extras</span><span>${peso(extras)}</span></div>` : ''}
    <div class="mt-1 flex justify-between border-t border-sand-200 pt-1"><span class="font-semibold">Total</span><b>${peso(total)}</b></div>
    <div class="flex justify-between"><span>Down payment to confirm (30%) ${tip('The 30% down payment confirms your unit. The balance is paid at the front desk.')}</span><b class="text-coral-600">${peso(down)}</b></div>`;
  document.getElementById('addons-count').textContent = extras ? `${peso(extras)} added` : 'optional';
}

document.getElementById('addons-list').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-addon]');
  if (!btn) return;
  const addon = addons.find((a) => a.id === Number(btn.dataset.addon));
  const next = Math.min(addon.maxQty, Math.max(0, (addonQty.get(addon.id) || 0) + Number(btn.dataset.delta)));
  addonQty.set(addon.id, next);
  renderAddons();
  updateTotals();
  document.querySelector(`[data-addon="${addon.id}"][data-delta="${btn.dataset.delta}"]`)?.focus();
});

bookForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFormError(bookForm);
  await withBusy(document.getElementById('book-submit'), 'Booking…', async () => {
    try {
      const paymentPlan = bookForm.querySelector('input[name="paymentPlan"]:checked').value;
      const { booking } = await api('/bookings', {
        method: 'POST',
        body: {
          cottageId: selected.id, ...lastSearch, guests: Number(lastSearch.guests), notes: bookForm.notes.value, paymentPlan,
          addons: [...addonQty].filter(([, qty]) => qty > 0).map(([id, quantity]) => ({ id, quantity })),
        },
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
  [online, { addons }, ratings] = await Promise.all([
    api('/payments/online/status').catch(() => ({ enabled: false, mode: 'off' })),
    api('/addons').catch(() => ({ addons: [] })),
    api('/reviews/summary').catch(() => ({ byCategory: {} })),
  ]);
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
