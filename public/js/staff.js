// Staff console. Professors get the Classroom-style teacher view; admins get the admin menu plus the same class pages.
import { h, get, post, setCsrf, mount, fail, $, modal, toast, formModal } from './common.js';
import { icon } from './icons.js';
import { avatar, letterAvatar } from './ui.js';
import { adminViews } from './admin-views.js';
import { profViews } from './prof-views.js';
import * as teach from './teach-views.js';
import { initTheme, createThemeToggle } from './theme.js';

initTheme();

const app = $('#app');
let me, content, side, menu, crumbEl;
let quickCreateRoot, quickCreateButton, quickCreateMenu;
let sections = [];
let sideOpen = window.innerWidth > 900, teachingOpen = true, allExamsOpen = true;
const ROLE = { admin: 'Administrator', professor: 'Professor' };

// Admin sidebar: [hash, label, icon]; single-element arrays are headings.
const ADMIN_NAV = [
  ['Administration'], ['#/', 'Dashboard', 'dashboard'], ['#/terms', 'Terms', 'calendar'], ['#/courses', 'Courses', 'folder'], ['#/sections', 'Sections', 'school'],
  ['#/students', 'Students', 'people'], ['#/users', 'Staff accounts', 'person'], ['#/rules', 'Security policy', 'shield'], ['#/audit', 'Audit log', 'history'],
  ['Examinations'], ['#/classes', 'All classes', 'school'], ['#/calendar', 'Calendar', 'calendar'], ['#/exams', 'All exams', 'exam'],
];

const ctx = {
  get me() { return me; },
  setCrumb(s) {
    mount(crumbEl, s && [icon('chevronRight', 20), h('div', { class: 't' }, h('b', {}, s.course_title), h('span', {}, s.name))]);
  },
};

function parseRoute() {
  const parts = (location.hash || '#/').split('/').slice(1);
  const home = me.role === 'admin' ? 'dashboard' : 'home';
  const key = parts[0] || home;
  const table = {
    dashboard: () => adminViews.dashboard(content), terms: () => adminViews.terms(content), courses: () => adminViews.courses(content),
    sections: () => adminViews.sections(content), students: () => adminViews.students(content), users: () => adminViews.users(content),
    rules: () => adminViews.rules(content), audit: () => (me.role === 'admin' ? adminViews.audit(content) : profViews.audit(content)),
    home: () => teach.home(content, ctx), classes: () => teach.home(content, ctx), calendar: () => teach.calendar(content, ctx),
    c: () => {
      const cid = Number(parts[1]);
      if (parts[2] === 'e' && parts[3]) return teach.examPage(content, cid, Number(parts[3]), ctx);
      return teach.classPage(content, cid, ['classwork', 'people'].includes(parts[2]) ? parts[2] : 'stream', ctx);
    },
    exams: () => { ctx.setCrumb(null); return profViews.exams(content); },
    exam: () => { ctx.setCrumb(null); return profViews.examEditor(content, parts[1], parts[2]); },
    live: () => profViews.live(content, parts[1]), results: () => profViews.results(content, parts[1]),
    account: () => { ctx.setCrumb(null); return profViews.account(content, me); },
  };
  const adminOnly = ['dashboard', 'terms', 'courses', 'sections', 'students', 'users', 'rules'];
  const ok = !(adminOnly.includes(key) && me.role !== 'admin') && table[key];
  const k = ok ? key : home;
  return { key: k, cid: k === 'c' ? Number(parts[1]) : null, run: ok ? table[key] : table[home] };
}

// ---- sidebars ----
function renderSide(route) {
  if (me.role === 'admin') {
    const active = { dashboard: '#/', c: '#/classes', exam: '#/exams', live: '#/exams', results: '#/exams' }[route.key] || `#/${route.key}`;
    mount(side, ADMIN_NAV.map((n) => (n.length === 1 ? h('div', { class: 'nav-head' }, n[0])
      : h('a', { class: `navitem ${n[0] === active ? 'active' : ''}`, href: n[0] }, icon(n[2]), n[1]))));
    return;
  }
  const item = (hash, ico, label, on) => h('a', { class: `navitem ${on ? 'active' : ''}`, href: hash }, icon(ico), label);
  mount(side,
    item('#/', 'home', 'Home', route.key === 'home'),
    item('#/calendar', 'calendar', 'Calendar', route.key === 'calendar'),
    h('div', { class: 'nav-sep' }),
    h('button', { class: 'navitem', type: 'button', on: { click: () => { teachingOpen = !teachingOpen; renderSide(route); } } },
      icon('school'), h('span', { class: 'grow' }, 'Teaching'), icon(teachingOpen ? 'expandLess' : 'expandMore')),
    teachingOpen && sections.map((s) => h('a', { class: `navclass ${route.cid === s.id ? 'active' : ''}`, href: `#/c/${s.id}` },
      letterAvatar(s.course_title, s.id), h('div', { class: 'nc' }, h('b', {}, s.course_title), h('span', {}, s.name)))),
    h('div', { class: 'nav-sep' }),
    h('button', { class: `navitem nav-dropdown-toggle ${route.key === 'exams' || route.key === 'exam' || route.key === 'live' || route.key === 'results' ? 'active' : ''}`, type: 'button',
      'aria-expanded': allExamsOpen ? 'true' : 'false',
      on: { click: () => { allExamsOpen = !allExamsOpen; renderSide(route); } } },
      icon('exam'), h('span', { class: 'grow' }, 'All exams'), icon(allExamsOpen ? 'expandLess' : 'expandMore')),
    h('div', { class: `nav-dropdown ${allExamsOpen ? 'open' : ''}` },
      h('a', { class: `navitem nav-dropdown-link ${route.key === 'exams' ? 'active' : ''}`, href: '#/exams' }, icon('folder'), h('span', {}, 'Exam library')),
      h('button', { class: 'navitem nav-dropdown-link nav-create-exam', type: 'button', on: { click: () => openCreateExam(route.cid) } },
        icon('add'), h('span', {}, 'Create exam'))),
    item('#/audit', 'history', 'My audit log', route.key === 'audit'));
}

async function render() {
  if (content.cleanup) { content.cleanup(); content.cleanup = null; }
  const route = parseRoute();
  try { sections = await get('/api/professor/sections'); } catch (e) { if (e.status === 401) { location.href = '/'; return; } }
  renderSide(route);
  try { await route.run(); } catch (e) { if (e.status === 401) location.href = '/'; else fail(e); }
}

async function signOut() { await post('/api/auth/logout').catch(() => {}); location.href = '/'; }

async function openCreateExam(presetSection) {
  try {
    const sectionList = await get('/api/professor/sections');
    let selectedSetup = 'Quiz';
    const setupCards = h('div', { class: 'exam-setup-choices', role: 'group', 'aria-label': 'Exam setup' });
    const choices = [
      ['Midterms', 'Midterm examination'],
      ['Finals', 'Final examination'],
      ['Quiz', 'Short assessment'],
    ];
    const cards = choices.map(([value, description], index) => {
      const radio = h('input', { type: 'radio', name: 'exam-setup', value, checked: index === 2 });
      const card = h('label', { class: `exam-setup-choice ${index === 2 ? 'selected' : ''}` },
        radio, h('span', {}, h('b', {}, value), h('span', { class: 'small muted' }, description)));
      radio.addEventListener('change', () => {
        selectedSetup = value;
        cards.forEach((item, i) => item.classList.toggle('selected', choices[i][0] === value));
      });
      return card;
    });
    setupCards.append(...cards);
    const title = h('input', { placeholder: 'Exam title', maxlength: 200, required: true });
    const section = h('select', {},
      sectionList.map((s) => h('option', {
        value: s.id,
        selected: String(s.id) === String(presetSection || ''),
      }, `${s.academic_year ? s.academic_year + ' · ' : ''}${s.course_code} ${s.name}`)));
    const error = h('div', { class: 'alert err hidden', role: 'alert' });
    modal('Create Exam', h('div', {},
      h('p', { class: 'muted' }, 'Choose the setup, title, and initial section. The boxed exam builder will open next.'),
      h('label', {}, 'Exam type'), setupCards,
      h('label', {}, 'Exam title'), title,
      h('label', {}, 'Academic Year / Section'), section, error),
    [{ label: 'Cancel', kind: 'secondary', run: (close) => close() },
      { label: 'Continue', run: (close) => {
        if (!title.value.trim()) {
          error.textContent = 'Enter an exam title to continue.';
          error.classList.remove('hidden');
          title.focus();
          return;
        }
        const sid = section.value;
        const urlTitle = title.value.trim();
        close();
        location.hash = `#/exam/new/${sid}`;
        sessionStorage.setItem('atlas-new-exam-title', urlTitle);
        sessionStorage.setItem('atlas-new-exam-topic', selectedSetup);
      } }], { wide: false });
  } catch (e) { fail(e); }
}

function setQuickCreateOpen(open, restoreFocus = false) {
  if (!quickCreateMenu) return;
  quickCreateMenu.classList.toggle('open', open);
  quickCreateMenu.setAttribute('aria-hidden', String(!open));
  quickCreateButton.setAttribute('aria-expanded', String(open));
  quickCreateButton.classList.toggle('open', open);
  if (open) quickCreateMenu.querySelector('button')?.focus();
  else if (restoreFocus) quickCreateButton.focus();
}

function quickCreateItem(key, label, iconName, action) {
  return h('button', {
    class: 'quick-create-item',
    type: 'button',
    role: 'menuitem',
    'data-action': key,
    on: { click: () => { setQuickCreateOpen(false, true); action(); } },
  }, icon(iconName, 20), h('span', {}, label));
}

function buildQuickCreate() {
  quickCreateMenu = h('div', {
    class: 'quick-create-menu',
    id: 'professorQuickCreateMenu',
    role: 'menu',
    'aria-label': 'Create',
    'aria-hidden': 'true',
  },
  quickCreateItem('exam', 'Create exam', 'exam', () => { openCreateExam().catch(fail); }),
  quickCreateItem('course', 'Add course', 'school', () => {
    formModal('Add course', [
      { name: 'code', label: 'Course code', required: true, placeholder: 'Example: IT 108' },
      { name: 'title', label: 'Course title', required: true, placeholder: 'Example: Information Assurance and Security' },
    ], {}, async (values) => {
      await post('/api/professor/courses', values);
      toast('Course added', 'ok');
    }, { submitLabel: 'Add course' });
  }),
  quickCreateItem('section', 'Add section', 'folder', () => { teach.addSection(() => { render(); }); }));
  quickCreateButton = h('button', {
    class: 'quick-create-trigger',
    type: 'button',
    'aria-label': 'Create',
    'aria-haspopup': 'menu',
    'aria-controls': 'professorQuickCreateMenu',
    'aria-expanded': 'false',
    on: { click: () => setQuickCreateOpen(!quickCreateMenu.classList.contains('open')) },
  }, icon('add', 26));
  quickCreateRoot = h('div', { class: 'quick-create' }, quickCreateMenu, quickCreateButton);
  return quickCreateRoot;
}

async function boot() {
  try {
    const r = await get('/api/auth/me');
    me = r.user; setCsrf(r.csrf);
  } catch { location.href = '/'; return; }
  content = h('main', { class: 'cr-main' });
  side = h('nav', { class: `cr-side ${sideOpen ? '' : 'collapsed'}`, 'aria-label': 'Main' });
  crumbEl = h('div', { class: 'crumb' });
  menu = h('div', { class: 'menu hidden', role: 'menu' },
    h('div', { class: 'who' }, h('b', {}, me.fullName), h('span', {}, `${me.email} · ${ROLE[me.role]}`)),
    h('button', { type: 'button', on: { click: () => { menu.classList.add('hidden'); location.hash = '#/account'; } } }, icon('key', 20), 'Account & security'),
    h('button', { type: 'button', on: { click: signOut } }, icon('logout', 20), 'Sign out'));
  mount(app,
    h('header', { class: 'cr-top' },
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Main menu', on: { click: () => { sideOpen = !sideOpen; side.classList.toggle('collapsed', !sideOpen); } } }, icon('menu')),
      h('a', { class: 'cr-brand', href: '#/' },
        h('img', { class: 'cr-logo', src: '/assets/atlas-logo.png', alt: '', 'aria-hidden': 'true' }),
        h('span', {}, 'ATLAS'), h('span', { class: 'role-chip' }, ROLE[me.role])),
      crumbEl, h('div', { class: 'top-spacer' }),
      createThemeToggle(),
      h('div', { class: 'menu-wrap' },
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Account', on: { click: (e) => { e.stopPropagation(); menu.classList.toggle('hidden'); } } }, avatar(me.fullName, 34)),
        menu)),
    h('div', { class: 'cr-layout' }, side, content),
    me.role === 'professor' && buildQuickCreate());
  document.addEventListener('click', (event) => {
    menu.classList.add('hidden');
    if (quickCreateRoot && !quickCreateRoot.contains(event.target)) setQuickCreateOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (!quickCreateMenu?.classList.contains('open')) return;
    if (event.key === 'Escape') {
      setQuickCreateOpen(false, true);
      return;
    }
    const items = [...quickCreateMenu.querySelectorAll('[role="menuitem"]')];
    const current = items.indexOf(document.activeElement);
    let next = current;
    if (event.key === 'ArrowDown') next = (current + 1) % items.length;
    else if (event.key === 'ArrowUp') next = (current - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else return;
    event.preventDefault();
    items[next].focus();
  });
  window.addEventListener('atlas:create-exam', (event) => openCreateExam(event.detail?.sectionId));
  window.addEventListener('hashchange', render);
  render();
}
boot();
