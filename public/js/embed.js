// When the architecture page is shown inside "How it's built", hide its own
// back link and tell the parent page how tall it is.
if (window.self !== window.top) {
  document.documentElement.classList.add('embedded');
  const send = () => window.parent.postMessage({ type: 'kubostay:height', height: document.documentElement.scrollHeight }, location.origin);
  window.addEventListener('load', send);
  new ResizeObserver(send).observe(document.body);
}
