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
        <td><img src="/img/cottages/${slug(c.category)}.jpg" data-fallbacks="/img/cottages/${slug(c.category)}.svg /img/cottages/default-${c.type}.svg" alt="" width="80" height="52" loading="lazy" class="h-[52px] w-20 rounded-md object-cover"></td>
        <td class="whitespace-nowrap font-mono text-xs">${escapeHtml(c.code)}</td>
        <td class="font-medium">${escapeHtml(c.name)}</td>
        <td>${escapeHtml(c.category)}</td>
        <td class="capitalize">${c.type}</td>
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

(async function init() {
  await requireUser(['owner']);
  renderNav();
  load();
})();
