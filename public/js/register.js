// Sign-up in two steps: 1) the form, 2) the 6-digit code sent to the email.
import {
  api, renderNav, formData, showFormError, clearFormError, withBusy, escapeHtml,
} from './common.js';

renderNav();
const form = document.getElementById('register-form');
const verify = document.getElementById('verify-form');
const resendBtn = document.getElementById('resend-btn');
const demoBox = document.getElementById('demo-code');
let email = '';
let timer = null;

function showStep(step) {
  form.classList.toggle('hidden', step !== 1);
  verify.classList.toggle('hidden', step !== 2);
  const [one, two] = [document.getElementById('step-1-dot'), document.getElementById('step-2-dot')];
  one.classList.toggle('text-sea-800', step === 1);
  two.classList.toggle('text-sea-800', step === 2);
  two.querySelector('span').className = `grid h-6 w-6 place-items-center rounded-full ${step === 2 ? 'bg-sea-700 text-white' : 'bg-sand-200 text-slate-600'}`;
  one.querySelector('span').textContent = step === 2 ? '✓' : '1';
  (step === 1 ? form.firstName : verify.code).focus();
}

/** Counts down until a new code may be sent. */
function startCooldown(seconds) {
  clearInterval(timer);
  let left = seconds;
  const tick = () => {
    resendBtn.disabled = left > 0;
    resendBtn.textContent = left > 0 ? `Send a new code (${left}s)` : 'Send a new code';
    left -= 1;
    if (left < -1) clearInterval(timer);
  };
  tick();
  timer = setInterval(tick, 1000);
}

function showCodeSent(state) {
  email = state.email;
  document.getElementById('sent-to').textContent = state.email;
  // Demo mode: no email service is set up on this server, so the code is shown here.
  demoBox.classList.toggle('hidden', state.delivery !== 'demo');
  if (state.delivery === 'demo') {
    demoBox.innerHTML = `<b>Demo mode:</b> no email service is set up, so here is the code: <span class="font-mono text-base font-bold tracking-widest">${escapeHtml(state.demoCode)}</span>`;
  }
  verify.code.value = '';
  startCooldown(state.resendInSeconds ?? 30);
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFormError(form);
  await withBusy(form.querySelector('button[type=submit]'), 'Sending code…', async () => {
    try {
      const state = await api('/auth/register', { method: 'POST', body: formData(form) });
      showCodeSent(state);
      showStep(2);
    } catch (err) { showFormError(form, err); }
  });
});

// Only digits, and verify by itself once all 6 are typed or pasted.
verify.code.addEventListener('input', () => {
  verify.code.value = verify.code.value.replace(/\D/g, '').slice(0, 6);
  if (verify.code.value.length === 6) verify.requestSubmit();
});

verify.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFormError(verify);
  await withBusy(verify.querySelector('button[type=submit]'), 'Checking…', async () => {
    try {
      await api('/auth/register/verify', { method: 'POST', body: { email, code: verify.code.value } });
      location.href = sessionStorage.getItem('kubostay:search') ? '/' : '/my-bookings.html?welcome=1';
    } catch (err) {
      showFormError(verify, err);
      verify.code.select();
      if (err.body?.details?.restart) setTimeout(() => showStep(1), 1800);
    }
  });
});

resendBtn.addEventListener('click', async () => {
  clearFormError(verify);
  await withBusy(resendBtn, 'Sending…', async () => {
    try {
      showCodeSent(await api('/auth/register/resend', { method: 'POST', body: { email } }));
    } catch (err) {
      showFormError(verify, err);
      if (err.body?.details?.resendInSeconds) startCooldown(err.body.details.resendInSeconds);
    }
  });
});

document.getElementById('back-btn').addEventListener('click', () => showStep(1));
