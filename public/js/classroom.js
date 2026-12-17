// Student portal (Classroom-style). Hash routes:
//   #/  home    #/calendar    #/todo    #/c/:id[/classwork|/people]    #/c/:id/e/:examId
import { h, api, get, post, del, setCsrf, mount, toast, fail, formModal, confirmBox, $, loadingPanel } from './common.js';
import { icon } from './icons.js';
import { avatar, colorOf, letterAvatar } from './ui.js';
import { initTheme, createThemeToggle } from './theme.js';

initTheme();

const app = $('#app');
let me = null, classes = [], work = [];
let sideOpen = window.innerWidth > 900, enrolledOpen = true, dueOpen = false;
let calMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let todoTab = 'assigned', topicFilter = '';
const els = {};

// ---------------- helpers ----------------
const dShort = (d) => new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const dLong = (d) => new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const STATUS = { assigned: 'Assigned', in_progress: 'In progress', submitted: 'Submitted', missed: 'Missed', upcoming: 'Upcoming' };
const chip = (s) => h('span', { class: `chip ${s}` }, STATUS[s] || s);
const isOpen = (w) => ['assigned', 'in_progress', 'upcoming'].includes(w.status);
const dueText = (w) => (w.status === 'submitted' ? `Submitted ${dShort(w.submitted_at || w.end_at)}` : `Due ${dShort(w.end_at)}`);
const examIcon = (w, size = 20) => h('div', { class: `round-ico ${w.status === 'submitted' ? 'done' : w.status === 'missed' ? 'miss' : w.status === 'upcoming' ? 'wait' : ''}` }, icon('exam', size));
const go = (hash) => { location.hash = hash; };
const clsById = (id) => classes.find((c) => c.id === Number(id));

// ---------------- data ----------------
async function loadData() {
  [classes, work] = await Promise.all([get('/api/portal/classes'), get('/api/portal/work')]);
}

// ---------------- shell ----------------
function buildShell() {
  els.crumb = h('div', { class: 'crumb' });
  els.menu = h('div', { class: 'menu hidden', role: 'menu' },
    h('div', { class: 'who' }, h('b', {}, me.fullName), h('span', {}, `ID ${me.studentNo}`)),
    h('button', { type: 'button', on: { click: changePassword } }, icon('key', 20), 'Change password'),
    h('button', { type: 'button', on: { click: signOut } }, icon('logout', 20), 'Sign out'));
  els.side = h('nav', { class: `cr-side ${sideOpen ? '' : 'collapsed'}`, 'aria-label': 'Classes' });
  els.main = h('main', { class: 'cr-main' });
  mount(app,
    h('header', { class: 'cr-top' },
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Main menu', on: { click: () => { sideOpen = !sideOpen; els.side.classList.toggle('collapsed', !sideOpen); } } }, icon('menu')),
      h('a', { class: 'cr-brand', href: '#/' },
        h('img', { class: 'cr-logo', src: '/assets/atlas-logo.png', alt: '', 'aria-hidden': 'true' }),
        h('span', {}, 'Classroom')),
      els.crumb, h('div', { class: 'top-spacer' }),
      createThemeToggle(),
      h('button', { class: 'icon-btn', type: 'button', title: 'Join class', 'aria-label': 'Join class', on: { click: joinDialog } }, icon('add')),
      h('div', { class: 'menu-wrap' },
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Account', on: { click: (e) => { e.stopPropagation(); els.menu.classList.toggle('hidden'); } } }, avatar(me.fullName, 34)),
        els.menu)),
    h('div', { class: 'cr-layout' }, els.side, els.main));
  document.addEventListener('click', () => els.menu.classList.add('hidden'));
}

function renderSide(route) {
  const item = (hash, ico, label, active) => h('a', { class: `navitem ${active ? 'active' : ''}`, href: hash }, icon(ico), label);
  mount(els.side,
    item('#/', 'home', 'Home', route.name === 'home'),
    item('#/calendar', 'calendar', 'Calendar', route.name === 'calendar'),
    h('div', { class: 'nav-sep' }),
    h('button', { class: 'navitem', type: 'button', on: { click: () => { enrolledOpen = !enrolledOpen; renderSide(route); } } },
      icon('school'), h('span', { class: 'grow' }, 'Enrolled'), icon(enrolledOpen ? 'expandLess' : 'expandMore')),
    enrolledOpen && item('#/todo', 'todo', 'To-do', route.name === 'todo'),
    enrolledOpen && classes.map((c) => h('a', { class: `navclass ${route.cid === c.id ? 'active' : ''}`, href: `#/c/${c.id}` },
      avatarLetter(c), h('div', { class: 'nc' }, h('b', {}, c.course_title), h('span', {}, c.section)))));
}
const avatarLetter = (c) => letterAvatar(c.course_title, c.id);

function joinDialog() {
  formModal('Join class', [{ name: 'code', label: 'Class code', required: true, placeholder: 'Example: IT107B', hint: 'Ask your professor for the class code. If the class is closed or you are already enrolled in that subject, the page will explain what to do.' }], {},
    async (v) => {
      const r = await post('/api/portal/join', { code: v.code });
      await loadData();
      toast(r.joined ? `Joined ${r.class.course_title}` : 'You are already in this class', 'ok');
      render();
    }, { submitLabel: 'Join' });
}
function changePassword() {
  els.menu.classList.add('hidden');
  formModal('Change password', [{ name: 'current', label: 'Current password', type: 'password', required: true }, { name: 'next', label: 'New password (min 8 characters)', type: 'password', required: true }], {},
    async (v) => { await post('/api/portal/password', v); location.href = '/'; }, { submitLabel: 'Change' });
}
async function signOut() { await post('/api/portal/logout').catch(() => {}); location.href = '/'; }

// ---------------- router ----------------
function parseRoute() {
  const p = (location.hash || '#/').slice(2).split('/').filter(Boolean);
  if (!p.length) return { name: 'home' };
  if (p[0] === 'calendar') return { name: 'calendar' };
  if (p[0] === 'todo') return { name: 'todo' };
  if (p[0] === 'c' && p[1]) {
    const cid = Number(p[1]);
    if (p[2] === 'e' && p[3]) return { name: 'exam', cid, eid: Number(p[3]) };
    return { name: 'class', cid, tab: ['classwork', 'people'].includes(p[2]) ? p[2] : 'stream' };
  }
  return { name: 'home' };
}

async function render() {
  const route = parseRoute();
  renderSide(route);
  mount(els.crumb);
  try {
    if (route.name === 'home') await viewHome();
    else if (route.name === 'calendar') viewCalendar();
    else if (route.name === 'todo') viewTodo();
    else {
      const c = clsById(route.cid);
      if (!c) { go('#/'); return; }
      crumb(c);
      if (route.name === 'exam') await viewExam(c, route.eid);
      else await viewClass(c, route.tab);
    }
  } catch (e) { if (e.status === 401) location.href = '/'; else fail(e); }
}

function crumb(c) {
  mount(els.crumb, icon('chevronRight', 20), h('div', { class: 't' }, h('b', {}, c.course_title), h('span', {}, c.section)));
}

// ---------------- home ----------------
async function viewHome() {
  const pending = work.filter(isOpen).sort((a, b) => new Date(a.end_at) - new Date(b.end_at));
  const grid = classes.length ? h('div', { class: 'cards' }, classes.map(classCard))
    : h('div', { class: 'empty' }, h('h3', {}, 'No classes yet'), h('p', {}, 'Use Add class and enter the code from your professor.'),
      h('button', { type: 'button', on: { click: joinDialog } }, 'Add class'));
  mount(els.main,
    h('div', { class: 'tiles' },
      h('button', { class: 'tile-btn', type: 'button', on: { click: () => { dueOpen = !dueOpen; viewHome(); } } }, 'Due soon', icon(dueOpen ? 'expandLess' : 'expandMore', 20))),
    dueOpen && h('div', { class: 'due-list' }, pending.length ? pending.slice(0, 8).map((w) => h('div', { class: 'due-row', on: { click: () => go(`#/c/${w.section_id}/e/${w.id}`) } },
      examIcon(w), h('div', { class: 'grow' }, h('b', {}, w.title), h('div', { class: 'small muted' }, `${w.course_title} · ${w.status === 'upcoming' ? 'Opens ' + dShort(w.start_at) : 'Due ' + dLong(w.end_at)}`)), chip(w.status)))
      : h('p', { class: 'muted' }, 'Woohoo, no work due soon!')),
    h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', {}, 'Classes'), h('button', { class: 'link-btn', type: 'button', on: { click: joinDialog } }, icon('add', 18), 'Add class')), grid));
}

function classCard(c) {
  const next = work.filter((w) => w.section_id === c.id && isOpen(w)).sort((a, b) => new Date(a.end_at) - new Date(b.end_at))[0];
  const head = h('a', { class: 'cls-head', href: `#/c/${c.id}` }, h('h3', {}, c.course_title), h('p', {}, c.section), h('p', { class: 'prof' }, c.professor_name || 'No professor assigned'));
  head.style.background = colorOf(c.id);
  const menu = h('div', { class: 'menu hidden' },
    c.source === 'join'
      ? h('button', { type: 'button', on: { click: async () => { if (await confirmBox('Unenroll', `Unenroll from ${c.course_title}?`, 'Unenroll')) { try { await del(`/api/portal/classes/${c.id}`); await loadData(); toast('Unenrolled', 'ok'); render(); } catch (e) { fail(e); } } } } }, 'Unenroll')
      : h('button', { type: 'button', disabled: true }, 'Assigned by administrator'));
  const more = h('button', { class: 'icon-btn', type: 'button', title: 'More options', on: { click: (e) => { e.stopPropagation(); document.querySelectorAll('.cls-foot .menu').forEach((m) => m !== menu && m.classList.add('hidden')); menu.classList.toggle('hidden'); } } }, icon('moreVert', 20));
  menu.style.bottom = '100%'; menu.style.top = 'auto';
  return h('article', { class: 'cls-card' }, head, h('div', { class: 'cls-avatar' }, avatar(c.professor_name || '?', 72)),
    h('div', { class: 'cls-body' }, next ? h('div', {}, h('b', {}, 'Due soon'), h('div', {}, h('a', { href: `#/c/${c.id}/e/${next.id}` }, next.title), ` · ${dShort(next.end_at)}`)) : 'No work due soon'),
    h('div', { class: 'cls-foot' },
      h('button', { class: 'icon-btn', type: 'button', title: 'People', on: { click: () => go(`#/c/${c.id}/people`) } }, icon('people', 20)),
      h('button', { class: 'icon-btn', type: 'button', title: 'Classwork', on: { click: () => go(`#/c/${c.id}/classwork`) } }, icon('folder', 20)),
      more, menu));
}
document.addEventListener('click', () => document.querySelectorAll('.cls-foot .menu').forEach((m) => m.classList.add('hidden')));

// ---------------- class page ----------------
async function viewClass(c, tab) {
  const tabs = h('div', { class: 'cr-tabs', role: 'tablist' }, [['stream', 'Stream', ''], ['classwork', 'Classwork', '/classwork'], ['people', 'People', '/people']]
    .map(([k, label, path]) => h('a', { class: `cr-tab ${tab === k ? 'active' : ''}`, href: `#/c/${c.id}${path}`, role: 'tab' }, label)));
  const body = h('div', { class: 'cr-content' });
  mount(els.main, tabs, body);
  const items = await get(`/api/portal/classes/${c.id}/work`);
  if (tab === 'stream') streamTab(body, c, items);
  else if (tab === 'classwork') classworkTab(body, c, items);
  else await peopleTab(body, c);
}

function streamTab(body, c, items) {
  const info = h('div', { class: 'info-pop hidden' }, h('div', {}, h('b', {}, 'Teacher: '), c.professor_name || '-'), h('div', {}, h('b', {}, 'Term: '), c.term_name), h('div', {}, h('b', {}, 'Course code: '), c.course_code));
  const banner = h('div', { class: 'banner' }, h('h1', {}, c.course_title), h('p', {}, c.section),
    h('button', { class: 'icon-btn info-btn', type: 'button', title: 'View class information', on: { click: () => info.classList.toggle('hidden') } }, icon('info')));
  banner.style.background = `linear-gradient(135deg, ${colorOf(c.id)}, #202124 160%)`;
  const upcoming = items.filter(isOpen).sort((a, b) => new Date(a.end_at) - new Date(b.end_at)).slice(0, 3);
  const feed = items.filter((w) => w.published_at).sort((a, b) => new Date(b.published_at) - new Date(a.published_at));
  mount(body, banner, info, h('div', { class: 'stream-grid' },
    h('aside', { class: 'up-card' }, h('h4', {}, 'Upcoming'),
      upcoming.length ? upcoming.map((w) => h('a', { class: 'up-item', on: { click: () => go(`#/c/${c.id}/e/${w.id}`) } }, h('small', {}, w.status === 'upcoming' ? `Opens ${dShort(w.start_at)}` : `Due ${dShort(w.end_at)}`), h('b', {}, w.title)))
        : h('p', { class: 'small muted' }, 'Woohoo, no work due soon!'),
      h('a', { class: 'link-btn more', href: `#/c/${c.id}/classwork` }, 'View all')),
    h('div', {}, feed.length ? feed.map((w) => h('button', { class: 'feed-item', type: 'button', on: { click: () => go(`#/c/${c.id}/e/${w.id}`) } },
      examIcon(w), h('div', { class: 'txt' }, h('b', {}, `${c.professor_name || 'Your professor'} posted a new exam: ${w.title}`), h('small', {}, dShort(w.published_at))), chip(w.status)))
      : h('div', { class: 'empty' }, h('h3', {}, 'Nothing posted yet'), h('p', {}, 'Exams your professor posts will show up here.')))));
}

function classworkTab(body, c, items) {
  const topics = [...new Set(items.map((w) => w.topic).filter(Boolean))].sort();
  const shown = items.filter((w) => !topicFilter || (topicFilter === '__none' ? !w.topic : w.topic === topicFilter));
  const groups = new Map();
  for (const w of shown) { const k = w.topic || ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(w); }
  const order = [...groups.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
  const side = h('div', { class: 'topic-list' }, [['', 'All topics'], ...topics.map((t) => [t, t])].map(([v, l]) =>
    h('button', { type: 'button', class: topicFilter === v ? 'active' : '', on: { click: () => { topicFilter = v; classworkTab(body, c, items); } } }, l)));
  mount(body, h('div', { class: 'cw-grid' }, side, h('div', {}, order.length ? order.map((k) => [
    k ? h('h2', { class: 'topic-h' }, k) : (order.length > 1 ? h('h2', { class: 'topic-h' }, 'No topic') : null),
    groups.get(k).sort((a, b) => new Date(b.published_at) - new Date(a.published_at)).map((w) => h('button', { class: 'work-row', type: 'button', on: { click: () => go(`#/c/${c.id}/e/${w.id}`) } },
      examIcon(w), h('div', { class: 'grow' }, h('b', {}, w.title), h('div', { class: 'small muted' }, `Posted ${dShort(w.published_at)}`)),
      h('div', { class: 'due' }, h('div', {}, w.status === 'upcoming' ? `Opens ${dShort(w.start_at)}` : dueText(w)), chip(w.status)))),
  ]) : h('div', { class: 'empty' }, h('h3', {}, 'No classwork yet')))));
}

async function peopleTab(body, c) {
  const p = await get(`/api/portal/classes/${c.id}/people`);
  mount(body, h('h2', { class: 'people-h' }, 'Teachers'),
    p.teachers.length ? p.teachers.map((t) => h('div', { class: 'person' }, avatar(t.name, 40), h('b', {}, t.name))) : h('p', { class: 'muted' }, 'No professor assigned yet.'),
    h('h2', { class: 'people-h' }, 'Classmates', h('small', {}, `${p.students.length} student${p.students.length === 1 ? '' : 's'}`)),
    p.students.map((s) => h('div', { class: 'person' }, avatar(s.name, 40), h('span', {}, s.name, s.me ? ' (you)' : ''))));
}

// ---------------- exam details ----------------
async function viewExam(c, eid) {
  mount(els.main, loadingPanel('Loading exam details...'));
  const e = await get(`/api/portal/exams/${eid}`);
  const code = h('input', { placeholder: 'Exam access code', maxlength: 30, autocomplete: 'off' });
  const err = h('div', { class: 'alert err hidden' });
  const start = h('button', { class: 'big', type: 'button', on: { click: async () => {
    start.disabled = true; start.textContent = e.status === 'in_progress' ? 'Resuming exam...' : 'Preparing exam...'; err.classList.add('hidden');
    try { await post(`/api/portal/exams/${e.id}/start`, { code: code.value || undefined }); location.href = '/exam.html'; }
    catch (x) { err.textContent = x.message; err.classList.remove('hidden'); start.disabled = false; start.textContent = e.status === 'in_progress' ? 'Resume exam' : 'Begin exam'; }
  } } }, e.status === 'in_progress' ? 'Resume exam' : 'Begin exam');
  let action;
  if (e.status === 'assigned' || e.status === 'in_progress') action = [e.requiresCode && h('div', {}, code), err, start];
  else if (e.status === 'upcoming') action = h('p', { class: 'muted' }, `Opens ${dLong(e.start_at)}`);
  else if (e.status === 'submitted') action = e.scoreReleased
    ? h('div', { class: 'alert ok' }, h('b', {}, `Score released: ${e.score ?? '-'} / ${e.maxScore ?? '-'}`), h('p', { class: 'small' }, 'Open the exam to review answers and explanations.'), h('a', { class: 'btn secondary', href: `/exam.html?review=${encodeURIComponent(e.id)}` }, 'View released review'))
    : h('div', { class: 'alert info' }, h('b', {}, 'Submitted'), h('p', { class: 'small' }, `Submitted${e.submitted_at ? ' on ' + dLong(e.submitted_at) : ''}. Your score and review are waiting for professor release.`));
  else action = h('p', { class: 'muted' }, 'This exam is closed and was not submitted.');
  const autoText = { submit: 'submits your exam automatically', lock: 'locks your exam until a proctor releases it', none: 'is reported to your professor' }[e.auto_action];
  mount(els.main, h('div', { class: 'cr-content' }, h('div', { class: 'exam-page' },
    h('div', {},
      h('h1', {}, examIcon(e, 24), e.title),
      h('div', { class: 'exam-meta' }, h('span', {}, e.professor_name || ''), h('span', {}, e.published_at ? dShort(e.published_at) : ''), e.topic && h('span', {}, `Topic: ${e.topic}`)),
      h('div', { class: 'exam-meta' }, h('span', {}, 'Deadline: ', h('b', {}, dLong(e.end_at))), h('span', {}, 'Time limit: ', h('b', {}, `${e.duration_min} minutes`))),
      h('div', { class: 'exam-rule' }),
      h('div', { class: 'exam-instr' }, e.instructions || 'No instructions were provided.'),
      h('div', { class: 'alert info' },
        h('h3', {}, 'Data Privacy Act and monitoring notice'),
        h('p', {}, 'This assessment may record browser activity, focus and fullscreen changes, network address changes, session timing, and other integrity events for human review. Data is used for academic integrity, reporting, and audit purposes. No automated result penalty should be treated as proof of misconduct.')),
      h('p', { class: 'back-link' }, h('a', { class: 'link-btn', href: `#/c/${c.id}/classwork` }, icon('chevronLeft', 18), 'Back to classwork'))),
    h('aside', { class: 'work-card' }, h('h3', {}, 'Your work', chip(e.status)), action,
      e.scoreReleased && h('div',{class:'alert ok'},`Score released: ${e.score ?? '-'} / ${e.maxScore ?? '-'}`),
      h('ul', {}, h('li', {}, 'The exam runs in fullscreen and is monitored.'), h('li', {}, 'Copy, paste, right-click and developer tools are blocked and recorded.'),
        h('li', {}, `More than ${e.max_tab_switches} tab switches ${autoText}.`), h('li', {}, 'The timer starts when you begin and cannot be paused.'))))));
}

// ---------------- calendar ----------------
function viewCalendar() {
  const y = calMonth.getFullYear(), m = calMonth.getMonth();
  const first = new Date(y, m, 1), startDow = first.getDay(), days = new Date(y, m + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(y, m, 1 - startDow + i);
    const evs = work.filter((w) => new Date(w.end_at).toDateString() === d.toDateString());
    const cell = h('div', { class: `day ${d.getMonth() !== m ? 'out' : ''} ${d.toDateString() === new Date().toDateString() ? 'today' : ''}` },
      h('span', { class: 'n' }, d.getDate()),
      evs.map((w) => { const b = h('button', { class: 'ev', type: 'button', title: `${w.title} (${w.course_title})`, on: { click: () => go(`#/c/${w.section_id}/e/${w.id}`) } }, w.title); b.style.background = colorOf(w.section_id); return b; }));
    cells.push(cell);
  }
  mount(els.main, h('section', { class: 'panel' },
    h('div', { class: 'cal-head' }, h('h2', {}, calMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Previous month', on: { click: () => { calMonth = new Date(y, m - 1, 1); viewCalendar(); } } }, icon('chevronLeft')),
      h('button', { class: 'link-btn', type: 'button', on: { click: () => { const n = new Date(); calMonth = new Date(n.getFullYear(), n.getMonth(), 1); viewCalendar(); } } }, 'Today'),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Next month', on: { click: () => { calMonth = new Date(y, m + 1, 1); viewCalendar(); } } }, icon('chevronRight'))),
    h('div', { class: 'cal' }, ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => h('div', { class: 'dow' }, d)), cells),
    h('p', { class: 'small muted' }, 'Exams appear on their deadline date.')));
}

// ---------------- to-do ----------------
function viewTodo() {
  const sets = { assigned: work.filter(isOpen).sort((a, b) => new Date(a.end_at) - new Date(b.end_at)), missing: work.filter((w) => w.status === 'missed'), done: work.filter((w) => w.status === 'submitted') };
  mount(els.main, h('section', { class: 'panel' },
    h('div', { class: 'todo-tabs' }, [['assigned', 'Assigned'], ['missing', 'Missing'], ['done', 'Done']].map(([k, l]) =>
      h('button', { type: 'button', class: todoTab === k ? 'active' : '', on: { click: () => { todoTab = k; viewTodo(); } } }, `${l} (${sets[k].length})`))),
    sets[todoTab].length ? sets[todoTab].map((w) => h('button', { class: 'work-row', type: 'button', on: { click: () => go(`#/c/${w.section_id}/e/${w.id}`) } },
      examIcon(w), h('div', { class: 'grow' }, h('b', {}, w.title), h('div', { class: 'small muted' }, `${w.course_title} · ${w.section}`)),
      h('div', { class: 'due' }, w.status === 'upcoming' ? `Opens ${dShort(w.start_at)}` : dueText(w)))) : h('div', { class: 'empty' }, h('h3', {}, 'Nothing here'), h('p', {}, 'You are all caught up.'))));
}

// ---------------- boot ----------------
(async () => {
  try {
    const r = await get('/api/portal/me');
    me = r.student; setCsrf(r.csrf);
    await loadData();
  } catch { location.href = '/'; return; }
  buildShell();
  window.addEventListener('hashchange', render);
  render();
})();
