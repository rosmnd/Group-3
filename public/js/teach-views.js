// Teacher-facing Classroom views: class grid, class page (Stream / Classwork / People), exam page, calendar.
import { h, get, post, put, del, mount, toast, fail, confirmBox, formModal, pickFile, readFile } from './common.js';
import { icon } from './icons.js';
import { avatar, colorOf, kebab, dropdown } from './ui.js';
import { profViews } from './prof-views.js';

const go = (hash) => { location.hash = hash; };
const requestCreateExam = (sectionId) => window.dispatchEvent(new CustomEvent('atlas:create-exam', { detail: { sectionId } }));
const dl = (url) => { window.location.href = url; };
const dShort = (d) => new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const dLong = (d) => new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const isOpen = (e) => e.status === 'published' && new Date(e.end_at) > new Date();
const chip = (e) => h('span', { class: `chip ${e.status === 'published' ? 'assigned' : ''}` }, e.status === 'published' ? 'Published' : 'Draft');
const examIco = (e, size = 20) => h('div', { class: `round-ico ${e.status === 'draft' ? 'wait' : ''}` }, icon('exam', size));
const postedAt = (e) => e.published_at || e.created_at;
const themeClass = (s) => {
  const map = {
    '#51aeb6': 'theme-teal',
    '#4f78c4': 'theme-blue',
    '#7c63b7': 'theme-purple',
    '#c47a3a': 'theme-amber',
    '#b95d78': 'theme-rose',
  };
  return map[String(s.theme_color || '').toLowerCase()] || 'theme-teal';
};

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

async function addSection(again) {
  try {
    const [terms, courses] = await Promise.all([get('/api/professor/terms'), get('/api/professor/courses')]);
    if (!terms.length || !courses.length) { fail(new Error('No terms or courses are available. Ask an administrator to add one first.')); return; }
    formModal('Add section', [
      { name: 'term_id', label: 'Academic term', type: 'select', numeric: true,
        options: terms.map((term) => [term.id, `${term.academic_year ? term.academic_year + ' · ' : ''}${term.name}`]) },
      { name: 'course_id', label: 'Existing course (leave blank for a new course)', type: 'select', numeric: true,
        options: [['', 'Create a new course'], ...courses.map((course) => [course.id, `${course.code} · ${course.title}`])] },
      { name: 'new_course_code', label: 'New course code', placeholder: 'Example: IT 108' },
      { name: 'new_course_title', label: 'New course title', placeholder: 'Example: Information Assurance and Security' },
      { name: 'name', label: 'Section name', required: true, placeholder: 'Example: BSIT 3D', maxLength: 40 },
      { name: 'theme_color', label: 'Card & workspace color', type: 'color', value: undefined },
      { name: 'background_pattern', label: 'Background pattern', type: 'select',
        options: [['grid','ATLAS grid'],['mesh','Mesh'],['rings','Rings'],['waves','Waves']] },
    ], { theme_color: '#51aeb6', background_pattern: 'grid' }, async (values) => {
      if (!values.course_id) delete values.course_id;
      await post('/api/professor/sections', values);
      toast('Section added', 'ok');
      again();
    }, { submitLabel: 'Add section', wide: false });
  } catch (e) { fail(e); }
}

async function customizeSection(s, again) {
  formModal('Customize section', [
    { name: 'theme_color', label: 'Card & workspace color', type: 'color' },
    { name: 'background_pattern', label: 'Background pattern', type: 'select',
      options: [['grid','ATLAS grid'],['mesh','Mesh'],['rings','Rings'],['waves','Waves']] },
  ], { theme_color: s.theme_color || '#51aeb6', background_pattern: s.background_pattern || 'grid' },
  async (values) => {
    await put(`/api/professor/sections/${s.id}/appearance`, values);
    toast('Section appearance updated', 'ok');
    again();
  }, { submitLabel: 'Apply appearance' });
}

// ---------------- home: grid of classes ----------------
let liveOpen = false;
let academicYearFilter = localStorage.getItem('atlas-prof-academic-year') || '';
let classSearch = '';
let archiveFilter = 'all';
export async function home(root, ctx) {
  ctx.setCrumb(null);
  const { sections, exams } = await loadAll();
  const summary = await get(`/api/professor/dashboard/summary${academicYearFilter ? `?academicYear=${encodeURIComponent(academicYearFilter)}` : ''}`);
  const flagAnalytics = await get(`/api/professor/analytics/flags${academicYearFilter ? `?academicYear=${encodeURIComponent(academicYearFilter)}` : ''}`);
  const live = exams.filter((e) => e.live_count > 0);
  const again = () => home(root, ctx);

  const academicYears = [...new Set(sections.map((s) => s.academic_year).filter(Boolean))].sort();
  const filteredSections = sections.filter((s) => {
    const archived = s.end_date ? new Date(s.end_date).getTime() < Date.now() : false;
    const archiveMatch = archiveFilter === 'all' || (archiveFilter === 'archived' ? archived : !archived);
    const searchMatch = !classSearch || `${s.course_title} ${s.course_code} ${s.name} ${s.join_code} ${s.academic_year || ''}`.toLowerCase().includes(classSearch.toLowerCase());
    return (!academicYearFilter || s.academic_year === academicYearFilter) && archiveMatch && searchMatch;
  });
  const cards = filteredSections.map((s) => {
    const next = exams.filter((e) => e.section_id === s.id && isOpen(e)).sort((a, b) => new Date(a.end_at) - new Date(b.end_at))[0];
    const archived = s.end_date ? new Date(s.end_date).getTime() < Date.now() : false;
    return h('article', { class: `cls-card atlas-section-card ${themeClass(s)} pattern-${s.background_pattern || 'grid'} ${archived ? 'archived' : ''}` },
      h('div', { class: 'atlas-card-accent' },
        h('span', { class: 'atlas-card-monogram', 'aria-hidden': 'true' }, (s.course_code || s.course_title || 'A').slice(0, 1)),
        h('div', { class: 'atlas-card-shapes', 'aria-hidden': 'true' })),
      h('a', { class: 'atlas-card-heading', href: `#/c/${s.id}` },
        h('span', { class: 'atlas-card-code' }, s.course_code),
        h('h3', {}, s.course_title),
        h('p', {}, `${s.name} · ${s.academic_year || s.term_name || 'Academic year not set'}`)),
      h('div', { class: 'cls-body atlas-card-body' },
        h('div', { class: 'atlas-card-meta' },
          h('span', {}, h('b', {}, String(s.student_count)), ` student${s.student_count === 1 ? '' : 's'}`),
          h('span', {}, 'Class code ', h('b', { class: 'mono' }, s.join_code))),
        next
          ? h('div', { class: 'atlas-next-exam' }, h('span', { class: 'atlas-meta-label' }, 'Next exam'),
            h('a', { href: `#/c/${s.id}/e/${next.id}` }, next.title),
            h('span', { class: 'small muted' }, `Closes ${dShort(next.end_at)}`))
          : h('div', { class: 'atlas-next-exam empty-next' }, h('span', { class: 'atlas-meta-label' }, 'Next exam'), h('span', { class: 'muted' }, 'No upcoming exams')),
        archived && h('span', { class: 'pill draft' }, 'Archived')),
      h('div', { class: 'cls-foot' },
        h('button', { class: 'icon-btn', type: 'button', title: 'People', on: { click: () => go(`#/c/${s.id}/people`) } }, icon('people', 20)),
        h('button', { class: 'icon-btn', type: 'button', title: 'Classwork', on: { click: () => go(`#/c/${s.id}/classwork`) } }, icon('folder', 20)),
        kebab([
          { label: 'Copy class code', run: () => copyCode(s.join_code) },
          { label: 'New class code', run: () => newCode(s, again) },
          { label: 'Customize card & background', run: () => customizeSection(s, again) },
          { label: s.join_open ? 'Close class joins' : 'Open class joins', run: async () => {
            try { await post(`/api/professor/sections/${s.id}/join-state`, { open: !s.join_open }); toast(s.join_open ? 'Class joins closed' : 'Class joins opened', 'ok'); again(); } catch (e) { fail(e); }
          } },
        ])));
  });
  const flagSummary = flagAnalytics.summary || {};
  const flagTotals = h('div', { class: 'stats flag-summary-stats' },
    [['Attempts', flagSummary.total_attempts || 0, ''], ['Flagged / Caught', flagSummary.flagged_attempts || 0, 'flagged'],
      ['Locked', flagSummary.locked_attempts || 0, 'locked'], ['Completed / Submitted', flagSummary.submitted_attempts || 0, 'submitted']]
      .map(([label, count, tone]) => h('div', { class: `stat ${tone ? `stat-${tone}` : ''}` },
        h('b', {}, count), h('span', { class: 'muted' }, label))));
  const academicYearRows = flagAnalytics.byAcademicYear || [];
  const sectionRows = flagAnalytics.bySection || [];

  mount(root,
    h('div', { class: 'atlas-dashboard-heading' },
      h('div', {}, h('h1', {}, 'Professor dashboard'), h('p', { class: 'muted' }, 'Monitor classes, submissions, and exam activity.')),
      academicYears.length && h('select', { class: 'atlas-dashboard-year', 'aria-label':'Academic year', on: { change: (e) => { academicYearFilter = e.target.value; localStorage.setItem('atlas-prof-academic-year', academicYearFilter); again(); } } },
        [h('option', { value: '', selected: !academicYearFilter }, 'All academic years'), ...academicYears.map((year) => h('option', { value: year, selected: academicYearFilter === year }, year))])),
    h('div', { class: 'stats' },
      [['Exams', summary.summary.totalExams], ['Active sections', summary.summary.activeSections], ['Enrolled students', summary.summary.enrolledStudents],
       ['Active attempts', summary.summary.activeAttempts], ['Flagged', summary.summary.flaggedAttempts], ['Locked', summary.summary.lockedAttempts]]
        .map(([l,v]) => h('div', { class: 'stat' }, h('b', {}, v), h('span', { class: 'muted' }, l)))),
    h('div', { class: 'card step3-flag-summary' },
      h('h3', {}, `Flagged & anti-cheat analytics · ${academicYearFilter || 'All academic years'}`),
      h('p', { class: 'muted small' }, `Flagged counts use the configured suspicion threshold (${flagAnalytics.flagThreshold ?? '—'}) or a recorded enforcement rule. Review event details; a flag alone is not proof of misconduct.`),
      flagTotals,
      h('h4', {}, 'By academic year'),
      academicYearRows.length ? academicYearRows.map((r) => h('div', { class: 'flag-analytics-row' },
        h('b', { class: 'grow' }, r.academic_year || r.term_name || 'Academic year not set'),
        h('span', {}, `${r.total_attempts} attempts`),
        h('span', { class: 'pill flagged' }, `${r.flagged_attempts} flagged`),
        h('span', { class: 'pill locked' }, `${r.locked_attempts} locked`)))
        : h('p', { class: 'muted small' }, 'No attempt data for this academic year.'),
      h('h4', {}, 'By section'),
      sectionRows.length ? sectionRows.map((r) => h('div', { class: 'flag-analytics-row' },
        h('b', { class: 'grow' }, `${r.course_code ? r.course_code + ' · ' : ''}${r.section_name}`),
        h('span', { class: 'muted small' }, r.academic_year || r.term_name || 'Academic year not set'),
        h('span', {}, `${r.total_attempts} attempts`),
        h('span', { class: 'pill flagged' }, `${r.flagged} flagged`),
        h('span', { class: 'pill locked' }, `${r.locked} locked`)))
        : h('p', { class: 'muted small' }, 'No section activity in this scope.')),
    h('div', { class: 'tiles' }, h('button', { class: 'tile-btn', type: 'button', on: { click: () => { liveOpen = !liveOpen; again(); } } },
      `Live now${live.length ? ` (${live.length})` : ''}`, icon(liveOpen ? 'expandLess' : 'expandMore', 20))),
    liveOpen && h('div', { class: 'due-list' }, live.length ? live.map((e) => h('div', { class: 'due-row', on: { click: () => go(`#/live/${e.id}`) } },
      examIco(e), h('div', { class: 'grow' }, h('b', {}, e.title), h('div', { class: 'small muted' }, `${e.course_code} ${e.section_name} · ${e.live_count} taking now`)), h('span', { class: 'pill online' }, 'Monitor')))
      : h('p', { class: 'muted' }, 'No exams are being taken right now.')),
    h('section', { class: 'panel' },
      h('div', { class: 'panel-head atlas-classes-head' },
        h('div', {}, h('h2', {}, 'Classes'), h('p', { class: 'muted small' }, `${filteredSections.length} section${filteredSections.length === 1 ? '' : 's'} shown`)),
        h('div', { class: 'atlas-class-filters' },
          h('input', { type: 'search', 'aria-label': 'Search classes', placeholder: 'Search subject, section, or code',
            value: classSearch, on: { input: (e) => { classSearch = e.target.value; again(); } } }),
          h('select', { 'aria-label': 'Class status', on: { change: (e) => { archiveFilter = e.target.value; again(); } } },
            [['active','Active'],['archived','Archived'],['all','All']].map(([value,label]) => h('option', { value, selected: archiveFilter === value }, label)))) ,
        h('button', { class: 'link-btn atlas-add-section', type: 'button', on: { click: () => addSection(again) } }, icon('add', 18), 'Add section')),
      filteredSections.length ? h('div', { class: 'cards' }, cards)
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
  const header = h('section', { class: `atlas-class-header ${themeClass(s)} pattern-${s.background_pattern || 'grid'}` },
    h('div', { class: 'atlas-class-heading' },
      h('span', { class: 'atlas-card-code' }, s.course_code),
      h('div', {}, h('h1', {}, s.course_title), h('p', {}, `${s.name} · ${s.academic_year || s.term_name || 'Academic year not set'}`))),
    h('div', { class: 'atlas-class-actions' },
      h('button', { class: 'secondary', type: 'button', on: { click: () => copyCode(s.join_code) } }, 'Copy class code'),
      h('button', { type: 'button', on: { click: () => requestCreateExam(s.id) } }, icon('add', 18), 'Create exam')));
  const upcoming = mine.filter(isOpen).sort((a, b) => new Date(a.end_at) - new Date(b.end_at)).slice(0, 3);
  const feed = mine.slice().sort((a, b) => new Date(postedAt(b)) - new Date(postedAt(a)));
  mount(body, header, info, h('div', { class: 'stream-grid atlas-workspace-grid' },
    h('div', {},
      h('aside', { class: 'up-card' }, h('h4', {}, 'Class code'), h('div', { class: 'code-big mono' }, s.join_code),
        h('div', { class: 'small muted' }, s.academic_year ? `Academic year: ${s.academic_year} · ` : '', s.join_open ? 'Joins open' : 'Joins closed'),
        h('div', { class: 'row' }, h('button', { class: 'link-btn', type: 'button', on: { click: () => copyCode(s.join_code) } }, 'Copy'),
          h('button', { class: 'link-btn', type: 'button', on: { click: () => newCode(s, again) } }, 'Reset'),
          h('button', { class: 'link-btn', type: 'button', on: { click: async () => { try { await post(`/api/professor/sections/${s.id}/join-state`, { open: !s.join_open }); toast(s.join_open ? 'Class joins closed' : 'Class joins opened', 'ok'); again(); } catch (e) { fail(e); } } } }, s.join_open ? 'Close joins' : 'Open joins'))),
      h('aside', { class: 'up-card gap' }, h('h4', {}, 'Upcoming'),
        upcoming.length ? upcoming.map((e) => h('a', { class: 'up-item', on: { click: () => go(`#/c/${s.id}/e/${e.id}`) } }, h('small', {}, `Closes ${dShort(e.end_at)}`), h('b', {}, e.title)))
          : h('p', { class: 'small muted' }, 'No exams are open.'),
        h('a', { class: 'link-btn more', href: `#/c/${s.id}/classwork` }, 'View all'))),
    h('div', {},
      h('div', { class: 'atlas-activity-header' },
        h('div', {}, h('h2', {}, 'Class activity'), h('p', { class: 'muted small' }, 'Exams, drafts, and published work')),
        h('button', { class: 'secondary', type: 'button', on: { click: () => go(`#/c/${s.id}/classwork`) } }, 'Open classwork')),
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
    { label: 'Exam', run: () => requestCreateExam(s.id) },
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
