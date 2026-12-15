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
let groupSuggestions = []; // 2-3 units for a big group, from the server
let chosenGroup = null;
let items = [];
let typeFilter = '';
let selected = null;
let online = { enabled: false, mode: 'off' };
let wallets = []; // GCash / Maya accounts with the resort's QR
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
    if (!groups.has(key)) groups.set(key, { category: key, type: unit.type, capacity: unit.capacity, description: unit.description, imageUrl: unit.imageUrl, first: unit, units: [] });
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
  const sameStay = (x) => !x.first.stayOptions || x.first.stayOptions === 'both' || x.first.stayOptions === lastSearch.stayType;
  const bigger = tooSmall ? groupByCategory(items).filter((x) => sameStay(x) && x.capacity >= Number(lastSearch.guests)).map((x) => x.category) : [];
  const ribbon = !blocked ? '' : tooSmall
    ? `<div class="absolute inset-x-0 bottom-0 bg-amber-500/95 px-4 py-2 text-sm font-semibold text-white">👥 Too small for ${lastSearch.guests} guests · fits ${g.capacity}</div>`
    : `<div class="absolute inset-x-0 bottom-0 bg-red-600/95 px-4 py-2 text-sm font-semibold text-white">✕ Fully booked on these dates</div>`;
  const whyNot = !blocked ? '' : tooSmall
    ? `<div class="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><b>Can't book:</b> your group of ${lastSearch.guests} is bigger than this type (up to ${g.capacity}).${bigger.length ? ` Try <b>${bigger.map(escapeHtml).join('</b> or <b>')}</b>.` : ' Book 2 or 3 units together (see the suggestion above).'}</div>`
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
  // The server says which picture exists (photo or drawing), so no failed loads.
  const src = c.imageUrl || `/img/cottages/${name}.svg`;
  return `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" width="400" height="260" loading="lazy"
    class="aspect-[400/260] w-full bg-sea-100 object-cover ${extraClass}">`;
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

/** "Your group of 10 needs more than one unit": up to 3 ready-made combinations. */
function groupCard() {
  if (!lastSearch) return '';
  const guests = Number(lastSearch.guests);
  const forStay = items.filter((c) => !c.stayOptions || c.stayOptions === 'both' || c.stayOptions === lastSearch.stayType);
  const oneFits = forStay.some((c) => c.available);
  if (!groupSuggestions.length) {
    // One unit is enough (or nothing to say): no group card.
    if (oneFits) return '';
    const freeUnits = forStay.filter((c) => c.free);
    const freeCap = freeUnits.sort((a, b) => b.capacity - a.capacity).slice(0, 3).reduce((n, c) => n + c.capacity, 0);
    return `<section class="col-span-full rounded-2xl border-2 border-amber-400 bg-amber-50 p-5">
      <h3 class="text-lg font-semibold text-amber-950">Not enough free ${lastSearch.stayType === 'day' ? 'nipa huts' : 'rooms'} for ${guests} guests on these dates</h3>
      <p class="mt-1 text-sm text-amber-900">${freeUnits.length ? `The 3 biggest free ${lastSearch.stayType === 'day' ? 'huts' : 'rooms'} hold ${freeCap} guests together.` : `Every ${lastSearch.stayType === 'day' ? 'hut' : 'room'} is taken.`} Try other dates${lastSearch.stayType === 'overnight' ? ', or a day tour in the nipa huts' : ''}.</p>
    </section>`;
  }
  return `<section class="col-span-full rounded-2xl border-2 border-sea-600 bg-sea-50 p-5">
    <p class="text-xs font-semibold uppercase tracking-widest text-sea-700">Suggested for your group</p>
    <h3 class="mt-1 text-xl font-semibold">${lastSearch.guests} guests is more than one unit holds. Book ${groupSuggestions[0].units.length} units together:</h3>
    <div class="mt-4 grid gap-3 md:grid-cols-${Math.min(groupSuggestions.length, 3)}">
      ${groupSuggestions.map((g, i) => `
        <div class="card flex flex-col p-4 ${i === 0 ? 'ring-2 ring-sea-600' : ''}">
          ${i === 0 ? '<span class="badge mb-2 w-fit bg-sea-700 text-white">Best value</span>' : ''}
          <ul class="space-y-1 text-sm">${g.units.map((u) => `<li class="flex justify-between gap-2"><span><b>${escapeHtml(u.category)}</b> No. ${u.unitNo}</span><span class="text-slate-500">${u.guests} of ${u.capacity} guests</span></li>`).join('')}</ul>
          <p class="mt-3 text-sm">Total <b class="text-base text-sea-900">${peso(g.total)}</b> <span class="text-slate-500">· fits ${g.capacity}</span></p>
          <button class="btn-primary mt-3" data-group="${i}">Book these ${g.units.length} units</button>
        </div>`).join('')}
    </div>
  </section>`;
}

function render() {
  const budget = Number(form.budget.value) || Infinity;
  const onlyFree = form.onlyFree.checked && lastSearch;
  // Nipa huts are day tours and rooms are overnight, so a search shows only the units for that stay.
  const stay = lastSearch?.stayType;
  const fitsStay = (c) => !stay || !c.stayOptions || c.stayOptions === 'both' || c.stayOptions === stay;
  let groups = groupByCategory(items.filter((c) => (!typeFilter || c.type === typeFilter) && fitsStay(c)));
  const dayTour = stay === 'day';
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
    + (stay ? `<p class="col-span-full text-center text-sm text-slate-500">${dayTour
      ? 'Showing nipa huts (Kubo) for day tours. Rooms (Silid) are for overnight stays: choose Overnight to see them.'
      : 'Showing rooms (Silid) for overnight stays. Nipa huts (Kubo) are for day tours: choose Day tour to see them.'}</p>` : '');
  results.insertAdjacentHTML('afterbegin', groupCard());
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
      groupSuggestions = data.groupSuggestions || [];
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
  const groupBtn = e.target.closest('[data-group]');
  if (groupBtn) { openGroup(Number(groupBtn.dataset.group)); return; }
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
  // Pay now needs a way to pay: the resort's GCash/Maya QR, or online checkout (Xendit).
  const methods = payMethods();
  const payNow = bookForm.querySelector('input[value="pay_now"]');
  document.getElementById('pay-now-option').classList.toggle('hidden', !methods.length);
  document.getElementById('pay-methods').innerHTML = methods.map((m, i) => `
    <label class="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold has-checked:border-sea-700 has-checked:bg-sea-700 has-checked:text-white has-focus-visible:outline-2 has-focus-visible:outline-sea-500"><input type="radio" name="method" value="${m.value}" class="sr-only" ${i === 0 ? 'checked' : ''}>${m.label}</label>`).join('');
  updatePayNote();
  if (!methods.length) bookForm.querySelector('input[value="on_arrival"]').checked = true;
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
      // Pay now with the resort's QR: show the QR on My bookings, ready to scan.
      const method = bookForm.querySelector('input[name="method"]:checked').value;
      if (walletReady(method)) {
        location.href = `/my-bookings.html?pay=${booking.id}&wallet=${method}`;
        return;
      }
      // Otherwise: open the online checkout (Xendit) for the 30% down payment.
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

/** GCash/Maya with the resort's own QR (real money), and card through the online checkout. */
function walletReady(method) {
  return wallets.some((w) => w.wallet === method && w.ready);
}

function payMethods() {
  const list = [];
  for (const w of [['gcash', 'GCash'], ['maya', 'Maya']]) {
    if (walletReady(w[0])) list.push({ value: w[0], label: `${w[1]} · scan QR` });
    // Once a real QR is set up, e-wallets never go to the practice checkout
    else if (online.enabled && !wallets.some((x) => x.ready)) list.push({ value: w[0], label: w[1] });
  }
  if (online.enabled) list.push({ value: 'card', label: 'Card' });
  return list;
}

function updatePayNote() {
  const picked = bookForm.querySelector('input[name="method"]:checked');
  const note = document.getElementById('pay-method-note');
  if (!picked) { note.textContent = ''; return; }
  note.textContent = walletReady(picked.value)
    ? 'Next you will see our QR code. Scan it in your app and pay, then send the reference number. The front desk confirms it, usually within minutes.'
    : `You will pay on ${online.provider === 'Xendit' ? "Xendit's secure checkout page" : 'the secure checkout page'}. Your booking is confirmed as soon as it goes through.`;
}

bookForm.addEventListener('change', (e) => { if (e.target.name === 'method') updatePayNote(); });

(async function init() {
  user = await renderNav();
  [online, { addons }, ratings, { accounts: wallets }] = await Promise.all([
    api('/payments/online/status').catch(() => ({ enabled: false, mode: 'off' })),
    api('/addons').catch(() => ({ addons: [] })),
    api('/reviews/summary').catch(() => ({ byCategory: {} })),
    api('/payments/accounts').catch(() => ({ accounts: [] })),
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

// ---------- booking 2 or 3 units for one group ----------
const groupDialog = document.getElementById('group-dialog');
const groupForm = document.getElementById('group-form');

function openGroup(i) {
  if (!user) {
    sessionStorage.setItem('kubostay:search', JSON.stringify(lastSearch));
    location.href = `/login.html?next=${encodeURIComponent('/')}`;
    return;
  }
  if (user.role !== 'guest') { toast('Front desk and owners book for guests from the Front desk page.', 'error'); return; }
  chosenGroup = groupSuggestions[i];
  const long = { weekday: 'short', month: 'short', day: 'numeric' };
  const when = lastSearch.stayType === 'day'
    ? `<b>Day tour</b> ${formatDate(lastSearch.checkIn, long)}, 8 AM to 5 PM`
    : `<b>Check in</b> ${formatDate(lastSearch.checkIn, long)}, 2 PM → <b>check out</b> ${formatDate(lastSearch.checkOut, long)}, 12 noon`;
  document.getElementById('group-summary').innerHTML = `<p>${when} · ${lastSearch.guests} guests</p>
    <ul class="mt-3 divide-y divide-sand-200 rounded-xl border border-sand-200">${chosenGroup.units.map((u) => `<li class="flex justify-between p-2.5"><span><b>${escapeHtml(u.category)}</b> No. ${u.unitNo}</span><span>${u.guests} guest${u.guests > 1 ? 's' : ''}</span></li>`).join('')}</ul>
    <div class="mt-3 rounded-lg bg-sand-50 p-3"><div class="flex justify-between"><span>Total for all units</span><b>${peso(chosenGroup.total)}</b></div>
    <div class="flex justify-between"><span>30% down payment</span><b class="text-coral-600">${peso(chosenGroup.downPayment)}</b></div></div>
    <p class="mt-2 text-xs text-slate-500">Each unit gets its own booking reference. All are booked together, or none if one was just taken.</p>`;
  groupForm.reset();
  clearFormError(groupForm);
  groupDialog.showModal();
}

groupDialog.querySelector('[data-close]').addEventListener('click', () => groupDialog.close());
groupForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFormError(groupForm);
  await withBusy(groupForm.querySelector('[type=submit]'), 'Booking…', async () => {
    try {
      const { bookings } = await api('/bookings/group', {
        method: 'POST',
        body: {
          ...lastSearch,
          guests: Number(lastSearch.guests),
          paymentPlan: groupForm.groupPlan.value,
          notes: groupForm.notes.value,
          units: chosenGroup.units.map((u) => ({ cottageId: u.id, guests: u.guests })),
        },
      });
      location.href = `/my-bookings.html?group=${bookings.length}&plan=${groupForm.groupPlan.value}`;
    } catch (err) { showFormError(groupForm, err); }
  });
});