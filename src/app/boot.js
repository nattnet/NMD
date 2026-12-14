(function () {
  var theme = 'system';
  try {
    var raw = localStorage.getItem('mdlive.prefs');
    if (raw) {
      var prefs = JSON.parse(raw);
      if (prefs && prefs.theme) theme = prefs.theme;
      if (prefs && prefs.mode && ['split', 'write', 'read'].includes(prefs.mode)) {
        document.documentElement.dataset.mode = prefs.mode; // <html>, which exists while the page is still loading
      }
    }
  } catch (e) {}
  var forced = new URLSearchParams(location.search).get('theme');
  if (forced === 'light' || forced === 'dark') theme = forced;
  if (theme === 'system') {
    theme = window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.dataset.theme = theme;
})();
