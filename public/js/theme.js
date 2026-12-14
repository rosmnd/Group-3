export const getTheme = () => {
  try { return localStorage.getItem('atlas-theme') === 'light' ? 'light' : 'dark'; }
  catch { return 'dark'; }
};

export function applyTheme(theme) {
  const next = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('atlas-theme', next); } catch { /* storage may be unavailable */ }
  return next;
}

export function initTheme() {
  return applyTheme(getTheme());
}

export function createThemeToggle() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'theme-toggle';
  button.setAttribute('role', 'switch');

  const update = () => {
    const dark = document.documentElement.dataset.theme !== 'light';
    button.setAttribute('aria-checked', dark ? 'true' : 'false');
    button.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
    button.title = dark ? 'Light theme' : 'Dark theme';
  };

  const sun = document.createElement('span');
  sun.className = 'theme-toggle-icon';
  sun.textContent = '☀';
  const track = document.createElement('span');
  track.className = 'theme-toggle-track';
  const thumb = document.createElement('span');
  thumb.className = 'theme-toggle-thumb';
  track.append(thumb);
  const moon = document.createElement('span');
  moon.className = 'theme-toggle-icon';
  moon.textContent = '☾';
  button.append(sun, track, moon);

  button.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
    update();
  });
  update();
  return button;
}
