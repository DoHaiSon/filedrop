// Runs before the page draws, so a saved theme shows without a flash.
// No saved choice: the page follows the device's light or dark setting.
(function () {
  try {
    var t = localStorage.getItem('file-drop.theme');
    if (t === 'light' || t === 'dark') {
      document.documentElement.setAttribute('data-theme', t);
      var c = t === 'dark' ? '#07090d' : '#e6ebf1';
      document.querySelectorAll('meta[name="theme-color"]').forEach(function (m) { m.setAttribute('content', c); });
    }
  } catch (e) { /* storage blocked: follow the device */ }
})();

// Google tag, loaded only after the page has finished loading and the browser is idle,
// so it never slows the first view. Only on the live site, so previews and tests send nothing.
(function () {
  var ID = 'G-F4TYWWTYBS';
  if (location.hostname !== 'dohaison.github.io') return;
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { window.dataLayer.push(arguments); };
  window.gtag('js', new Date());
  window.gtag('config', ID);
  function inject() {
    var s = document.createElement('script');
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtag/js?id=' + ID;
    document.head.appendChild(s);
  }
  function later() {
    if ('requestIdleCallback' in window) requestIdleCallback(inject, { timeout: 4000 });
    else setTimeout(inject, 1500);
  }
  if (document.readyState === 'complete') later();
  else window.addEventListener('load', later, { once: true });
})();
