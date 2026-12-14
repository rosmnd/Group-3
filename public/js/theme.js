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

  const icon = document.createElement('span');
  icon.className = 'theme-toggle-icon';
  icon.setAttribute('aria-hidden', 'true');
  button.append(icon);
  const update = () => {
    const light = document.documentElement.dataset.theme === 'light';
    button.setAttribute('aria-pressed', light ? 'true' : 'false');
    button.setAttribute('aria-label', light ? 'Switch to dark theme' : 'Switch to light theme');
    button.title = light ? 'Switch to dark theme' : 'Switch to light theme';
    icon.textContent = light ? '☾' : '☼';
  };

  button.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
    update();
  });
  update();
  return button;
}
