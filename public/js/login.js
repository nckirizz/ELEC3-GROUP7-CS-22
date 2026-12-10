import { api, renderNav, formData, showFormError, clearFormError, withBusy, homeFor } from './common.js';
renderNav();
const form = document.getElementById('login-form');
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFormError(form);
  await withBusy(form.querySelector('button[type=submit]'), 'Logging in…', async () => {
    try {
      const { user } = await api('/auth/login', { method: 'POST', body: formData(form) });
      const next = new URLSearchParams(location.search).get('next');
      location.href = next && next.startsWith('/') && !next.startsWith('//') ? next : homeFor(user);
    } catch (err) { showFormError(form, err); }
  });
});
