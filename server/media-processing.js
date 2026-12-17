// Gets uploaded videos ready to play in phone browsers, using ffmpeg on the server.
// - Videos already in H.264/AAC are rearranged so playback can start right away
//   ("faststart": the index moves to the front). Takes seconds; quality untouched.
// - Other formats (H.265/HEVC, AVI-style codecs, 10-bit, etc.) are converted to
//   H.264/AAC MP4, at most 1280 px wide, in the background, one at a time.
// If ffmpeg is not installed nothing happens and videos are served as uploaded.
import { spawn, execFile } from 'node:child_process';
import { statSync, unlinkSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { db } from './db.js';


let videoDir = '';
let tmpDir = '';
let busy = false;

const run = (cmd, args, { timeoutMs = 6 * 60 * 60 * 1000 } = {}) => new Promise((resolve, reject) => {
  // Low priority so the app stays responsive while converting.
  const p = spawn('nice', ['-n', '15', cmd, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
  const t = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
  p.on('error', (e) => { clearTimeout(t); reject(e); });
  p.on('close', (code) => { clearTimeout(t); code === 0 ? resolve(out) : reject(new Error(`${cmd} exited ${code}: ${err.trim().split('\n').slice(-3).join(' | ')}`)); });
});

export const hasFfmpeg = () => new Promise((resolve) => execFile('ffmpeg', ['-version'], (e) => resolve(!e)));

// Which kind of work a file needs, from ffprobe's description of its streams.
export function plan(probe) {
  const streams = probe?.streams || [];
  const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const a = streams.find((s) => s.codec_type === 'audio');
  if (!v) return 'skip';
  const playableVideo = v.codec_name === 'h264' && ['yuv420p', 'yuvj420p'].includes(v.pix_fmt) && !/10/.test(v.profile || '');
  const playableAudio = !a || ['aac', 'mp3'].includes(a.codec_name);
  return playableVideo && playableAudio ? 'remux' : 'convert';
}

async function processOne(row) {
  const src = join(videoDir, row.file);
  const probe = JSON.parse(await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', src], { timeoutMs: 120000 }));
  const what = plan(probe);
  if (what === 'skip') return { done: true };
  db.prepare('UPDATE videos SET processing = 1 WHERE id = ?').run(row.id);
  const name = randomBytes(16).toString('hex') + '.mp4';
  const tmp = join(tmpDir, name);
  const common = ['-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn'];
  const args = what === 'remux'
    ? [...common, '-c', 'copy', '-movflags', '+faststart', tmp]
    : [...common, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-vf', "scale='min(1280,iw)':-2", '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-movflags', '+faststart', tmp];
  console.log(`[media] ${what === 'remux' ? 'Preparing' : 'Converting'} video ${row.id} "${row.title}"`);
  await run('ffmpeg', args);
  // The upload may have been deleted while we worked.
  const still = db.prepare('SELECT file FROM videos WHERE id = ?').get(row.id);
  if (!still) { try { unlinkSync(tmp); } catch {} return { done: false }; }
  renameSync(tmp, join(videoDir, name));
  const duration = Number(probe.format?.duration) || 0;
  db.prepare(`UPDATE videos SET file = ?, mime = 'video/mp4', size = ?, duration = CASE WHEN duration > 0 THEN duration ELSE ? END,
    processed = 1, processing = 0 WHERE id = ?`).run(name, statSync(join(videoDir, name)).size, duration, row.id);
  try { unlinkSync(src); } catch {}
  console.log(`[media] Video ${row.id} is ready`);
  return { done: true };
}

// Work through every video that hasn't been checked yet, newest first.
export async function processPending() {
  if (busy || !videoDir) return;
  if (!db.prepare(`SELECT 1 FROM videos WHERE kind = 'video' AND processed = 0 LIMIT 1`).get() || !(await hasFfmpeg())) return;
  busy = true;
  try {
    for (;;) {
      const row = db.prepare(`SELECT id, file, title FROM videos WHERE kind = 'video' AND processed = 0 ORDER BY id DESC LIMIT 1`).get();
      if (!row) break;
      try {
        await processOne(row);
        db.prepare('UPDATE videos SET processed = 1, processing = 0 WHERE id = ? AND processed = 0').run(row.id);
      } catch (e) {
        console.error(`[media] Could not process video ${row.id}:`, e.message);
        db.prepare('UPDATE videos SET processed = 2, processing = 0 WHERE id = ?').run(row.id);
      }
    }
  } finally { busy = false; }
}

export function startMediaProcessing(dirs) {
  // processed: 0 = not checked yet, 1 = ready, 2 = could not be processed (left as uploaded)
  const cols = db.prepare('PRAGMA table_info(videos)').all().map((c) => c.name);
  if (!cols.includes('processed')) db.exec('ALTER TABLE videos ADD COLUMN processed INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('processing')) db.exec('ALTER TABLE videos ADD COLUMN processing INTEGER NOT NULL DEFAULT 0');
  db.exec('UPDATE videos SET processing = 0 WHERE processing = 1'); // interrupted by a restart: try again
  videoDir = dirs.videoDir; tmpDir = dirs.tmpDir;
  setTimeout(processPending, 5000).unref();
  // ffmpeg may be installed after the app starts, so look again now and then.
  setInterval(processPending, 2 * 60 * 1000).unref();
}
