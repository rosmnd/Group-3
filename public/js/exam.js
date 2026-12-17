// Student exam client: fullscreen lock, telemetry, autosave with offline cache, server-synced timer.
import { h, api, setCsrf, mount, fmtMs, $ } from './common.js';
import { initTheme, createThemeToggle } from './theme.js';

initTheme();

const app = $('#app');
let S = null;               // server state
let cur = 0;                // current question index
let answers = {};           // qid -> value
let dirty = {};             // qid -> {v, seq} pending upload
let lastSeq = 0;
let deadline = 0;           // performance.now() based
let ws = null, wsBackoff = 1000, wsOk = false;
let active = false;         // user activity since last heartbeat
let offlineEvents = [];
let timerEl, saveEl, warnEl;
let monitoring = false;
let finished = false;
let markedForReview = new Set();
let lastSavedAt = Date.now();

const cacheKey = () => `atlas:${S.student.studentNo}:${S.exam.title}`;
const reviewKey = () => `${cacheKey()}:review`;
const nextSeq = () => (lastSeq = Math.max(lastSeq + 1, Date.now()));

function setSaveStatus(message, state = 'connected') {
  if (!saveEl) return;
  saveEl.dataset.state = state;
  const label = state === 'offline' ? '⚠ Offline' : state === 'saving' ? '↻ Saving' : '✓ Connected';
  saveEl.textContent = `${label} · ${message}`;
}

// ---------------- boot ----------------
async function load() {
  try {
    const reviewExamId = new URLSearchParams(location.search).get('review');
    S = await api('GET', reviewExamId
      ? `/api/student/review/${encodeURIComponent(reviewExamId)}`
      : '/api/student/state');
  } catch (e) {
    if (e.status === 401 || e.status === 403) {
      mount(app, h('div', { class: 'center-wrap' }, h('div', { class: 'card narrow' }, h('h2', {}, 'Session unavailable'),
        h('p', {}, e.message), h('a', { class: 'btn', href: '/classroom.html' }, 'Back to Classroom'))));
      return;
    }
    mount(app, h('div', { class: 'center-wrap' }, h('div', { class: 'card narrow' }, h('p', {}, 'Connection problem. Retrying...')))); // transient
    setTimeout(load, 3000);
    return;
  }
  setCsrf(S.csrf);
  routeState();
}

function routeState() {
  if (S.status === 'ready') return viewIntro();
  if (S.status === 'in_progress') return viewExam();
  if (S.status === 'locked') return viewLocked();
  return viewDone();
}

// ---------------- screens ----------------
function viewIntro() {
  stopMonitoring();
  const err = h('div', { class: 'alert err hidden' });
  const go = h('button', { class: 'block', type: 'button', on: { click: async () => {
    go.disabled = true;
    try { await document.documentElement.requestFullscreen(); } catch { /* verified again in exam view */ }
    try {
      S = await api('POST', '/api/student/start', {});
      routeState();
    } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); go.disabled = false; }
  } } }, 'I agree. Begin exam (enters fullscreen)');
  mount(app, h('div', { class: 'center-wrap' }, h('div', { class: 'card medium' },
    h('h1', {}, S.exam.title),
    h('p', { class: 'muted' }, `${S.student.fullName} (${S.student.studentNo}). Duration: ${S.exam.durationMin} minutes. The timer starts when you begin and cannot be paused.`),
    S.exam.instructions && h('div', { class: 'alert info' }, S.exam.instructions),
    h('h3', {}, 'Exam rules'),
    h('ul', {},
      h('li', {}, 'The exam runs in fullscreen. Leaving fullscreen is recorded.'),
      h('li', {}, `Switching tabs or windows is recorded. More than ${S.exam.maxTabSwitches} switches ${S.exam.autoAction === 'submit' ? 'submits your exam automatically' : S.exam.autoAction === 'lock' ? 'locks your exam until a proctor releases it' : 'is reported to your professor'}.`),
      h('li', {}, 'Copy, paste, cut, print-screen, developer tools and right-click are blocked and recorded.'),
      h('li', {}, 'Your answers save automatically. If your connection drops, keep working; answers sync when it returns.')),
    h('div', { class: 'alert info' },
      h('h3', {}, 'Data Privacy Act and behavioral monitoring notice'),
      h('p', {}, 'By beginning this exam, you acknowledge that the system may process session timing, browser focus/fullscreen events, network address changes, and anti-cheating events for academic integrity and audit purposes. Monitoring signals are reviewed by authorized staff and are not proof of misconduct by themselves.')),
    err, go)));
}

function viewLocked() {
  stopMonitoring();
  mount(app, h('div', { class: 'lock-overlay' }, h('div', {},
    h('h2', {}, 'Exam locked'),
    h('p', {}, 'Your exam was locked because of suspicious activity or by your proctor. Raise your hand and wait for instructions.'),
    h('p', { class: 'small' }, 'This page updates automatically when your proctor unlocks the exam.'))));
  openSocket();
  setInterval(async () => { try { const s = await api('GET', '/api/student/state'); if (s.status !== 'locked') { S = s; routeState(); } } catch { /* retry */ } }, 4000);
}

function viewDone() {
  finished = true;
  stopMonitoring();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  localStorage.removeItem(cacheKey());
  localStorage.removeItem(reviewKey());
  const why = {
    time_expired: 'Time ran out and your answers were submitted automatically.',
    max_tab_switches_exceeded: 'Your exam was submitted automatically because the tab-switch limit was exceeded.',
    suspicion_threshold_exceeded: 'Your exam was submitted automatically after repeated rule violations.',
    submitted_by_proctor: 'Your proctor submitted your exam.',
  }[S.reason] || 'Your answers have been recorded.';
  const scoreInfo = S.scoreReleased
    ? h('div',{class:'alert ok'},
      h('b',{},'Score released: '),
      `${S.scoreOverride != null ? S.scoreOverride : (S.score ?? '-')} / ${S.maxScore ?? '-'}`)
    : h('p',{class:'muted small'},'Your score and review are waiting for professor release.');
  const review = Array.isArray(S.review) ? h('div', { class: 'card' },
    h('h2', {}, 'Post-submission review'),
    ...S.review.map((q) => h('section', { class: 'review-item' },
      h('h3', {}, q.prompt),
      h('p', {}, `Your response: ${typeof q.response === 'object' ? JSON.stringify(q.response) : (q.response ?? 'No response')}`),
      h('p', {}, `Answer: ${typeof q.answer === 'object' ? JSON.stringify(q.answer) : (Array.isArray(q.answer) ? q.answer.join(' / ') : String(q.answer ?? ''))}`),
      q.explanation && h('p', { class: 'alert info' }, q.explanation),
      h('p', { class: 'small muted' }, `${q.isCorrect ? 'Correct' : 'Needs review'} · ${q.awarded} / ${q.points} points`)))) : null;
  mount(app, h('div', { class: 'center-wrap' },
    h('div', { class: 'card narrow' },
      h('h1', {}, 'Exam submitted'), h('p', {}, why), scoreInfo, h('p', { class: 'muted small' }, 'You may close this window.'),
      h('a', { class: 'btn secondary', href: '/classroom.html' }, 'Back to Classroom')),
    review));
}

// ---------------- exam view ----------------
function viewExam() {
  answers = { ...(S.answers || {}) };
  try { // merge any answers cached while offline (cache wins only if not on server)
    const c = JSON.parse(localStorage.getItem(cacheKey()) || '{}');
    for (const [q, d] of Object.entries(c)) if (answers[q] == null && d.v != null) { answers[q] = d.v; dirty[q] = d; }
  } catch { /* ignore */ }
  try {
    const savedReview = JSON.parse(localStorage.getItem(reviewKey()) || '[]');
    markedForReview = new Set(Array.isArray(savedReview) ? savedReview.filter((id) => S.questions.some((q) => String(q.id) === id)) : []);
  } catch { markedForReview = new Set(); }
  deadline = performance.now() + S.remainingMs;
  timerEl = h('span', { class: 'timer' }, fmtMs(S.remainingMs));
  saveEl = h('div', { class: 'exam-save-status', role: 'status' });
  lastSavedAt = Date.now();
  const hasPendingAnswers = Object.keys(dirty).length > 0;
  const savedAt = new Date(lastSavedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  setSaveStatus(hasPendingAnswers ? 'Syncing unsaved answers…' : `All answers saved at ${savedAt}`,
    navigator.onLine ? (hasPendingAnswers ? 'saving' : 'connected') : 'offline');
  warnEl = h('div', { class: 'warnbar hidden', role: 'alert' });
  const stage = h('div', { id: 'stage', class: 'exam-question-content' });
  const pal = h('div', { class: 'palette exam-question-grid' });
  const answeredCount = h('span', { class: 'exam-answered-count' });
  const submit = h('button', { class: 'exam-submit-button', type: 'button', on: { click: confirmSubmit } }, 'Submit Examination');

  mount(app,
    h('header', { class: 'exam-workspace-header' },
      h('div', { class: 'exam-brand' },
        h('img', { class: 'exam-brand-mark', src: '/assets/atlas-logo.png', alt: '', 'aria-hidden': 'true' }),
        h('span', { class: 'exam-brand-name' }, 'ATLAS')),
      h('div', { class: 'exam-breadcrumb' }, 'ATLAS  /  Secure examination'),
      h('span', { class: 'grow' }),
      createThemeToggle()),
    warnEl,
    h('main', { class: 'exam-workspace' },
      h('section', { class: 'exam-identity-row', 'aria-label': 'Exam information' },
        h('div', { class: 'exam-identity' },
          h('h1', {}, S.exam.title),
          h('p', {}, `${S.student.fullName} · Student ID ${S.student.studentNo}`)),
        h('div', { class: 'exam-countdown' },
          h('span', { class: 'exam-countdown-label' }, 'TIME REMAINING'),
          timerEl)),
      h('div', { class: 'exam-status-row' },
        saveEl,
        h('span', { id: 'sus', class: 'exam-sus-status' })),
      h('p', { class: 'exam-guidance' }, 'Keep this assessment in the foreground. Connection interruptions can be reviewed in context and do not automatically affect your score.'),
      h('div', { class: 'exam-workspace-grid' },
        h('aside', { class: 'exam-navigator card', 'aria-label': 'Question navigator' },
          h('h2', {}, 'Question navigator'),
          answeredCount,
          pal,
          h('div', { class: 'exam-legend' },
            h('span', {}, '✓ Answered'),
            h('span', {}, '□ Unanswered'),
            h('span', {}, '⚑ Marked for review'))),
        h('section', { class: 'exam-question-card card', 'aria-label': 'Current question' }, stage)),
      h('div', { class: 'exam-footer' }, submit)));

  window.renderQ = () => {
    const q = S.questions[cur];
    const typeLabel = { multiple_choice: 'Multiple choice', true_false: 'True or false', identification: 'Identification', short_answer: 'Short answer',
      grid: 'Grid', matching: 'Matching', fill_blanks: 'Fill-in-the-Blanks', ordering: 'Ordering / Sequencing', enumeration: 'Enumeration',
      paragraph: 'Paragraph / Essay', coding: 'Coding / Console', flowchart: 'Flowchart' }[q.type] || 'Question';
    const opts = q.options.map((o) => h('label', { class: `opt exam-option ${answers[q.id] === o.id ? 'sel' : ''}` },
      h('input', { type: 'radio', name: 'q' + q.id, value: o.id, checked: answers[q.id] === o.id, on: { change: () => setAnswer(q.id, o.id) } }),
      h('span', {}, o.text)));
    const text = q.type === 'short_answer' || (q.type === 'identification' && q.config.sentenceMode)
      ? h('textarea', { class: 'exam-text-answer', rows: 4, maxlength: 2000, on: { input: (e) => setAnswer(q.id, e.target.value, true) } }, answers[q.id] || '')
      : h('input', { class: 'exam-text-answer', type: 'text', maxlength: 500, autocomplete: 'off', value: answers[q.id] || '', on: { input: (e) => setAnswer(q.id, e.target.value, true) } });
    let paragraphValue = answers[q.id] || '';
    const paragraphHint = h('p', { class: 'small muted', role: 'status' },
      `Maximum ${q.config.sentenceLimit || 'unlimited'} sentences · ${q.config.wordLimit || 'unlimited'} words`);
    const paragraphText = q.type === 'paragraph' ? h('div', {},
      h('textarea', {
        class: 'exam-text-answer',
        rows: 10,
        maxlength: 20000,
        on: { input: (e) => {
          const value = e.target.value;
          const words = value.trim() ? value.trim().split(/\s+/).length : 0;
          const sentences = value.trim() ? value.split(/[.!?]+(?:\s|$)/).map((x) => x.trim()).filter(Boolean).length : 0;
          if ((q.config.wordLimit && words > q.config.wordLimit) || (q.config.sentenceLimit && sentences > q.config.sentenceLimit)) {
            e.target.value = paragraphValue;
            paragraphHint.textContent = q.config.wordLimit && words > q.config.wordLimit
              ? `Word limit reached (${q.config.wordLimit}). The extra text was not accepted.`
              : `Sentence limit reached (${q.config.sentenceLimit}). The extra text was not accepted.`;
            return;
          }
          paragraphValue = value;
          paragraphHint.textContent = `Maximum ${q.config.sentenceLimit || 'unlimited'} sentences · ${q.config.wordLimit || 'unlimited'} words`;
          setAnswer(q.id, value, true);
        } },
      }, paragraphValue), paragraphHint) : null;
    const gridAnswer = answers[q.id] && typeof answers[q.id] === 'object' ? answers[q.id] : {};
    const grid = q.type === 'grid' ? h('div', { class: 'grid-answer' },
      (q.config.rows || []).map((row) => h('div', { class: 'grid-row' },
        h('b', {}, row.text),
        h('div', { class: 'row' }, (q.config.columns || []).map((column) => h('label', { class: 'check' },
          h('input', { type: 'checkbox', checked: !!(gridAnswer[row.id] || []).includes(column.id), on: { change: (e) => {
            const next = { ...gridAnswer };
            const selected = new Set(next[row.id] || []);
            if (e.target.checked) selected.add(column.id); else selected.delete(column.id);
            next[row.id] = [...selected];
            setAnswer(q.id, next);
          } } }),
          h('span', {}, column.text))))))) : null;
    const matchingAnswer = answers[q.id] && typeof answers[q.id] === 'object' ? answers[q.id] : {};
    const matching = q.type === 'matching' ? h('div', { class: 'matching-answer' },
      (q.config.left || []).map((left) => h('div', { class: 'row matching-row' },
        h('b', { class: 'grow' }, left.text || left),
        h('select', { on: { change: (e) => {
          const next = { ...matchingAnswer };
          next[left.id || left] = e.target.value;
          setAnswer(q.id, next);
        } } },
          [h('option', { value: '' }, 'Choose match'),
            ...(q.config.right || []).map((right) => h('option', { value: right.id || right, selected: matchingAnswer[left.id || left] === (right.id || right) }, right.text || right))])))) : null;
    const fillBlanks = q.type === 'fill_blanks'
      ? h('input', { class: 'exam-text-answer', type: 'text', maxlength: 1000, value: answers[q.id] || '', on: { input: (e) => setAnswer(q.id, e.target.value, true) } })
      : null;
    const orderingItems = Array.isArray(answers[q.id]) ? answers[q.id] : (q.config.items || []).slice();
    const ordering = q.type === 'ordering'
      ? h('div', { class: 'ordering-answer' },
        h('p', { class: 'small muted' }, 'Choose the item at each step.'),
        orderingItems.map((item, i) => h('label', { class: 'row' },
          h('span', {}, `${i + 1}.`),
          h('select', { on: { change: (e) => {
            const next = [...orderingItems];
            const from = next.indexOf(e.target.value);
            if (from >= 0) [next[i], next[from]] = [next[from], next[i]];
            setAnswer(q.id, next);
            window.renderQ();
          } } },
            (q.config.items || []).map((option) => h('option', { value: option, selected: orderingItems[i] === option }, option)))))) : null;
    const enumeration = q.type === 'enumeration'
      ? h('textarea', { class: 'exam-text-answer', rows: 6, placeholder: 'Enter each item on a separate line.', on: { input: (e) => setAnswer(q.id, e.target.value.split(/\n|,/).map((x)=>x.trim()).filter(Boolean), true) } },
        Array.isArray(answers[q.id]) ? answers[q.id].join('\n') : '')
      : null;
    const coding = q.type === 'coding' ? h('div', {},
      h('p', { class: 'small muted' }, `Language: ${q.config.language === 'other' ? q.config.customLanguageName || 'Other' : q.config.language || 'python'}`),
      h('textarea', { class: 'exam-text-answer code', rows: 12, on: { input: (e) => setAnswer(q.id, e.target.value, true) } }, answers[q.id] || q.config.starterCode || '')) : null;
    const flowchart = q.type === 'flowchart' ? h('textarea', {
      class: 'exam-text-answer',
      rows: 8,
      placeholder: 'Enter flowchart response as JSON: {"nodes":[],"edges":[]}',
      on: { input: (e) => { try { setAnswer(q.id, JSON.parse(e.target.value)); } catch { /* keep text invalid until valid JSON */ } } },
    }, typeof answers[q.id] === 'string' ? answers[q.id] : JSON.stringify(answers[q.id] || {}, null, 2)) : null;
    const isMarked = markedForReview.has(String(q.id));
    const answered = S.questions.filter((item) => Boolean(answers[item.id])).length;
    answeredCount.textContent = `${answered} / ${S.questions.length} answered`;
    mount(stage,
      h('div', { class: 'exam-question-type' }, `Question ${String(cur + 1).padStart(2, '0')} · ${q.part || 'Part I.'} · ${typeLabel}`),
      h('div', { class: 'qtext' }, q.prompt),
      h('p', { class: 'exam-question-hint' },
        q.type === 'identification' || q.type === 'short_answer' ? 'Enter your response.' : 'Choose one answer.',
        ` · ${q.points} ${Number(q.points) === 1 ? 'point' : 'points'}`),
      q.type === 'grid' ? grid
        : q.type === 'matching' ? matching
        : q.type === 'fill_blanks' ? fillBlanks
        : q.type === 'ordering' ? ordering
        : q.type === 'enumeration' ? enumeration
        : q.type === 'paragraph' ? paragraphText
        : q.type === 'coding' ? coding
        : q.type === 'flowchart' ? flowchart
        : q.type === 'identification' || q.type === 'short_answer' ? text : opts,
      h('div', { class: 'exam-question-actions' },
        h('button', {
          class: `secondary exam-review-button ${isMarked ? 'is-marked' : ''}`,
          type: 'button',
          'aria-pressed': isMarked ? 'true' : 'false',
          on: { click: () => {
            if (isMarked) markedForReview.delete(String(q.id));
            else markedForReview.add(String(q.id));
            try { localStorage.setItem(reviewKey(), JSON.stringify([...markedForReview])); } catch { /* storage may be unavailable */ }
            window.renderQ();
          } },
        }, `${isMarked ? '⚑ Remove review mark' : '⚑ Mark for review'}`),
        h('button', {
          class: 'secondary exam-next-button',
          type: 'button',
          disabled: cur === S.questions.length - 1,
          on: { click: () => { cur++; window.renderQ(); } },
        }, 'Next question')));
    mount(pal, S.questions.map((x, i) => {
      const isAnswered = Boolean(answers[x.id]);
      const marked = markedForReview.has(String(x.id));
      const classes = ['exam-question-number', isAnswered ? 'done' : '', i === cur ? 'cur' : '', marked ? 'marked' : ''].filter(Boolean).join(' ');
      const state = `${isAnswered ? 'answered' : 'unanswered'}${marked ? ', marked for review' : ''}`;
      return h('button', {
        type: 'button',
        class: classes,
        'aria-label': `Question ${i + 1}, ${state}`,
        'aria-current': i === cur ? 'step' : false,
        on: { click: () => { cur = i; window.renderQ(); } },
      }, String(i + 1).padStart(2, '0'));
    }));
  };
  cur = Math.min(cur, S.questions.length - 1);
  window.renderQ();
  updateSus(S.suspicion, S.tabSwitches);
  startMonitoring();
  if (hasPendingAnswers) flush();
}

function updateSus(score, tabs) {
  const el = $('#sus');
  if (el) el.textContent = `Flags: ${tabs}/${S.exam.maxTabSwitches} tab switches`;
}

// ---------------- autosave ----------------
let saveTimer = null, saving = false;
function setAnswer(qid, v, debounce = false) {
  answers[qid] = v === '' ? null : v;
  dirty[qid] = { v: answers[qid], seq: nextSeq() };
  persistLocal();
  setSaveStatus('Saving answers…', 'saving');
  active = true;
  if (!debounce) { window.renderQ(); flush(); }
  else { clearTimeout(saveTimer); saveTimer = setTimeout(flush, 600); }
}
const persistLocal = () => { try { localStorage.setItem(cacheKey(), JSON.stringify(dirty)); } catch { /* quota */ } };

async function flush() {
  if (saving || finished) return;
  const items = Object.entries(dirty).map(([q, d]) => ({ q: Number(q), v: d.v == null ? null : d.v, seq: d.seq }));
  if (!items.length) {
    setSaveStatus(`All answers saved at ${new Date(lastSavedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`,
      navigator.onLine ? 'connected' : 'offline');
    return;
  }
  saving = true;
  try {
    const sent = { ...dirty };
    const r = await api('PUT', '/api/student/answers', { answers: items });
    for (const [q, d] of Object.entries(sent)) if (dirty[q] && dirty[q].seq === d.seq) delete dirty[q];
    persistLocal();
    syncClock(r.remainingMs);
    if (Object.keys(dirty).length) setSaveStatus('Saving answers…', 'saving');
    else {
      lastSavedAt = Date.now();
      setSaveStatus(`All answers saved at ${new Date(lastSavedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`);
    }
  } catch (e) {
    if (e.status === 409) { await refreshStatus(); }
    else setSaveStatus('Answers kept on this device and will retry', 'offline');
  } finally { saving = false; }
}
setInterval(flush, 5000);
window.addEventListener('online', flush);

function syncClock(remainingMs) { if (remainingMs != null) deadline = performance.now() + remainingMs; }

async function refreshStatus() {
  try { S = await api('GET', '/api/student/state'); routeState(); } catch (e) { if (e.status === 401 || e.status === 403) location.replace('/'); }
}

function confirmSubmit() {
  const left = S.questions.filter((q) => !answers[q.id]).length;
  const overlay = h('div', { class: 'overlay' }, h('div', { class: 'modal' },
    h('h2', {}, 'Submit exam?'),
    h('p', {}, left ? `${left} question(s) are unanswered. You cannot change answers after submitting.` : 'You cannot change answers after submitting.'),
    h('div', { class: 'modal-actions' },
      h('button', { class: 'secondary', type: 'button', on: { click: () => overlay.remove() } }, 'Keep working'),
      h('button', { class: 'danger', type: 'button', on: { click: async (ev) => {
        ev.target.disabled = true;
        suppress = true;
        try { await flush(); await api('POST', '/api/student/submit', {}); overlay.remove(); await refreshStatus(); }
        catch (e) { ev.target.disabled = false; suppress = false; showWarn(e.message, 'high'); overlay.remove(); }
      } } }, 'Submit now'))));
  document.body.append(overlay);
}

// ---------------- timer ----------------
setInterval(() => {
  if (!timerEl || !S || S.status !== 'in_progress' || finished) return;
  const ms = Math.max(0, deadline - performance.now());
  timerEl.textContent = fmtMs(ms);
  timerEl.classList.toggle('low', ms < 5 * 60000);
  if (ms === 0) { suppress = true; setTimeout(refreshStatus, 800); } // server finalizes at the deadline
}, 250);

// ---------------- telemetry ----------------
let suppress = false;       // true while submitting so our own UI does not raise violations
let hiddenAt = 0;

function sendEvent(type, detail = {}) {
  if (!monitoring || suppress || finished) return;
  const msg = { t: 'event', id: Date.now() + Math.random(), type, detail };
  if (wsOk) { try { ws.send(JSON.stringify(msg)); return; } catch { /* fall through */ } }
  restEvent({ type, detail });
}

async function restEvent(ev) {
  try {
    const r = await api('POST', '/api/student/events', { events: [...offlineEvents.splice(0), ev] });
    syncClock(r.remainingMs);
    if (r.result) handleResult(r.result);
  } catch (e) {
    if (e.network || e.status >= 500) { offlineEvents.push(ev); offlineEvents = offlineEvents.slice(-100); }
  }
}
setInterval(() => { if (offlineEvents.length && !wsOk) restEvent(offlineEvents.pop()); }, 7000);

function handleResult(r) {
  if (!r) return;
  showWarn(`${r.message}${r.tabSwitchesLeft != null && /tab|focus/i.test(r.message) ? ` (${r.tabSwitchesLeft} tab switches left)` : ''}`, r.severity);
  if (S) { S.tabSwitches = r.tabSwitches; updateSus(r.suspicion, r.tabSwitches); }
  if (r.status && r.status !== 'in_progress') refreshStatus();
}

let warnTimer;
function showWarn(text, sev) {
  if (!warnEl) return;
  warnEl.textContent = text;
  warnEl.className = `warnbar ${sev === 'high' ? 'high' : ''}`;
  clearTimeout(warnTimer);
  warnTimer = setTimeout(() => warnEl.classList.add('hidden'), 6000);
}

function openSocket() {
  if (ws && ws.readyState <= 1) return;
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?role=student`);
  ws.onopen = () => { wsOk = true; wsBackoff = 1000; flush(); };
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.t === 'ack') { syncClock(d.remainingMs); handleResult(d.result); }
    else if (d.t === 'hb') syncClock(d.remainingMs);
    else if (d.t === 'submitted' || d.t === 'locked' || d.t === 'unlocked') refreshStatus();
    else if (d.t === 'replaced') { finished = true; mount(app, h('div', { class: 'center-wrap' }, h('div', { class: 'card narrow' }, h('h2', {}, 'Session moved'), h('p', {}, 'This exam was opened in another window.')))); }
  };
  ws.onclose = (ev) => {
    wsOk = false;
    if (finished || ev.code === 4001) return;
    if (ev.code === 4003) { refreshStatus(); return; }
    setTimeout(openSocket, wsBackoff); wsBackoff = Math.min(wsBackoff * 2, 15000); // graceful reconnect
  };
  ws.onerror = () => {};
}

setInterval(() => {
  if (!monitoring || finished) return;
  const a = active; active = false;
  if (wsOk) ws.send(JSON.stringify({ t: 'hb', active: a }));
  else api('POST', '/api/student/heartbeat', { active: a }).then((r) => { syncClock(r.remainingMs); if (r.status !== 'in_progress') refreshStatus(); }).catch(() => {});
}, 10000);

const fsOverlay = h('div', { class: 'lock-overlay hidden' }, h('div', {},
  h('h2', {}, 'Fullscreen is required'),
  h('p', {}, 'Return to fullscreen to continue. This was recorded.'),
  h('button', { type: 'button', on: { click: () => document.documentElement.requestFullscreen().catch(() => {}) } }, 'Return to fullscreen')));
document.body.append(fsOverlay);

function onKey(e) {
  active = true;
  const k = e.key, ctrl = e.ctrlKey || e.metaKey;
  const block = (type) => { e.preventDefault(); e.stopPropagation(); sendEvent(type, { key: k }); };
  const kl = k.toLowerCase();
  if (e.type === 'keyup') { if (k === 'PrintScreen') { try { navigator.clipboard.writeText(''); } catch { /* ignore */ } sendEvent('print_screen', { key: k }); } return; }
  if (ctrl && kl === 'c') return block('copy');
  if (ctrl && kl === 'v') return block('paste');
  if (ctrl && kl === 'x') return block('cut');
  if (k === 'F12' || (ctrl && e.shiftKey && ['i', 'j', 'c'].includes(kl)) || (ctrl && kl === 'u')) return block('devtools');
  if (e.altKey && k === 'Tab') return block('alt_tab');
  if (ctrl && ['p', 's'].includes(kl)) { e.preventDefault(); }
}

const handlers = [
  [document, 'visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (hiddenAt) { sendEvent('tab_switch', { durationMs: Date.now() - hiddenAt }); hiddenAt = 0; }
  }],
  [window, 'blur', () => { setTimeout(() => { if (!document.hidden && !document.hasFocus()) sendEvent('focus_loss'); }, 200); }], // tab switches are reported by visibilitychange
  [document, 'fullscreenchange', () => {
    if (!monitoring) return;
    if (!document.fullscreenElement) { sendEvent('fullscreen_exit'); fsOverlay.classList.remove('hidden'); } else fsOverlay.classList.add('hidden');
  }],
  [document, 'keydown', onKey], [document, 'keyup', onKey],
  [document, 'contextmenu', (e) => { e.preventDefault(); sendEvent('context_menu'); }],
  [document, 'copy', (e) => { e.preventDefault(); sendEvent('copy'); }],
  [document, 'cut', (e) => { e.preventDefault(); sendEvent('cut'); }],
  [document, 'paste', (e) => { e.preventDefault(); sendEvent('paste'); }],
  [document, 'dragstart', (e) => e.preventDefault()],
  [document.documentElement, 'mouseleave', () => { const t = Date.now(); if (t - (onMouseLeave.t || 0) > 15000) { onMouseLeave.t = t; sendEvent('mouse_leave'); } }],
  [document, 'mousemove', () => { active = true; }],
];
const onMouseLeave = {};

function startMonitoring() {
  if (monitoring) return;
  monitoring = true;
  handlers.forEach(([t, ev, fn]) => t.addEventListener(ev, fn, true));
  openSocket();
  if (!document.fullscreenElement) fsOverlay.classList.remove('hidden'); // e.g. after a page refresh
}
function stopMonitoring() {
  monitoring = false;
  fsOverlay.classList.add('hidden');
  handlers.forEach(([t, ev, fn]) => t.removeEventListener(ev, fn, true));
}

// Warn on accidental refresh/close; answers are already saved server-side.
window.addEventListener('beforeunload', (e) => { if (monitoring && !finished) { e.preventDefault(); e.returnValue = ''; } });

load();
