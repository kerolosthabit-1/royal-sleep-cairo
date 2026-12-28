/* Shared dark mode toggle for storefront, policy pages, and admin */
(function () {
  var KEY = 'rs_theme';
  var MOON = '☾';
  var SUN = '☀';

  function stored() {
    try { return localStorage.getItem(KEY); } catch (e) { return null; }
  }
  function systemDark() {
    try { return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches; } catch (e) { return false; }
  }
  function getTheme() {
    var attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'dark' || attr === 'light') return attr;
    var s = stored();
    return (s === 'dark' || s === 'light') ? s : (systemDark() ? 'dark' : 'light');
  }
  function apply(theme) {
    var dark = theme === 'dark';
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    var buttons = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < buttons.length; i++) {
      var btn = buttons[i];
      btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
      btn.setAttribute('aria-label', dark ? 'التبديل إلى الوضع النهاري' : 'التبديل إلى الوضع الليلي');
      btn.setAttribute('title', dark ? 'الوضع النهاري' : 'الوضع الليلي');
      var icon = btn.querySelector('.theme-icon');
      var label = btn.querySelector('.theme-label');
      if (icon) icon.textContent = dark ? SUN : MOON;
      if (label) label.textContent = dark ? 'نهاري' : 'ليلي';
    }
  }
  function setTheme(theme, persist) {
    apply(theme);
    if (persist) { try { localStorage.setItem(KEY, theme); } catch (e) {} }
  }
  function init() {
    apply(getTheme());
    document.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest && e.target.closest('[data-theme-toggle]');
      if (!btn) return;
      var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      setTheme(next, true);
    });
    window.addEventListener('storage', function (e) {
      if (e.key === KEY && (e.newValue === 'dark' || e.newValue === 'light')) apply(e.newValue);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
