import { api, $ } from './common.js';
import { initTheme, createThemeToggle } from './theme.js';

initTheme();
$('#themeSlot').append(createThemeToggle());

const msg = $('#msg');
const show = (t) => { msg.textContent = t; msg.classList.remove('hidden'); };

try {
  const rememberedId = localStorage.getItem('atlas-login-id');
  if (rememberedId) {
    $('#id').value = rememberedId;
    $('#remember').checked = true;
  }
} catch { /* storage may be unavailable */ }

$('#passwordToggle').addEventListener('click', () => {
  const password = $('#pw');
  const visible = password.type === 'password';
  password.type = visible ? 'text' : 'password';
  $('#passwordToggle').setAttribute('aria-pressed', String(visible));
  $('#passwordToggle').setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
});

$('#forgotPassword').addEventListener('click', () => $('#recoveryDialog').showModal());

// Already signed in? Go straight to the right home.
api('GET', '/api/portal/me').then(() => location.replace('/classroom.html'))
  .catch(() => api('GET', '/api/auth/me').then(() => location.replace('/staff.html')).catch(() => {}));

$('#f').addEventListener('submit', async (e) => {
  e.preventDefault();
  msg.classList.add('hidden');
  const id = $('#id').value.trim(), password = $('#pw').value;
  try {
    if ($('#remember').checked) localStorage.setItem('atlas-login-id', id);
    else localStorage.removeItem('atlas-login-id');
  } catch { /* storage may be unavailable */ }
  $('#go').disabled = true;
  try {
    if (id.includes('@')) { // staff
      await api('POST', '/api/auth/login', { email: id, password, totp: $('#totp').value || undefined });
      location.href = '/staff.html';
    } else { // student
      await api('POST', '/api/portal/login', { studentNo: id, password });
      location.href = '/classroom.html';
    }
  } catch (err) {
    if (err.data?.needTotp) { $('#totpWrap').classList.remove('hidden'); $('#totp').focus(); }
    show(err.message);
  } finally { $('#go').disabled = false; }
});
