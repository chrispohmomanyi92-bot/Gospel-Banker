// Saves the whole KJV Bible, the EGW Bible commentary and the hymnal (words, sheet music, and the hymns
// moderators added in other languages) on the phone, so they open without
// internet. Runs quietly in the background after sign-in. The files go into the
// service worker's "gospel-banker-library" cache (see sw.js).
import { state } from './app.js';

const LIBRARY = 'gospel-banker-library';
const STATUS_KEY = 'gb_library_offline';
const REFRESH_MS = 12 * 60 * 60 * 1000; // look for newly added hymns twice a day
// EGW commentary (bundled vols. 1-7 + comments admins added + the reader's own notes), one file.
export const NOTES_URL = '/api/bible-notes/all';
const NOTES_KEY = 'gb_egw_offline';

let running = null;
const listeners = new Set();

export function libraryStatus() {
  try { return JSON.parse(localStorage.getItem(STATUS_KEY) || 'null'); } catch { return null; }
}
const setStatus = (s) => {
  try { localStorage.setItem(STATUS_KEY, JSON.stringify(s)); } catch {}
  listeners.forEach((fn) => fn(s));
};

// Text for the small line under the Bible and Hymnal titles.
export function statusText(s = libraryStatus()) {
  if (!('caches' in window)) return '';
  if (s?.saving) return `⬇️ Saving for offline use… ${Math.round((s.done / Math.max(s.total, 1)) * 100)}%`;
  if (s?.incomplete) return '⚠️ Partly saved. Open the app with internet to finish saving.';
  if (s?.savedAt) return '✓ Saved on this device. Works without internet.';
  return '';
}

// Keeps a status line up to date while it is on screen.
export function mountStatus(el) {
  if (!el) return;
  const draw = (s) => { if (!el.isConnected) { listeners.delete(draw); return; } el.textContent = statusText(s); el.hidden = !el.textContent; };
  listeners.add(draw);
  draw(libraryStatus());
}

const authed = (url) => fetch(url, { headers: state.token ? { authorization: 'Bearer ' + state.token } : {} });

// Run a list of jobs a few at a time.
async function pool(items, size, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) await fn(items[i++]); }));
}

async function run() {
  const cache = await caches.open(LIBRARY);
  navigator.storage?.persist?.().catch(() => {});
  const english = await (await fetch('/hymnal/en.json')).json();
  const books = await (await fetch('/bible/kjv/books.json')).json();
  // Hymns first (small), then the Bible, so the hymnal is ready offline soonest.
  const hymnFiles = ['/hymnal/en.json', '/vendor/abcjs-6.7.2.min.js'];
  for (const h of english.hymns) if (h.s) hymnFiles.push(`/hymnal/scores/en-${h.n}.abc`);
  const bibleFiles = ['/bible/kjv/books.json', ...books.map((b) => `/bible/kjv/${b.id}.json`)];

  // Hymns moderators added: the list for each language, then each hymn.
  const langs = await (await fetch('/api/hymnal/languages')).json();
  const data = ['/api/hymnal/languages'];
  // Every language's list is saved (empty ones too, so moderators can open them offline).
  const lists = await Promise.all(langs.map(async (l) => {
    const url = `/api/hymns?lang=${l.code}`;
    const res = await authed(url);
    if (!res.ok) return [];
    await cache.put(url, res.clone());
    return (await res.json()).map((h) => ({ lang: l.code, number: h.number }));
  }));
  for (const h of lists.flat()) data.push(`/api/hymns/${h.lang}/${h.number}`);

  let done = 0, failed = 0;
  const total = hymnFiles.length + data.length + bibleFiles.length;
  const tick = () => { done++; if (done % 10 === 0 || done === total) setStatus({ ...libraryStatus(), saving: true, done, total }); };
  setStatus({ ...libraryStatus(), saving: true, done, total });
  const saveFile = async (url) => {
    try { if (!(await cache.match(url))) await cache.add(url); } catch { failed++; }
    tick();
  };

  const scores = [];
  await pool(hymnFiles, 4, saveFile);
  await pool(data, 4, async (url) => {
    try {
      const res = await authed(url);
      if (!res.ok) throw new Error();
      await cache.put(url, res.clone());
      const h = await res.json().catch(() => null);
      if (h?.score_url) scores.push(h.score_url);
    } catch { failed++; }
    tick();
  });
  // Sheet music pictures/PDFs that moderators uploaded.
  await pool(scores, 3, async (url) => { try { if (!(await cache.match(url))) await cache.add(url); } catch { failed++; } });
  await pool(bibleFiles, 4, saveFile);
  if (!(await saveNotesOffline())) failed++;
  // If anything failed (weak signal), try again next time the app opens online.
  setStatus({ savedAt: Date.now(), incomplete: failed > 0 });
}

// Saves (or refreshes) the EGW commentary file. Also called after a reader adds,
// edits or deletes a note, so the offline copy matches what they see online.
export async function saveNotesOffline() {
  if (!('caches' in window) || !state.token) return false;
  try {
    const res = await authed(NOTES_URL);
    if (!res.ok) return false;
    await (await caches.open(LIBRARY)).put(NOTES_URL, res);
    try { localStorage.setItem(NOTES_KEY, String(Date.now())); } catch {}
    return true;
  } catch { return false; }
}

// EGW comments for one chapter from the saved copy (null if it was never saved).
export async function offlineNotes(book, chapter) {
  if (!('caches' in window)) return null;
  try {
    const hit = await caches.match(NOTES_URL, { ignoreVary: true });
    if (!hit) return null;
    return (await hit.json()).filter((n) => n.book === book && n.chapter === chapter)
      .sort((a, b) => a.verse_from - b.verse_from || a.verse_to - b.verse_to);
  } catch { return null; }
}

// Start saving (or refreshing) unless it was done recently.
export function saveLibraryOffline({ force = false } = {}) {
  if (!('caches' in window) || !navigator.onLine || !state.token) return Promise.resolve();
  const s = libraryStatus();
  if (!force && s?.savedAt && !s.incomplete && Date.now() - s.savedAt < REFRESH_MS) {
    // Bible and hymnal are already saved: just add the commentary if this phone doesn't have it yet.
    let notesAt = 0;
    try { notesAt = Number(localStorage.getItem(NOTES_KEY)) || 0; } catch {}
    return notesAt ? Promise.resolve() : saveNotesOffline();
  }
  if (!running) {
    running = run().catch(() => setStatus({ savedAt: s?.savedAt || null })).finally(() => { running = null; });
  }
  return running;
}
