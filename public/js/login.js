import { api, $ } from './common.js';
import { initTheme, createThemeToggle } from './theme.js';

initTheme();
document.body.append(createThemeToggle());

const msg = $('#msg');
const show = (t) => { msg.textContent = t; msg.classList.remove('hidden'); };

// Already signed in? Go straight to the right home.
api('GET', '/api/portal/me').then(() => location.replace('/classroom.html'))
  .catch(() => api('GET', '/api/auth/me').then(() => location.replace('/staff.html')).catch(() => {}));

$('#f').addEventListener('submit', async (e) => {
  e.preventDefault();
  msg.classList.add('hidden');
  const id = $('#id').value.trim(), password = $('#pw').value;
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
