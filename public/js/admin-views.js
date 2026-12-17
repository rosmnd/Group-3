import { kebab } from './ui.js';
import { h, get, post, put, del, mount, toast, fail, formModal, modal, confirmBox, table, pill, btn, fmtDate, pickFile, readFile, clear } from './common.js';

const num = (extra = {}) => ({ type: 'select', numeric: true, ...extra });

// Generic list + add/edit/delete screen for simple entities.
async function crudView(root, { title, path, fields, cols, newLabel, beforeSave, extra }) {
  const body = h('div');
  const load = async () => {
    let rows;
    try { rows = await get(`/api/admin/${path}`); } catch (e) { return fail(e); }
    const flds = typeof fields === 'function' ? await fields() : fields;
    const edit = (row) => formModal(row ? 'Edit' : newLabel, flds, row, async (v) => {
      const payload = beforeSave ? beforeSave(v) : v;
      if (row) await put(`/api/admin/${path}/${row.id}`, payload); else await post(`/api/admin/${path}`, payload);
      toast('Saved', 'ok'); load();
    });
    mount(body, table([...cols, { label: '', right: true, render: (r) => h('div', { class: 'row actions' }, [
      extra?.(r),
      btn('Edit', () => edit(r)),
      kebab([{ label: 'Delete', danger: true, run: async () => { if (await confirmBox('Delete', 'This cannot be undone.', 'Delete')) { try { await del(`/api/admin/${path}/${r.id}`); toast('Deleted', 'ok'); load(); } catch (e) { fail(e); } } } }]),
    ]) }], rows));
    addBtn.onclick = () => edit(null);
  };
  const addBtn = h('button', { type: 'button' }, newLabel);
  const head = h('div', { class: 'row' }, h('h2', { class: 'grow' }, title), addBtn);
  mount(root, h('div', { class: 'card' }, head, body));
  await load();
}

// Shown once: passwords are only stored hashed, so this is the only time they can be copied.
function showCredentials(list) {
  const csvText = 'student_no,full_name,password\r\n' + list.map((s) => [s.student_no, s.full_name, s.password].map((x) => '"' + String(x).replace(/"/g, '""') + '"').join(',')).join('\r\n') + '\r\n';
  modal('Student passwords (shown once)', h('div', {},
    h('div', { class: 'alert info' }, 'Copy or download these now. They cannot be shown again; you can reset a password later.'),
    table([{ label: 'Student ID', key: 'student_no' }, { label: 'Name', key: 'full_name' }, { label: 'Password', render: (s) => h('code', { class: 'mono' }, s.password) }], list)),
  [{ label: 'Download CSV', kind: 'secondary', run: () => {
    const a = h('a', { href: URL.createObjectURL(new Blob([csvText], { type: 'text/csv' })), download: 'student-passwords.csv' });
    document.body.append(a); a.click(); a.remove();
  } }, { label: 'Done', run: (close) => close() }], { wide: list.length > 1 });
}

export const adminViews = {
  async dashboard(root) {
    const s = await get('/api/admin/stats');
    mount(root, h('h1', {}, 'Dashboard'), h('div', { class: 'stats' }, [
      ['Professors', s.professors], ['Students', s.students], ['Sections', s.sections], ['Exams', s.exams], ['Live attempts', s.live_attempts],
    ].map(([l, v]) => h('div', { class: 'stat' }, h('b', {}, v), h('span', { class: 'muted' }, l)))));
  },

  async terms(root) {
    mount(root, h('h1', {}, 'Academic terms'), h('div', { id: 'c' }));
    await crudView(root.querySelector('#c'), {
      title: 'Terms', path: 'terms', newLabel: 'New term',
      fields: [{ name: 'name', label: 'Name', required: true }, { name: 'academic_year', label: 'Academic year', placeholder: '2025-2026' }, { name: 'start_date', label: 'Start date', type: 'date' }, { name: 'end_date', label: 'End date', type: 'date' }],
      beforeSave: (v) => ({ ...v, start_date: v.start_date || null, end_date: v.end_date || null }),
      cols: [{ label: 'Name', key: 'name' }, { label: 'Academic year', key: 'academic_year' }, { label: 'Start', render: (r) => (r.start_date || '').toString().slice(0, 10) }, { label: 'End', render: (r) => (r.end_date || '').toString().slice(0, 10) }],
    });
  },

  async courses(root) {
    mount(root, h('h1', {}, 'Courses'), h('div', { id: 'c' }));
    await crudView(root.querySelector('#c'), {
      title: 'Courses', path: 'courses', newLabel: 'New course',
      fields: [{ name: 'code', label: 'Course code', required: true }, { name: 'title', label: 'Title', required: true }],
      cols: [{ label: 'Code', key: 'code' }, { label: 'Title', key: 'title' }],
    });
  },

  async sections(root) {
    mount(root, h('h1', {}, 'Sections & professor assignment'), h('div', { id: 'c' }));
    await crudView(root.querySelector('#c'), {
      title: 'Class sections', path: 'sections', newLabel: 'New section',
      fields: async () => {
        const [terms, courses, users] = await Promise.all([get('/api/admin/terms'), get('/api/admin/courses'), get('/api/admin/users')]);
        return [
          { name: 'term_id', label: 'Term', ...num({ options: terms.map((t) => [t.id, t.name]) }) },
          { name: 'course_id', label: 'Course', ...num({ options: courses.map((c) => [c.id, `${c.code} ${c.title}`]) }) },
          { name: 'name', label: 'Section name', required: true },
          { name: 'professor_id', label: 'Assigned professor', ...num({ options: [['', '(unassigned)'], ...users.filter((u) => u.role === 'professor' && u.active).map((u) => [u.id, u.full_name])] }) },
        ];
      },
      cols: [
        { label: 'Term', key: 'term_name' }, { label: 'Academic year', key: 'academic_year' }, { label: 'Course', render: (r) => `${r.course_code} ${r.course_title}` }, { label: 'Section', key: 'name' },
        { label: 'Professor', render: (r) => r.professor_name || h('span', { class: 'muted' }, 'unassigned') }, { label: 'Class code', render: (r) => h('div', {}, h('b', { class: 'mono' }, r.join_code), h('span', { class: 'muted small' }, r.join_open ? ' · Open' : ' · Closed')) }, { label: 'Students', key: 'student_count' },
      ],
      extra: (r) => h('div', { class: 'row' },
        btn('Roster', () => adminViews.roster(r)),
        btn(r.join_open ? 'Close joins' : 'Open joins', async () => {
          try { await post(`/api/admin/sections/${r.id}/join-state`, { open: !r.join_open }); toast(r.join_open ? 'Class joins closed' : 'Class joins opened', 'ok'); adminViews.sections(document.querySelector('.main')); } catch (e) { fail(e); }
        }),
        btn('New code', async () => { if (await confirmBox('New class code', 'The old code stops working for new students.', 'Generate', 'primary')) { try { await post(`/api/admin/sections/${r.id}/reset-code`); toast('New code generated', 'ok'); adminViews.sections(document.querySelector('.main')); } catch (e) { fail(e); } } })),
    });
  },

  // Roster modal: list + CSV/XML bulk import (creates student accounts, shows one-time passwords)
  async roster(section, onChange) {
    const body = h('div');
    const load = async () => {
      const rows = await get(`/api/admin/students?section_id=${section.id}`);
      mount(body, h('p', { class: 'muted small' }, `${rows.length} students`), table([
        { label: 'Student ID', key: 'student_no' }, { label: 'Name', key: 'full_name' },
        { label: '', right: true, render: (r) => btn('Remove from class', async () => { await del(`/api/admin/sections/${section.id}/students/${r.id}`); load(); onChange?.(); }, 'small danger') },
      ], rows, 'No students yet.'));
    };
    const imp = (format) => async () => {
      const f = await pickFile(format === 'csv' ? '.csv,text/csv' : '.xml,application/xml,text/xml');
      if (!f) return;
      try {
        const r = await post(`/api/admin/sections/${section.id}/roster/import`, { format, data: await readFile(f) });
        toast(`Enrolled ${r.imported} students (${r.created.length} new accounts)`, 'ok');
        if (r.created.length) showCredentials(r.created);
        load(); onChange?.();
      } catch (e) { fail(e); }
    };
    modal(`Roster: ${section.course_code} ${section.name}`, h('div', {},
      h('div', { class: 'row' }, btn('Import CSV', imp('csv')), btn('Import XML', imp('xml')),
        h('span', { class: 'muted small' }, 'CSV columns: student_no, full_name. New students get a generated password.')), body),
    [{ label: 'Close', kind: 'secondary', run: (c2) => c2() }], { wide: true });
    await load();
  },

  async students(root) {
    const sections = await get('/api/admin/sections');
    const body = h('div');
    let q = '', sec = '';
    const load = async () => {
      const rows = await get(`/api/admin/students?q=${encodeURIComponent(q)}${sec ? '&section_id=' + sec : ''}`);
      mount(body, table([
        { label: 'Student ID', key: 'student_no' }, { label: 'Name', key: 'full_name' }, { label: 'Classes', render: (r) => r.section_names || h('span', { class: 'muted' }, 'none') },
        { label: 'Account', render: (r) => (!r.active ? pill('disabled', 'bad') : r.has_password ? pill('active', 'ok') : pill('no password', 'warn')) },
        { label: '', right: true, render: (r) => h('div', { class: 'row' },
          btn('Edit', () => formModal('Edit student', [{ name: 'full_name', label: 'Full name', required: true }, { name: 'active', label: 'Account active', type: 'checkbox' }], r,
            async (v) => { await put(`/api/admin/students/${r.id}`, v); toast('Saved', 'ok'); load(); })),
          btn('Reset password', async () => {
            if (!(await confirmBox('Reset password', `Generate a new password for ${r.full_name}? Their current sessions end.`, 'Reset', 'primary'))) return;
            try { const x = await put(`/api/admin/students/${r.id}`, { full_name: r.full_name, active: r.active, generate_password: true }); showCredentials([{ student_no: r.student_no, full_name: r.full_name, password: x.password }]); load(); } catch (e) { fail(e); }
          }),
          btn('Delete', async () => { if (await confirmBox('Delete student', `Delete ${r.full_name} and all their attempts?`, 'Delete')) { try { await del(`/api/admin/students/${r.id}`); load(); } catch (e) { fail(e); } } }, 'small danger')) },
      ], rows, 'No students found.'));
    };
    const search = h('input', { placeholder: 'Search name or ID', on: { input: (e) => { q = e.target.value; clearTimeout(search.t); search.t = setTimeout(load, 250); } } });
    const secSel = h('select', { on: { change: (e) => { sec = e.target.value; load(); } } }, [h('option', { value: '' }, 'All classes'), ...sections.map((s) => h('option', { value: s.id }, `${s.course_code} ${s.name}`))]);
    mount(root, h('h1', {}, 'Students'), h('p', { class: 'muted' }, 'Students sign in with their Student ID and the password issued here. They can join more classes with a class code.'),
      h('div', { class: 'card' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, search), secSel,
        h('button', { type: 'button', on: { click: () => formModal('Add student', [
          { name: 'student_no', label: 'Student ID', required: true }, { name: 'full_name', label: 'Full name', required: true },
          { name: 'section_id', label: 'Enroll in class (optional)', type: 'select', numeric: true, options: [['', '(none)'], ...sections.map((s) => [s.id, `${s.course_code} ${s.name} (${s.term_name})`])] },
          { name: 'password', label: 'Password (leave blank to generate)', type: 'password', hint: 'Min 8 characters.' },
        ], {}, async (v) => { const r = await post('/api/admin/students', { ...v, section_id: v.section_id || null, password: v.password || undefined }); toast(r.existed ? 'Student already existed; enrollment updated' : 'Student created', 'ok'); if (r.password) showCredentials([{ student_no: v.student_no, full_name: v.full_name, password: r.password }]); load(); }) } }, 'Add student')), h('div', { class: 'gap' }, body)));
    await load();
  },

  async users(root) {
    const body = h('div');
    const load = async () => {
      const rows = await get('/api/admin/users');
      mount(body, table([
        { label: 'Name', key: 'full_name' }, { label: 'Email', key: 'email' }, { label: 'Role', render: (r) => pill(r.role, 'draft') },
        { label: '2FA', render: (r) => (r.totp_enabled ? pill('on', 'ok') : pill('off', 'draft')) },
        { label: 'Status', render: (r) => (r.active ? pill('active', 'ok') : pill('disabled', 'bad')) },
        { label: '', right: true, render: (r) => btn('Edit', () => formModal('Edit account', [
          { name: 'full_name', label: 'Full name', required: true }, { name: 'active', label: 'Account active', type: 'checkbox' },
          { name: 'password', label: 'New password (leave blank to keep)', type: 'password', hint: 'Min 10 characters. Changing it signs the user out everywhere.' },
          { name: 'reset_2fa', label: 'Reset two-factor authentication', type: 'checkbox' },
        ], r, async (v) => { await put(`/api/admin/users/${r.id}`, { ...v, password: v.password || undefined }); toast('Saved', 'ok'); load(); }) ) },
      ], rows));
    };
    mount(root, h('h1', {}, 'Staff accounts'), h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Professors & administrators'),
      h('button', { type: 'button', on: { click: () => formModal('New staff account', [
        { name: 'full_name', label: 'Full name', required: true }, { name: 'email', label: 'Email', type: 'email', required: true },
        { name: 'role', label: 'Role', type: 'select', options: [['professor', 'Professor'], ['admin', 'Administrator']] },
        { name: 'password', label: 'Temporary password', type: 'password', hint: 'Min 10 characters. Ask the user to change it after first sign in.' },
      ], { role: 'professor' }, async (v) => { await post('/api/admin/users', v); toast('Account created', 'ok'); load(); }) } }, 'New account')), body));
    await load();
  },

  async rules(root) {
    const { xml } = await get('/api/admin/security-rules');
    const ta = h('textarea', { class: 'code', spellcheck: 'false' }, xml);
    mount(root, h('h1', {}, 'Global security policy'), h('div', { class: 'card' },
      h('p', { class: 'muted' }, 'Event severities, weights, warning messages and session binding are defined in XML and validated against schemas/security-rules.xsd before saving.'),
      ta, h('div', { class: 'row gap' }, h('button', { type: 'button', on: { click: async () => { try { await put('/api/admin/security-rules', { xml: ta.value }); toast('Policy saved', 'ok'); } catch (e) { fail(e); } } } }, 'Validate & save'))));
  },

  async audit(root) {
    const body = h('div'), status = h('span');
    const load = async () => {
      const rows = await get('/api/admin/audit?limit=200');
      mount(body, table([
        { label: 'When', render: (r) => fmtDate(r.created_at) }, { label: 'Actor', render: (r) => `${r.actor_role}${r.actor_id ? ' #' + r.actor_id : ''}` },
        { label: 'Action', key: 'action' }, { label: 'Entity', render: (r) => (r.entity ? `${r.entity} ${r.entity_id ?? ''}` : '') },
        { label: 'Detail', render: (r) => h('span', { class: 'mono small' }, JSON.stringify(r.detail).slice(0, 140)) }, { label: 'IP', key: 'ip' },
      ], rows));
    };
    mount(root, h('h1', {}, 'System audit log'), h('div', { class: 'card' }, h('div', { class: 'row' },
      h('span', { class: 'muted grow' }, 'Append-only and hash-chained: edits or deletions are rejected by the database and detected by verification.'),
      btn('Verify chain', async () => { const r = await get('/api/admin/audit/verify'); clear(status).append(r.valid ? pill('chain intact', 'ok') : pill(`broken at #${r.brokenAt}`, 'bad')); }, 'small'), status,
      h('a', { class: 'btn small secondary', href: '/api/admin/audit/export?format=xml' }, 'Export XML'),
      h('a', { class: 'btn small secondary', href: '/api/admin/audit/export?format=csv' }, 'Export CSV')), body));
    await load();
  },
};
