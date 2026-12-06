import { h, get, post, setCsrf, mount, fail, $ } from './common.js';
import { adminViews } from './admin-views.js';
import { profViews } from './prof-views.js';

const app = $('#app');
let me, content;

const NAV = {
  admin: [
    ['Administration'], ['#/', 'Dashboard'], ['#/terms', 'Terms'], ['#/courses', 'Courses'], ['#/sections', 'Sections & assignment'], ['#/students', 'Students'],
    ['#/users', 'Staff accounts'], ['#/rules', 'Security policy'], ['#/audit', 'Audit log'],
    ['Examinations'], ['#/classes', 'My classes'], ['#/exams', 'Exams'], ['#/questions', 'Question bank'], ['Account'], ['#/account', 'My account'],
  ],
  professor: [['Examinations'], ['#/classes', 'My classes'], ['#/exams', 'Exams'], ['#/questions', 'Question bank'], ['Account'], ['#/account', 'My account']],
};

function routes() {
  const [, a, b] = (location.hash || '#/').split('/');
  const home = me.role === 'admin' ? 'dashboard' : 'exams';
  const key = a || home;
  const table = {
    dashboard: () => adminViews.dashboard(content), terms: () => adminViews.terms(content), courses: () => adminViews.courses(content),
    sections: () => adminViews.sections(content), students: () => adminViews.students(content), users: () => adminViews.users(content),
    rules: () => adminViews.rules(content), audit: () => adminViews.audit(content),
    classes: () => profViews.classes(content), exams: () => profViews.exams(content), questions: () => profViews.questions(content),
    exam: () => profViews.examEditor(content, b), live: () => profViews.live(content, b), results: () => profViews.results(content, b),
    account: () => profViews.account(content, me),
  };
  const adminOnly = ['dashboard', 'terms', 'courses', 'sections', 'students', 'users', 'rules', 'audit'];
  return { key, run: adminOnly.includes(key) && me.role !== 'admin' ? table[home] : table[key] || table[home] };
}

async function render() {
  if (content.cleanup) { content.cleanup(); content.cleanup = null; }
  const { key, run } = routes();
  document.querySelectorAll('a.nav').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === `#/${key === 'dashboard' ? '' : key}` || (key === 'exam' && a.getAttribute('href') === '#/exams') || ((key === 'live' || key === 'results') && a.getAttribute('href') === '#/exams')));
  try { await run(); } catch (e) { if (e.status === 401) location.href = '/'; else fail(e); }
}

async function boot() {
  try {
    const r = await get('/api/auth/me');
    me = r.user; setCsrf(r.csrf);
  } catch { location.href = '/'; return; }
  content = h('main', { class: 'main' });
  mount(app, h('div', { class: 'shell' },
    h('nav', { class: 'side', 'aria-label': 'Main' }, h('h1', {}, 'ATLAS'), h('div', { class: 'who' }, `${me.fullName} · ${me.role}`),
      NAV[me.role].map((n) => (n.length === 1 ? h('div', { class: 'sep' }, n[0]) : h('a', { class: 'nav', href: n[0] }, n[1]))),
      h('div', { class: 'sep' }, 'Session'),
      h('a', { class: 'nav', href: '#', on: { click: async (e) => { e.preventDefault(); await post('/api/auth/logout').catch(() => {}); location.href = '/'; } } }, 'Sign out')),
    content));
  window.addEventListener('hashchange', render);
  render();
}
boot();
