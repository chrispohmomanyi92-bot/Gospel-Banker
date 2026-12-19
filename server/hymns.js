// SDA Hymnal in other languages. The English index (numbers, titles, public-domain
// words and sheet music) is a static file, public/hymnal/en.json. Hymns in other
// languages are added by moderators here, each linked to its English hymn number,
// because most translated hymnals are still under copyright and need permission.
import multer from 'multer';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { db } from './db.js';

export const HYMN_LANGUAGES = [
  { code: 'en', name: 'English', native: 'English' },
  { code: 'sw', name: 'Swahili', native: 'Kiswahili' },
  { code: 'fr', name: 'French', native: 'Français' },
  { code: 'es', name: 'Spanish', native: 'Español' },
  { code: 'pt', name: 'Portuguese', native: 'Português' },
  { code: 'de', name: 'German', native: 'Deutsch' },
  { code: 'guz', name: 'Ekegusii', native: 'Ekegusii' },
  { code: 'luo', name: 'Dholuo', native: 'Dholuo' },
  { code: 'lg', name: 'Luganda', native: 'Luganda' },
  { code: 'rw', name: 'Kinyarwanda', native: 'Ikinyarwanda' },
  { code: 'am', name: 'Amharic', native: 'አማርኛ' },
  { code: 'ko', name: 'Korean', native: '한국어' },
];
// English is allowed too: an admin entry adds a new English hymn, or gives a bundled one
// words and sheet music (for example from a hymnal the church has permission to use).
const isLang = (c) => HYMN_LANGUAGES.some((l) => l.code === c);

db.exec(`
CREATE TABLE IF NOT EXISTS hymns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lang TEXT NOT NULL,
  number INTEGER NOT NULL,                  -- number in that language's hymnal
  title TEXT NOT NULL,
  english_number INTEGER,                   -- matching hymn in the 1985 SDA Hymnal (English)
  verses TEXT NOT NULL DEFAULT '[]',        -- JSON array of verse texts
  refrain TEXT NOT NULL DEFAULT '',
  score_file TEXT,                          -- uploaded sheet music (image or PDF)
  source TEXT NOT NULL DEFAULT '',          -- hymnal / translator, and the permission or public-domain basis
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (lang, number)
);
CREATE INDEX IF NOT EXISTS idx_hymns_lang ON hymns(lang, number);
`);

// Bundled hymnals added with the copyright holder's permission (see each row's source).
// Loaded once at start-up: only numbers that are missing are added, so anything an
// admin has typed or corrected in the app is never overwritten.
const SEEDS = { sw: './seed/hymns-sw.json' };
for (const [lang, file] of Object.entries(SEEDS)) {
  let rows = [];
  try { rows = JSON.parse(readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8')); } catch { continue; }
  const add = db.prepare(`INSERT OR IGNORE INTO hymns (lang, number, title, english_number, verses, refrain, source)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  let added = 0;
  for (const h of rows) {
    const verses = String(h.words || '').split(/\n\s*\n/).map((v) => v.trim()).filter(Boolean).slice(0, 12);
    added += add.run(lang, h.number, h.title, h.english_number ?? null, JSON.stringify(verses), h.refrain || '', h.source).changes;
  }
  if (added) console.log(`Hymnal: added ${added} bundled ${lang} hymns`);
}

// English titles, so other languages can show "English #108 Amazing Grace".
const EN = JSON.parse(readFileSync(fileURLToPath(new URL('../public/hymnal/en.json', import.meta.url)), 'utf8'));
export const englishTitle = (n) => db.prepare("SELECT title FROM hymns WHERE lang = 'en' AND number = ?").get(Number(n))?.title
  || EN.hymns.find((h) => h.n === Number(n))?.t || null;

const SCORE_DIR = join(resolve(process.env.MEDIA_DIR || './data/media'), 'scores');
mkdirSync(SCORE_DIR, { recursive: true });
const SCORE_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'application/pdf': '.pdf' };
const scoreUpload = multer({
  storage: multer.diskStorage({
    destination: SCORE_DIR,
    filename: (req, file, cb) => cb(null, randomBytes(16).toString('hex') + SCORE_TYPES[file.mimetype]),
  }),
  limits: { fileSize: 15 * 1024 * 1024, files: 1, fields: 20 },
  fileFilter: (req, file, cb) => {
    const ok = file.fieldname === 'score' && SCORE_TYPES[file.mimetype];
    cb(ok ? null : new Error('Sheet music must be a JPG, PNG, WebP picture or a PDF.'), Boolean(ok));
  },
}).single('score');
const removeScore = (name) => { if (name) try { unlinkSync(join(SCORE_DIR, name)); } catch {} };

const clean = (v, max) => String(v ?? '').replace(/\r/g, '').trim().slice(0, max);
// Verses typed into one box, separated by a blank line.
export const splitVerses = (text) => clean(text, 20000).split(/\n\s*\n/).map((v) => v.trim()).filter(Boolean).slice(0, 12);

export function registerHymnRoutes(app, { auth, staffOnly }) {
  const q = (sql) => db.prepare(sql);
  const shape = (h) => h && ({
    id: h.id, lang: h.lang, number: h.number, title: h.title, english_number: h.english_number,
    english_title: h.english_number ? englishTitle(h.english_number) : null,
    verses: JSON.parse(h.verses || '[]'), refrain: h.refrain, source: h.source,
    score_url: h.score_file ? `/media/scores/${h.score_file}` : null,
    score_type: h.score_file ? (h.score_file.endsWith('.pdf') ? 'pdf' : 'image') : null,
  });

  app.get('/api/hymnal/languages', (req, res) => {
    const counts = Object.fromEntries(q('SELECT lang, COUNT(*) AS n FROM hymns GROUP BY lang').all().map((r) => [r.lang, r.n]));
    res.json(HYMN_LANGUAGES.map((l) => ({ ...l, count: l.code === 'en' ? EN.hymns.length + q("SELECT COUNT(*) AS n FROM hymns WHERE lang = 'en' AND number > ?").get(EN.hymns.length).n : counts[l.code] || 0 })));
  });

  app.get('/api/hymns', auth, (req, res) => {
    const lang = String(req.query.lang || '');
    if (!isLang(lang)) return res.status(400).json({ error: 'Unknown language.' });
    res.json(q('SELECT * FROM hymns WHERE lang = ? ORDER BY number').all(lang).map((h) => {
      const s = shape(h);
      return { id: s.id, number: s.number, title: s.title, english_number: s.english_number, english_title: s.english_title, has_words: s.verses.length > 0, has_score: Boolean(s.score_url) };
    }));
  });

  // Every hymn of one language with its words, for "Download this hymnal".
  app.get('/api/hymnal/:lang/all', auth, (req, res) => {
    const lang = String(req.params.lang);
    if (!isLang(lang)) return res.status(400).json({ error: 'Unknown language.' });
    res.json(q('SELECT * FROM hymns WHERE lang = ? ORDER BY number').all(lang).map(shape));
  });

  // Every translation of one English hymn, e.g. to show "Also in Kiswahili #12".
  app.get('/api/hymns/english/:number', auth, (req, res) => {
    res.json(q('SELECT id, lang, number, title FROM hymns WHERE english_number = ? AND lang != \'en\' ORDER BY lang').all(Number(req.params.number)));
  });

  app.get('/api/hymns/:lang/:number', auth, (req, res) => {
    const h = q('SELECT * FROM hymns WHERE lang = ? AND number = ?').get(String(req.params.lang), Number(req.params.number));
    if (!h) return res.status(404).json({ error: 'Hymn not found.' });
    res.json(shape(h));
  });

  // Runs the upload, then the handler; removes the file if the handler fails.
  const withScore = (handler) => (req, res) => scoreUpload(req, res, async (err) => {
    const fail = (status, error) => { removeScore(req.file?.filename); res.status(status).json({ error }); };
    if (err) return fail(400, err.code === 'LIMIT_FILE_SIZE' ? 'Sheet music can be up to 15 MB.' : err.message);
    try { await handler(req, res, fail); } catch (e) { console.error(e); fail(500, 'Something went wrong.'); }
  });

  const fields = (body, lang) => {
    const number = Number(body.number);
    const english = lang === 'en' ? null : body.english_number === '' || body.english_number == null ? null : Number(body.english_number);
    if (!Number.isInteger(number) || number < 1 || number > 2000) return { error: 'Please enter the hymn number.' };
    if (english !== null && !englishTitle(english)) return { error: 'There is no English hymn with that number.' };
    const title = clean(body.title, 160);
    if (!title) return { error: 'Please enter the title.' };
    const source = clean(body.source, 300);
    if (!source) return { error: 'Please say where these words come from and why they may be shared (public domain or permission).' };
    return { number, english_number: english, title, verses: JSON.stringify(splitVerses(body.words)), refrain: clean(body.refrain, 2000), source };
  };

  app.post('/api/hymns', auth, staffOnly, withScore(async (req, res, fail) => {
    const lang = String(req.body.lang || '');
    if (!isLang(lang)) return fail(400, 'Please choose a language.');
    const f = fields(req.body, lang);
    if (f.error) return fail(400, f.error);
    if (q('SELECT 1 FROM hymns WHERE lang = ? AND number = ?').get(lang, f.number)) return fail(409, `Hymn ${f.number} already exists in this language.`);
    const row = q(`INSERT INTO hymns (lang, number, title, english_number, verses, refrain, score_file, source, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`).get(lang, f.number, f.title, f.english_number, f.verses, f.refrain, req.file?.filename || null, f.source, req.user.id);
    res.json(shape(row));
  }));

  app.put('/api/hymns/:id', auth, staffOnly, withScore(async (req, res, fail) => {
    const h = q('SELECT * FROM hymns WHERE id = ?').get(Number(req.params.id));
    if (!h) return fail(404, 'Hymn not found.');
    const f = fields(req.body, h.lang);
    if (f.error) return fail(400, f.error);
    if (q('SELECT 1 FROM hymns WHERE lang = ? AND number = ? AND id != ?').get(h.lang, f.number, h.id)) return fail(409, `Hymn ${f.number} already exists in this language.`);
    const dropScore = req.body.remove_score === '1';
    const score = req.file?.filename || (dropScore ? null : h.score_file);
    const row = q(`UPDATE hymns SET number = ?, title = ?, english_number = ?, verses = ?, refrain = ?, score_file = ?, source = ?, updated_at = datetime('now')
      WHERE id = ? RETURNING *`).get(f.number, f.title, f.english_number, f.verses, f.refrain, score, f.source, h.id);
    if (h.score_file && h.score_file !== score) removeScore(h.score_file);
    res.json(shape(row));
  }));

  app.delete('/api/hymns/:id', auth, staffOnly, (req, res) => {
    const h = q('DELETE FROM hymns WHERE id = ? RETURNING score_file').get(Number(req.params.id));
    if (!h) return res.status(404).json({ error: 'Hymn not found.' });
    removeScore(h.score_file);
    res.json({ ok: true });
  });
}
