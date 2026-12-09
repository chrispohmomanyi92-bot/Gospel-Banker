// Ellen G. White comments on Bible verses, shown beside the KJV reader.
// The EGW Bible Commentary is copyrighted by the Ellen G. White Estate, so only short
// excerpts with their reference are bundled (fair use). Moderators can add more
// comments in the app; each one needs a source, and longer text needs permission.
import { db } from './db.js';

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

const JOHN_1 = 'https://text.egwwritings.org/read/94.631';
// Short excerpts that come with the app: { book, chapter, verse_from, verse_to, ... }.
export const STARTER_NOTES = [
  { book: 43, chapter: 1, verse_from: 1, verse_to: 3, title: 'The Eternity of Christ', text: 'If Christ made all things, He existed before all things.', source: 'SDA Bible Commentary, vol. 5, p. 1126.4', link: JOHN_1 },
  { book: 43, chapter: 1, verse_from: 1, verse_to: 3, title: 'Divine-Human Saviour', text: 'The apostle would call our attention from ourselves to the Author of our salvation.', source: 'SDA Bible Commentary, vol. 5, p. 1126.7', link: JOHN_1 },
  { book: 43, chapter: 1, verse_from: 14, verse_to: 14, title: 'The Incarnation an Unfathomable Mystery', text: 'In contemplating the incarnation of Christ in humanity, we stand baffled before an unfathomable mystery…', source: 'SDA Bible Commentary, vol. 5, p. 1130.5', link: JOHN_1 },
  { book: 43, chapter: 1, verse_from: 18, verse_to: 18, title: 'Manifestation of the Father', text: 'What speech is to thought, so is Christ to the invisible Father.', source: 'SDA Bible Commentary, vol. 5, p. 1131.6', link: JOHN_1 },
].map((n, i) => ({ id: `s${i + 1}`, starter: true, ...n }));

const clean = (v, max) => String(v ?? '').replace(/\r/g, '').trim().slice(0, max);

export function notesFor(book, chapter) {
  const rows = db.prepare('SELECT id, book, chapter, verse_from, verse_to, title, text, source, link FROM bible_notes WHERE book = ? AND chapter = ?').all(book, chapter);
  return [...STARTER_NOTES.filter((n) => n.book === book && n.chapter === chapter), ...rows]
    .sort((a, b) => a.verse_from - b.verse_from || a.verse_to - b.verse_to);
}

export function registerBibleNoteRoutes(app, { auth, staffOnly }) {
  const q = (sql) => db.prepare(sql);

  app.get('/api/bible-notes/:book/:chapter', auth, (req, res) => {
    res.json(notesFor(Number(req.params.book), Number(req.params.chapter)));
  });

  const fields = (b) => {
    const book = Number(b.book), chapter = Number(b.chapter), from = Number(b.verse_from);
    const to = b.verse_to === '' || b.verse_to == null ? from : Number(b.verse_to);
    if (![book, chapter, from, to].every(Number.isInteger) || book < 1 || book > 66 || chapter < 1 || from < 1 || to < from || to > 200) return { error: 'Please check the verse numbers.' };
    const text = clean(b.text, 6000);
    if (!text) return { error: 'Please type the comment.' };
    const source = clean(b.source, 300);
    if (!source) return { error: 'Please give the source, e.g. "SDA Bible Commentary, vol. 5, p. 1126".' };
    const link = clean(b.link, 500);
    if (link && !/^https:\/\/[^\s]+$/.test(link)) return { error: 'The link must start with https://' };
    return { book, chapter, from, to, title: clean(b.title, 160), text, source, link };
  };

  app.post('/api/bible-notes', auth, staffOnly, (req, res) => {
    const f = fields(req.body || {});
    if (f.error) return res.status(400).json({ error: f.error });
    res.json(q(`INSERT INTO bible_notes (book, chapter, verse_from, verse_to, title, text, source, link, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id, book, chapter, verse_from, verse_to, title, text, source, link`)
      .get(f.book, f.chapter, f.from, f.to, f.title, f.text, f.source, f.link, req.user.id));
  });

  app.put('/api/bible-notes/:id', auth, staffOnly, (req, res) => {
    const f = fields(req.body || {});
    if (f.error) return res.status(400).json({ error: f.error });
    const row = q(`UPDATE bible_notes SET book = ?, chapter = ?, verse_from = ?, verse_to = ?, title = ?, text = ?, source = ?, link = ?, updated_at = datetime('now')
      WHERE id = ? RETURNING id, book, chapter, verse_from, verse_to, title, text, source, link`)
      .get(f.book, f.chapter, f.from, f.to, f.title, f.text, f.source, f.link, Number(req.params.id));
    if (!row) return res.status(404).json({ error: 'Comment not found.' });
    res.json(row);
  });

  app.delete('/api/bible-notes/:id', auth, staffOnly, (req, res) => {
    const row = q('DELETE FROM bible_notes WHERE id = ? RETURNING id').get(Number(req.params.id));
    if (!row) return res.status(404).json({ error: 'Comment not found.' });
    res.json({ ok: true });
  });
}
