// XML processing: strict XSD validation (xmllint-wasm: no network/file IO, no external
// entities) + parsing + serialization for all ATLAS XML formats.
const fs = require('fs');
const path = require('path');
const { XMLParser } = require('fast-xml-parser');
const { validateXML } = require('xmllint-wasm');
const { bad } = require('./errors');
const { normalizeQuestion } = require('./questionModel');

const SCHEMA_DIR = path.join(__dirname, '..', '..', 'schemas');
const schemaCache = {};
const loadSchema = (name) => (schemaCache[name] ||= fs.readFileSync(path.join(SCHEMA_DIR, `${name}.xsd`), 'utf8'));

const NS = {
  'question-bank': 'urn:atlas:question-bank:1',
  'exam-config': 'urn:atlas:exam-config:1',
  'roster': 'urn:atlas:roster:1',
  'security-rules': 'urn:atlas:security-rules:1',
  'incident-report': 'urn:atlas:incident-report:1',
  'audit-log': 'urn:atlas:audit-log:1',
};

const MAX_XML_BYTES = 2 * 1024 * 1024;

// Throws 400 on any problem. DOCTYPE/ENTITY declarations are refused outright (XXE, billion laughs).
async function validate(xml, schemaName) {
  if (typeof xml !== 'string' || !xml.trim()) throw bad('XML body is empty');
  if (Buffer.byteLength(xml) > MAX_XML_BYTES) throw bad('XML file too large (max 2 MB)');
  if (/<!DOCTYPE|<!ENTITY|<!\[CDATA\[\s*<!ENTITY/i.test(xml)) throw bad('DOCTYPE and ENTITY declarations are not allowed');
  let r;
  try {
    r = await validateXML({ xml: [{ fileName: 'upload.xml', contents: xml }], schema: [loadSchema(schemaName)] });
  } catch (e) {
    throw bad('XML could not be processed');
  }
  if (!r.valid) {
    throw bad('XML failed schema validation', (r.errors || []).slice(0, 10).map((e) => e.message || e.rawMessage || String(e)));
  }
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  parseAttributeValue: false,
  removeNSPrefix: true,
  processEntities: true,
  trimValues: true,
  isArray: (name) => ['question', 'option', 'answer', 'student', 'event', 'attempt', 'entry'].includes(name),
});
const parseXml = (xml) => parser.parse(xml);

const esc = (v) => String(v ?? '').replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const attrs = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null)
  .map(([k, v]) => ` ${k}="${esc(v instanceof Date ? v.toISOString() : v)}"`).join('');
const DECL = '<?xml version="1.0" encoding="UTF-8"?>\n';
const txt = (n) => (n && typeof n === 'object' ? n['#text'] ?? '' : n ?? '');
const bool = (v, d = false) => (v === undefined ? d : String(v) === 'true' || String(v) === '1');

// ---------- Questions ----------
function questionToXml(q, ind = '  ') {
  let body = `${ind}  <prompt>${esc(q.prompt)}</prompt>\n`;
  if (q.type === 'multiple_choice') {
    body += `${ind}  <options>\n` + q.options.map((o) =>
      `${ind}    <option${attrs({ id: o.id, correct: o.id === q.answer ? 'true' : 'false' })}>${esc(o.text)}</option>\n`).join('') + `${ind}  </options>\n`;
  } else if (q.type === 'true_false') {
    body += `${ind}  <trueFalse>${q.answer}</trueFalse>\n`;
  } else if (q.type === 'grid' || q.type === 'matching' || q.type === 'flowchart') {
    body += '';
  } else {
    const answers = Array.isArray(q.answer) ? q.answer : (q.answer && typeof q.answer === 'object' ? [] : [q.answer]);
    body += `${ind}  <acceptedAnswers>\n` + answers.filter((a) => a != null).map((a) => `${ind}    <answer>${esc(a)}</answer>\n`).join('') + `${ind}  </acceptedAnswers>\n`;
  }
  if (q.explanation) body += `${ind}  <explanation>${esc(q.explanation)}</explanation>\n`;
  if (q.config && Object.keys(q.config).length) body += `${ind}  <config>${esc(JSON.stringify(q.config))}</config>\n`;
  if (q.answer && typeof q.answer === 'object' && !Array.isArray(q.answer)) body += `${ind}  <answerJson>${esc(JSON.stringify(q.answer))}</answerJson>\n`;
  return `${ind}<question${attrs({ type: q.type, topic: q.topic, difficulty: q.difficulty, points: q.points })}>\n${body}${ind}</question>\n`;
}

function questionFromNode(n) {
  const type = n['@_type'];
  let config = {};
  if (n.config) { try { config = JSON.parse(txt(n.config)); } catch { throw bad('Question config must be valid JSON'); } }
  let answerJson = undefined;
  if (n.answerJson) { try { answerJson = JSON.parse(txt(n.answerJson)); } catch { throw bad('Question answerJson must be valid JSON'); } }
  const base = { type, topic: n['@_topic'], difficulty: n['@_difficulty'], points: n['@_points'] ?? 1,
    prompt: txt(n.prompt), explanation: txt(n.explanation), config, answer: answerJson };
  if (type === 'multiple_choice') {
    const opts = (n.options?.option || []).map((o) => ({ id: o['@_id'], text: txt(o), correct: bool(o['@_correct']) }));
    const correct = opts.filter((o) => o.correct);
    if (correct.length !== 1) throw bad(`Question "${String(base.prompt).slice(0, 40)}": exactly one option must be correct`);
    return normalizeQuestion({ ...base, options: opts.map(({ id, text }) => ({ id, text })), answer: correct[0].id });
  }
  if (type === 'true_false') {
    if (n.trueFalse === undefined) throw bad('true_false question needs <trueFalse>');
    return normalizeQuestion({ ...base, answer: bool(n.trueFalse) });
  }
  if (type === 'grid') {
    return normalizeQuestion({ ...base, rows: config.rows, columns: config.columns, answer: answerJson || {} });
  }
  if (type === 'matching') {
    return normalizeQuestion({ ...base, config, answer: answerJson || {} });
  }
  if (type === 'paragraph') return normalizeQuestion({ ...base, answer: n.acceptedAnswers?.answer ? (n.acceptedAnswers.answer || []).map(txt) : [], sentenceLimit: config.sentenceLimit, wordLimit: config.wordLimit });
  if (type === 'coding') return normalizeQuestion({ ...base, answer: n.acceptedAnswers?.answer ? (n.acceptedAnswers.answer || []).map(txt) : [], language: config.language, starterCode: config.starterCode });
  if (type === 'flowchart') return normalizeQuestion({ ...base, answer: answerJson || {} });
  if (!n.acceptedAnswers) throw bad(`${type} question needs <acceptedAnswers>`);
  return normalizeQuestion({ ...base, answer: (n.acceptedAnswers.answer || []).map(txt) });
}

const questionBankToXml = (qs) =>
  `${DECL}<questionBank xmlns="${NS['question-bank']}" version="1.0">\n${qs.map((q) => questionToXml(q)).join('')}</questionBank>\n`;

async function questionBankFromXml(xml) {
  await validate(xml, 'question-bank');
  return (parseXml(xml).questionBank.question || []).map(questionFromNode);
}

// ---------- Exam config ----------
function examToXml(e, qs) {
  return `${DECL}<examConfig xmlns="${NS['exam-config']}" version="1.0">
  <title>${esc(e.title)}</title>
  <instructions>${esc(e.instructions)}</instructions>
  <schedule${attrs({ start: e.start_at, end: e.end_at })}/>
  <durationMinutes>${e.duration_min}</durationMinutes>
  <passingScore>${e.passing_score}</passingScore>
  <antiCheating${attrs({ maxTabSwitches: e.max_tab_switches, maxSuspicion: e.max_suspicion, autoAction: e.auto_action })}/>
  <randomization${attrs({ shuffleQuestions: e.shuffle_questions, shuffleOptions: e.shuffle_options })}/>
  <questions>\n${qs.map((q) => questionToXml(q, '    ')).join('')}  </questions>
</examConfig>\n`;
}

async function examFromXml(xml) {
  await validate(xml, 'exam-config');
  const x = parseXml(xml).examConfig;
  return {
    exam: {
      title: String(txt(x.title)).slice(0, 200),
      instructions: String(txt(x.instructions)).slice(0, 8000),
      start_at: new Date(x.schedule['@_start']),
      end_at: new Date(x.schedule['@_end']),
      duration_min: Number(x.durationMinutes),
      passing_score: Number(x.passingScore),
      max_tab_switches: Number(x.antiCheating['@_maxTabSwitches']),
      max_suspicion: Number(x.antiCheating['@_maxSuspicion']),
      auto_action: x.antiCheating['@_autoAction'],
      shuffle_questions: bool(x.randomization['@_shuffleQuestions']),
      shuffle_options: bool(x.randomization['@_shuffleOptions']),
    },
    questions: (x.questions.question || []).map(questionFromNode),
  };
}

// ---------- Roster ----------
async function rosterFromXml(xml) {
  await validate(xml, 'roster');
  const r = parseXml(xml).roster;
  return (r.student || []).map((s) => ({ student_no: s['@_studentNo'], full_name: s['@_fullName'] }));
}

// ---------- Security rules ----------
async function parseRules(xml) {
  await validate(xml, 'security-rules');
  const r = parseXml(xml).securityRules;
  const events = {};
  for (const e of r.events.event || []) {
    if (events[e['@_type']]) throw bad(`Duplicate event rule: ${e['@_type']}`);
    events[e['@_type']] = { severity: e['@_severity'], weight: Number(e['@_weight']), message: e['@_message'] };
  }
  const s = r.session, sc = r.scoring;
  return {
    session: { bindIp: bool(s['@_bindIp']), bindUserAgent: bool(s['@_bindUserAgent']), idleSeconds: Number(s['@_idleSeconds']), offlineSeconds: Number(s['@_offlineSeconds']) },
    scoring: { flagThreshold: Number(sc['@_flagThreshold']), longTabSwitchMs: Number(sc['@_longTabSwitchMs']) },
    events,
  };
}

// ---------- Reports ----------
function incidentReportToXml(exam, attempts) {
  const at = (d) => (d ? new Date(d).toISOString() : undefined);
  return `${DECL}<incidentReport xmlns="${NS['incident-report']}" version="1.0" generatedAt="${new Date().toISOString()}">
  <exam${attrs({ id: exam.id, title: exam.title })}/>
${attempts.map((a) => `  <attempt${attrs({
    id: a.id, studentNo: a.student_no, studentName: a.full_name, status: a.status, suspicionScore: a.suspicion,
    tabSwitches: a.tab_switches, ip: a.ip, userAgent: a.user_agent, startedAt: at(a.started_at), submittedAt: at(a.submitted_at),
  })}>\n${(a.events || []).map((e) => `    <event${attrs({ at: at(e.created_at), type: e.type, severity: e.severity, weight: e.weight })}>${esc(JSON.stringify(e.detail || {}))}</event>\n`).join('')}  </attempt>\n`).join('')}</incidentReport>\n`;
}

function auditToXml(rows, chainValid) {
  return `${DECL}<auditLog xmlns="${NS['audit-log']}" generatedAt="${new Date().toISOString()}" chainValid="${chainValid}">
${rows.map((r) => `  <entry${attrs({
    id: r.id, at: new Date(r.created_at).toISOString(), actorId: r.actor_id ?? undefined, actorRole: r.actor_role ?? undefined,
    action: r.action, entity: r.entity ?? undefined, entityId: r.entity_id ?? undefined, ip: r.ip ?? undefined, hash: r.hash,
  })}>${esc(JSON.stringify(r.detail || {}))}</entry>\n`).join('')}</auditLog>\n`;
}

module.exports = {
  validate, parseXml, esc, NS,
  questionBankToXml, questionBankFromXml, examToXml, examFromXml, rosterFromXml, parseRules,
  incidentReportToXml, auditToXml,
};
