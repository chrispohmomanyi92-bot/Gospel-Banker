// In-app media platform: videos, audio and files uploaded to members' channels,
// browsed by topic, preacher/author or channel, with views, likes and comments.
import express from 'express';
import multer from 'multer';
import { randomBytes } from 'node:crypto';
import { mkdirSync, unlinkSync, statSync, appendFileSync, writeFileSync, renameSync, readdirSync } from 'node:fs';
import { join, extname, resolve } from 'node:path';
import { db } from './db.js';
import { isCountry } from '../public/countries.js';
import { startMediaProcessing, processPending } from './media-processing.js';

export const VIDEO_CATEGORIES = [
  { key: 'music', label: 'Music Videos', icon: '🎵' },
  { key: 'choirs', label: 'Choirs & Quartets', icon: '🎶' },
  { key: 'sermons', label: 'Sermons', icon: '📖' },
  { key: 'bible-study', label: 'Bible Study', icon: '📚' },
  { key: 'prophecy', label: 'Prophecy', icon: '🕊️' },
  { key: 'health', label: 'Health Talks', icon: '🥗' },
  { key: 'cooking', label: 'Healthy Cooking', icon: '🍲' },
  { key: 'mission', label: 'Mission Stories', icon: '🌍' },
  { key: 'testimonies', label: 'Testimonies', icon: '🙌' },
  { key: 'children', label: 'Children', icon: '🧒' },
  { key: 'youth', label: 'Youth & Pathfinders', icon: '⛺' },
  { key: 'family', label: 'Family & Marriage', icon: '👨‍👩‍👧' },
  { key: 'documentaries', label: 'Documentaries', icon: '🎞️' },
  { key: 'podcasts', label: 'Video Podcasts', icon: '🎙️' },
  { key: 'events', label: 'Camp Meetings & Events', icon: '⛪' },
];
export const MAX_TOPICS = 5;          // topics one upload can be tagged with
const REPEAT_VIEW_HOURS = Number(process.env.REPEAT_VIEW_HOURS) || 1; // a person's repeat view counts again after this
const MAX_PENDING_TOPICS = 10;        // new topics one member can have waiting for review

db.exec(`
CREATE TABLE IF NOT EXISTS videos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uploader_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  category TEXT NOT NULL,
  file TEXT NOT NULL,
  thumb TEXT,
  mime TEXT,
  size INTEGER,
  duration REAL DEFAULT 0,
  views INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',        -- pending | approved | rejected
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_videos_cat ON videos(status, category, id);
CREATE TABLE IF NOT EXISTS video_likes (
  video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (video_id, user_id)
);
CREATE TABLE IF NOT EXISTS video_views (
  video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (video_id, user_id)
);
CREATE TABLE IF NOT EXISTS video_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  author_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS subscriptions (
  channel_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subscriber_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (channel_id, subscriber_id)
);
`);

// Columns added after the first release. Existing databases get them on start-up.
export function addColumn(table, column, definition) {
  const has = db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
  if (!has) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
addColumn('videos', 'kind', "TEXT NOT NULL DEFAULT 'video'");   // video | audio | file
addColumn('videos', 'speaker', "TEXT NOT NULL DEFAULT ''");     // preacher, author or artist
addColumn('videos', 'original_name', "TEXT NOT NULL DEFAULT ''");
addColumn('videos', 'youtube_id', "TEXT NOT NULL DEFAULT ''");  // set for a YouTube link instead of an uploaded file
addColumn('video_views', 'last_at', "TEXT NOT NULL DEFAULT ''"); // when this person's view last counted
addColumn('users', 'channel_name', "TEXT NOT NULL DEFAULT ''");
addColumn('users', 'channel_about', "TEXT NOT NULL DEFAULT ''");
addColumn('users', 'channel_country', "TEXT NOT NULL DEFAULT ''"); // two-letter code, e.g. KE

// Topics. The built-in list above is seeded; members can add new ones while
// uploading. A member's new topic is 'pending' until a moderator approves the
// upload it came with, so the public never sees an unreviewed topic name.
db.exec(`
CREATE TABLE IF NOT EXISTS video_topics (
  key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT '🏷️',
  status TEXT NOT NULL DEFAULT 'approved',      -- approved | pending
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  sort INTEGER NOT NULL DEFAULT 1000,           -- built-ins first, in their usual order
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_video_topics_label ON video_topics(label COLLATE NOCASE);
CREATE TABLE IF NOT EXISTS video_topic_links (
  video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  topic_key TEXT NOT NULL REFERENCES video_topics(key) ON DELETE CASCADE,
  pos INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (video_id, topic_key)
);
CREATE INDEX IF NOT EXISTS idx_video_topic_links_topic ON video_topic_links(topic_key, video_id);
`);
{
  const seed = db.prepare(`INSERT INTO video_topics (key, label, icon, sort) VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET label = excluded.label, icon = excluded.icon, sort = excluded.sort, status = 'approved'`);
  VIDEO_CATEGORIES.forEach((c, i) => seed.run(c.key, c.label, c.icon, i));
  // Existing uploads keep their one topic: it becomes their first tag.
  db.exec(`INSERT OR IGNORE INTO video_topic_links (video_id, topic_key, pos)
    SELECT v.id, v.category, 0 FROM videos v JOIN video_topics t ON t.key = v.category`);
  // One-off spelling fix asked for by the app owner (Dec 2026). The key (used in links) stays.
  // If a correctly spelled topic already exists, its uploads are merged into it instead.
  const typo = db.prepare(`SELECT key FROM video_topics WHERE label = 'Righteousness by Fath' COLLATE NOCASE`).get();
  const right = db.prepare(`SELECT key FROM video_topics WHERE label = 'Righteousness by Faith' COLLATE NOCASE`).get();
  if (typo && right) {
    db.prepare('INSERT OR IGNORE INTO video_topic_links (video_id, topic_key, pos) SELECT video_id, ?, pos FROM video_topic_links WHERE topic_key = ?').run(right.key, typo.key);
    db.prepare('UPDATE videos SET category = ? WHERE category = ?').run(right.key, typo.key);
    db.prepare('DELETE FROM video_topics WHERE key = ?').run(typo.key);
  } else if (typo) db.prepare(`UPDATE video_topics SET label = 'Righteousness by Faith' WHERE key = ?`).run(typo.key);
}

// The 11-character video id from any usual YouTube link (watch, youtu.be, shorts,
// live, embed, music, mobile), or a bare id. Null if it isn't a YouTube video link.
export function youtubeId(input) {
  const s = String(input ?? '').trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  let u;
  try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') id = u.pathname.split('/')[1];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = u.searchParams.get('v') || u.pathname.match(/^\/(?:shorts|live|embed|v)\/([^/?#]+)/)?.[1];
  }
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

// "Sabbath School  lessons" -> "Sabbath School lessons" (trimmed, single spaces, max 40).
export const cleanTopicLabel = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
export const topicKey = (label) => label.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

db.exec(`CREATE INDEX IF NOT EXISTS idx_videos_speaker ON videos(status, speaker COLLATE NOCASE);
  CREATE INDEX IF NOT EXISTS idx_videos_uploader ON videos(uploader_id, status);`);

const MEDIA_DIR = resolve(process.env.MEDIA_DIR || './data/media');
const VIDEO_DIR = join(MEDIA_DIR, 'videos');
const THUMB_DIR = join(MEDIA_DIR, 'thumbs');
const AUDIO_DIR = join(MEDIA_DIR, 'audio');
const FILE_DIR = join(MEDIA_DIR, 'files');
const TMP_DIR = join(MEDIA_DIR, 'tmp'); // uploads still arriving in pieces
for (const d of [VIDEO_DIR, THUMB_DIR, AUDIO_DIR, FILE_DIR, TMP_DIR]) mkdirSync(d, { recursive: true });
const MAX_MB = Number(process.env.MAX_VIDEO_MB || 2048);
const MAX_TEXT = MAX_MB >= 1024 ? `${+(MAX_MB / 1024).toFixed(1)} GB` : `${MAX_MB} MB`; // "2 GB"
const DIRS = { video: VIDEO_DIR, audio: AUDIO_DIR, file: FILE_DIR };
const URL_DIR = { video: 'videos', audio: 'audio', file: 'files' };

// Allowed uploads by kind: mime type -> extension. Extensions are the fallback
// because some phones and Windows browsers send an empty or generic type.
const TYPES = {
  video: { 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov', 'video/x-m4v': '.m4v', 'video/3gpp': '.3gp' },
  audio: {
    'audio/mpeg': '.mp3', 'audio/mp3': '.mp3', 'audio/mp4': '.m4a', 'audio/x-m4a': '.m4a', 'audio/aac': '.aac', 'audio/ogg': '.ogg',
    'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/wave': '.wav', 'audio/webm': '.weba', 'audio/flac': '.flac', 'audio/amr': '.amr', 'audio/3gpp': '.3ga',
  },
  file: {
    'application/pdf': '.pdf', 'application/epub+zip': '.epub', 'text/plain': '.txt', 'application/rtf': '.rtf',
    'application/msword': '.doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
    'application/vnd.ms-powerpoint': '.ppt', 'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
    'application/vnd.ms-excel': '.xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
    'application/vnd.oasis.opendocument.text': '.odt', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp',
  },
};
const IMAGE_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const EXT_KIND = Object.fromEntries(Object.entries(TYPES).flatMap(([kind, m]) => Object.values(m).map((ext) => [ext, kind])));
Object.assign(EXT_KIND, { '.jpeg': 'file', '.mpeg': 'audio', '.opus': 'audio' });

// Which kind of upload a file is, with the extension to store it under, or null if not allowed.
export function classifyUpload(mimetype, originalname) {
  const ext = extname(originalname || '').toLowerCase();
  for (const [kind, m] of Object.entries(TYPES)) if (m[mimetype]) return { kind, ext: m[mimetype] };
  if (EXT_KIND[ext]) return { kind: EXT_KIND[ext], ext };
  return null;
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, file.fieldname === 'thumb' ? THUMB_DIR : DIRS[classifyUpload(file.mimetype, file.originalname).kind]),
    filename: (req, file, cb) => {
      const ext = file.fieldname === 'thumb' ? IMAGE_TYPES[file.mimetype] : classifyUpload(file.mimetype, file.originalname).ext;
      cb(null, randomBytes(16).toString('hex') + ext);
    },
  }),
  limits: { fileSize: MAX_MB * 1024 * 1024, files: 2 },
  defParamCharset: 'utf8', // keep accented file names such as "Wimbo – Kwaya.mp3"
  fileFilter: (req, file, cb) => {
    const ok = file.fieldname === 'thumb' ? IMAGE_TYPES[file.mimetype] : ['media', 'video'].includes(file.fieldname) && classifyUpload(file.mimetype, file.originalname);
    cb(ok ? null : new Error(file.fieldname === 'thumb' ? 'The cover picture must be JPG, PNG or WebP.' : 'That kind of file is not supported. Upload a video (MP4, MOV), audio (MP3, M4A, WAV) or a document (PDF, Word, PowerPoint, EPUB).'), Boolean(ok));
  },
}).fields([{ name: 'media', maxCount: 1 }, { name: 'video', maxCount: 1 }, { name: 'thumb', maxCount: 1 }]);

// Uploads sent in pieces, so a dropped mobile connection only loses the piece in
// flight and the upload can carry on (even after the app is reopened).
db.exec(`CREATE TABLE IF NOT EXISTS upload_sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mime TEXT NOT NULL DEFAULT '',
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
export const MAX_CHUNK = 8 * 1024 * 1024;
const partPath = (id) => join(TMP_DIR, id + '.part');
const partSize = (id) => { try { return statSync(partPath(id)).size; } catch { return -1; } };
// Unfinished uploads are kept for 3 days, then removed.
function cleanOldUploads() {
  for (const { id } of db.prepare(`SELECT id FROM upload_sessions WHERE created_at < datetime('now', '-3 days')`).all()) {
    try { unlinkSync(partPath(id)); } catch {}
    db.prepare('DELETE FROM upload_sessions WHERE id = ?').run(id);
  }
  const live = new Set(db.prepare('SELECT id FROM upload_sessions').all().map((r) => r.id + '.part'));
  for (const f of readdirSync(TMP_DIR)) if (!live.has(f)) { try { unlinkSync(join(TMP_DIR, f)); } catch {} }
}
cleanOldUploads();
startMediaProcessing({ videoDir: VIDEO_DIR, tmpDir: TMP_DIR });
setInterval(cleanOldUploads, 6 * 60 * 60 * 1000).unref();

const removeFiles = (...paths) => paths.filter(Boolean).forEach((p) => { try { unlinkSync(p); } catch {} });

export function registerVideoRoutes(app, { auth, staffOnly, screen, isStaff, publicUser, userById }) {
  const q = (sql) => db.prepare(sql);
  app.use('/media', express.static(MEDIA_DIR, {
    maxAge: '7d', fallthrough: false,
    setHeaders: (res, path) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      // Documents download instead of opening inside the app's own address (PDFs and pictures may open).
      if (path.startsWith(FILE_DIR) && !/\.(pdf|jpe?g|png|webp)$/i.test(path)) res.setHeader('Content-Disposition', 'attachment');
    },
  }));

  const CHANNEL_NAME = `COALESCE(NULLIF(u.channel_name, ''), u.display_name)`;
  const SELECT = `SELECT v.*, ${CHANNEL_NAME} AS channel_name, u.username AS channel_username,
      (SELECT COUNT(*) FROM video_likes l WHERE l.video_id = v.id) AS likes,
      (SELECT COUNT(*) FROM video_comments c WHERE c.video_id = v.id) AS comment_count
    FROM videos v JOIN users u ON u.id = v.uploader_id`;
  // Topics of one upload that this person may see: approved ones, plus pending
  // ones for the person who added them and for moderators.
  const topicsOf = db.prepare(`SELECT t.key, t.label, t.icon, t.status, t.created_by FROM video_topic_links l
    JOIN video_topics t ON t.key = l.topic_key WHERE l.video_id = ? ORDER BY l.pos, t.sort`);
  const visibleTopics = (vid, user) => topicsOf.all(vid)
    .filter((t) => t.status === 'approved' || (user && (isStaff(user) || t.created_by === user.id)))
    .map(({ key, label, icon, status }) => ({ key, label, icon, ...(status === 'pending' ? { pending: true } : {}) }));
  const shape = (v, user) => {
    if (!v) return v;
    const topics = visibleTopics(v.id, user);
    return {
      ...v,
      kind: v.kind || 'video',
      src: v.youtube_id ? null : `/media/${URL_DIR[v.kind] || 'videos'}/${v.file}`,
      thumb_url: v.thumb ? `/media/thumbs/${v.thumb}` : v.youtube_id ? `https://i.ytimg.com/vi/${v.youtube_id}/hqdefault.jpg` : null,
      youtube_url: v.youtube_id ? `https://www.youtube.com/watch?v=${v.youtube_id}` : null,
      topics,
      category: topics[0]?.key || v.category,
      category_label: topics[0]?.label || VIDEO_CATEGORIES.find((c) => c.key === v.category)?.label || v.category,
    };
  };
  const shapeFor = (user) => (v) => shape(v, user);

  // Turns what the upload form sent into topic keys, adding new topics as needed.
  // `wanted` is a list of existing keys or { label } for a typed-in topic.
  // Returns { keys } or { error }.
  async function resolveTopics(user, wanted) {
    if (!Array.isArray(wanted)) wanted = [];
    const keys = [];
    for (const w of wanted) {
      if (keys.length >= MAX_TOPICS) return { error: `Pick up to ${MAX_TOPICS} topics.` };
      if (typeof w === 'string') {
        const t = q('SELECT * FROM video_topics WHERE key = ?').get(w);
        if (!t || (t.status !== 'approved' && !isStaff(user) && t.created_by !== user.id)) return { error: 'One of those topics no longer exists. Please pick again.' };
        if (!keys.includes(t.key)) keys.push(t.key);
        continue;
      }
      const label = cleanTopicLabel(w?.label);
      if (label.length < 2) return { error: 'Topic names need at least 2 letters.' };
      const existing = q('SELECT * FROM video_topics WHERE label = ? COLLATE NOCASE').get(label);
      if (existing) { if (!keys.includes(existing.key)) keys.push(existing.key); continue; }
      const v = await screen(user, label, 'video topic');
      if (!v.allowed || v.flagged) return { error: v.reason || 'Please keep topic names respectful.' };
      const staff = isStaff(user);
      if (!staff && q(`SELECT COUNT(*) AS n FROM video_topics WHERE created_by = ? AND status = 'pending'`).get(user.id).n >= MAX_PENDING_TOPICS) {
        return { error: 'You already have several new topics waiting for a moderator. Please pick an existing topic for now.' };
      }
      let key = topicKey(label) || 'topic';
      if (q('SELECT 1 FROM video_topics WHERE key = ?').get(key)) key = `${key}-${randomBytes(3).toString('hex')}`;
      q('INSERT INTO video_topics (key, label, status, created_by) VALUES (?, ?, ?, ?)').run(key, label, staff ? 'approved' : 'pending', user.id);
      keys.push(key);
    }
    if (!keys.length) return { error: 'Please pick at least one topic.' };
    return { keys };
  }
  function setTopics(videoId, keys) {
    q('DELETE FROM video_topic_links WHERE video_id = ?').run(videoId);
    const add = q('INSERT INTO video_topic_links (video_id, topic_key, pos) VALUES (?, ?, ?)');
    keys.forEach((k, i) => add.run(videoId, k, i));
    q('UPDATE videos SET category = ? WHERE id = ?').run(keys[0], videoId);
  }
  // New topics whose uploads were rejected or deleted are not kept.
  const dropOrphanTopics = () => q(`DELETE FROM video_topics WHERE status = 'pending'
    AND key NOT IN (SELECT l.topic_key FROM video_topic_links l JOIN videos v ON v.id = l.video_id WHERE v.status != 'rejected')`).run();
  // Reads the topics field: JSON list from the new form, or the old single `category`.
  const parseTopics = (body) => {
    if (body?.topics !== undefined) {
      if (Array.isArray(body.topics)) return body.topics;
      try { return JSON.parse(body.topics); } catch { return []; }
    }
    return body?.category ? [body.category] : [];
  };
  const canSee = (v, user) => v && (v.status === 'approved' || v.uploader_id === user.id || isStaff(user));

  // Approved topics with how many public uploads each has. Built-in topics are
  // always listed; members' topics only while they have something in them.
  app.get('/api/videos/categories', (req, res) => {
    res.json(q(`SELECT t.key, t.label, t.icon, t.sort < 1000 AS builtin,
        (SELECT COUNT(*) FROM video_topic_links l JOIN videos v ON v.id = l.video_id WHERE l.topic_key = t.key AND v.status = 'approved') AS count
      FROM video_topics t WHERE t.status = 'approved' ORDER BY t.sort, count DESC, t.label COLLATE NOCASE`).all()
      .filter((t) => t.builtin || t.count > 0).map(({ builtin, ...t }) => ({ ...t, builtin: Boolean(builtin) })));
  });

  // Every topic the upload picker can offer this person: all approved topics
  // (even empty ones) plus their own topics still waiting for review.
  app.get('/api/videos/topics', auth, (req, res) => {
    res.json(q(`SELECT key, label, icon, status = 'pending' AS pending FROM video_topics
      WHERE status = 'approved' OR created_by = ? ORDER BY sort, label COLLATE NOCASE`).all(req.user.id)
      .map((t) => ({ ...t, pending: Boolean(t.pending) })));
  });

  app.get('/api/videos', auth, (req, res) => {
    const { category, q: term, sort, channel, exclude, kind, speaker } = req.query;
    const where = [];
    const args = [];
    if (channel) {
      where.push('v.uploader_id = ?'); args.push(Number(channel));
      if (Number(channel) !== req.user.id && !isStaff(req.user)) where.push(`v.status = 'approved'`);
    } else where.push(`v.status = 'approved'`);
    if (category) { where.push('v.id IN (SELECT video_id FROM video_topic_links WHERE topic_key = ?)'); args.push(String(category)); }
    if (kind && DIRS[kind]) { where.push('v.kind = ?'); args.push(kind); }
    if (speaker) { where.push('v.speaker = ? COLLATE NOCASE'); args.push(String(speaker).trim()); }
    if (term) { where.push(`(v.title LIKE ? OR v.description LIKE ? OR v.speaker LIKE ? OR ${CHANNEL_NAME} LIKE ?)`); args.push(...Array(4).fill(`%${term}%`)); }
    if (exclude) { where.push('v.id != ?'); args.push(Number(exclude)); }
    // Hide uploads from people this member blocked (they can still open that channel on purpose).
    if (!channel) { where.push('v.uploader_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?)'); args.push(req.user.id); }
    const order = sort === 'popular' ? 'v.views DESC, v.id DESC' : 'v.id DESC';
    const limit = Math.min(Number(req.query.limit) || 60, 100);
    res.json(q(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${limit}`).all(...args).map(shapeFor(req.user)));
  });

  // Preachers, authors and artists, with how many approved uploads each has.
  app.get('/api/videos/speakers', auth, (req, res) => {
    const term = String(req.query.q || '').trim();
    res.json(q(`SELECT MIN(speaker) AS name, COUNT(*) AS count,
        SUM(kind = 'video') AS videos, SUM(kind = 'audio') AS audio, SUM(kind = 'file') AS files,
        (SELECT thumb FROM videos t WHERE t.status = 'approved' AND t.speaker = v.speaker COLLATE NOCASE AND t.thumb IS NOT NULL ORDER BY t.id DESC LIMIT 1) AS thumb
      FROM videos v WHERE status = 'approved' AND speaker != '' ${term ? 'AND speaker LIKE ?' : ''}
      GROUP BY speaker COLLATE NOCASE ORDER BY count DESC, name LIMIT 200`).all(...(term ? [`%${term}%`] : []))
      .map((s) => ({ ...s, thumb_url: s.thumb ? `/media/thumbs/${s.thumb}` : null })));
  });

  // Title and channel of a YouTube video, to fill in the form. Uses YouTube's public
  // oEmbed page, so it only works for public or unlisted videos that allow embedding.
  app.get('/api/videos/youtube-info', auth, async (req, res) => {
    const id = youtubeId(req.query.url);
    if (!id) return res.status(400).json({ error: 'That does not look like a YouTube video link.' });
    const existing = q(`SELECT id FROM videos WHERE youtube_id = ? AND status != 'rejected'`).get(id);
    try {
      const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}`, { signal: AbortSignal.timeout(8000) });
      if (r.status === 401 || r.status === 403) return res.json({ id, embeddable: false, existing: existing?.id || null });
      if (!r.ok) return res.json({ id, found: r.status !== 404 ? null : false, existing: existing?.id || null });
      const j = await r.json();
      res.json({ id, title: String(j.title || '').slice(0, 120), author: String(j.author_name || '').slice(0, 80), embeddable: true, existing: existing?.id || null });
    } catch {
      res.json({ id, existing: existing?.id || null }); // YouTube not reachable: the person types the title
    }
  });

  app.get('/api/videos/:id', auth, (req, res) => {
    const v = q(`${SELECT} WHERE v.id = ?`).get(req.params.id);
    if (!canSee(v, req.user)) return res.status(404).json({ error: 'Video not found.' });
    const liked = Boolean(q('SELECT 1 FROM video_likes WHERE video_id = ? AND user_id = ?').get(v.id, req.user.id));
    const subscribers = q('SELECT COUNT(*) AS n FROM subscriptions WHERE channel_id = ?').get(v.uploader_id).n;
    const subscribed = Boolean(q('SELECT 1 FROM subscriptions WHERE channel_id = ? AND subscriber_id = ?').get(v.uploader_id, req.user.id));
    res.json({ ...shape(v, req.user), liked, subscribers, subscribed });
  });

  // Start a piece-by-piece upload.
  app.post('/api/uploads', auth, (req, res) => {
    const name = String(req.body?.name || '').slice(0, 200);
    const mime = String(req.body?.type || '').slice(0, 100);
    const size = Number(req.body?.size);
    if (!classifyUpload(mime, name)) return res.status(400).json({ error: 'That kind of file is not supported. Upload a video (MP4, MOV), audio (MP3, M4A, WAV) or a document (PDF, Word, PowerPoint, EPUB).' });
    if (!Number.isInteger(size) || size <= 0) return res.status(400).json({ error: 'That file looks empty.' });
    if (size > MAX_MB * 1024 * 1024) return res.status(400).json({ error: `Uploads can be up to ${MAX_TEXT}.` });
    const id = randomBytes(16).toString('hex');
    writeFileSync(partPath(id), '');
    q('INSERT INTO upload_sessions (id, user_id, name, mime, size) VALUES (?, ?, ?, ?, ?)').run(id, req.user.id, name, mime, size);
    res.json({ id, received: 0, size });
  });
  const mySession = (req) => q('SELECT * FROM upload_sessions WHERE id = ? AND user_id = ?').get(String(req.params.id), req.user.id);
  // How much of an upload the server already has, to carry on from there.
  app.get('/api/uploads/:id', auth, (req, res) => {
    const u = mySession(req);
    const received = u ? partSize(u.id) : -1;
    if (received < 0) return res.status(404).json({ error: 'That upload has expired. Please start again.' });
    res.json({ id: u.id, received, size: u.size });
  });
  // Add the next piece. `offset` must match what the server has, so a piece that
  // was sent twice after a dropped connection is never added twice.
  app.put('/api/uploads/:id', auth, express.raw({ type: () => true, limit: MAX_CHUNK + 1024 }), (req, res) => {
    const u = mySession(req);
    const have = u ? partSize(u.id) : -1;
    if (have < 0) return res.status(404).json({ error: 'That upload has expired. Please start again.' });
    const offset = Number(req.query.offset);
    if (offset !== have) return res.status(409).json({ received: have });
    const chunk = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (have + chunk.length > u.size) return res.status(400).json({ error: 'That piece is past the end of the file.' });
    appendFileSync(partPath(u.id), chunk);
    res.json({ received: have + chunk.length });
  });

  app.post('/api/videos', auth, (req, res) => {
    upload(req, res, async (err) => {
      let vfile = req.files?.media?.[0] || req.files?.video?.[0];
      const tfile = req.files?.thumb?.[0];
      // A file sent in pieces stays in tmp until the upload is accepted, so a
      // missing title or topic doesn't cost the person their upload.
      const session = !vfile && req.body?.upload_id ? q('SELECT * FROM upload_sessions WHERE id = ? AND user_id = ?').get(String(req.body.upload_id), req.user.id) : null;
      const fail = (status, error) => { removeFiles(session ? null : vfile?.path, tfile?.path); res.status(status).json({ error }); };
      if (err) return fail(400, err.code === 'LIMIT_FILE_SIZE' ? `Uploads can be up to ${MAX_TEXT}.` : err.message);
      if (req.body?.upload_id && !session) return fail(404, 'That upload has expired. Please choose the file again.');
      if (session) {
        if (partSize(session.id) !== session.size) return fail(400, 'The file has not finished uploading yet.');
        vfile = { mimetype: session.mime, originalname: session.name, size: session.size, path: partPath(session.id) };
      }
      if (!vfile) return fail(400, 'Please choose a video, audio or file.');
      const { kind } = classifyUpload(vfile.mimetype, vfile.originalname);
      const title = String(req.body.title || '').trim().slice(0, 120);
      const description = String(req.body.description || '').trim().slice(0, 5000);
      const speaker = String(req.body.speaker || '').trim().replace(/\s+/g, ' ').slice(0, 80);
      const wanted = parseTopics(req.body);
      if (!title) return fail(400, 'Please add a title.');
      if (!wanted.length) return fail(400, 'Please pick at least one topic.');
      try {
        const v = await screen(req.user, `${title}\n${speaker}\n${description}`, 'video');
        if (!v.allowed) return fail(422, v.reason);
        if (v.flagged) return fail(422, 'Please keep titles and descriptions respectful.');
        const topics = await resolveTopics(req.user, wanted);
        if (topics.error) return fail(400, topics.error);
        const category = topics.keys[0];
        if (session) {
          const ext = classifyUpload(vfile.mimetype, vfile.originalname).ext;
          vfile.filename = randomBytes(16).toString('hex') + ext;
          renameSync(vfile.path, join(DIRS[kind], vfile.filename));
          q('DELETE FROM upload_sessions WHERE id = ?').run(session.id);
        }
        const status = isStaff(req.user) ? 'approved' : 'pending';
        const mime = TYPES[kind][vfile.mimetype] ? vfile.mimetype : null;
        const row = q(`INSERT INTO videos (uploader_id, title, description, category, file, thumb, mime, size, duration, status, kind, speaker, original_name)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`)
          .get(req.user.id, title, description, category, vfile.filename, tfile?.filename || null, mime, vfile.size,
            kind === 'file' ? 0 : Number(req.body.duration) || 0, status, kind, speaker, vfile.originalname.slice(0, 200));
        setTopics(row.id, topics.keys);
        if (kind === 'video') processPending();
        const what = { video: 'video', audio: 'audio', file: 'file' }[kind];
        res.json({ video: shape(row, req.user), message: status === 'pending' ? `Uploaded! A moderator will review your ${what} before it goes public.` : 'Published.' });
      } catch (e) {
        console.error(e); fail(500, 'Upload failed.');
      }
    });
  });

  // Add a YouTube video by its link. It shows and plays in the app like an upload
  // (topics, channel, likes, comments, moderation) but streams from YouTube.
  app.post('/api/videos/youtube', auth, async (req, res) => {
    const id = youtubeId(req.body?.url);
    if (!id) return res.status(400).json({ error: 'Please paste a YouTube video link, e.g. https://youtu.be/…' });
    const title = String(req.body?.title || '').trim().slice(0, 120);
    const description = String(req.body?.description || '').trim().slice(0, 5000);
    const speaker = String(req.body?.speaker || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    const wanted = parseTopics(req.body);
    if (!title) return res.status(400).json({ error: 'Please add a title.' });
    if (!wanted.length) return res.status(400).json({ error: 'Please pick at least one topic.' });
    const dup = q(`SELECT id FROM videos WHERE youtube_id = ? AND status != 'rejected'`).get(id);
    if (dup) return res.status(409).json({ error: 'This YouTube video is already in the app.', video_id: dup.id });
    try {
      const v = await screen(req.user, `${title}\n${speaker}\n${description}`, 'video');
      if (!v.allowed) return res.status(422).json({ error: v.reason });
      if (v.flagged) return res.status(422).json({ error: 'Please keep titles and descriptions respectful.' });
      const topics = await resolveTopics(req.user, wanted);
      if (topics.error) return res.status(400).json({ error: topics.error });
      const status = isStaff(req.user) ? 'approved' : 'pending';
      const row = q(`INSERT INTO videos (uploader_id, title, description, category, file, mime, size, duration, status, kind, speaker, original_name, youtube_id, processed)
        VALUES (?, ?, ?, ?, '', NULL, 0, ?, ?, 'video', ?, '', ?, 1) RETURNING *`)
        .get(req.user.id, title, description, topics.keys[0], Math.max(0, Number(req.body?.duration) || 0), status, speaker, id);
      setTopics(row.id, topics.keys);
      res.json({ video: shape(row, req.user), message: status === 'pending' ? 'Added! A moderator will review it before it goes public.' : 'Published.' });
    } catch (e) {
      console.error(e); res.status(500).json({ error: 'Could not add the video.' });
    }
  });

  app.delete('/api/videos/:id', auth, (req, res) => {
    const v = q('SELECT * FROM videos WHERE id = ?').get(req.params.id);
    if (!v) return res.status(404).json({ error: 'Not found' });
    if (v.uploader_id !== req.user.id && !isStaff(req.user)) return res.status(403).json({ error: 'Not allowed.' });
    q('DELETE FROM videos WHERE id = ?').run(v.id);
    dropOrphanTopics();
    removeFiles(v.file && join(DIRS[v.kind] || VIDEO_DIR, v.file), v.thumb && join(THUMB_DIR, v.thumb));
    res.json({ ok: true });
  });

  // Change the topics of an upload (its owner or a moderator).
  app.put('/api/videos/:id/topics', auth, async (req, res) => {
    const v = q('SELECT * FROM videos WHERE id = ?').get(req.params.id);
    if (!v) return res.status(404).json({ error: 'Not found' });
    if (v.uploader_id !== req.user.id && !isStaff(req.user)) return res.status(403).json({ error: 'Not allowed.' });
    const topics = await resolveTopics(req.user, parseTopics(req.body));
    if (topics.error) return res.status(400).json({ error: topics.error });
    setTopics(v.id, topics.keys);
    dropOrphanTopics();
    // A new topic added to an already public upload waits for a moderator like any other.
    const waiting = !isStaff(req.user) && q(`SELECT COUNT(*) AS n FROM video_topics WHERE status = 'pending' AND key IN (SELECT topic_key FROM video_topic_links WHERE video_id = ?)`).get(v.id).n;
    res.json({ topics: visibleTopics(v.id, req.user), message: waiting ? 'Saved. New topics show to everyone once a moderator approves them.' : 'Topics saved.' });
  });

  // Every watch counts, but the same person's repeat views of one video count at most
  // once per REPEAT_VIEW_HOURS, so refreshing or reopening the page can't inflate it.
  app.post('/api/videos/:id/view', auth, (req, res) => {
    const vid = Number(req.params.id);
    if (q(`INSERT INTO video_views (video_id, user_id, last_at) VALUES (?, ?, datetime('now'))
      ON CONFLICT (video_id, user_id) DO UPDATE SET last_at = datetime('now')
      WHERE last_at < datetime('now', ?)`).run(vid, req.user.id, `-${REPEAT_VIEW_HOURS} hours`).changes) {
      q('UPDATE videos SET views = views + 1 WHERE id = ?').run(vid);
    }
    res.json({ views: q('SELECT views FROM videos WHERE id = ?').get(vid)?.views || 0 });
  });

  app.post('/api/videos/:id/like', auth, (req, res) => {
    const vid = Number(req.params.id);
    const had = q('DELETE FROM video_likes WHERE video_id = ? AND user_id = ?').run(vid, req.user.id).changes;
    if (!had) q('INSERT OR IGNORE INTO video_likes (video_id, user_id) VALUES (?, ?)').run(vid, req.user.id);
    res.json({ liked: !had, likes: q('SELECT COUNT(*) AS n FROM video_likes WHERE video_id = ?').get(vid).n });
  });

  app.get('/api/videos/:id/comments', auth, (req, res) => {
    res.json(q(`SELECT c.*, u.display_name AS author_name FROM video_comments c JOIN users u ON u.id = c.author_id
      WHERE video_id = ? AND c.author_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?)
        AND (c.hidden = 0 OR c.author_id = ? OR ? = 1) ORDER BY c.id DESC`).all(req.params.id, req.user.id, req.user.id, isStaff(req.user) ? 1 : 0));
  });

  app.post('/api/videos/:id/comments', auth, async (req, res) => {
    const body = String(req.body?.body || '').trim().slice(0, 2000);
    if (!body) return res.status(400).json({ error: 'Write something first.' });
    const vid = q('SELECT * FROM videos WHERE id = ?').get(req.params.id);
    if (!canSee(vid, req.user)) return res.status(404).json({ error: 'Video not found.' });
    const v = await screen(req.user, body, 'comment');
    if (!v.allowed) return res.status(422).json({ error: v.reason });
    const c = q('INSERT INTO video_comments (video_id, author_id, body) VALUES (?, ?, ?) RETURNING *').get(vid.id, req.user.id, v.text);
    res.json({ comment: { ...c, author_name: req.user.display_name }, notice: v.flagged ? v.reason : null });
  });

  // Channels: every member has one. They show up in the list once they have
  // something public or have named their channel.
  const LISTED = `(u.channel_name != '' OR EXISTS (SELECT 1 FROM videos v WHERE v.uploader_id = u.id AND v.status = 'approved'))`;
  // Countries that have channels, for the country filter.
  app.get('/api/channels/countries', auth, (req, res) => {
    res.json(q(`SELECT u.channel_country AS code, COUNT(*) AS count FROM users u WHERE u.channel_country != '' AND ${LISTED} GROUP BY u.channel_country ORDER BY count DESC`).all());
  });

  app.get('/api/channels', auth, (req, res) => {
    const term = String(req.query.q || '').trim();
    const country = isCountry(req.query.country) ? req.query.country : '';
    const args = [...(country ? [country] : []), ...(term ? Array(4).fill(`%${term}%`) : [])];
    const rows = q(`SELECT u.id, u.username, u.display_name, u.headline, u.church, u.channel_about, u.channel_country, ${CHANNEL_NAME} AS channel_name,
        (SELECT COUNT(*) FROM videos v WHERE v.uploader_id = u.id AND v.status = 'approved') AS uploads,
        (SELECT COUNT(*) FROM subscriptions s WHERE s.channel_id = u.id) AS subscribers,
        (SELECT thumb FROM videos v WHERE v.uploader_id = u.id AND v.status = 'approved' AND v.thumb IS NOT NULL ORDER BY v.id DESC LIMIT 1) AS thumb
      FROM users u WHERE ${LISTED} ${country ? 'AND u.channel_country = ?' : ''}
      ${term ? `AND (${CHANNEL_NAME} LIKE ? OR u.display_name LIKE ? OR u.channel_about LIKE ? OR u.church LIKE ?)` : ''}
      ORDER BY subscribers DESC, uploads DESC, channel_name LIMIT 200`).all(...args);
    res.json(rows.map((r) => ({ ...r, thumb_url: r.thumb ? `/media/thumbs/${r.thumb}` : null })));
  });

  // Name and describe your own channel.
  app.patch('/api/channels/me', auth, async (req, res) => {
    const name = String(req.body?.channel_name ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
    const about = String(req.body?.channel_about ?? '').trim().slice(0, 1000);
    const country = String(req.body?.channel_country ?? '').toUpperCase();
    if (!isCountry(country)) return res.status(400).json({ error: 'Please choose your country.' });
    const v = await screen(req.user, `${name}\n${about}`, 'channel');
    if (!v.allowed || v.flagged) return res.status(422).json({ error: v.reason || 'Please keep your channel respectful.' });
    q('UPDATE users SET channel_name = ?, channel_about = ?, channel_country = ? WHERE id = ?').run(name, about, country, req.user.id);
    res.json({ channel_name: name || req.user.display_name, channel_about: about, channel_country: country });
  });

  app.get('/api/channels/:id', auth, (req, res) => {
    const u = userById(req.params.id);
    if (!u) return res.status(404).json({ error: 'Channel not found.' });
    const subscribers = q('SELECT COUNT(*) AS n FROM subscriptions WHERE channel_id = ?').get(u.id).n;
    const subscribed = Boolean(q('SELECT 1 FROM subscriptions WHERE channel_id = ? AND subscriber_id = ?').get(u.id, req.user.id));
    res.json({ ...publicUser(u), channel_name: u.channel_name || u.display_name, channel_about: u.channel_about || '', channel_country: u.channel_country || '', has_custom_name: Boolean(u.channel_name), subscribers, subscribed });
  });

  app.post('/api/channels/:id/subscribe', auth, (req, res) => {
    const cid = Number(req.params.id);
    if (cid === req.user.id) return res.status(400).json({ error: "You can't subscribe to yourself." });
    const had = q('DELETE FROM subscriptions WHERE channel_id = ? AND subscriber_id = ?').run(cid, req.user.id).changes;
    if (!had) q('INSERT OR IGNORE INTO subscriptions (channel_id, subscriber_id) VALUES (?, ?)').run(cid, req.user.id);
    res.json({ subscribed: !had, subscribers: q('SELECT COUNT(*) AS n FROM subscriptions WHERE channel_id = ?').get(cid).n });
  });

  app.get('/api/videos-feed/subscriptions', auth, (req, res) => {
    res.json(q(`${SELECT} WHERE v.status = 'approved' AND v.uploader_id IN (SELECT channel_id FROM subscriptions WHERE subscriber_id = ?) ORDER BY v.id DESC LIMIT 60`).all(req.user.id).map(shapeFor(req.user)));
  });

  app.get('/api/admin/videos/pending', auth, staffOnly, (req, res) => {
    res.json(q(`${SELECT} WHERE v.status = 'pending' OR v.id IN (SELECT l.video_id FROM video_topic_links l JOIN video_topics t ON t.key = l.topic_key WHERE t.status = 'pending') ORDER BY v.id`).all().map(shapeFor(req.user)));
  });
  app.post('/api/admin/videos/:id', auth, staffOnly, (req, res) => {
    if (!['approved', 'rejected'].includes(req.body?.status)) return res.status(400).json({ error: 'Bad status' });
    q('UPDATE videos SET status = ? WHERE id = ?').run(req.body.status, req.params.id);
    // Approving an upload approves the new topics it brought with it.
    if (req.body.status === 'approved') {
      q(`UPDATE video_topics SET status = 'approved' WHERE status = 'pending' AND key IN (SELECT topic_key FROM video_topic_links WHERE video_id = ?)`).run(req.params.id);
    }
    else dropOrphanTopics();
    res.json({ ok: true });
  });
  // Drop a member's topic (e.g. a duplicate or a junk name). Uploads keep their other
  // topics; one left with none falls back to its original built-in topic or Sermons.
  app.delete('/api/admin/video-topics/:key', auth, staffOnly, (req, res) => {
    const t = q('SELECT * FROM video_topics WHERE key = ?').get(req.params.key);
    if (!t) return res.status(404).json({ error: 'Topic not found.' });
    if (t.sort < 1000) return res.status(400).json({ error: 'Built-in topics cannot be removed.' });
    const affected = q('SELECT video_id FROM video_topic_links WHERE topic_key = ?').all(t.key).map((r) => r.video_id);
    q('DELETE FROM video_topics WHERE key = ?').run(t.key);
    for (const vid of affected) {
      const left = q('SELECT topic_key FROM video_topic_links WHERE video_id = ? ORDER BY pos').all(vid).map((r) => r.topic_key);
      if (!left.length) {
        const v = q('SELECT category FROM videos WHERE id = ?').get(vid);
        setTopics(vid, [VIDEO_CATEGORIES.some((c) => c.key === v?.category) ? v.category : 'sermons']);
      } else q('UPDATE videos SET category = ? WHERE id = ?').run(left[0], vid);
    }
    res.json({ ok: true });
  });
}
