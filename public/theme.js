// Runs before the page draws, so a saved theme shows without a flash.
// No saved choice: the page follows the device's light or dark setting.
(function () {
  try {
    var t = localStorage.getItem('file-drop.theme');
    if (t === 'light' || t === 'dark') {
      document.documentElement.setAttribute('data-theme', t);
      var c = t === 'dark' ? '#0c0c0e' : '#f7f7f8';
      document.querySelectorAll('meta[name="theme-color"]').forEach(function (m) { m.setAttribute('content', c); });
    }
  } catch (e) { /* storage blocked: follow the device */ }
})();
