import {
  api, requireUser, renderNav, peso, formatDate, escapeHtml, todayManila, addDays,
} from './common.js';

const form = document.getElementById('range-form');
const tip = document.getElementById('tip');
const today = todayManila();
form.from.value = addDays(today, -29);
form.to.value = addDays(today, 14);

/**
 * Simple single-series column chart: one hue, rounded tops, 2px gaps,
 * hover tooltip, today marked, light axis labels.
 */
function columnChart(el, points, { format, max }) {
  const top = Math.max(max ?? 0, ...points.map((p) => p.value), 1);
  const labelEvery = Math.ceil(points.length / 8);
  el.innerHTML = `
    <div class="relative">
      <div class="absolute inset-x-0 top-0 border-t border-dashed border-sand-200"></div>
      <span class="absolute -top-2 right-0 bg-white pl-1 text-[11px] text-slate-500">${format(top)}</span>
      <div class="flex h-48 items-end gap-[2px] border-b border-slate-300" role="img" aria-label="Column chart, ${points.length} days">
        ${points.map((p, i) => `
          <div class="group relative flex h-full flex-1 items-end" data-i="${i}" tabindex="0" aria-label="${escapeHtml(p.label)}: ${escapeHtml(format(p.value))}">
            <div class="w-full rounded-t-[4px] ${p.date === today ? 'bg-coral-500' : 'bg-sea-600'} group-hover:opacity-80" style="height:${(p.value / top) * 100}%;min-height:${p.value > 0 ? 2 : 0}px"></div>
          </div>`).join('')}
      </div>
      <div class="mt-1 flex gap-[2px] text-[11px] text-slate-500">
        ${points.map((p, i) => `<span class="relative h-4 flex-1">${i % labelEvery === 0 ? `<span class="absolute left-0 whitespace-nowrap">${formatDate(p.date, { month: 'short', day: 'numeric' })}</span>` : ''}</span>`).join('')}
      </div>
      <p class="mt-3 text-xs text-slate-500"><span class="mr-1 inline-block h-2 w-2 rounded-sm bg-coral-500"></span>Today</p>
    </div>`;
  el.querySelectorAll('[data-i]').forEach((bar) => {
    const p = points[Number(bar.dataset.i)];
    const show = (x, y) => {
      tip.innerHTML = `<b>${formatDate(p.date, { weekday: 'short', month: 'short', day: 'numeric' })}</b><br>${escapeHtml(p.detail)}`;
      tip.classList.remove('hidden');
      tip.style.left = `${Math.min(x + 12, window.innerWidth - 180)}px`;
      tip.style.top = `${y - 48}px`;
    };
    bar.addEventListener('mousemove', (e) => show(e.clientX, e.clientY));
    bar.addEventListener('focus', () => { const r = bar.getBoundingClientRect(); show(r.left, r.top); });
    bar.addEventListener('mouseleave', () => tip.classList.add('hidden'));
    bar.addEventListener('blur', () => tip.classList.add('hidden'));
  });
}

function table(headers, rows) {
  return `<table class="data-table"><thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
    <tbody class="divide-y divide-sand-100">${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

function barList(el, items, format) {
  const top = Math.max(...items.map((i) => i.value), 1);
  el.innerHTML = items.length ? items.map((i) => `
    <div>
      <div class="flex justify-between text-sm"><span>${escapeHtml(i.label)}</span><span class="font-semibold">${format(i.value)}</span></div>
      <div class="mt-1 h-2 rounded-full bg-sand-100"><div class="h-2 rounded-full bg-sea-600" style="width:${(i.value / top) * 100}%"></div></div>
    </div>`).join('') : '<p class="text-sm text-slate-500">No data in this range.</p>';
}

async function load() {
  const errorBox = document.getElementById('range-error');
  errorBox.classList.add('hidden');
  const params = new URLSearchParams({ from: form.from.value, to: form.to.value });
  document.getElementById('csv-link').href = `/api/reports/income.csv?${params}`;
  document.getElementById('xlsx-link').href = `/api/reports/income.xlsx?${params}`;
  try {
    const [occ, inc] = await Promise.all([api(`/reports/occupancy?${params}`), api(`/reports/income?${params}`)]);

    document.getElementById('tiles').innerHTML = [
      ['Average occupancy', `${occ.averageRate}%`, `${occ.totalUnits} nipa huts and rooms`],
      ['Busiest day', occ.busiestDay ? formatDate(occ.busiestDay.date, { month: 'short', day: 'numeric' }) : '—', occ.busiestDay ? `${occ.busiestDay.occupied} of ${occ.totalUnits} booked` : ''],
      ['Collected', peso(inc.collected), 'Payments received in range'],
      ['Still to collect', peso(inc.bookings.outstanding), `From ${inc.bookings.count} bookings starting in range`],
    ].map(([label, value, sub]) => `<div class="card p-4"><p class="text-sm text-slate-600">${label}</p><p class="font-display text-2xl font-bold text-sea-900">${value}</p><p class="text-xs text-slate-500">${sub}</p></div>`).join('');

    columnChart(document.getElementById('occ-chart'), occ.days.map((d) => ({
      date: d.date, value: d.rate, label: d.date, detail: `${d.rate}% · ${d.occupied} of ${d.total} booked`,
    })), { format: (v) => `${Math.round(v)}%`, max: 100 });
    document.getElementById('occ-table').innerHTML = table(['Date', 'Booked', 'Occupancy'], occ.days.map((d) => [d.date, `${d.occupied} / ${d.total}`, `${d.rate}%`]));

    columnChart(document.getElementById('inc-chart'), inc.days.map((d) => ({
      date: d.date, value: d.total, label: d.date, detail: peso(d.total),
    })), { format: peso });
    document.getElementById('inc-table').innerHTML = table(['Date', 'Collected'], inc.days.map((d) => [d.date, peso(d.total)]));

    barList(document.getElementById('methods'), Object.entries(inc.byMethod).map(([k, v]) => ({ label: METHOD_NAMES[k] || k, value: v })).sort((a, b) => b.value - a.value), peso);
    barList(document.getElementById('top'), occ.cottages.slice(0, 8).map((c) => ({ label: c.name, value: c.daysBooked })), (v) => `${v} day${v === 1 ? '' : 's'}`);
  } catch (err) {
    errorBox.textContent = err.message;
    errorBox.classList.remove('hidden');
  }
}

const METHOD_NAMES = { cash: 'Cash', gcash: 'GCash', maya: 'Maya', card: 'Card', bank: 'Bank transfer', xendit: 'Online (Xendit)' };
const yearSelect = document.getElementById('m-year');
const thisMonth = today.slice(0, 7);

/** Twelve columns, one per month. The current month is coral; hover for details. */
function monthChart(el, months) {
  const top = Math.max(...months.map((m) => m.collected), 1);
  el.innerHTML = `
    <div class="relative">
      <div class="absolute inset-x-0 top-0 border-t border-dashed border-sand-200"></div>
      <span class="absolute -top-2 right-0 bg-white pl-1 text-[11px] text-slate-500">${peso(top)}</span>
      <div class="flex h-56 items-end gap-[2px] border-b border-slate-300" role="img" aria-label="Column chart, money collected in each month">
        ${months.map((m, i) => `
          <div class="group relative flex h-full flex-1 items-end px-1" data-m="${i}" tabindex="0" aria-label="${m.name}: ${peso(m.collected)}">
            <div class="w-full rounded-t-[4px] ${m.month === thisMonth ? 'bg-coral-500' : 'bg-sea-600'} group-hover:opacity-80" style="height:${(m.collected / top) * 100}%;min-height:${m.collected > 0 ? 2 : 0}px"></div>
          </div>`).join('')}
      </div>
      <div class="mt-1 flex gap-[2px] text-center text-[11px] text-slate-500">
        ${months.map((m) => `<span class="flex-1">${m.name.slice(0, 3)}</span>`).join('')}
      </div>
      ${months.some((m) => m.month === thisMonth) ? '<p class="mt-3 text-xs text-slate-500"><span class="mr-1 inline-block h-2 w-2 rounded-sm bg-coral-500"></span>This month (so far)</p>' : ''}
    </div>`;
  el.querySelectorAll('[data-m]').forEach((bar) => {
    const m = months[Number(bar.dataset.m)];
    const show = (x, y) => {
      tip.innerHTML = `<b>${m.name}</b><br>${peso(m.collected)} from ${m.payments} payment${m.payments === 1 ? '' : 's'}<br>${m.bookings} booking${m.bookings === 1 ? '' : 's'} checking in`;
      tip.classList.remove('hidden');
      tip.style.left = `${Math.min(x + 12, window.innerWidth - 200)}px`;
      tip.style.top = `${y - 64}px`;
    };
    bar.addEventListener('mousemove', (e) => show(e.clientX, e.clientY));
    bar.addEventListener('focus', () => { const r = bar.getBoundingClientRect(); show(r.left, r.top); });
    bar.addEventListener('mouseleave', () => tip.classList.add('hidden'));
    bar.addEventListener('blur', () => tip.classList.add('hidden'));
  });
}

function tile(label, value, sub) {
  return `<div class="card p-4"><p class="text-sm text-slate-600">${label}</p><p class="font-display text-2xl font-bold text-sea-900">${value}</p><p class="text-xs text-slate-500">${sub}</p></div>`;
}

async function loadMonthly() {
  const errorBox = document.getElementById('monthly-error');
  errorBox.classList.add('hidden');
  const year = yearSelect.value || today.slice(0, 4);
  document.getElementById('xlsx-year-link').href = `/api/reports/income.xlsx?from=${year}-01-01&to=${year}-12-31`;
  try {
    const m = await api(`/reports/monthly?year=${year}`);
    // Year choices: every year that has payments, plus this year
    const chosen = String(m.year);
    yearSelect.innerHTML = [...m.years].reverse().map((y) => `<option value="${y.year}" ${String(y.year) === chosen ? 'selected' : ''}>${y.year}</option>`).join('');

    const change = m.lastYearTotal ? Math.round(((m.total - m.lastYearTotal) / m.lastYearTotal) * 100) : null;
    const current = m.thisMonth !== null;
    document.getElementById('m-tiles').innerHTML = [
      tile(`Total for ${m.year}`, peso(m.total), current ? 'So far this year' : 'Whole year'),
      current
        ? tile(`This month (${m.months[Number(today.slice(5, 7)) - 1].name})`, peso(m.thisMonth), 'Received so far')
        : tile('Average per month', peso(m.averagePerMonth), `${m.year}, 12 months`),
      tile('Best month', m.bestMonth ? m.bestMonth.name : '—', m.bestMonth ? peso(m.bestMonth.collected) : 'No payments yet'),
      tile(`Last year (${m.year - 1})`, peso(m.lastYearTotal), change === null ? 'No payments that year' : `${m.year}${current ? ' so far' : ''} is ${change >= 0 ? '+' : ''}${change}% vs ${m.year - 1}`),
    ].join('');

    monthChart(document.getElementById('m-chart'), m.months);
    document.getElementById('m-chart-note').textContent = `₱ per month, ${m.year}`;
    const methods = [...new Set(m.months.flatMap((x) => Object.keys(x.byMethod)))];
    document.getElementById('m-table').innerHTML = table(
      ['Month', 'Collected', 'Payments', 'Bookings', ...methods.map((k) => METHOD_NAMES[k] || k)],
      [
        ...m.months.map((x) => [x.name, `<b>${peso(x.collected)}</b>`, x.payments, x.bookings, ...methods.map((k) => peso(x.byMethod[k] || 0))]),
        ['<b>Total</b>', `<b>${peso(m.total)}</b>`, m.months.reduce((n, x) => n + x.payments, 0), m.months.reduce((n, x) => n + x.bookings, 0),
          ...methods.map((k) => `<b>${peso(m.months.reduce((n, x) => n + (x.byMethod[k] || 0), 0))}</b>`)],
      ],
    );
    barList(document.getElementById('y-list'), [...m.years].reverse().map((y) => ({ label: String(y.year), value: y.total })), peso);
  } catch (err) {
    errorBox.textContent = err.message;
    errorBox.classList.remove('hidden');
  }
}

yearSelect.addEventListener('change', loadMonthly);
form.addEventListener('submit', (e) => { e.preventDefault(); load(); });

(async function init() {
  await requireUser(['owner']);
  renderNav();
  loadMonthly();
  load();
})();
