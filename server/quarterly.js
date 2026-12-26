// Sabbath School quarterly (Adult Bible Study Guide): the current quarter's lessons,
// each day's title, date and Bible references, and the daily lesson text, read from
// Adventech's public lesson repository on GitHub (the content of the Sabbath School app).
// The study guide is © General Conference of SDA; the owner of this app has permission
// to show it in full.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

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
    loading.set(id, fetchQuarter(id).then((found) => {
      // The lesson source drops older quarters after a while: keep the copy saved here.
      const data = found || entry?.data || null;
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

// One day's lesson (Markdown). Published lessons don't change, so they are kept on disk.
const dayMemo = new Map();
export async function lessonDay(id, week, day) {
  const key = `${id}/${two(week)}/${two(day)}`;
  if (dayMemo.has(key)) return dayMemo.get(key);
  const file = join(CACHE_DIR, id, `${two(week)}-${two(day)}.md`);
  let md = null;
  try { md = readFileSync(file, 'utf8'); } catch {}
  if (!md) {
    md = await get(`${SRC}/${key}.md`);
    if (!md) return null;
    try { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, md); } catch {}
  }
  const fm = frontMatter(md);
  const out = { id, week: Number(week), day: Number(day), title: fm.title || '', date: isoDate(fm.date), md: md.replace(/^---\n[\s\S]*?\n---\n*/, '') };
  if (dayMemo.size > 400) dayMemo.clear();
  dayMemo.set(key, out);
  return out;
}

// The quarter's cover picture, kept on disk after the first request.
async function coverFile(id) {
  const file = join(CACHE_DIR, id, 'cover.png');
  try { readFileSync(file); return file; } catch {}
  const res = await fetch(`${SRC}/${id}/cover.png`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) return null;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

// Every quarter this server knows: from the first one the app showed (2026-01) up to the
// next one, plus any saved on disk. Newest first.
const FIRST = '2026-01';
function knownIds(day = today()) {
  const ids = new Set();
  const [, next] = quarterIds(new Date(`${day}T12:00:00Z`));
  for (let id = FIRST; id <= next; id = nextId(id)) ids.add(id);
  try { for (const f of readdirSync(CACHE_DIR)) { const m = f.match(/^(\d{4}-0[1-4])\.json$/); if (m) ids.add(m[1]); } } catch {}
  return [...ids].sort().reverse();
}
const nextId = (id) => { const [y, q] = id.split('-').map(Number); return q === 4 ? `${y + 1}-01` : `${y}-${two(q + 1)}`; };

export async function quarterList(day = today()) {
  const out = [];
  for (const id of knownIds(day)) {
    const q = await quarter(id).catch(() => null);
    if (q && q.start <= day) out.push({ id: q.id, title: q.title, human_date: q.human_date, start: q.start, end: q.end, color: q.color, lessons: q.weeks.length });
  }
  return out;
}

// Save every lesson of every known quarter on disk, so past quarters stay readable here
// after the lesson source removes them. Runs once a day, a little at a time.
async function archiveAll() {
  for (const id of knownIds()) {
    const q = await quarter(id).catch(() => null);
    if (!q) continue;
    for (const w of q.weeks) for (const d of w.days) await lessonDay(id, w.n, d.n).catch(() => null);
    await coverFile(id).catch(() => null);
  }
}

export function registerQuarterlyRoutes(app) {
  if (process.env.NODE_ENV !== 'test') {
    setTimeout(() => archiveAll().catch(() => {}), 60 * 1000).unref?.();
    setInterval(() => archiveAll().catch(() => {}), 24 * 3600 * 1000).unref?.();
  }
  app.get('/api/quarterly/list', async (req, res) => {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(req.query.today || '') ? req.query.today : today();
    try { res.set('Cache-Control', 'no-cache').json(await quarterList(day)); }
    catch { res.status(502).json({ error: 'The list of quarters could not be loaded.' }); }
  });
  app.get('/api/quarterly/:id/cover.png', async (req, res) => {
    if (!/^\d{4}-0[1-4]$/.test(req.params.id)) return res.status(400).end();
    try {
      const file = await coverFile(req.params.id);
      if (!file) return res.status(404).end();
      res.set('Cache-Control', 'public, max-age=604800').type('png').sendFile(resolve(file));
    } catch { res.status(502).end(); }
  });
  // The whole quarter's lessons in one file, for reading offline.
  app.get('/api/quarterly/:id/all', async (req, res) => {
    const { id } = req.params;
    if (!/^\d{4}-0[1-4]$/.test(id)) return res.status(400).json({ error: 'No such quarter.' });
    try {
      const q = await quarter(id);
      if (!q) return res.status(404).json({ error: 'That quarter could not be found.' });
      const jobs = q.weeks.flatMap((w) => w.days.map((d) => [w.n, d.n]));
      const days = (await pool(jobs, 6, ([w, d]) => lessonDay(id, w, d).catch(() => null))).filter(Boolean);
      if (days.length < jobs.length) return res.status(502).json({ error: 'Some lessons could not be loaded. Please try again later.' });
      res.set('Cache-Control', 'no-cache').json({ ...q, days });
    } catch {
      res.status(502).json({ error: 'The lessons could not be loaded. Please try again later.' });
    }
  });
  app.get('/api/quarterly/:id/:week/:day', async (req, res) => {
    const { id, week, day } = req.params;
    if (!/^\d{4}-0[1-4]$/.test(id) || !/^\d{1,2}$/.test(week) || !/^[1-7]$/.test(day) || Number(week) < 1 || Number(week) > 14) return res.status(400).json({ error: 'No such lesson.' });
    try {
      const d = await lessonDay(id, week, day);
      if (!d) return res.status(404).json({ error: 'That lesson could not be found.' });
      res.set('Cache-Control', 'public, max-age=3600').json(d);
    } catch {
      res.status(502).json({ error: 'The lesson could not be loaded. Please try again later.' });
    }
  });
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
