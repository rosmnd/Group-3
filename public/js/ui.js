// Shared visual helpers used by the student portal and the staff console.
import { h } from './common.js';
import { icon } from './icons.js';

export const PALETTE = ['#1967d2', '#188038', '#e37400', '#a142f4', '#d93025', '#007b83', '#c2185b', '#5f6368', '#3367d6', '#0b8043'];
export const colorOf = (id) => PALETTE[Number(id) % PALETTE.length];
const hashStr = (s) => [...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

export const initials = (n) => {
  const p = String(n || '?').replace(/^(prof\.?|dr\.?)\s+/i, '').trim().split(/\s+/);
  return ((p[0]?.[0] || '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
};

export function avatar(name, size = 40, color) {
  const a = h('div', { class: 'avatar', title: name }, initials(name));
  a.style.width = a.style.height = `${size}px`;
  a.style.fontSize = `${Math.round(size * 0.4)}px`;
  a.style.background = color || PALETTE[hashStr(name) % PALETTE.length];
  return a;
}

// "More actions" menu. Positioned with fixed coordinates so table scroll containers cannot clip it.
export function kebab(items) {
  const menu = h('div', { class: 'menu floating hidden', role: 'menu' }, items.filter(Boolean).map((it) =>
    h('button', { type: 'button', class: it.danger ? 'danger-text' : '', on: { click: (e) => { e.stopPropagation(); menu.classList.add('hidden'); it.run(); } } }, it.label)));
  const btn = h('button', { class: 'icon-btn', type: 'button', title: 'More actions', 'aria-label': 'More actions', on: { click: (e) => {
    e.stopPropagation();
    document.querySelectorAll('.menu.floating').forEach((m) => { if (m !== menu) m.classList.add('hidden'); });
    menu.classList.toggle('hidden');
    if (menu.classList.contains('hidden')) return;
    const r = e.currentTarget.getBoundingClientRect();
    menu.style.top = `${Math.max(8, Math.min(r.bottom, window.innerHeight - menu.offsetHeight - 8))}px`;
    menu.style.left = `${Math.max(8, r.right - menu.offsetWidth)}px`;
  } } }, icon('moreVert', 20));
  return h('span', { class: 'kebab' }, btn, menu);
}
const closeAll = () => document.querySelectorAll('.menu.floating').forEach((m) => m.classList.add('hidden'));
document.addEventListener('click', closeAll);
window.addEventListener('scroll', closeAll, true);
window.addEventListener('resize', closeAll);

// Button with a dropdown menu. `label` is a node/string (or array) shown on the button.
export function dropdown(label, items) {
  const menu = h('div', { class: 'menu floating hidden', role: 'menu' }, items.filter(Boolean).map((it) =>
    h('button', { type: 'button', on: { click: (e) => { e.stopPropagation(); menu.classList.add('hidden'); it.run(); } } }, it.label)));
  const btn = h('button', { class: 'create-btn', type: 'button', on: { click: (e) => {
    e.stopPropagation();
    document.querySelectorAll('.menu.floating').forEach((m) => { if (m !== menu) m.classList.add('hidden'); });
    menu.classList.toggle('hidden');
    if (menu.classList.contains('hidden')) return;
    const r = e.currentTarget.getBoundingClientRect();
    menu.style.top = `${r.bottom + 4}px`;
    menu.style.left = `${r.left}px`;
  } } }, label);
  return h('span', { class: 'kebab' }, btn, menu);
}

// Round letter avatar for a class (sidebar entries).
export function letterAvatar(title, id, size = 32) {
  const a = h('div', { class: 'avatar' }, String(title || '?')[0].toUpperCase());
  a.style.width = a.style.height = `${size}px`;
  a.style.fontSize = `${Math.round(size * 0.44)}px`;
  a.style.background = colorOf(id);
  return a;
}
