// Applies the saved theme before first paint (avoids a light flash in dark mode). Loaded as a tiny
// blocking script instead of inline code so the CSP can stay script-src 'self'.
try {
  var t = (JSON.parse(localStorage.getItem('gebi.prefs') || '{}').state || {}).theme || 'system';
  if (t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)) {
    document.documentElement.classList.add('dark');
  }
} catch (e) {
  /* private mode / corrupted prefs: fall back to light */
}
