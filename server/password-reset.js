// "Forgot password?": emails a link that works once, for one hour.
import { randomBytes, createHash } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { db } from './db.js';
import { sendMail, mailEnabled } from './mail.js';

const q = (sql) => db.prepare(sql);
const LINK_MINUTES = 60;
const APP_URL = () => (process.env.APP_URL || 'https://gospelbanker.org').replace(/\/$/, '');
const hash = (token) => createHash('sha256').update(token).digest('hex');
export const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

db.exec(`CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);

// Simple limit so nobody can flood an inbox: 3 links per account and 10 requests per
// device (IP) per hour.
const hits = new Map();
function tooMany(key, max) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < 60 * 60 * 1000);
  list.push(now); hits.set(key, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < 60 * 60 * 1000)) hits.delete(k);
  return list.length > max;
}

export function registerPasswordResetRoutes(app, { wrap, sign, selfUser }) {
  app.post('/api/auth/forgot', wrap(async (req, res) => {
    const login = String(req.body?.login || '').trim();
    // Same answer whether or not the account exists, so this can't be used to find members.
    const answer = { ok: true, message: 'If that account has an email address, a reset link is on its way. Check your inbox (and spam folder).' };
    if (!login) return res.status(400).json({ error: 'Type your username or email address.' });
    if (tooMany('ip:' + req.ip, 10)) return res.status(429).json({ error: 'Too many tries. Please wait an hour and try again.' });
    const user = q('SELECT * FROM users WHERE username = ? OR (email != \'\' AND email = ?)').get(login, login.toLowerCase());
    if (!user?.email || tooMany('user:' + user.id, 3)) return res.json(answer);
    const token = randomBytes(32).toString('base64url');
    q('DELETE FROM password_resets WHERE user_id = ?').run(user.id);
    q(`INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', '+${LINK_MINUTES} minutes'))`).run(hash(token), user.id);
    const link = `${APP_URL()}/#/reset/${token}`;
    const text = `Hello ${user.display_name},

Someone (hopefully you) asked to reset the password for your Gospel Banker account (@${user.username}).

Open this link to choose a new password. It works once, for ${LINK_MINUTES} minutes:
${link}

If you did not ask for this, you can ignore this email. Your password stays the same.

The Gospel Banker`;
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const html = `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#14284b">
<h2 style="color:#14284b">The Gospel Banker</h2>
<p>Hello ${esc(user.display_name)},</p>
<p>Someone (hopefully you) asked to reset the password for your account <b>@${esc(user.username)}</b>.</p>
<p style="text-align:center;margin:28px 0"><a href="${link}" style="background:#d4a62a;color:#14284b;padding:12px 22px;border-radius:10px;text-decoration:none;font-weight:bold">Choose a new password</a></p>
<p style="font-size:13px;color:#555">This link works once, for ${LINK_MINUTES} minutes. If the button does not work, copy this into your browser:<br>${link}</p>
<p style="font-size:13px;color:#555">If you did not ask for this, you can ignore this email. Your password stays the same.</p></div>`;
    await sendMail({ to: user.email, subject: 'Reset your Gospel Banker password', text, html });
    res.json(answer);
  }));

  app.get('/api/auth/reset/:token', (req, res) => {
    const row = q("SELECT u.username FROM password_resets r JOIN users u ON u.id = r.user_id WHERE r.token_hash = ? AND r.used = 0 AND r.expires_at > datetime('now')").get(hash(req.params.token));
    if (!row) return res.status(400).json({ error: 'This reset link has expired or was already used. Please ask for a new one.' });
    res.json({ username: row.username });
  });

  app.post('/api/auth/reset', wrap(async (req, res) => {
    const { token, password } = req.body || {};
    if ((password || '').length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    const row = q("SELECT * FROM password_resets WHERE token_hash = ? AND used = 0 AND expires_at > datetime('now')").get(hash(String(token || '')));
    if (!row) return res.status(400).json({ error: 'This reset link has expired or was already used. Please ask for a new one.' });
    // Mark used first so the same link can't be used twice at the same moment.
    if (q('UPDATE password_resets SET used = 1 WHERE token_hash = ? AND used = 0').run(row.token_hash).changes !== 1) {
      return res.status(400).json({ error: 'This reset link was already used.' });
    }
    // Changing the password signs the account out everywhere else.
    q('UPDATE users SET password_hash = ?, pw_changed_at = ? WHERE id = ?').run(bcrypt.hashSync(password, 10), Math.floor(Date.now() / 1000), row.user_id);
    q('DELETE FROM password_resets WHERE user_id = ?').run(row.user_id);
    const user = q('SELECT * FROM users WHERE id = ?').get(row.user_id);
    res.json({ token: sign(user), user: selfUser(user) });
  }));

  return { mailEnabled };
}
