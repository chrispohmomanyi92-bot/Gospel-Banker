// Member safety: report people or what they post, and block people.
// Google Play requires both in apps where members post and chat.
import { db } from './db.js';
import { addColumn } from './videos.js';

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

// Reported posts, comments and uploads hide themselves until a moderator checks
// them: after this many different people report them, or at once when a
// moderator reports. Their author still sees them, marked as hidden.
export const HIDE_AFTER = 3;
for (const t of ['posts', 'comments', 'video_comments', 'videos']) addColumn(t, 'hidden', 'INTEGER NOT NULL DEFAULT 0');

// Members whose posts or uploads moderators remove get a strike. Repeat
// offenders are suspended automatically: they can still read, but cannot post,
// comment, chat or upload until the suspension ends.
addColumn('users', 'content_strikes', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'suspended_until', 'TEXT');
export const SUSPEND_AT = 3;          // 3rd removed item: suspended 7 days
export const SUSPEND_LONG_AT = 5;     // 5th and later: suspended 30 days
export const suspendedUntil = (u) => (u?.suspended_until && new Date(u.suspended_until + 'Z') > new Date() ? u.suspended_until : null);
const suspend = (uid, days) => (days > 0
  ? q(`UPDATE users SET suspended_until = datetime('now', ?) WHERE id = ?`).run(`+${days} days`, uid)
  : q('UPDATE users SET suspended_until = NULL WHERE id = ?').run(uid));

// A strike for the author of something a moderator removed. Returns days suspended (0 if none).
function strike(uid) {
  const u = q('UPDATE users SET content_strikes = content_strikes + 1 WHERE id = ? RETURNING content_strikes, role').get(uid);
  if (!u || u.role === 'admin' || u.role === 'moderator') return 0;
  const days = u.content_strikes >= SUSPEND_LONG_AT ? 30 : u.content_strikes >= SUSPEND_AT ? 7 : 0;
  if (days) suspend(uid, days);
  return days;
}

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
  post: { table: 'posts', find: (id) => q('SELECT author_id AS user_id, body AS text, hidden FROM posts WHERE id = ?').get(id), remove: (id) => q('DELETE FROM posts WHERE id = ?').run(id) },
  comment: { table: 'comments', find: (id) => q('SELECT author_id AS user_id, body AS text, hidden FROM comments WHERE id = ?').get(id), remove: (id) => q('DELETE FROM comments WHERE id = ?').run(id) },
  message: { find: (id) => q('SELECT sender_id AS user_id, body AS text, conversation_id FROM messages WHERE id = ?').get(id), remove: (id) => q(`UPDATE messages SET body = '[Removed by a moderator]' WHERE id = ?`).run(id) },
  video: { table: 'videos', find: (id) => q(`SELECT uploader_id AS user_id, title AS text, hidden FROM videos WHERE id = ?`).get(id), remove: (id) => q(`UPDATE videos SET status = 'rejected', hidden = 0 WHERE id = ?`).run(id) },
  video_comment: { table: 'video_comments', find: (id) => q('SELECT author_id AS user_id, body AS text, hidden FROM video_comments WHERE id = ?').get(id), remove: (id) => q('DELETE FROM video_comments WHERE id = ?').run(id) },
};

// Hide or show again. A hidden upload goes back to "waiting for review".
function setHidden(kind, id, hide) {
  const t = TARGETS[kind];
  if (!t?.table) return;
  if (kind === 'video') {
    if (hide) q(`UPDATE videos SET hidden = 1, status = 'pending' WHERE id = ? AND status = 'approved'`).run(id);
    else q(`UPDATE videos SET hidden = 0, status = 'approved' WHERE id = ? AND hidden = 1`).run(id);
  } else q(`UPDATE ${t.table} SET hidden = ? WHERE id = ?`).run(hide ? 1 : 0, id);
}

export function registerSafetyRoutes(app, { auth, staffOnly, publicUser, isMember, isStaff }) {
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
    const reporters = q(`SELECT COUNT(DISTINCT reporter_id) AS n FROM reports WHERE kind = ? AND target_id = ? AND status = 'open'`).get(kind, Number(id)).n;
    const hide = TARGETS[kind].table && (reporters >= HIDE_AFTER || isStaff(req.user));
    if (hide) setHidden(kind, Number(id), true);
    res.json({ ok: true, hidden: Boolean(hide), message: hide ? 'Thank you. It is hidden until a moderator checks it.' : 'Thank you. A moderator will look at this.' });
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
      WHERE r.status = 'open' ORDER BY r.id DESC LIMIT 200`).all()
      .map((r) => ({ ...r, reason_label: REPORT_REASONS[r.reason], hidden: Boolean(TARGETS[r.kind]?.find(r.target_id)?.hidden) })));
  });

  // Moderators either remove what was reported or dismiss the report.
  // Every open report on the same thing is closed together.
  app.post('/api/admin/reports/:id', auth, staffOnly, (req, res) => {
    const r = q('SELECT * FROM reports WHERE id = ?').get(req.params.id);
    if (!r) return res.status(404).json({ error: 'Not found' });
    const action = req.body?.action;
    if (!['remove', 'dismiss', 'suspend'].includes(action)) return res.status(400).json({ error: 'Choose remove, suspend or dismiss.' });
    let suspendedDays = 0;
    if (action === 'remove') {
      const remove = TARGETS[r.kind]?.remove;
      if (!remove) return res.status(400).json({ error: 'A person cannot be removed here. Suspend them, or dismiss the report.' });
      remove(r.target_id);
      if (r.target_user_id) suspendedDays = strike(r.target_user_id);
    } else if (action === 'suspend') {
      // Suspend the person who was reported (or who wrote what was reported).
      if (!r.target_user_id) return res.status(400).json({ error: 'That account no longer exists.' });
      const who = q('SELECT role FROM users WHERE id = ?').get(r.target_user_id);
      if (who?.role === 'admin' || who?.role === 'moderator') return res.status(400).json({ error: 'Moderators cannot be suspended here.' });
      suspendedDays = [7, 30].includes(Number(req.body.days)) ? Number(req.body.days) : 7;
      suspend(r.target_user_id, suspendedDays);
    } else setHidden(r.kind, r.target_id, false); // dismissed: show it again
    q(`UPDATE reports SET status = ?, handled_by = ?, handled_at = datetime('now') WHERE kind = ? AND target_id = ? AND status = 'open'`)
      .run(action === 'dismiss' ? 'dismissed' : 'removed', req.user.id, r.kind, r.target_id);
    res.json({ ok: true, suspended_days: suspendedDays });
  });

  // Members reported most often, for moderators: open reports, removed items and strikes.
  app.get('/api/admin/offenders', auth, staffOnly, (req, res) => {
    res.json(q(`SELECT u.id, u.username, u.display_name, u.content_strikes, u.suspended_until,
        COUNT(DISTINCT CASE WHEN r.status = 'open' THEN r.kind || r.target_id END) AS open_reports,
        COUNT(DISTINCT CASE WHEN r.status = 'removed' THEN r.kind || r.target_id END) AS removed,
        COUNT(DISTINCT r.reporter_id) AS reporters
      FROM reports r JOIN users u ON u.id = r.target_user_id
      WHERE u.role NOT IN ('admin', 'moderator')
      GROUP BY u.id HAVING SUM(r.status != 'dismissed') > 0
      ORDER BY removed DESC, open_reports DESC, reporters DESC LIMIT 30`).all()
      .map((u) => ({ ...u, suspended_until: suspendedUntil(u) })));
  });

  // Suspend for 7 or 30 days, or lift a suspension (days 0).
  app.post('/api/admin/users/:id/suspend', auth, staffOnly, (req, res) => {
    const u = q('SELECT id, role FROM users WHERE id = ?').get(Number(req.params.id));
    if (!u) return res.status(404).json({ error: 'Not found' });
    if (u.role === 'admin' || u.role === 'moderator') return res.status(400).json({ error: 'Moderators cannot be suspended here.' });
    const days = Number(req.body?.days);
    if (![0, 7, 30].includes(days)) return res.status(400).json({ error: 'Choose 7 days, 30 days, or lift.' });
    suspend(u.id, days);
    res.json({ ok: true, suspended_until: suspendedUntil(q('SELECT suspended_until FROM users WHERE id = ?').get(u.id)) });
  });
}
