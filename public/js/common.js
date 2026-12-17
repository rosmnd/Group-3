// Shared UI helpers. All DOM is built with textContent / attributes (never innerHTML) so
// server data cannot inject markup. The CSP additionally forbids inline script and style.

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = (c) => {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) c.forEach(add);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  kids.forEach(add);
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
export const mount = (el, ...kids) => { clear(el).append(...kids.flat().filter(Boolean)); return el; };

let csrf = null;
export const setCsrf = (t) => { csrf = t; };

export async function api(method, path, body) {
  const opts = { method, headers: {}, credentials: 'same-origin' };
  if (body !== undefined) { opts.headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
  if (csrf && method !== 'GET') opts.headers['x-csrf-token'] = csrf;
  let r;
  try { r = await fetch(path, opts); } catch { const e = new Error('Network error'); e.network = true; throw e; }
  let data = null;
  try { data = await r.json(); } catch { /* non-JSON */ }
  if (!r.ok) {
    const e = new Error(data?.error || `Request failed (${r.status})`);
    e.status = r.status; e.details = data?.details; e.data = data;
    throw e;
  }
  return data;
}
export const get = (p) => api('GET', p);
export const post = (p, b = {}) => api('POST', p, b);
export const put = (p, b) => api('PUT', p, b);
export const del = (p) => api('DELETE', p);

export function toast(msg, kind = '') {
  let box = $('.toasts');
  if (!box) { box = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' }); document.body.append(box); }
  const t = h('div', { class: `toast ${kind}` }, msg);
  box.append(t);
  setTimeout(() => t.remove(), 4500);
}

export const errText = (e) => (e.details?.length ? `${e.message}: ${e.details.join('; ')}` : e.message);
export const fail = (e) => toast(errText(e), 'err');

export function modal(title, body, actions = [], { wide = false } = {}) {
  const close = () => { overlay.remove(); };
  const bar = h('div', { class: 'modal-actions' }, actions.map((a) =>
    h('button', { class: a.kind || '', type: 'button', on: { click: () => a.run(close) } }, a.label)));
  const overlay = h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true' },
    h('div', { class: `modal ${wide ? 'wide' : ''}` }, h('h2', {}, title), body, bar));
  document.body.append(overlay);
  const first = overlay.querySelector('input,select,textarea,button');
  if (first) first.focus();
  return close;
}

export const confirmBox = (title, text, label = 'Confirm', kind = 'danger') => new Promise((resolve) => {
  modal(title, h('p', {}, text), [
    { label: 'Cancel', kind: 'secondary', run: (c) => { c(); resolve(false); } },
    { label, kind, run: (c) => { c(); resolve(true); } },
  ]);
});

// fields: [{name,label,type,options:[[value,label]],required,hint,rows}]
export function formModal(title, fields, initial, onSubmit, { wide = false, submitLabel = 'Save' } = {}) {
  const inputs = {};
  const err = h('div', { class: 'alert err hidden' });
  const body = h('form', { on: { submit: (e) => e.preventDefault() } }, err, fields.map((f) => {
    let input;
    const v = initial?.[f.name];
    if (f.type === 'select') {
      input = h('select', {}, f.options.map(([val, lab]) => h('option', { value: val, selected: String(val) === String(v ?? '') }, lab)));
    } else if (f.type === 'textarea') {
      input = h('textarea', { class: f.code ? 'code' : '', rows: f.rows }, v ?? '');
    } else if (f.type === 'checkbox') {
      input = h('input', { type: 'checkbox', checked: !!v });
      inputs[f.name] = { el: input, f };
      return h('label', { class: 'check' }, input, f.label);
    } else {
      input = h('input', { type: f.type || 'text', value: v ?? '', required: f.required, autocomplete: 'off', min: f.min, max: f.max, step: f.step, placeholder: f.placeholder });
    }
    inputs[f.name] = { el: input, f };
    return h('div', {}, h('label', {}, f.label), input, f.hint && h('div', { class: 'muted small' }, f.hint));
  }));
  modal(title, body, [
    { label: 'Cancel', kind: 'secondary', run: (c) => c() },
    {
      label: submitLabel,
      run: async (close) => {
        const out = {};
        for (const [name, { el, f }] of Object.entries(inputs)) {
          if (f.type === 'checkbox') out[name] = el.checked;
          else if (f.type === 'number') out[name] = el.value === '' ? null : Number(el.value);
          else if (f.type === 'select' && f.numeric) out[name] = el.value === '' ? null : Number(el.value);
          else if (f.type === 'datetime-local') out[name] = el.value ? new Date(el.value).toISOString() : null;
          else out[name] = el.value;
        }
        try { await onSubmit(out); close(); } catch (e) { err.textContent = errText(e); err.classList.remove('hidden'); }
      },
    },
  ], { wide });
}

export const fmtDate = (d) => (d ? new Date(d).toLocaleString() : '-');
export const toLocalInput = (d) => {
  const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset());
  return x.toISOString().slice(0, 16);
};
export function fmtMs(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return (hh ? `${hh}:${String(mm).padStart(2, '0')}` : String(mm)) + `:${String(ss).padStart(2, '0')}`;
}

export function loadingPanel(message = 'Loading...') {
  return h('div', { class: 'loading-panel', role: 'status', 'aria-live': 'polite' },
    h('span', { class: 'loading-spinner', 'aria-hidden': 'true' }),
    h('span', {}, message));
}

export function emptyPanel(title, message) {
  return h('div', { class: 'empty-panel' }, h('h3', {}, title), h('p', { class: 'muted' }, message));
}

export function table(cols, rows, empty = 'Nothing here yet.') {
  if (!rows.length) return h('p', { class: 'muted' }, empty);
  return h('div', { class: 'table-wrap' }, h('table', {},
    h('thead', {}, h('tr', {}, cols.map((c) => h('th', { class: c.right ? 'right' : '' }, c.label)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, cols.map((c) => h('td', { class: c.right ? 'right' : '' }, c.render ? c.render(r) : r[c.key] ?? '')))))));
}

export const pill = (text, cls = text) => h('span', { class: `pill ${String(cls).replace(/\s/g, '_')}` }, String(text).replace(/_/g, ' '));
export const btn = (label, onClick, cls = 'small secondary') => h('button', { class: cls, type: 'button', on: { click: onClick } }, label);

// Read a File chosen by the user as text.
export const readFile = (file) => new Promise((res, rej) => {
  const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error('Could not read file')); r.readAsText(file);
});
export function pickFile(accept) {
  return new Promise((resolve) => {
    const i = h('input', { type: 'file', accept, class: 'hidden' });
    i.addEventListener('change', () => resolve(i.files[0] || null));
    document.body.append(i); i.click(); setTimeout(() => i.remove(), 60000);
  });
}
