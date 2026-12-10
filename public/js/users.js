import {
  api, requireUser, renderNav, escapeHtml, toast, withBusy, showFormError, clearFormError, formData,
} from './common.js';

const rows = document.getElementById('rows');
const dialog = document.getElementById('user-dialog');
const form = document.getElementById('user-form');
let role = 'guest';
let users = [];
let editingId = null;
let me = null;
let searchTimer;

async function load() {
  rows.innerHTML = '<tr><td colspan="5" class="p-6 text-center text-slate-500">Loading…</td></tr>';
  const q = document.getElementById('u-search').value.trim();
  try {
    users = (await api(`/users?role=${role}${q ? `&q=${encodeURIComponent(q)}` : ''}`)).users;
    rows.innerHTML = users.length ? users.map((u) => `
      <tr>
        <td class="font-medium">${escapeHtml(u.name)}${u.id === me.id ? ' <span class="badge bg-sand-100 text-slate-700">you</span>' : ''}</td>
        <td>${escapeHtml(u.email)}</td>
        <td>${escapeHtml(u.phone || '—')}</td>
        <td class="whitespace-nowrap text-slate-500">${escapeHtml(u.createdAt.slice(0, 10))}</td>
        <td class="whitespace-nowrap text-right"><button class="btn-ghost btn-sm" data-edit="${u.id}">Edit</button>
          ${u.id === me.id ? '' : `<button class="btn-danger btn-sm" data-delete="${u.id}">Delete</button>`}</td>
      </tr>`).join('') : '<tr><td colspan="5" class="p-6 text-center text-slate-500">No users found.</td></tr>';
  } catch (err) {
    rows.innerHTML = `<tr><td colspan="5" class="p-6 text-center text-red-700">${escapeHtml(err.message)}</td></tr>`;
  }
}

async function loadCounts() {
  const all = (await api('/users?limit=500')).users;
  const count = (r) => all.filter((u) => u.role === r).length;
  document.getElementById('counts').textContent = `${count('guest')} guests · ${count('staff')} front desk · ${count('owner')} owners`;
}

document.querySelectorAll('[data-role]').forEach((t) => t.addEventListener('click', () => {
  role = t.dataset.role;
  document.querySelectorAll('[data-role]').forEach((x) => x.setAttribute('aria-selected', String(x === t)));
  load();
}));
document.getElementById('u-search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(load, 250); });

function openForm(u) {
  editingId = u ? u.id : null;
  form.reset();
  clearFormError(form);
  document.getElementById('dialog-title').textContent = u ? `Edit ${u.name}` : 'Add user';
  document.getElementById('role-wrap').classList.toggle('hidden', Boolean(u));
  document.getElementById('pw-wrap').classList.toggle('hidden', Boolean(u));
  if (u) {
    form.name.value = u.name;
    form.email.value = u.email;
    form.phone.value = u.phone || '';
  } else {
    form.role.value = role;
  }
  dialog.showModal();
}

document.getElementById('add-btn').addEventListener('click', () => openForm(null));
dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());

rows.addEventListener('click', async (e) => {
  const edit = e.target.closest('[data-edit]');
  const del = e.target.closest('[data-delete]');
  if (edit) openForm(users.find((u) => String(u.id) === edit.dataset.edit));
  if (del) {
    const u = users.find((x) => String(x.id) === del.dataset.delete);
    if (!confirm(`Delete the account of ${u.name}? This cannot be undone.`)) return;
    try {
      await api(`/users/${u.id}`, { method: 'DELETE' });
      toast('Account deleted');
      load();
      loadCounts();
    } catch (err) { toast(err.message, 'error'); }
  }
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFormError(form);
  const body = formData(form);
  await withBusy(form.querySelector('[type=submit]'), 'Saving…', async () => {
    try {
      if (editingId) {
        await api(`/users/${editingId}`, { method: 'PUT', body: { name: body.name, email: body.email, phone: body.phone } });
      } else {
        await api('/users', { method: 'POST', body });
      }
      dialog.close();
      toast('Saved');
      load();
      loadCounts();
    } catch (err) { showFormError(form, err); }
  });
});

(async function init() {
  me = await requireUser(['owner']);
  renderNav();
  load();
  loadCounts();
})();
