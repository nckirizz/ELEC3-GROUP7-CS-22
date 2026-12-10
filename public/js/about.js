// About page: resort info and guest reviews (average stars per type).
import { api, renderNav, escapeHtml, formatDate } from './common.js';

const summaryBox = document.getElementById('review-summary');
const list = document.getElementById('review-list');
const typeSelect = document.getElementById('review-type');

const stars = (n) => `<span class="text-amber-500" aria-label="${n} out of 5 stars">${'★'.repeat(Math.round(n))}<span class="text-slate-300">${'★'.repeat(5 - Math.round(n))}</span></span>`;

function renderSummary(s) {
  const total = s.overall.count || 1;
  summaryBox.innerHTML = `
    <p class="font-display text-5xl font-bold text-sea-900">${s.overall.average.toFixed(1)}</p>
    <p class="text-xl">${stars(s.overall.average)}</p>
    <p class="text-sm text-slate-600">${s.overall.count} reviews from guests who stayed</p>
    <ul class="mt-4 space-y-1.5 text-sm">${[5, 4, 3, 2, 1].map((n) => `
      <li class="flex items-center gap-2"><span class="w-6">${n}★</span>
        <span class="h-2 flex-1 overflow-hidden rounded-full bg-sand-100"><span class="block h-full rounded-full bg-amber-400" style="width:${Math.round((s.stars[n] / total) * 100)}%"></span></span>
        <span class="w-8 text-right text-slate-500">${s.stars[n]}</span></li>`).join('')}
    </ul>
    <h3 class="mt-6 text-sm font-semibold">By type</h3>
    <ul class="mt-2 space-y-1 text-sm">${Object.entries(s.byCategory).sort((a, b) => b[1].average - a[1].average).map(([cat, r]) => `
      <li class="flex justify-between"><span>${escapeHtml(cat)}</span><span><b>${r.average.toFixed(1)}</b> <span class="text-amber-500">★</span> <span class="text-slate-500">(${r.count})</span></span></li>`).join('')}
    </ul>`;
  typeSelect.innerHTML = '<option value="">All huts and rooms</option>'
    + Object.keys(s.byCategory).sort().map((c) => `<option>${escapeHtml(c)}</option>`).join('');
}

async function loadReviews() {
  const params = new URLSearchParams({ limit: 12 });
  if (typeSelect.value) params.set('category', typeSelect.value);
  const { reviews } = await api(`/reviews?${params}`);
  list.innerHTML = reviews.length ? reviews.map((r) => `
    <figure class="card p-5">
      <div class="flex items-center justify-between">${stars(r.rating)}<span class="text-xs text-slate-500">${formatDate(r.createdAt.slice(0, 10), { month: 'short', day: 'numeric', year: 'numeric' })}</span></div>
      <blockquote class="mt-3 text-slate-700">“${escapeHtml(r.comment)}”</blockquote>
      <figcaption class="mt-3 text-sm"><b>${escapeHtml(r.guestName)}</b> <span class="text-slate-500">· stayed in ${escapeHtml(r.category)}</span></figcaption>
    </figure>`).join('') : '<p class="text-slate-600">No reviews for this type yet.</p>';
}

typeSelect.addEventListener('change', loadReviews);

async function loadRates() {
  const r = await api('/rates');
  const card = (title, body) => `<div class="card p-5"><h3 class="font-semibold">${title}</h3><p class="mt-1 text-sm text-slate-600">${body}</p></div>`;
  document.getElementById('rates-box').innerHTML = [
    card('Unit rate', 'Each hut or room has a day-use and an overnight rate, charged per date.'),
    card(`Weekends +${r.weekendPercent}%`, `Fri and Sat nights, or Sat and Sun for day tour. Holidays +${r.holidayPercent}%.`),
    card('Seasons', r.seasons.length ? r.seasons.map((x) => `${escapeHtml(x.name)} (${x.startMd} to ${x.endMd}) +${x.percent}%`).join('<br>') : 'No seasonal rates right now.'),
    card('Entrance fee', r.entranceFee.day || r.entranceFee.overnight ? `₱${r.entranceFee.day} per guest (day tour), ₱${r.entranceFee.overnight} per guest (overnight). Extras like a grill set are added on top.` : 'No entrance fee. Extras like a grill set are added on top.'),
  ].join('');
}

(async function init() {
  renderNav();
  try {
    loadRates();
    renderSummary(await api('/reviews/summary'));
    await loadReviews();
  } catch (err) {
    list.innerHTML = `<p class="text-red-700">${escapeHtml(err.message)}</p>`;
  }
})();
