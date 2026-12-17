// Member safety: report people or what they post, and block people.
// Google Play requires both in apps where members post and chat.
import { db } from './db.js';

const q = (sql) => db.prepare(sql);

db.exec(`
CREATE TABLE IF NOT EXISTS user_blocks (
  blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (blocker_id, blocked_id)
);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                              -- user | post | comment | message | video | video_comment
  target_id INTEGER NOT NULL,
  target_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  excerpt TEXT NOT NULL DEFAULT '',                -- a copy of what was reported, for moderators
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',             -- open | removed | dismissed
  handled_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  handled_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS reports_status ON reports(status);
`);

export const REPORT_REASONS = {
  abuse: 'Bullying, harassment or hate',
  sexual: 'Sexual or indecent content',
  violence: 'Violence or threats',
  spam: 'Spam or scam',
  false: 'False teaching or misleading',
  other: 'Something else',
};

// SQL piece: "this author is not someone the viewer blocked". Bind the viewer's id.
export const NOT_BLOCKED = (col) => `${col} NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?)`;
export const blockedIds = (uid) => q('SELECT blocked_id FROM user_blocks WHERE blocker_id = ?').all(uid).map((r) => r.blocked_id);
// Either person blocked the other: no direct messages between them.
export const blockedBetween = (a, b) => Boolean(q(`SELECT 1 FROM user_blocks
  WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)`).get(a, b, b, a));

// What each kind of report points at: who wrote it, a short copy, and how to remove it.
const TARGETS = {
  user: { find: (id) => q('SELECT id AS user_id, display_name || \' (@\' || username || \')\' AS text FROM users WHERE id = ?').get(id), remove: null },
  post: { find: (id) => q('SELECT author_id AS user_id, body AS text FROM posts WHERE id = ?').get(id), remove: (id) => q('DELETE FROM posts WHERE id = ?').run(id) },
  comment: { find: (id) => q('SELECT author_id AS user_id, body AS text FROM comments WHERE id = ?').get(id), remove: (id) => q('DELETE FROM comments WHERE id = ?').run(id) },
  message: { find: (id) => q('SELECT sender_id AS user_id, body AS text, conversation_id FROM messages WHERE id = ?').get(id), remove: (id) => q(`UPDATE messages SET body = '[Removed by a moderator]' WHERE id = ?`).run(id) },
  video: { find: (id) => q(`SELECT uploader_id AS user_id, title AS text FROM videos WHERE id = ?`).get(id), remove: (id) => q(`UPDATE videos SET status = 'rejected' WHERE id = ?`).run(id) },
  video_comment: { find: (id) => q('SELECT author_id AS user_id, body AS text FROM video_comments WHERE id = ?').get(id), remove: (id) => q('DELETE FROM video_comments WHERE id = ?').run(id) },
};

export function registerSafetyRoutes(app, { auth, staffOnly, publicUser, isMember }) {
  app.post('/api/reports', auth, (req, res) => {
    const { kind, id, reason, details = '' } = req.body || {};
    const t = TARGETS[kind];
    if (!t) return res.status(400).json({ error: 'Unknown report type.' });
    if (!REPORT_REASONS[reason]) return res.status(400).json({ error: 'Please choose a reason.' });
    const target = t.find(Number(id));
    if (!target) return res.status(404).json({ error: 'That is no longer there.' });
    if (kind === 'message' && !isMember(target.conversation_id, req.user.id)) return res.status(404).json({ error: 'That is no longer there.' });
    if (target.user_id === req.user.id) return res.status(400).json({ error: "You can't report yourself." });
    const dupe = q(`SELECT 1 FROM reports WHERE reporter_id = ? AND kind = ? AND target_id = ? AND status = 'open'`).get(req.user.id, kind, Number(id));
    if (!dupe) {
      q(`INSERT INTO reports (reporter_id, kind, target_id, target_user_id, excerpt, reason, details) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(req.user.id, kind, Number(id), target.user_id ?? null, String(target.text || '').slice(0, 500), reason, String(details).trim().slice(0, 1000));
    }
    res.json({ ok: true, message: 'Thank you. A moderator will look at this.' });
  });

  app.get('/api/blocks', auth, (req, res) => {
    res.json(q(`SELECT u.* FROM user_blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = ? ORDER BY b.created_at DESC`)
      .all(req.user.id).map(publicUser));
  });

  app.post('/api/blocks/:id', auth, (req, res) => {
    const id = Number(req.params.id);
    if (id === req.user.id) return res.status(400).json({ error: "You can't block yourself." });
    if (!q('SELECT 1 FROM users WHERE id = ?').get(id)) return res.status(404).json({ error: 'Not found' });
    q('INSERT OR IGNORE INTO user_blocks (blocker_id, blocked_id) VALUES (?, ?)').run(req.user.id, id);
    res.json({ ok: true, blocked: blockedIds(req.user.id) });
  });

  app.delete('/api/blocks/:id', auth, (req, res) => {
    q('DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?').run(req.user.id, Number(req.params.id));
    res.json({ ok: true, blocked: blockedIds(req.user.id) });
  });

  app.get('/api/admin/reports', auth, staffOnly, (req, res) => {
    res.json(q(`SELECT r.*, ru.display_name AS reporter_name, tu.display_name AS target_name, tu.username AS target_username,
        (SELECT COUNT(*) FROM reports o WHERE o.kind = r.kind AND o.target_id = r.target_id AND o.status = 'open') AS times
      FROM reports r LEFT JOIN users ru ON ru.id = r.reporter_id LEFT JOIN users tu ON tu.id = r.target_user_id
      WHERE r.status = 'open' ORDER BY r.id DESC LIMIT 200`).all().map((r) => ({ ...r, reason_label: REPORT_REASONS[r.reason] })));
  });

  // Moderators either remove what was reported or dismiss the report.
  // Every open report on the same thing is closed together.
  app.post('/api/admin/reports/:id', auth, staffOnly, (req, res) => {
    const r = q('SELECT * FROM reports WHERE id = ?').get(req.params.id);
    if (!r) return res.status(404).json({ error: 'Not found' });
    const action = req.body?.action;
    if (!['remove', 'dismiss'].includes(action)) return res.status(400).json({ error: 'Choose remove or dismiss.' });
    if (action === 'remove') {
      const remove = TARGETS[r.kind]?.remove;
      if (!remove) return res.status(400).json({ error: 'A person cannot be removed here. Dismiss it, or change their role.' });
      remove(r.target_id);
    }
    q(`UPDATE reports SET status = ?, handled_by = ?, handled_at = datetime('now') WHERE kind = ? AND target_id = ? AND status = 'open'`)
      .run(action === 'remove' ? 'removed' : 'dismissed', req.user.id, r.kind, r.target_id);
    res.json({ ok: true });
  });
}
