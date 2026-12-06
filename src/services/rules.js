// Security rules are stored as XML (validated against XSD) in the settings table.
const fs = require('fs');
const path = require('path');
const db = require('../db');
const xml = require('../lib/xml');

const KEY = 'security_rules_xml';
const DEFAULT_FILE = path.join(__dirname, '..', '..', 'config', 'security-rules.xml');
let cache = null;

async function getXml() {
  const row = await db.one('SELECT value FROM settings WHERE key = $1', [KEY]);
  return row ? row.value : fs.readFileSync(DEFAULT_FILE, 'utf8');
}

async function get() {
  if (!cache) cache = await xml.parseRules(await getXml());
  return cache;
}

async function save(xmlText) {
  const parsed = await xml.parseRules(xmlText); // validates against XSD
  await db.query(
    `INSERT INTO settings(key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [KEY, xmlText]);
  cache = parsed;
  return parsed;
}

const reset = () => { cache = null; };

module.exports = { get, getXml, save, reset };
