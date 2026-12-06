// Teacher-facing Classroom views: class grid, class page (Stream / Classwork / People), exam page, calendar.
import { h, get, post, del, mount, toast, fail, confirmBox, pickFile, readFile } from './common.js';
import { icon } from './icons.js';
import { avatar, colorOf, kebab, dropdown } from './ui.js';
import { profViews } from './prof-views.js';

const go = (hash) => { location.hash = hash; };
const dl = (url) => { window.location.href = url; };
const dShort = (d) => new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const dLong = (d) => new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const isOpen = (e) => e.status === 'published' && new Date(e.end_at) > new Date();
const chip = (e) => h('span', { class: `chip ${e.status === 'published' ? 'assigned' : ''}` }, e.status === 'published' ? 'Published' : 'Draft');
const examIco = (e, size = 20) => h('div', { class: `round-ico ${e.status === 'draft' ? 'wait' : ''}` }, icon('exam', size));
const postedAt = (e) => e.published_at || e.created_at;

async function loadAll() {
  const [sections, exams] = await Promise.all([get('/api/professor/sections'), get('/api/professor/exams')]);
  return { sections, exams };
}

function copyCode(code) {
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(code).then(() => toast(`Class code copied: ${code}`, 'ok'), () => toast(`Class code: ${code}`));
  else toast(`Class code: ${code}`);
}
async function newCode(s, again) {
  if (!(await confirmBox('New class code', 'The old code stops working for new students. Students already in the class are not affected.', 'Generate', 'primary'))) return;
  try { await post(`/api/professor/sections/${s.id}/reset-code`); toast('New class code generated', 'ok'); again(); } catch (e) { fail(e); }
}

// ---------------- home: grid of classes ----------------
let liveOpen = false;
export async function home(root, ctx) {
  ctx.setCrumb(null);
  const { sections, exams } = await loadAll();
  const live = exams.filter((e) => e.live_count > 0);
  const again = () => home(root, ctx);

  const cards = sections.map((s) => {
    const next = exams.filter((e) => e.section_id === s.id && isOpen(e)).sort((a, b) => new Date(a.end_at) - new Date(b.end_at))[0];
    const head = h('a', { class: 'cls-head', href: `#/c/${s.id}` }, h('h3', {}, s.course_title), h('p', {}, s.name), h('p', { class: 'prof' }, s.professor_name || ctx.me.fullName));
    head.style.background = colorOf(s.id);
    return h('article', { class: 'cls-card' }, head, h('div', { class: 'cls-avatar' }, avatar(s.professor_name || ctx.me.fullName, 72)),
      h('div', { class: 'cls-body' }, h('div', {}, h('b', {}, `${s.student_count} student${s.student_count === 1 ? '' : 's'}`), ' · class code ', h('b', { class: 'mono' }, s.join_code)),
        next ? h('div', { class: 'gap' }, h('b', {}, 'Next exam'), h('div', {}, h('a', { href: `#/c/${s.id}/e/${next.id}` }, next.title), ` · closes ${dShort(next.end_at)}`)) : h('div', { class: 'gap' }, 'No upcoming exams')),
      h('div', { class: 'cls-foot' },
        h('button', { class: 'icon-btn', type: 'button', title: 'People', on: { click: () => go(`#/c/${s.id}/people`) } }, icon('people', 20)),
        h('button', { class: 'icon-btn', type: 'button', title: 'Classwork', on: { click: () => go(`#/c/${s.id}/classwork`) } }, icon('folder', 20)),
        kebab([{ label: 'Copy class code', run: () => copyCode(s.join_code) }, { label: 'New class code', run: () => newCode(s, again) }])));
  });

  mount(root,
    h('div', { class: 'tiles' }, h('button', { class: 'tile-btn', type: 'button', on: { click: () => { liveOpen = !liveOpen; again(); } } },
      `Live now${live.length ? ` (${live.length})` : ''}`, icon(liveOpen ? 'expandLess' : 'expandMore', 20))),
    liveOpen && h('div', { class: 'due-list' }, live.length ? live.map((e) => h('div', { class: 'due-row', on: { click: () => go(`#/live/${e.id}`) } },
      examIco(e), h('div', { class: 'grow' }, h('b', {}, e.title), h('div', { class: 'small muted' }, `${e.course_code} ${e.section_name} · ${e.live_count} taking now`)), h('span', { class: 'pill online' }, 'Monitor')))
      : h('p', { class: 'muted' }, 'No exams are being taken right now.')),
    h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', {}, 'Classes'), h('button', { class: 'link-btn', type: 'button', on: { click: () => go('#/exam/new') } }, icon('add', 18), 'Create exam')),
      sections.length ? h('div', { class: 'cards' }, cards)
        : h('div', { class: 'empty' }, h('h3', {}, 'No classes assigned yet'), h('p', {}, 'An administrator assigns you to class sections. They will appear here.'))));
}

// ---------------- calendar ----------------
let calMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
export async function calendar(root, ctx) {
  ctx.setCrumb(null);
  const { exams } = await loadAll();
  const draw = () => {
    const y = calMonth.getFullYear(), m = calMonth.getMonth(), startDow = new Date(y, m, 1).getDay();
    const cells = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(y, m, 1 - startDow + i);
      const evs = exams.filter((e) => new Date(e.end_at).toDateString() === d.toDateString());
      cells.push(h('div', { class: `day ${d.getMonth() !== m ? 'out' : ''} ${d.toDateString() === new Date().toDateString() ? 'today' : ''}` }, h('span', { class: 'n' }, d.getDate()),
        evs.map((e) => { const b = h('button', { class: 'ev', type: 'button', title: e.title, on: { click: () => go(`#/c/${e.section_id}/e/${e.id}`) } }, e.title); b.style.background = colorOf(e.section_id); return b; })));
    }
    mount(root, h('section', { class: 'panel' },
      h('div', { class: 'cal-head' }, h('h2', {}, calMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Previous month', on: { click: () => { calMonth = new Date(y, m - 1, 1); draw(); } } }, icon('chevronLeft')),
        h('button', { class: 'link-btn', type: 'button', on: { click: () => { const n = new Date(); calMonth = new Date(n.getFullYear(), n.getMonth(), 1); draw(); } } }, 'Today'),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Next month', on: { click: () => { calMonth = new Date(y, m + 1, 1); draw(); } } }, icon('chevronRight'))),
      h('div', { class: 'cal' }, ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => h('div', { class: 'dow' }, d)), cells),
      h('p', { class: 'small muted' }, 'Exams appear on the day they close.')));
  };
  draw();
}

// ---------------- class page ----------------
let topicFilter = '';
export async function classPage(root, cid, tab, ctx) {
  const { sections, exams } = await loadAll();
  const s = sections.find((x) => x.id === cid);
  if (!s) { go('#/'); return; }
  ctx.setCrumb(s);
  const mine = exams.filter((e) => e.section_id === cid);
  const again = () => classPage(root, cid, tab, ctx);
  const tabs = h('div', { class: 'cr-tabs', role: 'tablist' }, [['stream', 'Stream', ''], ['classwork', 'Classwork', '/classwork'], ['people', 'People', '/people']]
    .map(([k, l, p]) => h('a', { class: `cr-tab ${tab === k ? 'active' : ''}`, href: `#/c/${cid}${p}`, role: 'tab' }, l)));
  const body = h('div', { class: 'cr-content' });
  mount(root, tabs, body);
  if (tab === 'stream') stream(body, s, mine, ctx, again);
  else if (tab === 'classwork') classwork(body, s, mine, again);
  else await people(body, s, ctx);
}

function stream(body, s, mine, ctx, again) {
  const who = s.professor_name || ctx.me.fullName;
  const info = h('div', { class: 'info-pop hidden' }, h('div', {}, h('b', {}, 'Teacher: '), who), h('div', {}, h('b', {}, 'Term: '), s.term_name),
    h('div', {}, h('b', {}, 'Course code: '), s.course_code), h('div', {}, h('b', {}, 'Students: '), String(s.student_count)));
  const banner = h('div', { class: 'banner' }, h('h1', {}, s.course_title), h('p', {}, s.name),
    h('button', { class: 'icon-btn info-btn', type: 'button', title: 'View class information', on: { click: () => info.classList.toggle('hidden') } }, icon('info')));
  banner.style.background = `linear-gradient(135deg, ${colorOf(s.id)}, #202124 160%)`;
  const upcoming = mine.filter(isOpen).sort((a, b) => new Date(a.end_at) - new Date(b.end_at)).slice(0, 3);
  const feed = mine.slice().sort((a, b) => new Date(postedAt(b)) - new Date(postedAt(a)));
  mount(body, banner, info, h('div', { class: 'stream-grid' },
    h('div', {},
      h('aside', { class: 'up-card' }, h('h4', {}, 'Class code'), h('div', { class: 'code-big mono' }, s.join_code),
        h('div', { class: 'row' }, h('button', { class: 'link-btn', type: 'button', on: { click: () => copyCode(s.join_code) } }, 'Copy'), h('button', { class: 'link-btn', type: 'button', on: { click: () => newCode(s, again) } }, 'Reset'))),
      h('aside', { class: 'up-card gap' }, h('h4', {}, 'Upcoming'),
        upcoming.length ? upcoming.map((e) => h('a', { class: 'up-item', on: { click: () => go(`#/c/${s.id}/e/${e.id}`) } }, h('small', {}, `Closes ${dShort(e.end_at)}`), h('b', {}, e.title)))
          : h('p', { class: 'small muted' }, 'No exams are open.'),
        h('a', { class: 'link-btn more', href: `#/c/${s.id}/classwork` }, 'View all'))),
    h('div', {},
      h('button', { class: 'compose', type: 'button', on: { click: () => go(`#/exam/new/${s.id}`) } }, avatar(ctx.me.fullName, 40), h('span', {}, 'Create a new exam for your class')),
      feed.length ? feed.map((e) => h('button', { class: 'feed-item', type: 'button', on: { click: () => go(`#/c/${s.id}/e/${e.id}`) } },
        examIco(e), h('div', { class: 'txt' }, h('b', {}, `You ${e.status === 'published' ? 'posted a new exam' : 'created a draft exam'}: ${e.title}`),
          h('small', {}, `${dShort(postedAt(e))}${e.status === 'published' ? ` · ${e.submitted_count} of ${s.student_count} submitted` : ''}`)), chip(e)))
        : h('div', { class: 'empty' }, h('h3', {}, 'This is where you post exams'), h('p', {}, 'Create an exam, publish it, and students in this class will see it here.')))));
}

function classwork(body, s, mine, again) {
  const topics = [...new Set(mine.map((e) => e.topic).filter(Boolean))].sort();
  const shown = mine.filter((e) => !topicFilter || (topicFilter === '__none' ? !e.topic : e.topic === topicFilter));
  const groups = new Map();
  for (const e of shown) { const k = e.topic || ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); }
  const order = [...groups.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
  const create = dropdown([icon('add', 18), 'Create'], [
    { label: 'Exam', run: () => go(`#/exam/new/${s.id}`) },
    { label: 'Import exam XML', run: async () => {
      const f = await pickFile('.xml,application/xml,text/xml'); if (!f) return;
      try { const r = await post('/api/professor/exams-import', { section_id: s.id, xml: await readFile(f) }); toast(`Imported ${r.questions} questions`, 'ok'); go(`#/exam/${r.id}`); } catch (e) { fail(e); }
    } },
  ]);
  const side = h('div', { class: 'topic-list' }, [['', 'All topics'], ...topics.map((t) => [t, t])].map(([v, l]) =>
    h('button', { type: 'button', class: topicFilter === v ? 'active' : '', on: { click: () => { topicFilter = v; classwork(body, s, mine, again); } } }, l)));
  mount(body, h('div', { class: 'row gap-b' }, create), h('div', { class: 'cw-grid' }, side, h('div', {}, order.length ? order.map((k) => [
    k ? h('h2', { class: 'topic-h' }, k) : (order.length > 1 ? h('h2', { class: 'topic-h' }, 'No topic') : null),
    groups.get(k).sort((a, b) => new Date(postedAt(b)) - new Date(postedAt(a))).map((e) => h('button', { class: 'work-row', type: 'button', on: { click: () => go(`#/c/${s.id}/e/${e.id}`) } },
      examIco(e), h('div', { class: 'grow' }, h('b', {}, e.title), h('div', { class: 'small muted' }, e.status === 'published' ? `Posted ${dShort(postedAt(e))}` : 'Draft, not visible to students')),
      h('div', { class: 'due' }, h('div', {}, `Closes ${dShort(e.end_at)}`), h('div', {}, e.status === 'published' ? `${e.submitted_count} submitted · ${s.student_count} assigned` : ''), chip(e)))),
  ]) : h('div', { class: 'empty' }, h('h3', {}, 'No classwork yet'), h('p', {}, 'Use Create to add your first exam.')))));
}

async function people(body, s, ctx) {
  const students = await get(`/api/professor/sections/${s.id}/students`);
  mount(body, h('h2', { class: 'people-h' }, 'Teachers'),
    h('div', { class: 'person' }, avatar(s.professor_name || ctx.me.fullName, 40), h('b', {}, s.professor_name || ctx.me.fullName)),
    h('h2', { class: 'people-h' }, 'Students', h('small', {}, `${students.length} student${students.length === 1 ? '' : 's'}`)),
    h('p', { class: 'small muted' }, 'Students join with the class code, or an administrator enrolls them.'),
    students.length ? students.map((x) => h('div', { class: 'person' }, avatar(x.full_name, 40), h('div', { class: 'grow' }, x.full_name), h('span', { class: 'muted small mono' }, x.student_no)))
      : h('div', { class: 'empty' }, h('h3', {}, 'No students yet'), h('p', {}, `Share the class code ${s.join_code}.`)));
}

// ---------------- exam page ----------------
export async function examPage(root, cid, eid, ctx) {
  const { sections, exams } = await loadAll();
  const s = sections.find((x) => x.id === cid), e = exams.find((x) => x.id === eid);
  if (!s || !e) { go('#/'); return; }
  ctx.setCrumb(s);
  const full = await get(`/api/professor/exams/${eid}`);
  const back = `#/c/${cid}/classwork`;
  const btn = (label, run, cls = 'secondary') => h('button', { class: `${cls} block`, type: 'button', on: { click: run } }, label);
  const published = e.status === 'published';
  mount(root, h('div', { class: 'cr-content' }, h('div', { class: 'exam-page' },
    h('div', {},
      h('h1', {}, examIco(e, 24), e.title),
      h('div', { class: 'exam-meta' }, h('span', {}, s.professor_name || ctx.me.fullName), h('span', {}, published ? `Posted ${dShort(postedAt(e))}` : 'Draft'), e.topic && h('span', {}, `Topic: ${e.topic}`)),
      h('div', { class: 'exam-meta' }, h('span', {}, 'Opens: ', h('b', {}, dLong(e.start_at))), h('span', {}, 'Closes: ', h('b', {}, dLong(e.end_at))),
        h('span', {}, 'Time limit: ', h('b', {}, `${e.duration_min} min`)), h('span', {}, 'Questions: ', h('b', {}, String(e.question_count)))),
      h('div', { class: 'exam-rule' }),
      h('div', { class: 'exam-instr' }, full.instructions || 'No instructions were provided.'),
      h('p', { class: 'back-link' }, h('a', { class: 'link-btn', href: back }, icon('chevronLeft', 18), 'Back to classwork'))),
    h('aside', { class: 'work-card' }, h('h3', {}, 'Exam status', chip(e)),
      h('div', { class: 'stat-line' }, h('span', {}, 'Assigned'), h('b', {}, String(s.student_count))),
      h('div', { class: 'stat-line' }, h('span', {}, 'In progress'), h('b', {}, String(e.live_count))),
      h('div', { class: 'stat-line' }, h('span', {}, 'Submitted'), h('b', {}, String(e.submitted_count))),
      h('div', { class: 'stack' },
        published && btn('Open live monitor', () => go(`#/live/${eid}`), ''),
        btn('View results', () => go(`#/results/${eid}`)),
        btn('Edit exam', () => go(`#/exam/${eid}`)),
        btn(published ? 'Unpublish' : 'Publish to class', async () => { try { await post(`/api/professor/exams/${eid}/publish`, { published: !published }); toast(published ? 'Unpublished' : 'Published to class', 'ok'); examPage(root, cid, eid, ctx); } catch (x) { fail(x); } }, published ? 'secondary' : ''),
        btn('Access codes', () => profViews.codes({ id: eid, title: e.title })),
        btn('Print papers', () => window.open(`/api/professor/exams/${eid}/print`, '_blank')),
        btn('Print answer keys', () => window.open(`/api/professor/exams/${eid}/print?key=1`, '_blank')),
        btn('Export XML', () => dl(`/api/professor/exams/${eid}/export`)),
        btn('Delete exam', async () => { if (await confirmBox('Delete exam', `Delete "${e.title}"?`, 'Delete')) { try { await del(`/api/professor/exams/${eid}`); go(back); } catch (x) { fail(x); } } }, 'secondary danger'))))));
}
