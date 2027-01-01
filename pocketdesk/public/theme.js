// Light or dark, and the colour, chosen under Laptop > Look. Runs before the page is drawn, so nothing flashes.
(() => {
  const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const dark = matchMedia('(prefers-color-scheme: dark)');
  window.pdTheme = () => {
    const pick = read('pd-theme');
    const now = pick === 'light' || pick === 'dark' ? pick : dark.matches ? 'dark' : 'light';
    const el = document.documentElement;
    el.dataset.theme = now;
    el.dataset.accent = read('pd-accent') || 'clay';
    for (const m of document.querySelectorAll('meta[name=theme-color]')) m.content = now === 'dark' ? '#1c1b1a' : '#f6f5f0';
  };
  dark.addEventListener('change', window.pdTheme);
  window.pdTheme();
})();
