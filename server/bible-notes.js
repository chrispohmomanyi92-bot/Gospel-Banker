// Ellen G. White comments on Bible verses, shown beside the KJV reader.
// The EGW Bible Commentary is copyrighted by the Ellen G. White Estate, so only short
// excerpts with their reference are bundled (fair use), plus full comments the owner has
// permission to use (server/seed/egw-bc-vol*.json). Moderators can add more comments in
// the app; each one needs a source, and longer text needs permission.
import { readFileSync } from 'node:fs';
import { db } from './db.js';
import { addColumn } from './videos.js';

db.exec(`
CREATE TABLE IF NOT EXISTS bible_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book INTEGER NOT NULL,
  chapter INTEGER NOT NULL,
  verse_from INTEGER NOT NULL,
  verse_to INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  source TEXT NOT NULL,                     -- e.g. "5BC 1126.4", and the permission basis
  link TEXT NOT NULL DEFAULT '',            -- where to read the full comment
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_bible_notes ON bible_notes(book, chapter, verse_from);
`);
// A reader's own note: only that reader sees it. NULL = shared with everyone (added by an admin).
addColumn('bible_notes', 'private_to', 'INTEGER REFERENCES users(id)');

const JOHN_1 = 'https://text.egwwritings.org/read/94.631';
// Short excerpts that come with the app: { book, chapter, verse_from, verse_to, ... }.
export const STARTER_NOTES = [
  { book: 43, chapter: 1, verse_from: 1, verse_to: 3, title: 'The Eternity of Christ', text: 'If Christ made all things, He existed before all things.', source: 'SDA Bible Commentary, vol. 5, p. 1126.4', link: JOHN_1 },
  { book: 43, chapter: 1, verse_from: 1, verse_to: 3, title: 'Divine-Human Saviour', text: 'The apostle would call our attention from ourselves to the Author of our salvation.', source: 'SDA Bible Commentary, vol. 5, p. 1126.7', link: JOHN_1 },
  { book: 43, chapter: 1, verse_from: 14, verse_to: 14, title: 'The Incarnation an Unfathomable Mystery', text: 'In contemplating the incarnation of Christ in humanity, we stand baffled before an unfathomable mystery…', source: 'SDA Bible Commentary, vol. 5, p. 1130.5', link: JOHN_1 },
  { book: 43, chapter: 1, verse_from: 18, verse_to: 18, title: 'Manifestation of the Father', text: 'What speech is to thought, so is Christ to the invisible Father.', source: 'SDA Bible Commentary, vol. 5, p. 1131.6', link: JOHN_1 },
];
// Full EGW comments from SDA Bible Commentary vol. 1 (Genesis–Deuteronomy), used with permission.
for (const file of ['./seed/egw-bc-vol1.json']) {
  try { STARTER_NOTES.push(...JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))); } catch (e) { console.warn('EGW commentary seed not loaded:', file, e.message); }
}
STARTER_NOTES.forEach((n, i) => Object.assign(n, { id: `s${i + 1}`, starter: true, link: n.link || '' }));

const clean = (v, max) => String(v ?? '').replace(/\r/g, '').trim().slice(0, max);

const COLS = 'id, book, chapter, verse_from, verse_to, title, text, source, link, private_to';
const shape = (r) => { const { private_to, ...n } = r; return { ...n, mine: private_to != null }; };

export function notesFor(book, chapter, userId) {
  const rows = db.prepare(`SELECT ${COLS} FROM bible_notes WHERE book = ? AND chapter = ? AND (private_to IS NULL OR private_to = ?)`).all(book, chapter, userId ?? -1).map(shape);
  return [...STARTER_NOTES.filter((n) => n.book === book && n.chapter === chapter), ...rows]
    .sort((a, b) => a.verse_from - b.verse_from || a.verse_to - b.verse_to);
}

export function registerBibleNoteRoutes(app, { auth, isStaff }) {
  const q = (sql) => db.prepare(sql);

  app.get('/api/bible-notes/:book/:chapter', auth, (req, res) => {
    res.json(notesFor(Number(req.params.book), Number(req.params.chapter), req.user.id));
  });

  const fields = (b, shared) => {
    const book = Number(b.book), chapter = Number(b.chapter), from = Number(b.verse_from);
    const to = b.verse_to === '' || b.verse_to == null ? from : Number(b.verse_to);
    if (![book, chapter, from, to].every(Number.isInteger) || book < 1 || book > 66 || chapter < 1 || from < 1 || to < from || to > 200) return { error: 'Please check the verse numbers.' };
    const text = clean(b.text, 6000);
    if (!text) return { error: 'Please type the comment.' };
    const source = clean(b.source, 300);
    if (shared && !source) return { error: 'Please give the source, e.g. "SDA Bible Commentary, vol. 5, p. 1126".' };
    const link = clean(b.link, 500);
    if (link && !/^https:\/\/[^\s]+$/.test(link)) return { error: 'The link must start with https://' };
    return { book, chapter, from, to, title: clean(b.title, 160), text, source, link };
  };

  // Anyone can add a note; it stays private unless an admin/moderator shares it with everyone.
  app.post('/api/bible-notes', auth, (req, res) => {
    const b = req.body || {};
    const shared = isStaff(req.user) && b.shared !== false && b.shared !== '0';
    const f = fields(b, shared);
    if (f.error) return res.status(400).json({ error: f.error });
    res.json(shape(q(`INSERT INTO bible_notes (book, chapter, verse_from, verse_to, title, text, source, link, created_by, private_to)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING ${COLS}`)
      .get(f.book, f.chapter, f.from, f.to, f.title, f.text, f.source, f.link, req.user.id, shared ? null : req.user.id)));
  });

  // Your own private note, or (admins/moderators) a shared one.
  const editable = (req, res) => {
    const n = q('SELECT * FROM bible_notes WHERE id = ?').get(Number(req.params.id));
    if (!n || (n.private_to != null && n.private_to !== req.user.id)) { res.status(404).json({ error: 'Note not found.' }); return null; }
    if (n.private_to == null && !isStaff(req.user)) { res.status(403).json({ error: 'Only admins can change shared comments.' }); return null; }
    return n;
  };

  app.put('/api/bible-notes/:id', auth, (req, res) => {
    const n = editable(req, res);
    if (!n) return;
    const f = fields(req.body || {}, n.private_to == null);
    if (f.error) return res.status(400).json({ error: f.error });
    res.json(shape(q(`UPDATE bible_notes SET book = ?, chapter = ?, verse_from = ?, verse_to = ?, title = ?, text = ?, source = ?, link = ?, updated_at = datetime('now')
      WHERE id = ? RETURNING ${COLS}`).get(f.book, f.chapter, f.from, f.to, f.title, f.text, f.source, f.link, n.id)));
  });

  app.delete('/api/bible-notes/:id', auth, (req, res) => {
    const n = editable(req, res);
    if (!n) return;
    q('DELETE FROM bible_notes WHERE id = ?').run(n.id);
    res.json({ ok: true });
  });
}
