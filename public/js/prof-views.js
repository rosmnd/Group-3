import { kebab } from './ui.js';
import { h, get, post, put, del, api, mount, clear, toast, fail, errText, formModal, modal, confirmBox, table, pill, btn, fmtDate, fmtMs, toLocalInput, pickFile, readFile, loadingPanel, emptyPanel } from './common.js';

const go = (hash) => { location.hash = hash; };
const dl = (url) => { window.location.href = url; };
const requestCreateExam = () => window.dispatchEvent(new CustomEvent('atlas:create-exam'));
const QUESTION_TYPES = [
  ['true_false', 'True or False'],
  ['multiple_choice', 'Multiple Choice'],
  ['identification', 'Identification'],
  ['grid', 'Grid Type'],
  ['matching', 'Matching Type'],
  ['coding', 'Coding / Console'],
  ['paragraph', 'Paragraph / Essay'],
  ['flowchart', 'Flowchart'],
  ['fill_blanks', 'Fill-in-the-Blanks'],
  ['short_answer', 'Short Answer'],
  ['ordering', 'Ordering / Sequencing'],
  ['enumeration', 'Enumeration'],
];
const romanNumeral = (number) => {
  const values = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let value = number, result = '';
  for (const [amount, numeral] of values) while (value >= amount) { result += numeral; value -= amount; }
  return `${result}.`;
};

export const profViews = {
  // ---------------- Exams ----------------
  async exams(root) {
    mount(root, loadingPanel('Loading exams and section context...'));
    const [rows, sections] = await Promise.all([get('/api/professor/exams'), get('/api/professor/sections')]);
    const academicYears = [...new Set([...rows.map((r) => r.academic_year), ...sections.map((s) => s.academic_year)].filter(Boolean))].sort();
    let academicYearFilter = localStorage.getItem('atlas-prof-academic-year') || '';
    let sectionFilter = localStorage.getItem('atlas-prof-section') || '';
    let subjectFilter = '';
    let searchQuery = '';
    let searchDraft = '';
    const body = h('div');
    const draw = () => {
      const visibleRows = rows.filter((r) => (!academicYearFilter || r.academic_year === academicYearFilter) &&
        (!sectionFilter || r.section_id === Number(sectionFilter)) &&
        (!subjectFilter || r.course_code === subjectFilter) &&
        (!searchQuery || `${r.title} ${r.course_code} ${r.course_title || ''} ${r.section_name} ${r.academic_year || ''}`.toLowerCase().includes(searchQuery.toLowerCase())));
      mount(body, visibleRows.length ? table([
      { label: 'Exam', render: (r) => h('div', {}, h('b', {}, r.title), h('div', { class: 'muted small' },
        `${r.academic_year || 'Academic year not set'} · ${r.course_code}${r.course_title ? ` — ${r.course_title}` : ''} · Section ${r.section_name}`)) },
      { label: 'Window', render: (r) => h('span', { class: 'small' }, `${fmtDate(r.start_at)} to ${fmtDate(r.end_at)}`) },
      { label: 'Q', key: 'question_count' }, { label: 'Status', render: (r) => pill(r.status) },
      { label: 'Taking', render: (r) => `${r.live_count} / ${r.attempt_count}` },
      { label: '', right: true, render: (r) => h('div', { class: 'row actions' },
        btn('Live', () => go(`#/live/${r.id}`), 'small'),
        btn('Results', () => go(`#/results/${r.id}`)),
        btn('Edit', () => go(`#/exam/${r.id}`)),
        kebab([
          { label: r.status === 'published' ? 'Unpublish' : 'Publish', run: async () => { try { await post(`/api/professor/exams/${r.id}/publish`, { published: r.status !== 'published' }); profViews.exams(root); } catch (e) { fail(e); } } },
          { label: 'Access codes', run: () => profViews.codes(r) },
          { label: 'Print papers', run: () => window.open(`/api/professor/exams/${r.id}/print`, '_blank') },
          { label: 'Export XML', run: () => dl(`/api/professor/exams/${r.id}/export`) },
          { label: 'Delete', danger: true, run: async () => { if (await confirmBox('Delete exam', `Delete "${r.title}"?`, 'Delete')) { try { await del(`/api/professor/exams/${r.id}`); profViews.exams(root); } catch (e) { fail(e); } } } },
        ])) },
      ], visibleRows) : h('p', { class: 'muted' }, 'No exams match the selected filters.'));
    };
    mount(root, h('div', { class: 'row' }, h('h1', { class: 'grow' }, 'Exams'),
      btn('Import exam XML', async () => {
        const sections = await get('/api/professor/sections');
        const f = await pickFile('.xml,application/xml,text/xml'); if (!f) return;
        formModal('Import into section', [{ name: 'section_id', label: 'Section', type: 'select', numeric: true, options: sections.map((s) => [s.id, `${s.course_code} ${s.name}`]) }],
          {}, async (v) => { const r = await post('/api/professor/exams-import', { section_id: v.section_id, xml: await readFile(f) }); toast(`Imported ${r.questions} questions`, 'ok'); go(`#/exam/${r.id}`); }, { submitLabel: 'Import' });
      }, 'secondary'),
      h('button', { type: 'button', 'data-template-upload': true, class: 'secondary', on: { click: async () => {
        const sections = await get('/api/professor/sections');
        const f = await pickFile('.json,.csv,.txt,.xml,application/json,text/csv,text/xml');
        if (!f) return;
        const text = await readFile(f);
        const format = f.name.toLowerCase().endsWith('.csv') ? 'csv' : f.name.toLowerCase().endsWith('.xml') ? 'xml' : f.name.toLowerCase().endsWith('.json') ? 'json' : 'text';
        try {
          const extracted = await post('/api/professor/templates/extract', { format, data:text });
          const ta = h('textarea', { class:'code', rows:18 }, JSON.stringify(extracted.questions,null,2));
          const sectionSel = h('select', {}, sections.map((s)=>h('option',{value:s.id},`${s.course_code} ${s.name}`)));
          modal('Review extracted exam questions', h('div',{},
            h('p',{class:'muted small'},`Extracted ${extracted.extracted} questions. Edit the JSON before saving.`),
            h('label',{},'Section'),sectionSel,h('label',{},'Question JSON'),ta),
          [{label:'Save as question bank',kind:'secondary',run:async(c)=>{try{let questions=JSON.parse(ta.value);await post('/api/professor/templates/save',{section_id:null,questions});toast('Template questions saved','ok');c();profViews.exams(root);}catch(e){fail(e);}}},
           {label:'Save as draft exam',run:async(c)=>{try{let questions=JSON.parse(ta.value);const now=new Date(),later=new Date(Date.now()+3600000);const r=await post('/api/professor/templates/save',{section_id:Number(sectionSel.value),create_exam:true,title:'Imported templated exam',instructions:'',start_at:now,end_at:later,duration_min:30,passing_score:60,questions});toast(`Imported ${r.imported} questions`,'ok');c();go(`#/exam/${r.examId}`);}catch(e){fail(e);}}}],{wide:true});
        } catch(e){fail(e);}
      } } }, 'Upload exam template'),
      h('button', { type: 'button', on: { click: requestCreateExam } }, 'Create exam')),
    h('div', { class: 'card' },
      h('div', { class: 'row' },
        h('select', { 'aria-label': 'Academic year', on: { change: (e) => { academicYearFilter = e.target.value; localStorage.setItem('atlas-prof-academic-year', academicYearFilter); draw(); } } },
          [h('option', { value: '', selected: !academicYearFilter }, 'All academic years'), ...academicYears.map((year) => h('option', { value: year, selected: academicYearFilter === year }, year))]),
        h('select', { 'aria-label': 'Section', on: { change: (e) => { sectionFilter = e.target.value; localStorage.setItem('atlas-prof-section', sectionFilter); draw(); } } },
          [h('option', { value: '', selected: !sectionFilter }, 'All sections'), ...sections.map((s) => h('option', { value: s.id, selected: sectionFilter === String(s.id) }, `${s.course_code} ${s.name}${s.academic_year ? ` · ${s.academic_year}` : ''}`))]),
        h('select', { 'aria-label': 'Subject or course', on: { change: (e) => { subjectFilter = e.target.value; draw(); } } },
          [h('option', { value: '' }, 'All subjects / courses'), ...[...new Map(rows.filter((r) => r.course_code).map((r) => [r.course_code, `${r.course_code}${r.course_title ? ` · ${r.course_title}` : ''}`])).entries()]
            .sort(([a], [b]) => a.localeCompare(b)).map(([code, label]) => h('option', { value: code }, label))]),
        h('input', { class: 'exam-search', type: 'search', 'aria-label': 'Search exams', placeholder: 'Search exams, courses, sections', value: searchDraft,
          on: { input: (e) => { searchDraft = e.target.value; }, keydown: (e) => { if (e.key === 'Enter') { searchQuery = searchDraft.trim(); draw(); } } } }),
        btn('Search', () => { searchQuery = searchDraft.trim(); draw(); }, 'small secondary'),
        btn('Clear', () => { searchDraft = ''; searchQuery = ''; draw(); }, 'small secondary'),
      ), body));
    draw();
  },

  // ---------------- Exam editor ----------------
  async examEditor(root, id, presetSection) {
    mount(root, loadingPanel(id === 'new' ? 'Preparing a new exam...' : 'Loading exam settings...'));
    const [sections, bank, exam] = await Promise.all([
      get('/api/professor/sections'), get('/api/professor/questions'), id === 'new' ? null : get(`/api/professor/exams/${id}`)]);
    const locked = exam && exam.attempt_count > 0;
    const now = new Date(), later = new Date(Date.now() + 86400000);
    const e = exam || { title: '', topic: sessionStorage.getItem('atlas-new-exam-topic') || '', instructions: '',
      section_id: sections.find((s) => s.id === Number(presetSection))?.id ?? sections[0]?.id, start_at: now, end_at: later,
      duration_min: 30, passing_score: 60, max_tab_switches: 3, max_suspicion: 100, auto_action: 'submit',
      shuffle_questions: true, shuffle_options: true, score_release_mode: 'manual', question_ids: [], parts: ['I.'], question_parts: {} };
    if (!exam) e.title = sessionStorage.getItem('atlas-new-exam-title') || '';
    const parts = Array.isArray(e.parts) && e.parts.length ? [...e.parts] : ['I.'];
    const chosen = new Set(e.question_ids || []);
    const questionParts = new Map(Object.entries(e.question_parts || {}).map(([qid, part]) => [Number(qid), part]));
    for (const qid of chosen) if (!questionParts.has(qid)) questionParts.set(qid, parts[0]);
    const f = {};
    const inp = (name, label, props = {}) => (f[name] = h('input', { value: e[name] ?? '', ...props }), h('div', {}, h('label', {}, label), f[name]));
    f.section_id = h('select', { disabled: locked }, sections.map((s) => h('option', { value: s.id, selected: s.id === e.section_id }, `${s.course_code} ${s.name} (${s.term_name})`)));
    f.instructions = h('textarea', {}, e.instructions || '');
    f.auto_action = h('select', {}, [['submit', 'Auto-submit exam'], ['lock', 'Lock exam until proctor releases'], ['none', 'Warn and record only']].map(([v, l]) => h('option', { value: v, selected: v === e.auto_action }, l)));
    f.score_release_mode = h('select', {}, [
      ['manual', 'Manual release by professor'],
      ['automatic_after_submission', 'Release automatically after submission'],
    ].map(([v, l]) => h('option', { value: v, selected: v === (e.score_release_mode || 'manual') }, l)));
    f.shuffle_questions = h('input', { type: 'checkbox', checked: e.shuffle_questions });
    f.shuffle_options = h('input', { type: 'checkbox', checked: e.shuffle_options });
    const initialDurationMin = Number(e.duration_min || 30);
    f.duration_hours = h('input', { type: 'number', min: 0, max: 10, value: Math.floor(initialDurationMin / 60) });
    f.duration_minutes = h('input', { type: 'number', min: 0, max: 59, value: initialDurationMin % 60 });
    const list = h('div'), counter = h('span', { class: 'muted' });
    function draw() {
      counter.textContent = `${chosen.size} selected, ${bank.filter((q) => chosen.has(q.id)).reduce((s, q) => s + Number(q.points), 0)} points`;
      mount(list, parts.map((part, partIndex) => {
        const questions = bank.filter((q) => chosen.has(q.id) && questionParts.get(q.id) === part);
        const questionRows = questions.map((q) => {
          const moveTo = h('select', { class: 'exam-part-move', 'aria-label': `Move ${q.prompt.slice(0, 60)} to part`,
            disabled: locked, on: { change: (event) => { questionParts.set(q.id, event.target.value); draw(); } } },
          parts.map((name) => h('option', { value: name, selected: questionParts.get(q.id) === name }, name)));
          const editQuestion = btn('Edit', () => profViews.questionForm(q, async () => {
            const fresh = await get('/api/professor/questions');
            bank.splice(0, bank.length, ...fresh);
            draw();
          }), 'small secondary');
          const removeQuestion = btn('Remove from exam', () => {
            chosen.delete(q.id);
            questionParts.delete(q.id);
            draw();
          }, 'small secondary');
          editQuestion.disabled = !!locked;
          removeQuestion.disabled = !!locked;
          return h('div', { class: 'exam-part-question' },
            h('div', { class: 'grow' }, h('b', {}, q.prompt), h('div', { class: 'small muted' }, `${q.type.replace(/_/g, ' ')} · ${q.points} point${Number(q.points) === 1 ? '' : 's'} · ${q.topic}`)),
            h('div', { class: 'row exam-part-actions' },
              moveTo,
              editQuestion,
              removeQuestion));
        });
        const addQuestion = btn('Add question', () => profViews.questionForm(null, async (created) => {
          const fresh = await get('/api/professor/questions');
          bank.splice(0, bank.length, ...fresh);
          if (created?.id) {
            chosen.add(created.id);
            questionParts.set(created.id, part);
          }
          draw();
        }), 'small');
        addQuestion.disabled = !!locked;
        const removePart = btn('Remove empty part', () => {
          if (parts.length === 1 || questions.length) return;
          const previousParts = [...parts];
          parts.splice(partIndex, 1);
          for (const qid of chosen) {
            const previousIndex = previousParts.indexOf(questionParts.get(qid));
            if (previousIndex > partIndex) questionParts.set(qid, parts[previousIndex - 1]);
          }
          draw();
        }, 'small secondary');
        removePart.disabled = !!locked || parts.length === 1 || questions.length > 0;
        return h('section', { class: 'exam-part-card' },
          h('div', { class: 'row exam-part-heading' }, h('span', { class: 'exam-part-index' }, romanNumeral(partIndex + 1)),
            h('b', {}, `Part ${part}`), h('span', { class: 'grow' }), removePart),
          questions.length ? questionRows : h('p', { class: 'muted small' }, 'No questions in this part yet.'),
          addQuestion);
      }));
    }
    draw();
    const err = h('div', { class: 'alert err hidden' });
    let saveButton, publishButton;
    const save = async (publish = false) => {
      if (!f.title.value.trim()) { err.textContent = 'Enter an exam title before saving.'; err.classList.remove('hidden'); f.title.focus(); return; }
      if (publish && !chosen.size) { err.textContent = 'Add at least one question before publishing.'; err.classList.remove('hidden'); return; }
      if (chosen.size && [...chosen].some((qid) => !parts.includes(questionParts.get(qid)))) {
        err.textContent = 'Assign each question to an exam part before saving.'; err.classList.remove('hidden'); return;
      }
      const durationMin = (Number(f.duration_hours.value || 0) * 60) + Number(f.duration_minutes.value || 0);
      if (durationMin < 1) { err.textContent = 'Set a duration of at least 1 minute.'; err.classList.remove('hidden'); return; }
      const payload = {
        title: f.title.value, topic: f.topic.value || null, instructions: f.instructions.value, section_id: Number(f.section_id.value),
        start_at: new Date(f.start_at.value).toISOString(), end_at: new Date(f.end_at.value).toISOString(),
        duration_min: (Number(f.duration_hours.value || 0) * 60) + Number(f.duration_minutes.value || 0), passing_score: Number(f.passing_score.value), max_tab_switches: Number(f.max_tab_switches.value),
        max_suspicion: Number(f.max_suspicion.value), auto_action: f.auto_action.value, shuffle_questions: f.shuffle_questions.checked,
        shuffle_options: f.shuffle_options.checked, score_release_mode: f.score_release_mode.value, question_ids: [...chosen],
        question_parts: Object.fromEntries([...chosen].map((qid) => [qid, questionParts.get(qid) || parts[0]])), parts,
      };
      try {
        for (const button of [saveButton, publishButton]) if (button) button.disabled = true;
        const saved = exam ? (await put(`/api/professor/exams/${exam.id}`, payload), { id: exam.id }) : await post('/api/professor/exams', payload);
        if (publish) {
          await post(`/api/professor/exams/${saved.id}/publish`, { published: true });
        }
        toast(publish ? 'Exam saved and published' : 'Exam saved as draft', 'ok');
        sessionStorage.removeItem('atlas-new-exam-title');
        sessionStorage.removeItem('atlas-new-exam-topic');
        go(`#/c/${payload.section_id}/classwork`);
      } catch (x) {
        err.textContent = errText(x); err.classList.remove('hidden');
        for (const [button, label] of [[saveButton, exam ? 'Save changes' : 'Save draft'], [publishButton, 'Save & publish']]) {
          if (button) { button.disabled = false; button.textContent = label; }
        }
      }
    };
    e.start_at = toLocalInput(e.start_at); e.end_at = toLocalInput(e.end_at);
    saveButton = h('button', { type: 'button', on: { click: () => save(false) } }, exam ? 'Save changes' : 'Save draft');
    publishButton = h('button', { type: 'button', disabled: locked, on: { click: () => save(true) } }, 'Save & publish');
    const addPartButton = btn('Add part', () => { parts.push(romanNumeral(parts.length + 1)); draw(); }, 'small secondary');
    addPartButton.disabled = !!locked;
    mount(root, h('h1', {}, exam ? 'Edit exam' : 'New exam'),
      h('div', { class: 'workflow-progress', 'aria-label': 'Exam setup steps' },
        h('span', { class: 'active' }, '1. Setup'), h('span', { class: chosen.size ? 'done' : '' }, '2. Questions'), h('span', {}, '3. Review & publish')),
      locked && h('div', { class: 'alert info' }, 'Students have started this exam. Section and questions are locked; you can still change schedule and rules.'),
      err, h('div', { class: 'card' },
        inp('title', 'Exam title', { maxlength: 200 }), inp('topic', 'Subject / course or exam category', { maxlength: 60, placeholder: 'e.g. Midterms, Finals, Quiz' }), h('label', {}, 'Classroom instructions'), f.instructions, h('label', {}, 'Academic Year / Section'), f.section_id,
        h('div', { class: 'row' },
          inp('start_at', 'Opens', { type: 'datetime-local' }), inp('end_at', 'Closes', { type: 'datetime-local' }),
          h('div', {}, h('label', {}, 'Duration'), h('div', { class: 'row' },
            h('div', {}, h('span', { class: 'small muted' }, 'Hours'), f.duration_hours),
            h('div', {}, h('span', { class: 'small muted' }, 'Minutes'), f.duration_minutes))),
          inp('passing_score', 'Passing score (%)', { type: 'number', min: 0, max: 100 }))),
      h('div', { class: 'card' }, h('h3', {}, 'Anti-cheating & randomization'),
        h('div', { class: 'row' }, inp('max_tab_switches', 'Max tab switches', { type: 'number', min: 0 }), inp('max_suspicion', 'Auto-action suspicion score', { type: 'number', min: 1 }),
          h('div', {}, h('label', {}, 'When a limit is exceeded'), f.auto_action)),
        h('label', { class: 'check' }, f.shuffle_questions, 'Shuffle question order per student'),
        h('label', { class: 'check' }, f.shuffle_options, 'Shuffle answer options per student')),
      h('div', { class: 'card' }, h('h3', {}, 'Score release'),
        h('div', {}, h('label', {}, 'When student scores and reviews become available'), f.score_release_mode),
        h('p', { class: 'muted small' }, 'Manual release is the safe default. Students cannot see scores, answers, explanations, or review links until release.')),
      h('div', { class: 'card exam-parts-builder' }, h('div', { class: 'row' }, h('h3', { class: 'grow' }, 'Exam parts & questions'), counter,
        addPartButton),
        h('p', { class: 'muted small' }, 'New exams start empty. Add each question to the part where it belongs. Existing questions from your question bank are not added automatically.'),
        list),
      h('div', { class: 'card' }, h('h3', {}, 'Student notice'),
        h('div', { class: 'alert info' }, 'Data Privacy Act notice is shown before the exam begins. Browser activity, focus, fullscreen, network changes, and integrity events are used for academic integrity and audit review, not blind penalties.')),
      h('div', { class: 'row' }, saveButton, publishButton, btn('Cancel', () => go(`#/c/${e.section_id}/classwork`), 'secondary')));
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
      sel('difficulty', 'All levels', ['easy', 'medium', 'hard'].map((x) => [x, x])), sel('type', 'All types', [
        ['multiple_choice', 'Multiple choice'], ['true_false', 'True/False'], ['identification', 'Identification'], ['short_answer', 'Short answer'],
        ['grid', 'Grid'], ['matching', 'Matching'], ['fill_blanks', 'Fill-in-the-Blanks'], ['ordering', 'Ordering / Sequencing'],
        ['enumeration', 'Enumeration'], ['paragraph', 'Paragraph / Essay'], ['coding', 'Coding / Console'], ['flowchart', 'Flowchart'],
      ])), body));
    await load();
  },

  questionForm(q, done) {
    let closePicker;
    const cards = h('div', { class: 'exam-question-type-grid' }, QUESTION_TYPES.map(([value, label]) =>
      h('button', { type: 'button', class: 'exam-type-card', on: { click: () => {
        closePicker();
        profViews.questionEditor(q, done, value);
      } } }, h('b', {}, label), h('span', { class: 'small muted' }, value.replace(/_/g, ' ')))));
    closePicker = modal(q ? 'Choose the question type to edit' : 'Choose a question type',
      h('div', {}, h('p', { class: 'muted' }, 'Select a type to open its question, answer-key, and explanation editor.'), cards),
      [{ label: 'Cancel', kind: 'secondary', run: (close) => close() }], { wide: true });
  },

  questionEditor(q, done, typeValue) {
    const type = typeValue;
    const sameType = q?.type === type;
    const prompt = h('textarea', {}, q?.prompt || '');
    const topic = h('input', { value: q?.topic || 'general' });
    const diff = h('select', {}, ['easy', 'medium', 'hard'].map((d) => h('option', { value: d, selected: (q?.difficulty || 'medium') === d }, d)));
    const pts = h('input', { type: 'number', min: 0, step: 0.5, value: q?.points ?? 1 });
    const area = h('div'), err = h('div', { class: 'alert err hidden' });
    let opts = sameType && type === 'multiple_choice' ? q.options.map((o) => ({ ...o })) : [{ id: 'o1', text: '' }, { id: 'o2', text: '' }, { id: 'o3', text: '' }, { id: 'o4', text: '' }];
    let correct = sameType && type === 'multiple_choice' ? q.answer : 'o1';
    let tf = sameType && type === 'true_false' ? q.answer : true;
    const initialAnswers = sameType && Array.isArray(q?.answer) ? q.answer : [];
    const accepted = h('textarea', { placeholder: 'One accepted answer per line' }, initialAnswers.join('\n'));
    const primaryAnswer = h('input', { value: initialAnswers[0] || '', maxlength: 500, placeholder: 'Primary expected answer' });
    const possibleAnswers = h('textarea', { rows: 4, placeholder: 'Optional alternate answers, one per line' }, initialAnswers.slice(1).join('\n'));
    const explanation = h('textarea', { rows: 3, placeholder: 'Shown after the student submits' }, q?.explanation || '');
    const matchMode = h('select', {}, [
      h('option', { value: 'case_insensitive', selected: !['case_sensitive', 'uppercase', 'lowercase'].includes(q?.config?.matchMode) }, 'Case-insensitive'),
      h('option', { value: 'case_sensitive', selected: q?.config?.matchMode === 'case_sensitive' }, 'Case-sensitive (exact)'),
      h('option', { value: 'uppercase', selected: q?.config?.matchMode === 'uppercase' }, 'Uppercase required'),
      h('option', { value: 'lowercase', selected: q?.config?.matchMode === 'lowercase' }, 'Lowercase required'),
    ]);
    const sentenceMode = h('input', { type: 'checkbox', checked: sameType && !!q?.config?.sentenceMode });
    const sentenceLimit = h('input', { type: 'number', min: 0, max: 100, value: sameType ? q?.config?.sentenceLimit ?? 0 : 0 });
    const wordLimit = h('input', { type: 'number', min: 0, max: 10000, value: sameType ? q?.config?.wordLimit ?? 0 : 0 });
    const codingLanguages = [['cpp', 'C++'], ['python', 'Python'], ['java', 'Java'], ['integrative', 'Integrative'],
      ['xml', 'XML'], ['csharp', 'C#'], ['vbnet', 'VB.NET'], ['javascript', 'JavaScript'], ['html', 'HTML'],
      ['css', 'CSS'], ['other', 'Other / custom']];
    const language = h('select', { on: { change: draw } }, codingLanguages.map(([value, label]) =>
      h('option', { value, selected: (sameType && q?.config?.language || 'python') === value }, label)));
    const customLanguage = h('input', { value: sameType ? q?.config?.customLanguageName || '' : '', maxlength: 60, placeholder: 'Enter the language name' });
    const starterCode = h('textarea', { rows: 6, placeholder: 'Starter code' }, sameType ? q?.config?.starterCode || '' : '');
    const gridRows = h('textarea', { placeholder: 'One row per line: row-id|Row text', rows: 5 },
      (sameType ? q?.config?.rows || [] : []).map((x) => `${x.id}|${x.text}`).join('\n'));
    const gridColumns = h('textarea', { placeholder: 'One column per line: column-id|Column text', rows: 5 },
      (sameType ? q?.config?.columns || [] : []).map((x) => `${x.id}|${x.text}`).join('\n'));
    const gridAnswer = h('textarea', { placeholder: 'JSON, for example {"r1":["c1"]}', rows: 4 },
      sameType && q.answer ? JSON.stringify(q.answer) : '{}');
    const flowNodes = h('textarea', { placeholder: 'JSON array of flowchart nodes', rows: 5 },
      JSON.stringify(sameType ? q?.config?.nodes || [] : [], null, 2));
    const flowEdges = h('textarea', { placeholder: 'JSON array of flowchart edges', rows: 5 },
      JSON.stringify(sameType ? q?.config?.edges || [] : [], null, 2));
    const flowAnswer = h('textarea', { placeholder: 'JSON expected flowchart answer', rows: 5 },
      sameType && q.answer ? JSON.stringify(q.answer, null, 2) : '{}');
    const matchingLeft = h('textarea', { rows: 5, placeholder: 'One left item per line: l1|Item' },
      (sameType ? q?.config?.left || [] : []).map((x) => `${x.id || ''}|${x.text || x}`).join('\n'));
    const matchingRight = h('textarea', { rows: 5, placeholder: 'One right item per line: r1|Item' },
      (sameType ? q?.config?.right || [] : []).map((x) => `${x.id || ''}|${x.text || x}`).join('\n'));
    const matchingAnswer = h('textarea', { rows: 4, placeholder: 'JSON, for example {"l1":"r1"}' },
      sameType && q.answer ? JSON.stringify(q.answer) : '{}');
    function draw() {
      const t = type;
      const customLanguageField = language.value === 'other'
        ? h('div', {}, h('label', {}, 'Custom language name'), customLanguage)
        : null;
      if (t === 'multiple_choice') {
        mount(area, h('label', {}, 'Options (select the correct one)'), opts.map((o, i) => h('div', { class: 'row' },
          h('input', { type: 'radio', name: 'correct', checked: o.id === correct, on: { change: () => { correct = o.id; } } }),
          h('input', { class: 'grow', value: o.text, placeholder: `Option ${i + 1}`, on: { input: (e) => { o.text = e.target.value; } } }),
          opts.length > 2 && btn('x', () => { opts = opts.filter((x) => x !== o); if (correct === o.id) correct = opts[0].id; draw(); }))),
        opts.length < 8 && btn('Add option', () => { opts.push({ id: `o${Date.now() % 100000}`, text: '' }); draw(); }));
      } else if (t === 'true_false') {
        mount(area, h('label', {}, 'Correct answer'), h('select', { on: { change: (e) => { tf = e.target.value === 'true'; } } }, [h('option', { value: 'true', selected: tf }, 'True'), h('option', { value: 'false', selected: !tf }, 'False')]));
      } else if (t === 'identification') {
        mount(area,
          h('label', {}, 'Primary answer'), primaryAnswer,
          h('label', {}, 'Possible answers'), possibleAnswers,
          h('div', { class: 'row' },
            h('div', {}, h('label', {}, 'Matching mode'), matchMode),
            h('label', { class: 'check' }, sentenceMode, 'Sentence mode')));
      } else if (t === 'paragraph') {
        mount(area,
          h('div', { class: 'row' },
            h('div', {}, h('label', {}, 'Sentence limit (0 = unlimited)'), sentenceLimit),
            h('div', {}, h('label', {}, 'Word limit (0 = unlimited)'), wordLimit)),
          h('label', {}, 'Optional accepted answers'), accepted);
      } else if (t === 'grid') {
        mount(area,
          h('label', {}, 'Grid rows'), gridRows,
          h('label', {}, 'Grid columns'), gridColumns,
          h('label', {}, 'Correct selections'), gridAnswer);
      } else if (t === 'matching') {
        mount(area,
          h('label', {}, 'Left items'), matchingLeft,
          h('label', {}, 'Right items'), matchingRight,
          h('label', {}, 'Correct pairs'), matchingAnswer);
      } else if (t === 'fill_blanks') {
        mount(area, h('label', {}, 'Accepted answers (use | for alternate answers)'), accepted);
      } else if (t === 'ordering') {
        mount(area, h('label', {}, 'Correct order (one item per line)'), accepted);
      } else if (t === 'enumeration') {
        mount(area, h('label', {}, 'Accepted items (one item per line)'), accepted);
      } else if (t === 'coding') {
        mount(area,
          h('label', {}, 'Programming language'), language,
          customLanguageField,
          h('label', {}, 'Starter code'), starterCode,
          h('label', {}, 'Optional accepted code answers'), accepted);
      } else if (t === 'flowchart') {
        mount(area,
          h('label', {}, 'Flowchart nodes'), flowNodes,
          h('label', {}, 'Flowchart edges'), flowEdges,
          h('label', {}, 'Expected answer JSON'), flowAnswer);
      } else mount(area, h('label', {}, 'Accepted answers'), accepted);
    }
    draw();
    modal(q ? 'Edit question' : 'New question', h('div', {}, err, h('label', {}, 'Type'), pill(QUESTION_TYPES.find(([value]) => value === type)?.[1] || type, 'draft'), h('label', {}, 'Question'), prompt,
      h('div', { class: 'row' }, h('div', { class: 'grow' }, h('label', {}, 'Topic'), topic), h('div', {}, h('label', {}, 'Difficulty'), diff), h('div', {}, h('label', {}, 'Points'), pts)),
      h('label', {}, 'Explanation (shown after score release)'), explanation, area),
    [{ label: 'Cancel', kind: 'secondary', run: (c) => c() }, { label: 'Save', run: async (close) => {
      const t = type;
      const body = { type: t, prompt: prompt.value, topic: topic.value, difficulty: diff.value, points: Number(pts.value), explanation: explanation.value };
      if (t === 'multiple_choice') { body.options = opts.map((o) => ({ id: o.id, text: o.text })); body.answer = correct; }
      else if (t === 'true_false') body.answer = tf;
      else if (t === 'identification') {
        body.answer = primaryAnswer.value.trim();
        body.possibleAnswers = possibleAnswers.value.split('\n').map((s) => s.trim()).filter(Boolean);
        body.matchMode = matchMode.value;
        body.sentenceMode = sentenceMode.checked;
      } else if (t === 'paragraph') {
        body.answer = accepted.value.split('\n').map((s) => s.trim()).filter(Boolean);
        body.config = { sentenceLimit: Number(sentenceLimit.value || 0), wordLimit: Number(wordLimit.value || 0) };
      } else if (t === 'grid') {
        const parseItems = (text, prefix) => text.split('\n').map((line, i) => {
          const parts = line.split('|'); return { id: (parts[0]?.trim() || `${prefix}${i + 1}`), text: (parts[1]?.trim() || parts[0]?.trim() || '') };
        }).filter((x) => x.text);
        body.config = { rows: parseItems(gridRows.value, 'r'), columns: parseItems(gridColumns.value, 'c') };
        try { body.answer = JSON.parse(gridAnswer.value || '{}'); } catch (e) { err.textContent = 'Grid answer must be valid JSON'; err.classList.remove('hidden'); return; }
      } else if (t === 'matching') {
        const parseItems = (text, prefix) => text.split('\n').map((line,i) => {
          const [id,...rest] = line.split('|');
          return { id:(id?.trim() || `${prefix}${i+1}`), text:rest.join('|').trim() || id?.trim() || '' };
        }).filter((x)=>x.text);
        body.config = { left:parseItems(matchingLeft.value,'l'), right:parseItems(matchingRight.value,'r') };
        try { body.answer = JSON.parse(matchingAnswer.value || '{}'); } catch (e) { err.textContent='Matching answer must be valid JSON'; err.classList.remove('hidden'); return; }
      } else if (t === 'fill_blanks' || t === 'enumeration') {
        body.answer = accepted.value.split('\n').map((s)=>s.trim()).filter(Boolean);
      } else if (t === 'ordering') {
        body.answer = accepted.value.split('\n').map((s)=>s.trim()).filter(Boolean);
      } else if (t === 'coding') {
        body.answer = accepted.value.split('\n').map((s) => s.trim()).filter(Boolean);
        if (language.value === 'other' && !customLanguage.value.trim()) {
          err.textContent = 'Enter a custom language name.'; err.classList.remove('hidden'); return;
        }
        body.config = { language: language.value, customLanguageName: language.value === 'other' ? customLanguage.value.trim() : '',
          customLanguage: language.value === 'other', starterCode: starterCode.value };
      } else if (t === 'flowchart') {
        try {
          body.config = { nodes: JSON.parse(flowNodes.value || '[]'), edges: JSON.parse(flowEdges.value || '[]') };
          body.answer = JSON.parse(flowAnswer.value || '{}');
        } catch (e) { err.textContent = 'Flowchart nodes, edges, and answer must be valid JSON'; err.classList.remove('hidden'); return; }
      } else body.answer = accepted.value.split('\n').map((s) => s.trim()).filter(Boolean);
      try {
        let saved;
        if (q) { await put(`/api/professor/questions/${q.id}`, body); saved = { id: q.id, ...body }; }
        else saved = { ...body, ...(await post('/api/professor/questions', body)) };
        await done(saved);
        close();
        toast('Saved', 'ok');
      }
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
      const stateLabels = {
        online: 'Online / Active', idle: 'Idle', offline: 'Offline', flagged: 'Flagged / Caught',
        locked: 'Locked', submitted: 'Completed / Submitted', joined: 'Joined', not_started: 'Not Started',
      };
      mount(counts, Object.entries(snap.counts).map(([k, v]) => h('span', {}, pill(stateLabels[k] || k, k), ` ${v}`)));
      mount(grid, snap.students.map((s) => h('div', { class: `tile ${s.status}` },
        h('div', { class: 'row' }, h('b', { class: 'grow' }, s.name),
          pill(s.statusLabel || s.status, s.status),
          s.flagged && s.status !== 'flagged' && pill('Flagged / Caught', 'caught')),
        h('div', { class: 'muted small' }, `${s.studentNo}${s.ip ? ' · ' + s.ip : ''}`),
        h('div', { class: 'bar' }, h('i', { 'data-w': s.progress })),
        h('div', { class: 'small' }, `${s.answered}/${s.totalQuestions} answered (${s.progress}%)`),
        h('div', { class: 'small' }, `Elapsed ${fmtMs(s.elapsedSec * 1000)}${s.remainingMs != null ? ` · left ${fmtMs(s.remainingMs)}` : ''}`),
        h('div', { class: 'small' }, `Flag score ${s.suspicion} / ${snap.flagThreshold} · tab switches ${s.tabSwitches}`),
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
    mount(root, h('div', { class: 'row' }, title, conn,
      btn('Results', () => go(`#/results/${id}`), 'secondary'),
      btn('My audit log', () => go('#/audit'), 'secondary'),
      btn('Back', () => go(snap ? `#/c/${snap.exam.section_id}/classwork` : '#/exams'), 'secondary')), h('div', { class: 'card' }, counts),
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
        mount(pane, h('div', { class: 'row' },
          h('span', { class: 'muted grow' }, `Passing score: ${r.passing}% · Score release: ${exam.score_release_mode === 'automatic_after_submission' ? 'Automatic after submission' : 'Manual release by professor'}`),
          btn('Release / resend scores', async()=>{try{const x=await post(`/api/professor/exams/${id}/release-scores`,{});toast(`${x.released} score(s) released`,'ok');draw();}catch(e){fail(e);}}, exam.score_release_mode === 'manual' ? '' : 'secondary'),
          btn('Resend scores', async()=>{try{const x=await post(`/api/professor/exams/${id}/resend-scores`,{});toast(`${x.released} score(s) resent`,'ok');draw();}catch(e){fail(e);}},'secondary'),
          h('a', { class: 'btn small secondary', href: `/api/professor/exams/${id}/results?format=csv` }, 'Export CSV')),
          table([
            { label: 'Student', render: (x) => `${x.full_name} (${x.student_no})` }, { label: 'Status', render: (x) => pill(x.status) },
            { label: 'Score', render: (x) => (x.max_score != null ? `${x.final} / ${x.max_score} (${x.percent}%)${x.score_override != null ? ' *' : ''}` : '-') },
            { label: 'Result', render: (x) => (x.passed == null ? '' : x.passed ? pill('pass', 'ok') : pill('fail', 'bad')) },
            { label: 'Flags', render: (x) => `${x.suspicion} pts / ${x.tab_switches} tabs` },
            { label: 'Score release', render: (x) => x.score_released_at ? pill(`Released${x.score_release_count ? ` ×${x.score_release_count}`:''}`,'ok') : pill('Draft','draft') },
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
    mount(root, h('div', { class: 'row' }, h('h1', { class: 'grow' }, exam.title),
      btn('Live monitor', () => go(`#/live/${id}`), 'secondary'),
      btn('My audit log', () => go('#/audit'), 'secondary'),
      btn('Back', () => go(`#/c/${exam.section_id}/classwork`), 'secondary')), tabs, pane);
    await draw();
  },

  // ---------------- Account ----------------
  async audit(root) {
    const [sections, initialRows] = await Promise.all([
      get('/api/professor/sections'),
      get('/api/professor/audit?limit=500'),
    ]);
    let ay = localStorage.getItem('atlas-prof-academic-year') || '';
    let sid = localStorage.getItem('atlas-prof-section') || '';
    const body = h('div');
    const draw = async () => {
      mount(body, loadingPanel('Loading your scoped audit entries...'));
      const params = new URLSearchParams({ limit:'500' });
      if (ay) params.set('academicYear', ay);
      if (sid) params.set('sectionId', sid);
      const rows = await get(`/api/professor/audit?${params}`);
      mount(body, rows.length ? table([
        {label:'Time',render:(r)=>fmtDate(r.created_at)},
        {label:'Action',key:'action'},
        {label:'Entity',render:(r)=>`${r.entity||'-'}${r.entity_id?` #${r.entity_id}`:''}`},
        {label:'IP',key:'ip'},
        {label:'Detail',render:(r)=>h('span',{class:'mono small'},JSON.stringify(r.detail||{}))},
      ],rows,'No audit entries match this context.') : emptyPanel('No audit entries','Try another academic year or section.'));
    };
    const ayears = [...new Set(sections.map((s)=>s.academic_year).filter(Boolean))].sort();
    mount(root,h('h1',{},'My audit log'),
      h('div',{class:'card'},
        h('p',{class:'muted small'},'Shows your actions and logged activity tied to your assigned sections, exams, attempts, or enrolled students. Historical entries remain append-only and hash-chained.'),
        h('div',{class:'row'},
          h('select',{ 'aria-label':'Academic year', on:{change:(e)=>{ay=e.target.value; localStorage.setItem('atlas-prof-academic-year',ay); draw();}}},
            [h('option',{value:'',selected:!ay},'All academic years'),...ayears.map((y)=>h('option',{value:y,selected:ay===y},y))]),
          h('select',{ 'aria-label':'Section', on:{change:(e)=>{sid=e.target.value; localStorage.setItem('atlas-prof-section',sid); draw();}}},
            [h('option',{value:'',selected:!sid},'All sections'),...sections.map((s)=>h('option',{value:s.id,selected:sid===String(s.id)},`${s.course_code} ${s.name}`))]),
        ),body));
    mount(body, initialRows.length ? table([
        {label:'Time',render:(r)=>fmtDate(r.created_at)},
        {label:'Action',key:'action'},
        {label:'Entity',render:(r)=>`${r.entity||'-'}${r.entity_id?` #${r.entity_id}`:''}`},
        {label:'IP',key:'ip'},
        {label:'Detail',render:(r)=>h('span',{class:'mono small'},JSON.stringify(r.detail||{}))},
      ],initialRows,'No audit entries yet.') : emptyPanel('No audit entries','No actions have been recorded for this professor.'));
  },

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
