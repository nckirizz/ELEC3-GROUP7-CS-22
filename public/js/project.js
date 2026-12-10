// "How it's built" page: one page, two tabs (architecture and AI comparison).
import { renderNav } from './common.js';

renderNav();
const tabs = [...document.querySelectorAll('[data-tab]')];

function show(name) {
  tabs.forEach((t) => {
    const on = t.dataset.tab === name;
    t.setAttribute('aria-selected', String(on));
    document.getElementById(`panel-${t.dataset.tab}`).classList.toggle('hidden', !on);
  });
  history.replaceState(null, '', `#${name}`);
}

tabs.forEach((t) => t.addEventListener('click', () => show(t.dataset.tab)));
show(location.hash === '#compare' ? 'compare' : 'architecture');

// The architecture page tells us its height so the frame has no inner scrollbar.
window.addEventListener('message', (e) => {
  if (e.origin === location.origin && e.data?.type === 'kubostay:height') {
    document.getElementById('arch-frame').style.height = `${e.data.height + 24}px`;
  }
});
