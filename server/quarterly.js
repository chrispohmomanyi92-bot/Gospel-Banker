// Sabbath School quarterly (Adult Bible Study Guide): the current quarter's lesson
// and day titles, dates and Bible references, so members can follow along each day.
// The index comes from Adventech's public lesson repository on GitHub (the content of
// the Sabbath School app). The lesson text itself is © General Conference of SDA and
// may not be republished without written permission, so the app shows only titles,
// dates and Bible references, and links to the official places to read the lesson.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const SRC = process.env.QUARTERLY_SOURCE || 'https://raw.githubusercontent.com/Adventech/sabbath-school-lessons/master/src/en';
const CACHE_DIR = join(dirname(process.env.DB_PATH || './data/gospel-banker.db'), 'quarterly');
const FRESH_MS = 3 * 24 * 3600 * 1000; // titles rarely change once a quarter is published
const memo = new Map(); // id -> { at, data } (data null = quarter not published yet)
const loading = new Map();

// "26/12/2026" -> "2026-12-26"
const isoDate = (d) => { const m = String(d || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null; };
const unquote = (s) => s.trim().replace(/^(["'])(.*)\1$/, '$2').trim();
// Flat "key: value" lines of a YAML header or info.yml (all this needs).
function fields(text) {
  const out = {};
  for (const line of String(text).split('\n')) {
    const m = line.match(/^\s{0,4}([a-z_]+):\s*(.+)$/);
    if (m && !(m[1] in out)) out[m[1]] = unquote(m[2]);
  }
  return out;
}
const frontMatter = (md) => fields((String(md).match(/^---\n([\s\S]*?)\n---/) || [])[1] || '');

// Bible references only (no lesson or Bible-version text): the "Read for This Week's
// Study" list and the reference of the memory text, e.g. "Daniel 2:27, 28, NIV".
export function sabbathRefs(md) {
  const body = String(md).replace(/^---\n[\s\S]*?\n---/, '');
  const read = (body.match(/Read for This Week.s Study\s*\n+\s*([^\n]+)/i) || [])[1] || '';
  const mem = (body.match(/Memory Text:[\s\S]*?\n>\s*([^\n]+)/i) || [])[1] || '';
  const memRef = (mem.match(/\(([^()]*\d[^()]*)\)\s*\.?\s*$/) || [])[1] || '';
  return {
    reading: read.replace(/[*_`]/g, '').replace(/\.\s*$/, '').trim(),
    memory_ref: memRef.replace(/,\s*(KJV|NKJV|NIV|ESV|NASB|NRSV|RSV|NLT|NET|CSB|ASV|TLB|MSG|NCV|NAB|NJB|CEV|GNT)\s*$/i, '').trim(),
    memory_version: (memRef.match(/,\s*([A-Z]{2,5})\s*$/) || [])[1] || '',
  };
}

async function get(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'GospelBanker/1.0' } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Lesson source answered ${res.status}`);
  return res.text();
}
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
}
const two = (n) => String(n).padStart(2, '0');

async function fetchQuarter(id) {
  const info = await get(`${SRC}/${id}/info.yml`);
  if (!info) return null;
  const q = fields(info);
  const weekInfos = await pool(Array.from({ length: 14 }, (_, k) => k + 1), 6, (n) => get(`${SRC}/${id}/${two(n)}/info.yml`).catch(() => null));
  const weeks = [];
  for (const [k, text] of weekInfos.entries()) {
    if (!text) break;
    const w = fields(text);
    weeks.push({ n: k + 1, title: w.title || `Lesson ${k + 1}`, start: isoDate(w.start_date), end: isoDate(w.end_date) });
  }
  await pool(weeks, 4, async (w) => {
    const days = await pool([1, 2, 3, 4, 5, 6, 7], 7, (d) => get(`${SRC}/${id}/${two(w.n)}/${two(d)}.md`).catch(() => null));
    w.days = days.map((md, k) => md && { n: k + 1, title: frontMatter(md).title || '', date: isoDate(frontMatter(md).date) }).filter(Boolean);
    if (days[0]) Object.assign(w, sabbathRefs(days[0]));
  });
  return {
    id, title: q.title || '', human_date: q.human_date || '', start: isoDate(q.start_date), end: isoDate(q.end_date),
    color: /^#[0-9a-f]{6}$/i.test(q.color_primary || '') ? q.color_primary : '#2E4161',
    weeks, ssnet: ssnetIndex(id),
  };
}
// Sabbath School Net's copy of the same quarter, e.g. 2027-01 -> https://www.ssnet.org/lessons/27a/
export const ssnetIndex = (id) => { const [y, q] = id.split('-'); return `https://www.ssnet.org/lessons/${y.slice(2)}${'abcd'[Number(q) - 1]}/`; };

function readDisk(id) { try { return JSON.parse(readFileSync(join(CACHE_DIR, `${id}.json`), 'utf8')); } catch { return null; } }
function writeDisk(id, entry) { try { mkdirSync(CACHE_DIR, { recursive: true }); writeFileSync(join(CACHE_DIR, `${id}.json`), JSON.stringify(entry)); } catch {} }

export async function quarter(id) {
  let entry = memo.get(id) || readDisk(id);
  if (entry) memo.set(id, entry);
  if (entry && Date.now() - entry.at < FRESH_MS) return entry.data;
  if (!loading.has(id)) {
    loading.set(id, fetchQuarter(id).then((data) => {
      const fresh = { at: Date.now(), data };
      memo.set(id, fresh); writeDisk(id, fresh); return data;
    }).finally(() => loading.delete(id)));
  }
  // A stale copy answers at once while the new one loads; with none, wait for it.
  if (entry) { loading.get(id).catch(() => {}); return entry.data; }
  return loading.get(id);
}

// The quarter ids around a date: this calendar quarter, the next and the previous
// (a quarter starts on the last Sabbath of the month before, e.g. 2027-01 starts 26 Dec 2026).
export function quarterIds(date = new Date()) {
  const y = date.getUTCFullYear(), q = Math.floor(date.getUTCMonth() / 3) + 1;
  const id = (yy, qq) => (qq > 4 ? id(yy + 1, qq - 4) : qq < 1 ? id(yy - 1, qq + 4) : `${yy}-${two(qq)}`);
  return [id(y, q), id(y, q + 1), id(y, q - 1)];
}

// Today in East Africa by default (where most members are), as YYYY-MM-DD.
export const today = (tz = 'Africa/Nairobi') => new Date().toLocaleDateString('en-CA', { timeZone: tz });

export async function currentQuarter(day = today()) {
  const ids = quarterIds(new Date(`${day}T12:00:00Z`));
  const found = [];
  for (const id of ids) {
    const q = await quarter(id).catch(() => null);
    if (q) found.push(q);
    if (q && q.start <= day && day <= q.end) return q;
  }
  return found.sort((a, b) => a.start.localeCompare(b.start)).find((q) => q.start > day) || found[0] || null;
}

export function registerQuarterlyRoutes(app) {
  app.get('/api/quarterly', async (req, res) => {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(req.query.today || '') ? req.query.today : today();
    try {
      const q = /^\d{4}-0[1-4]$/.test(req.query.id || '') ? await quarter(req.query.id) : await currentQuarter(day);
      if (!q) return res.status(404).json({ error: 'The Sabbath School lessons could not be found right now.' });
      res.set('Cache-Control', 'no-cache').json(q);
    } catch {
      res.status(502).json({ error: 'The Sabbath School lessons could not be loaded. Please try again later.' });
    }
  });
}
