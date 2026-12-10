import {
  api, renderNav, formData, showFormError, clearFormError, withBusy, homeFor, toast,
} from './common.js';

// Sample accounts for the class demo (the same ones listed in the README).
const DEMO_ACCOUNTS = {
  owner: { email: 'owner@kubostay.test', password: 'Owner1234' },
  staff: { email: 'staff@kubostay.test', password: 'Staff1234' },
  guest: { email: 'guest@kubostay.test', password: 'Guest1234' },
};

renderNav();
const form = document.getElementById('login-form');

function goNext(user) {
  const next = new URLSearchParams(location.search).get('next');
  location.href = next && next.startsWith('/') && !next.startsWith('//') ? next : homeFor(user);
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFormError(form);
  await withBusy(form.querySelector('button[type=submit]'), 'Logging in…', async () => {
    try {
      const { user } = await api('/auth/login', { method: 'POST', body: formData(form) });
      goNext(user);
    } catch (err) { showFormError(form, err); }
  });
});

document.querySelectorAll('[data-demo]').forEach((button) => {
  button.addEventListener('click', () => withBusy(button, 'Logging in…', async () => {
    try {
      const { user } = await api('/auth/login', { method: 'POST', body: DEMO_ACCOUNTS[button.dataset.demo] });
      goNext(user);
    } catch (err) { toast(err.message, 'error'); }
  }));
});
