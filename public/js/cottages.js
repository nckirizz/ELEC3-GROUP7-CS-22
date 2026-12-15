import {
  api, requireUser, renderNav, peso, escapeHtml, toast, withBusy, showFormError, clearFormError, slug,
} from './common.js';

const rows = document.getElementById('rows');
const dialog = document.getElementById('cottage-dialog');
const form = document.getElementById('cottage-form');
let cottages = [];
let editingId = null;

async function load() {
  rows.innerHTML = '<tr><td colspan="10" class="p-6 text-center text-slate-500">Loading…</td></tr>';
  try {
    cottages = (await api('/cottages?all=1')).cottages;
    const categories = [...new Set(cottages.map((c) => c.category))];
    document.getElementById('category-list').innerHTML = categories.map((c) => `<option value="${escapeHtml(c)}">`).join('');
    rows.innerHTML = cottages.map((c) => `
      <tr>
        <td><img src="${escapeHtml(c.imageUrl || `/img/cottages/${slug(c.category)}.svg`)}" alt="" width="80" height="52" loading="lazy" class="h-[52px] w-20 rounded-md object-cover"></td>
        <td class="whitespace-nowrap font-mono text-xs">${escapeHtml(c.code)}</td>
        <td class="font-medium">${escapeHtml(c.name)}</td>
        <td>${escapeHtml(c.category)}</td>
        <td><span class="capitalize">${c.type}</span><span class="block text-xs text-slate-500">${{ day: 'Day tour only', overnight: 'Overnight only', both: 'Day tour or overnight' }[c.stayOptions] || ''}</span></td>
        <td class="text-right">${c.capacity}</td>
        <td class="text-right">${peso(c.dayRate)}</td>
        <td class="text-right">${peso(c.overnightRate)}</td>
        <td>${c.isActive ? '<span class="badge bg-sea-100 text-sea-800">Open</span>' : '<span class="badge bg-slate-200 text-slate-700">Inactive</span>'}</td>
        <td class="whitespace-nowrap text-right"><button class="btn-ghost btn-sm" data-edit="${c.id}">Edit</button> <button class="btn-danger btn-sm" data-delete="${c.id}">Delete</button></td>
      </tr>`).join('');
    // Missing photo? Fall back to the type photo, then the drawing.
    rows.querySelectorAll('img[data-fallbacks]').forEach((img) => {
      img.addEventListener('error', () => {
        const [next, ...rest] = img.dataset.fallbacks.split(' ').filter(Boolean);
        if (!next) return;
        img.dataset.fallbacks = rest.join(' ');
        img.src = next;
      });
    });
  } catch (err) {
    rows.innerHTML = `<tr><td colspan="10" class="p-6 text-center text-red-700">${escapeHtml(err.message)}</td></tr>`;
  }
}

function openForm(c) {
  editingId = c ? c.id : null;
  document.getElementById('dialog-title').textContent = c ? `Edit ${c.name}` : 'Add cottage';
  form.reset();
  clearFormError(form);
  if (c) {
    form.code.value = c.code;
    form.type.value = c.type;
    form.stayOptions.value = c.stayOptions || 'both';
    form.name.value = c.name;
    form.category.value = c.category === c.name ? '' : c.category;
    form.unitNo.value = c.unitNo;
    form.capacity.value = c.capacity;
    form.dayRate.value = c.dayRate;
    form.overnightRate.value = c.overnightRate;
    form.description.value = c.description || '';
    form.isActive.checked = c.isActive;
  }
  dialog.showModal();
}

document.getElementById('add-btn').addEventListener('click', () => openForm(null));
dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());

rows.addEventListener('click', async (e) => {
  const edit = e.target.closest('[data-edit]');
  const del = e.target.closest('[data-delete]');
  if (edit) openForm(cottages.find((c) => String(c.id) === edit.dataset.edit));
  if (del) {
    const c = cottages.find((x) => String(x.id) === del.dataset.delete);
    if (!confirm(`Delete ${c.name}? This cannot be undone.`)) return;
    try {
      await api(`/cottages/${c.id}`, { method: 'DELETE' });
      toast('Cottage deleted');
      load();
    } catch (err) { toast(err.message, 'error'); }
  }
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFormError(form);
  const body = {
    code: form.code.value,
    type: form.type.value,
    stayOptions: form.stayOptions.value,
    name: form.name.value,
    category: form.category.value,
    unitNo: form.unitNo.value,
    capacity: form.capacity.value,
    dayRate: form.dayRate.value,
    overnightRate: form.overnightRate.value,
    description: form.description.value,
    isActive: form.isActive.checked,
  };
  await withBusy(form.querySelector('[type=submit]'), 'Saving…', async () => {
    try {
      await api(editingId ? `/cottages/${editingId}` : '/cottages', { method: editingId ? 'PUT' : 'POST', body });
      dialog.close();
      toast('Saved');
      load();
    } catch (err) { showFormError(form, err); }
  });
});

// ---------- rates and seasons ----------
const ratesForm = document.getElementById('rates-form');
const seasonRows = document.getElementById('season-rows');

function seasonRow(x = { name: '', startMd: '', endMd: '', percent: 10 }) {
  const div = document.createElement('div');
  div.className = 'grid grid-cols-[1fr_5.5rem_5.5rem_5rem_auto] items-center gap-2';
  div.innerHTML = `<input class="input py-1.5" data-f="name" aria-label="Season name" maxlength="40" value="${escapeHtml(x.name)}" placeholder="Summer peak">
    <input class="input py-1.5 font-mono" data-f="startMd" aria-label="Starts (month-day)" value="${escapeHtml(x.startMd)}" placeholder="03-15" maxlength="5">
    <input class="input py-1.5 font-mono" data-f="endMd" aria-label="Ends (month-day)" value="${escapeHtml(x.endMd)}" placeholder="05-31" maxlength="5">
    <input class="input py-1.5" data-f="percent" type="number" min="0" max="200" aria-label="Surcharge percent" value="${x.percent}">
    <button type="button" class="btn-ghost btn-sm" data-remove aria-label="Remove season">✕</button>`;
  seasonRows.append(div);
}

function refundExample() {
  const f = ratesForm;
  const paid = 1080;
  const pct = (n) => Number(n) || 0;
  document.getElementById('refund-example').innerHTML = `<b>Example:</b> a guest paid the ₱1,080 down payment.
    Cancels ${f.earlyDays.value}+ days before: gets <b>${peso(Math.floor(paid * pct(f.earlyPercent.value) / 100))}</b> back ·
    ${f.midDays.value}–${Math.max(Number(f.earlyDays.value) - 1, 0)} days before: <b>${peso(Math.floor(paid * pct(f.midPercent.value) / 100))}</b> ·
    later: <b>${peso(Math.floor(paid * pct(f.latePercent.value) / 100))}</b>. The resort keeps the rest.`;
}

function example() {
  refundExample();
  const w = Number(ratesForm.weekendPercent.value) || 0;
  const fee = Number(ratesForm.feeOvernight.value) || 0;
  const weekend = Math.round(1800 * (1 + w / 100));
  document.getElementById('rates-example').innerHTML = `<b>Example:</b> Kubo Pamilya (₱1,800 a night), Friday night, 6 guests:
    ₱1,800 + ${w}% = ${peso(weekend)}, entrance 6 × ${peso(fee)} = ${peso(6 * fee)} → <b>${peso(weekend + 6 * fee)}</b>`;
}

async function loadRates() {
  const r = await api('/rates');
  ratesForm.weekendPercent.value = r.weekendPercent;
  ratesForm.holidayPercent.value = r.holidayPercent;
  ratesForm.feeDay.value = r.entranceFee.day;
  ratesForm.feeOvernight.value = r.entranceFee.overnight;
  seasonRows.innerHTML = '';
  r.seasons.forEach(seasonRow);
  for (const [k, v] of Object.entries(r.refundPolicy)) ratesForm[k].value = v;
  example();
}

document.getElementById('add-season').addEventListener('click', () => seasonRow());
seasonRows.addEventListener('click', (e) => { if (e.target.closest('[data-remove]')) e.target.closest('.grid').remove(); });
ratesForm.addEventListener('input', example);
ratesForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFormError(ratesForm);
  const seasons = [...seasonRows.children].map((row) => Object.fromEntries([...row.querySelectorAll('[data-f]')].map((i) => [i.dataset.f, i.dataset.f === 'percent' ? Number(i.value) : i.value.trim()])));
  await withBusy(ratesForm.querySelector('[type=submit]'), 'Saving…', async () => {
    try {
      await api('/rates', {
        method: 'PUT',
        body: {
          weekendPercent: Number(ratesForm.weekendPercent.value),
          holidayPercent: Number(ratesForm.holidayPercent.value),
          entranceFee: { day: Number(ratesForm.feeDay.value), overnight: Number(ratesForm.feeOvernight.value) },
          seasons,
          refundPolicy: Object.fromEntries(['earlyDays', 'earlyPercent', 'midDays', 'midPercent', 'latePercent'].map((k) => [k, Number(ratesForm[k].value)])),
        },
      });
      toast('Rates saved. New bookings use them from now on.');
      loadRates();
    } catch (err) { showFormError(ratesForm, err); }
  });
});

// ---------- payment accounts (GCash / Maya QR) ----------
const accountsForm = document.getElementById('accounts-form');

const readDataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(new Error('Could not read the file'));
  reader.readAsDataURL(file);
});

async function loadAccounts() {
  const { accounts } = await api('/payments/accounts');
  for (const a of accounts) {
    accountsForm[`${a.wallet}Name`].value = a.name;
    accountsForm[`${a.wallet}Number`].value = a.number;
    accountsForm[`${a.wallet}Qr`].value = '';
    accountsForm[`${a.wallet}Remove`].checked = false;
    const preview = document.getElementById(`${a.wallet}-qr-preview`);
    preview.classList.toggle('hidden', !a.qrUrl);
    if (a.qrUrl) preview.src = a.qrUrl;
    document.getElementById(`${a.wallet}-remove-row`).classList.toggle('hidden', !a.qrUrl);
    document.getElementById(`${a.wallet}-remove-row`).classList.toggle('flex', Boolean(a.qrUrl));
    const status = document.getElementById(`${a.wallet}-status`);
    status.textContent = a.ready ? '● Guests can pay with this' : '○ Not set up';
    status.className = `text-xs font-semibold ${a.ready ? 'text-emerald-700' : 'text-slate-500'}`;
  }
}

for (const wallet of ['gcash', 'maya']) {
  accountsForm[`${wallet}Qr`].addEventListener('change', async () => {
    const file = accountsForm[`${wallet}Qr`].files[0];
    if (!file) return;
    const preview = document.getElementById(`${wallet}-qr-preview`);
    preview.src = await readDataUrl(file); // a data: URL, allowed by the page's security policy
    preview.classList.remove('hidden');
  });
}

accountsForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFormError(accountsForm);
  const body = {};
  for (const wallet of ['gcash', 'maya']) {
    const file = accountsForm[`${wallet}Qr`].files[0];
    if (file && file.size > 1.5 * 1024 * 1024) {
      showFormError(accountsForm, { message: 'The QR picture must be 1.5 MB or smaller', body: { details: { field: `${wallet}Qr` } } });
      return;
    }
    body[wallet] = {
      name: accountsForm[`${wallet}Name`].value,
      number: accountsForm[`${wallet}Number`].value,
      ...(file ? { qr: await readDataUrl(file) } : accountsForm[`${wallet}Remove`].checked ? { qr: null } : {}),
    };
  }
  await withBusy(accountsForm.querySelector('[type=submit]'), 'Saving…', async () => {
    try {
      await api('/payments/accounts', { method: 'PUT', body });
      toast('Payment accounts saved. Guests see them when they pay.');
      loadAccounts();
    } catch (err) { showFormError(accountsForm, err); }
  });
});

// A new nipa hut is a day tour unit, a new room is an overnight unit (can be changed).
form.type.addEventListener('change', () => { form.stayOptions.value = form.type.value === 'room' ? 'overnight' : 'day'; });

(async function init() {
  await requireUser(['owner']);
  renderNav();
  load();
  loadRates();
  loadAccounts();
})();
