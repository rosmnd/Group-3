import { h, get, post, put, del, api, mount, clear, toast, fail, errText, formModal, modal, confirmBox, table, pill, btn, fmtDate, fmtMs, toLocalInput, pickFile, readFile } from './common.js';

const go = (hash) => { location.hash = hash; };
const dl = (url) => { window.location.href = url; };

export const profViews = {
  // ---------------- Exams ----------------
  async exams(root) {
    const rows = await get('/api/professor/exams');
    const body = rows.length ? table([
      { label: 'Exam', render: (r) => h('div', {}, h('b', {}, r.title), h('div', { class: 'muted small' }, `${r.course_code} ${r.section_name}`)) },
      { label: 'Window', render: (r) => h('span', { class: 'small' }, `${fmtDate(r.start_at)} to ${fmtDate(r.end_at)}`) },
      { label: 'Q', key: 'question_count' }, { label: 'Status', render: (r) => pill(r.status) },
      { label: 'Taking', render: (r) => `${r.live_count} / ${r.attempt_count}` },
      { label: '', right: true, render: (r) => h('div', { class: 'row' },
        btn('Edit', () => go(`#/exam/${r.id}`)),
        btn(r.status === 'published' ? 'Unpublish' : 'Publish', async () => { try { await post(`/api/professor/exams/${r.id}/publish`, { published: r.status !== 'published' }); profViews.exams(root); } catch (e) { fail(e); } }),
        btn('Codes', () => profViews.codes(r)),
        btn('Live', () => go(`#/live/${r.id}`), 'small'),
        btn('Results', () => go(`#/results/${r.id}`)),
        btn('Print', () => window.open(`/api/professor/exams/${r.id}/print`, '_blank')),
        btn('XML', () => dl(`/api/professor/exams/${r.id}/export`)),
        btn('Delete', async () => { if (await confirmBox('Delete exam', `Delete "${r.title}"?`, 'Delete')) { try { await del(`/api/professor/exams/${r.id}`); profViews.exams(root); } catch (e) { fail(e); } } }, 'small danger')) },
    ], rows) : h('p', { class: 'muted' }, 'No exams yet.');
    mount(root, h('div', { class: 'row' }, h('h1', { class: 'grow' }, 'Exams'),
      btn('Import exam XML', async () => {
        const sections = await get('/api/professor/sections');
        const f = await pickFile('.xml,application/xml,text/xml'); if (!f) return;
        formModal('Import into section', [{ name: 'section_id', label: 'Section', type: 'select', numeric: true, options: sections.map((s) => [s.id, `${s.course_code} ${s.name}`]) }],
          {}, async (v) => { const r = await post('/api/professor/exams-import', { section_id: v.section_id, xml: await readFile(f) }); toast(`Imported ${r.questions} questions`, 'ok'); go(`#/exam/${r.id}`); }, { submitLabel: 'Import' });
      }, 'secondary'),
      h('button', { type: 'button', on: { click: () => go('#/exam/new') } }, 'New exam')),
    h('div', { class: 'card' }, body));
  },

  // ---------------- Exam editor ----------------
  async examEditor(root, id) {
    const [sections, bank, exam] = await Promise.all([
      get('/api/professor/sections'), get('/api/professor/questions'), id === 'new' ? null : get(`/api/professor/exams/${id}`)]);
    const locked = exam && exam.attempt_count > 0;
    const now = new Date(), later = new Date(Date.now() + 86400000);
    const e = exam || { title: '', instructions: '', section_id: sections[0]?.id, start_at: now, end_at: later, duration_min: 30, passing_score: 60,
      max_tab_switches: 3, max_suspicion: 100, auto_action: 'submit', shuffle_questions: true, shuffle_options: true, question_ids: [] };
    const f = {};
    const inp = (name, label, props = {}) => (f[name] = h('input', { value: e[name] ?? '', ...props }), h('div', {}, h('label', {}, label), f[name]));
    f.section_id = h('select', { disabled: locked }, sections.map((s) => h('option', { value: s.id, selected: s.id === e.section_id }, `${s.course_code} ${s.name} (${s.term_name})`)));
    f.instructions = h('textarea', {}, e.instructions || '');
    f.auto_action = h('select', {}, [['submit', 'Auto-submit exam'], ['lock', 'Lock exam until proctor releases'], ['none', 'Warn and record only']].map(([v, l]) => h('option', { value: v, selected: v === e.auto_action }, l)));
    f.shuffle_questions = h('input', { type: 'checkbox', checked: e.shuffle_questions });
    f.shuffle_options = h('input', { type: 'checkbox', checked: e.shuffle_options });
    const chosen = new Set(e.question_ids);
    const list = h('div'), counter = h('span', { class: 'muted' });
    const topicSel = h('select', { on: { change: draw } }, [h('option', { value: '' }, 'All topics'), ...[...new Set(bank.map((q) => q.topic))].map((t) => h('option', { value: t }, t))]);
    function draw() {
      counter.textContent = `${chosen.size} selected, ${bank.filter((q) => chosen.has(q.id)).reduce((s, q) => s + Number(q.points), 0)} points`;
      mount(list, bank.filter((q) => !topicSel.value || q.topic === topicSel.value).map((q) => h('label', { class: 'check' },
        h('input', { type: 'checkbox', disabled: locked, checked: chosen.has(q.id), on: { change: (ev) => { ev.target.checked ? chosen.add(q.id) : chosen.delete(q.id); draw(); } } }),
        h('span', {}, `${q.prompt.slice(0, 90)} `, pill(q.type.replace('_', ' '), 'draft'), ' ', pill(q.difficulty, 'draft'), ` ${q.topic}`))));
    }
    draw();
    const err = h('div', { class: 'alert err hidden' });
    const save = async () => {
      const payload = {
        title: f.title.value, topic: f.topic.value || null, instructions: f.instructions.value, section_id: Number(f.section_id.value),
        start_at: new Date(f.start_at.value).toISOString(), end_at: new Date(f.end_at.value).toISOString(),
        duration_min: Number(f.duration_min.value), passing_score: Number(f.passing_score.value), max_tab_switches: Number(f.max_tab_switches.value),
        max_suspicion: Number(f.max_suspicion.value), auto_action: f.auto_action.value, shuffle_questions: f.shuffle_questions.checked,
        shuffle_options: f.shuffle_options.checked, question_ids: [...chosen],
      };
      try {
        if (exam) await put(`/api/professor/exams/${exam.id}`, payload); else await post('/api/professor/exams', payload);
        toast('Exam saved', 'ok'); go('#/exams');
      } catch (x) { err.textContent = errText(x); err.classList.remove('hidden'); }
    };
    e.start_at = toLocalInput(e.start_at); e.end_at = toLocalInput(e.end_at);
    mount(root, h('h1', {}, exam ? 'Edit exam' : 'New exam'), locked && h('div', { class: 'alert info' }, 'Students have started this exam. Section and questions are locked; you can still change schedule and rules.'),
      err, h('div', { class: 'card' },
        inp('title', 'Title', { maxlength: 200 }), inp('topic', 'Topic (groups the exam under Classwork)', { maxlength: 60, placeholder: 'e.g. Quizzes, Midterm' }), h('label', {}, 'Instructions'), f.instructions, h('label', {}, 'Section'), f.section_id,
        h('div', { class: 'row' },
          inp('start_at', 'Opens', { type: 'datetime-local' }), inp('end_at', 'Closes', { type: 'datetime-local' }),
          inp('duration_min', 'Duration (min)', { type: 'number', min: 1 }), inp('passing_score', 'Passing score (%)', { type: 'number', min: 0, max: 100 }))),
      h('div', { class: 'card' }, h('h3', {}, 'Anti-cheating & randomization'),
        h('div', { class: 'row' }, inp('max_tab_switches', 'Max tab switches', { type: 'number', min: 0 }), inp('max_suspicion', 'Auto-action suspicion score', { type: 'number', min: 1 }),
          h('div', {}, h('label', {}, 'When a limit is exceeded'), f.auto_action)),
        h('label', { class: 'check' }, f.shuffle_questions, 'Shuffle question order per student'),
        h('label', { class: 'check' }, f.shuffle_options, 'Shuffle answer options per student')),
      h('div', { class: 'card' }, h('div', { class: 'row' }, h('h3', { class: 'grow' }, 'Questions'), topicSel, counter), list,
        !bank.length && h('p', { class: 'muted' }, 'Your question bank is empty. Add questions first.')),
      h('div', { class: 'row' }, h('button', { type: 'button', on: { click: save } }, 'Save exam'), btn('Cancel', () => go('#/exams'), 'secondary')));
  },

  // ---------------- Codes ----------------
  async codes(exam) {
    const body = h('div');
    const load = async () => {
      const rows = await get(`/api/professor/exams/${exam.id}/codes`);
      mount(body, table([
        { label: 'Code', render: (r) => h('b', { class: 'mono' }, r.code) }, { label: 'Expires', render: (r) => fmtDate(r.expires_at) },
        { label: 'State', render: (r) => (r.revoked ? pill('revoked', 'bad') : new Date(r.expires_at) < new Date() ? pill('expired', 'draft') : pill('active', 'ok')) },
        { label: '', right: true, render: (r) => !r.revoked && btn('Revoke', async () => { await post(`/api/professor/exams/${exam.id}/codes/${r.id}/revoke`); load(); }, 'small danger') },
      ], rows, 'No codes yet.'));
    };
    modal(`Access codes: ${exam.title}`, h('div', {}, h('p', { class: 'muted small' }, 'Optional extra gate. If at least one active code exists, students must enter it to start this exam (for example a code you read out in the room). With no active code, enrolled students can start from Classwork. Codes never outlast the exam window.'),
      h('button', { type: 'button', on: { click: async () => { try { await post(`/api/professor/exams/${exam.id}/codes`, {}); load(); } catch (e) { fail(e); } } } }, 'Generate new code'), h('div', { class: 'gap' }, body)),
    [{ label: 'Close', kind: 'secondary', run: (c) => c() }], { wide: true });
    await load();
  },

  // ---------------- My classes (join codes) ----------------
  async classes(root) {
    const body = h('div');
    const load = async () => {
      const rows = await get('/api/professor/sections');
      mount(body, table([
        { label: 'Class', render: (r) => h('div', {}, h('b', {}, r.course_title), h('div', { class: 'muted small' }, `${r.course_code} · ${r.name} · ${r.term_name}`)) },
        { label: 'Class code', render: (r) => h('b', { class: 'mono' }, r.join_code) }, { label: 'Students', key: 'student_count' },
        { label: '', right: true, render: (r) => h('div', { class: 'row' },
          btn('Students', async () => { const s = await get(`/api/professor/sections/${r.id}/students`); modal(`Students: ${r.course_code} ${r.name}`, table([{ label: 'ID', key: 'student_no' }, { label: 'Name', key: 'full_name' }], s, 'No students yet.'), [{ label: 'Close', kind: 'secondary', run: (x) => x() }], { wide: true }); }),
          btn('New code', async () => { if (await confirmBox('New class code', 'The old code stops working for new students. Enrolled students are not affected.', 'Generate', 'primary')) { try { await post(`/api/professor/sections/${r.id}/reset-code`); toast('New code generated', 'ok'); load(); } catch (e) { fail(e); } } })) },
      ], rows, 'You are not assigned to any class yet. Ask an administrator.'));
    };
    mount(root, h('h1', {}, 'My classes'), h('p', { class: 'muted' }, 'Share a class code with your students. They enter it with + Add class to join. Their Student ID account is issued by an administrator.'), h('div', { class: 'card' }, body));
    await load();
  },

  // ---------------- Question bank ----------------
  async questions(root) {
    const filters = { topic: '', difficulty: '', type: '' };
    const body = h('div');
    const topics = await get('/api/professor/topics');
    const load = async () => {
      const qs = Object.entries(filters).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
      const rows = await get(`/api/professor/questions?${qs}`);
      mount(body, table([
        { label: 'Question', render: (r) => r.prompt.slice(0, 110) }, { label: 'Type', render: (r) => pill(r.type.replace('_', ' '), 'draft') },
        { label: 'Topic', key: 'topic' }, { label: 'Level', render: (r) => pill(r.difficulty, r.difficulty === 'hard' ? 'high' : r.difficulty === 'medium' ? 'medium' : 'low') }, { label: 'Pts', key: 'points' },
        { label: '', right: true, render: (r) => h('div', { class: 'row' }, btn('Edit', () => profViews.questionForm(r, load)),
          btn('Delete', async () => { if (await confirmBox('Delete question', 'Delete this question?', 'Delete')) { try { await del(`/api/professor/questions/${r.id}`); load(); } catch (e) { fail(e); } } }, 'small danger')) },
      ], rows, 'No questions match.'));
    };
    const sel = (key, label, opts) => h('select', { on: { change: (e) => { filters[key] = e.target.value; load(); } } }, [h('option', { value: '' }, label), ...opts.map(([v, l]) => h('option', { value: v }, l))]);
    mount(root, h('div', { class: 'row' }, h('h1', { class: 'grow' }, 'Question bank'),
      btn('Import XML', async () => { const f = await pickFile('.xml,application/xml,text/xml'); if (!f) return; try { const r = await post('/api/professor/questions/import', { xml: await readFile(f) }); toast(`Imported ${r.imported} questions`, 'ok'); load(); } catch (e) { fail(e); } }, 'secondary'),
      btn('Export XML', () => dl('/api/professor/questions/export'), 'secondary'),
      h('button', { type: 'button', on: { click: () => profViews.questionForm(null, load) } }, 'New question')),
    h('div', { class: 'card' }, h('div', { class: 'row' }, sel('topic', 'All topics', topics.map((t) => [t, t])),
      sel('difficulty', 'All levels', ['easy', 'medium', 'hard'].map((x) => [x, x])), sel('type', 'All types', [['multiple_choice', 'Multiple choice'], ['true_false', 'True/False'], ['identification', 'Identification'], ['short_answer', 'Short answer']])), body));
    await load();
  },

  questionForm(q, done) {
    const type = h('select', { on: { change: draw } }, [['multiple_choice', 'Multiple choice'], ['true_false', 'True / False'], ['identification', 'Identification'], ['short_answer', 'Short answer']]
      .map(([v, l]) => h('option', { value: v, selected: q?.type === v }, l)));
    const prompt = h('textarea', {}, q?.prompt || '');
    const topic = h('input', { value: q?.topic || 'general' });
    const diff = h('select', {}, ['easy', 'medium', 'hard'].map((d) => h('option', { value: d, selected: (q?.difficulty || 'medium') === d }, d)));
    const pts = h('input', { type: 'number', min: 0, step: 0.5, value: q?.points ?? 1 });
    const area = h('div'), err = h('div', { class: 'alert err hidden' });
    let opts = q?.type === 'multiple_choice' ? q.options.map((o) => ({ ...o })) : [{ id: 'o1', text: '' }, { id: 'o2', text: '' }, { id: 'o3', text: '' }, { id: 'o4', text: '' }];
    let correct = q?.type === 'multiple_choice' ? q.answer : 'o1';
    let tf = q?.type === 'true_false' ? q.answer : true;
    const accepted = h('textarea', { placeholder: 'One accepted answer per line' }, Array.isArray(q?.answer) ? q.answer.join('\n') : '');
    function draw() {
      const t = type.value;
      if (t === 'multiple_choice') {
        mount(area, h('label', {}, 'Options (select the correct one)'), opts.map((o, i) => h('div', { class: 'row' },
          h('input', { type: 'radio', name: 'correct', checked: o.id === correct, on: { change: () => { correct = o.id; } } }),
          h('input', { class: 'grow', value: o.text, placeholder: `Option ${i + 1}`, on: { input: (e) => { o.text = e.target.value; } } }),
          opts.length > 2 && btn('x', () => { opts = opts.filter((x) => x !== o); if (correct === o.id) correct = opts[0].id; draw(); }))),
        opts.length < 8 && btn('Add option', () => { opts.push({ id: `o${Date.now() % 100000}`, text: '' }); draw(); }));
      } else if (t === 'true_false') {
        mount(area, h('label', {}, 'Correct answer'), h('select', { on: { change: (e) => { tf = e.target.value === 'true'; } } }, [h('option', { value: 'true', selected: tf }, 'True'), h('option', { value: 'false', selected: !tf }, 'False')]));
      } else mount(area, h('label', {}, 'Accepted answers (case and punctuation ignored)'), accepted);
    }
    draw();
    modal(q ? 'Edit question' : 'New question', h('div', {}, err, h('label', {}, 'Type'), type, h('label', {}, 'Question'), prompt,
      h('div', { class: 'row' }, h('div', { class: 'grow' }, h('label', {}, 'Topic'), topic), h('div', {}, h('label', {}, 'Difficulty'), diff), h('div', {}, h('label', {}, 'Points'), pts)), area),
    [{ label: 'Cancel', kind: 'secondary', run: (c) => c() }, { label: 'Save', run: async (close) => {
      const t = type.value;
      const body = { type: t, prompt: prompt.value, topic: topic.value, difficulty: diff.value, points: Number(pts.value) };
      if (t === 'multiple_choice') { body.options = opts.map((o) => ({ id: o.id, text: o.text })); body.answer = correct; }
      else if (t === 'true_false') body.answer = tf;
      else body.answer = accepted.value.split('\n').map((s) => s.trim()).filter(Boolean);
      try { if (q) await put(`/api/professor/questions/${q.id}`, body); else await post('/api/professor/questions', body); close(); toast('Saved', 'ok'); done(); }
      catch (e) { err.textContent = errText(e); err.classList.remove('hidden'); }
    } }], { wide: true });
  },

  // ---------------- Live proctor dashboard ----------------
  async live(root, id) {
    let ws, poll, snap;
    const grid = h('div', { class: 'grid' }), ticker = h('div', { class: 'ticker' }), counts = h('div', { class: 'row' }), title = h('h1', { class: 'grow' }, 'Live monitor'), conn = h('span');
    const act = async (aid, action, label) => {
      if (action !== 'release' && !(await confirmBox(label, `${label} this student's exam?`, label))) return;
      try { await post(`/api/professor/attempts/${aid}/${action}`, {}); toast(`${label} done`, 'ok'); refresh(); } catch (e) { fail(e); }
    };
    function render() {
      title.textContent = `Live: ${snap.exam.title}`;
      mount(counts, Object.entries(snap.counts).map(([k, v]) => h('span', {}, pill(k, k), ` ${v}`)));
      mount(grid, snap.students.map((s) => h('div', { class: `tile ${s.status}` },
        h('div', { class: 'row' }, h('b', { class: 'grow' }, s.name), pill(s.status)),
        h('div', { class: 'muted small' }, `${s.studentNo}${s.ip ? ' · ' + s.ip : ''}`),
        h('div', { class: 'bar' }, h('i', { 'data-w': s.progress })),
        h('div', { class: 'small' }, `${s.answered}/${s.totalQuestions} answered (${s.progress}%)`),
        h('div', { class: 'small' }, `Elapsed ${fmtMs(s.elapsedSec * 1000)}${s.remainingMs != null ? ` · left ${fmtMs(s.remainingMs)}` : ''}`),
        h('div', { class: 'small' }, `Suspicion ${s.suspicion} · tab switches ${s.tabSwitches}`),
        s.reason && h('div', { class: 'small muted' }, s.reason.replace(/_/g, ' ')),
        s.attemptId && h('div', { class: 'row gap' },
          s.attemptStatus === 'in_progress' && btn('Lock', () => act(s.attemptId, 'lock', 'Lock')),
          s.attemptStatus === 'locked' && btn('Unlock', () => act(s.attemptId, 'unlock', 'Unlock')),
          s.attemptStatus !== 'submitted' && btn('Submit', () => act(s.attemptId, 'submit', 'Submit'), 'small danger'),
          s.sessionHeld && btn('Release session', () => act(s.attemptId, 'release', 'Release'))))));
      grid.querySelectorAll('i[data-w]').forEach((i) => { i.style.width = `${i.dataset.w}%`; }); // CSSOM is allowed by CSP
      mount(ticker, snap.events.map((e) => h('div', {}, h('span', { class: 'muted' }, new Date(e.at).toLocaleTimeString() + ' '), h('b', {}, e.name), ` ${e.type.replace(/_/g, ' ')} `, pill(e.severity), ` +${e.weight}`)));
    }
    async function refresh() { try { snap = await get(`/api/professor/exams/${id}/live`); render(); } catch (e) { if (e.status === 401) location.href = '/'; } }
    function connect() {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?role=staff&exam=${id}`);
      let t;
      ws.onopen = () => { conn.replaceChildren(pill('live', 'ok')); };
      ws.onmessage = (m) => {
        const d = JSON.parse(m.data);
        if (d.t === 'event') {
          if (snap) { snap.events.unshift({ at: d.at, name: d.name, type: d.type, severity: d.severity, weight: d.weight }); snap.events.length = Math.min(snap.events.length, 50); }
          if (d.enforced) toast(`${d.name}: ${d.enforced.replace(/_/g, ' ')}`, 'err');
        }
        clearTimeout(t); t = setTimeout(refresh, 250); // coalesce bursts
      };
      ws.onclose = () => { conn.replaceChildren(pill('polling', 'warn')); if (location.hash.includes('/live/')) setTimeout(connect, 3000); };
    }
    mount(root, h('div', { class: 'row' }, title, conn, btn('Back', () => go('#/exams'), 'secondary')), h('div', { class: 'card' }, counts),
      h('div', { class: 'card' }, h('h3', {}, 'Students'), grid), h('div', { class: 'card' }, h('h3', {}, 'Live event ticker'), ticker));
    await refresh(); connect();
    poll = setInterval(refresh, 5000); // fallback + keeps timers/idle states fresh
    root.dataset.cleanup = '1';
    root.cleanup = () => { clearInterval(poll); if (ws) { ws.onclose = null; ws.close(); } };
  },

  // ---------------- Results / analytics / incidents ----------------
  async results(root, id) {
    const exam = await get(`/api/professor/exams/${id}`);
    const pane = h('div'); let tab = 'results';
    const tabs = h('div', { class: 'tabs' });
    const views = {
      async results() {
        const r = await get(`/api/professor/exams/${id}/results`);
        mount(pane, h('div', { class: 'row' }, h('span', { class: 'muted grow' }, `Passing score: ${r.passing}%`), h('a', { class: 'btn small secondary', href: `/api/professor/exams/${id}/results?format=csv` }, 'Export CSV')),
          table([
            { label: 'Student', render: (x) => `${x.full_name} (${x.student_no})` }, { label: 'Status', render: (x) => pill(x.status) },
            { label: 'Score', render: (x) => (x.max_score != null ? `${x.final} / ${x.max_score} (${x.percent}%)${x.score_override != null ? ' *' : ''}` : '-') },
            { label: 'Result', render: (x) => (x.passed == null ? '' : x.passed ? pill('pass', 'ok') : pill('fail', 'bad')) },
            { label: 'Flags', render: (x) => `${x.suspicion} pts / ${x.tab_switches} tabs` },
            { label: '', right: true, render: (x) => x.status === 'submitted' && btn('Override', () => formModal('Override grade', [
              { name: 'score', label: `New score (max ${x.max_score}); empty clears override`, type: 'number', step: 0.5 }, { name: 'reason', label: 'Reason (audited)', required: true }],
            { score: x.score_override, reason: x.override_reason }, async (v) => { await put(`/api/professor/attempts/${x.id}/override`, v); toast('Override recorded', 'ok'); draw(); })) },
          ], r.rows, 'No attempts yet.'));
      },
      async analytics() {
        const a = await get(`/api/professor/exams/${id}/analytics`), s = a.summary, max = Math.max(1, ...a.distribution.map((b) => b.count));
        const dist = h('div', { class: 'bars' }, a.distribution.map((b) => h('div', { class: 'brow' }, h('span', {}, b.range), h('div', { class: 'bar' }, h('i', { 'data-w': (b.count / max) * 100 })), h('span', {}, b.count))));
        mount(pane, h('div', { class: 'stats' }, [['Submitted', s.submitted], ['Mean %', s.mean], ['Median %', s.median], ['Std dev', s.stdev], ['High', s.high], ['Low', s.low], ['Pass rate %', s.passRate]]
          .map(([l, v]) => h('div', { class: 'stat' }, h('b', {}, v), h('span', { class: 'muted' }, l)))),
        h('div', { class: 'card' }, h('h3', {}, 'Score distribution (%)'), dist),
        h('div', { class: 'card' }, h('h3', {}, 'Item analysis'), table([
          { label: 'Question', render: (q) => q.prompt.slice(0, 100) }, { label: 'Topic', key: 'topic' }, { label: 'Level', render: (q) => pill(q.difficulty, 'draft') },
          { label: 'Accuracy', render: (q) => (q.accuracy == null ? '-' : `${q.accuracy}%`) },
          { label: 'Choices', render: (q) => q.choices ? q.choices.map((c) => h('div', { class: 'small' }, `${c.correct ? '✔ ' : ''}${c.text}: ${c.count}`)) : '' },
        ], a.items)));
        pane.querySelectorAll('i[data-w]').forEach((i) => { i.style.width = `${i.dataset.w}%`; });
      },
      async incidents() {
        const list = await get(`/api/professor/exams/${id}/incidents`);
        mount(pane, h('div', { class: 'row' }, h('span', { class: 'muted grow' }, 'Chronological behavioral timeline per student, highest suspicion first.'),
          ['pdf', 'csv', 'xml'].map((f) => h('a', { class: 'btn small secondary', href: `/api/professor/exams/${id}/incidents?format=${f}` }, `Export ${f.toUpperCase()}`))),
        list.map((a) => h('div', { class: 'card' }, h('div', { class: 'row' }, h('h3', { class: 'grow' }, `${a.full_name} (${a.student_no})`), pill(a.status), pill(`${a.suspicion} pts`, a.suspicion >= 40 ? 'flagged' : 'low')),
          h('div', { class: 'small muted' }, `IP ${a.ip || '-'} · ${a.user_agent || '-'}`),
          a.events.length ? table([{ label: 'Time', render: (e) => new Date(e.created_at).toLocaleTimeString() }, { label: 'Event', render: (e) => e.type.replace(/_/g, ' ') },
            { label: 'Severity', render: (e) => pill(e.severity) }, { label: 'Weight', key: 'weight' }, { label: 'Detail', render: (e) => h('span', { class: 'mono small' }, Object.keys(e.detail || {}).length ? JSON.stringify(e.detail) : '') }], a.events)
            : h('p', { class: 'muted small' }, 'No events recorded.'))));
      },
    };
    async function draw() { mount(tabs, Object.keys(views).map((k) => h('button', { type: 'button', class: k === tab ? 'active' : '', on: { click: () => { tab = k; draw(); } } }, k[0].toUpperCase() + k.slice(1)))); try { await views[tab](); } catch (e) { fail(e); } }
    mount(root, h('div', { class: 'row' }, h('h1', { class: 'grow' }, exam.title), btn('Back', () => go('#/exams'), 'secondary')), tabs, pane);
    await draw();
  },

  // ---------------- Account ----------------
  async account(root, me) {
    const msg = h('div');
    const pwForm = () => formModal('Change password', [{ name: 'current', label: 'Current password', type: 'password', required: true }, { name: 'next', label: 'New password (min 10 chars)', type: 'password', required: true }], {},
      async (v) => { await post('/api/auth/password', v); location.href = '/'; });
    const setup2fa = async () => {
      try {
        const s = await post('/api/auth/2fa/setup');
        const code = h('input', { inputmode: 'numeric', maxlength: 6 });
        modal('Enable two-factor authentication', h('div', {}, h('p', {}, 'Add this key to an authenticator app (Google Authenticator, Authy, 1Password), then enter the 6-digit code.'),
          h('p', {}, h('b', { class: 'mono' }, s.secret)), h('p', { class: 'small muted mono' }, s.otpauth), h('label', {}, 'Code'), code),
        [{ label: 'Cancel', kind: 'secondary', run: (c) => c() }, { label: 'Verify & enable', run: async (c) => { try { await post('/api/auth/2fa/enable', { code: code.value }); c(); toast('2FA enabled', 'ok'); profViews.account(root, { ...me, totpEnabled: true }); } catch (e) { fail(e); } } }]);
      } catch (e) { fail(e); }
    };
    mount(root, h('h1', {}, 'Account'), msg, h('div', { class: 'card' }, h('p', {}, `${me.fullName} · ${me.email}`),
      h('div', { class: 'row' }, btn('Change password', pwForm, 'secondary'),
        me.totpEnabled ? btn('Disable 2FA', () => formModal('Disable 2FA', [{ name: 'password', label: 'Password', type: 'password', required: true }], {}, async (v) => { await post('/api/auth/2fa/disable', v); toast('2FA disabled', 'ok'); profViews.account(root, { ...me, totpEnabled: false }); }), 'secondary') : btn('Enable 2FA', setup2fa),
        btn('Sign out all devices', async () => { await post('/api/auth/logout-all'); location.href = '/'; }, 'secondary'))));
  },
};
