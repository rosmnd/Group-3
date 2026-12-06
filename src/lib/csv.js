// Minimal RFC 4180 parser/serializer. Serializer neutralizes spreadsheet formula injection.
function parse(text) {
  const rows = [];
  let row = [], f = '', q = false;
  text = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f); f = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else f += c;
  }
  row.push(f);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

// Returns array of objects keyed by lower-cased header.
function parseObjects(text) {
  const [head, ...rest] = parse(text);
  if (!head) return [];
  const keys = head.map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  return rest.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] || '').trim()])));
}

function cell(v) {
  let s = v == null ? '' : v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const stringify = (rows) => rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';

module.exports = { parse, parseObjects, stringify };
