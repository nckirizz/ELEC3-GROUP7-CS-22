import { api, renderNav, formData, showFormError, clearFormError, withBusy } from './common.js';
renderNav();
const form = document.getElementById('register-form');
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFormError(form);
  await withBusy(form.querySelector('button[type=submit]'), 'Creating…', async () => {
    try {
      await api('/auth/register', { method: 'POST', body: formData(form) });
      location.href = sessionStorage.getItem('kubostay:search') ? '/' : '/my-bookings.html?welcome=1';
    } catch (err) { showFormError(form, err); }
  });
});
