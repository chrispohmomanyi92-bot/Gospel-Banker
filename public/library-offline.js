// Saves the whole KJV Bible and the hymnal (words, sheet music, and the hymns
// moderators added in other languages) on the phone, so they open without
// internet. The files go into the service worker's "gospel-banker-library"
// cache (see sw.js).
//
// - The first time someone signs in on a device, a popup offers the download
//   and lets them pick the Bible, the hymnal or both.
// - After that the app keeps what they chose up to date by itself: whenever it
//   is open with internet it compares the server's list of files
//   (/api/library/manifest) and the hymn lists with what is saved, and quietly
//   downloads only the parts that are new or changed.
import { state } from './app.js';

const LIBRARY = 'gospel-banker-library';
const STATUS_KEY = 'gb_library_offline';   // progress and last finished save
const CHOICE_KEY = 'gb_library_choice';    // { bible, hymnal } picked in the popup
const SAVED_KEY = 'gb_library_saved';      // fingerprints of what is saved
const CHECK_MS = 30 * 60 * 1000;           // look for updates at most every 30 minutes
const PART_NAMES = { bible: 'the Bible', hymnal: 'the hymnal' };

let running = null;
const listeners = new Set();

const read = (key) => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
const write = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch {} };

export function libraryStatus() { return read(STATUS_KEY); }
const setStatus = (s) => { write(STATUS_KEY, s); listeners.forEach((fn) => fn(s)); };

// What the member chose to keep on this device. Members who saved the library
// before the popup existed keep both, so nothing changes for them.
export function libraryChoice() {
  const c = read(CHOICE_KEY);
  if (c) return c;
  if (libraryStatus()?.savedAt) { const both = { bible: true, hymnal: true }; write(CHOICE_KEY, both); return both; }
  return null;
}
const setChoice = (c) => { write(CHOICE_KEY, c); listeners.forEach((fn) => fn(libraryStatus())); };

const supported = () => 'caches' in window;
const pct = (s) => Math.round((s.done / Math.max(s.total, 1)) * 100);

// Text for the small line under the Bible and Hymnal titles.
export function statusText(s = libraryStatus(), part) {
  if (!supported()) return '';
  if (part && !libraryChoice()?.[part]) return '';
  if (s?.saving) return `⬇️ Saving for offline use… ${pct(s)}%`;
  if (s?.incomplete) return '⚠️ Partly saved. Open the app with internet to finish saving.';
  if (s?.savedAt) return '✓ Saved on this device. Works without internet. Updates download by themselves.';
  return '';
}

// Keeps a status line up to date while it is on screen. When the member has
// not downloaded this part, it shows a button to do it.
export function mountStatus(el, part, { buttonOnly = false } = {}) {
  if (!el) return;
  const draw = (s) => {
    if (!el.isConnected) { listeners.delete(draw); return; }
    if (part && supported() && !libraryChoice()?.[part]) {
      el.innerHTML = `<button type="button" class="btn small ghost">📥 Download ${PART_NAMES[part]} for offline use</button>`;
      el.querySelector('button').onclick = () => offerLibraryDownload({ only: part });
      el.hidden = false;
      return;
    }
    el.textContent = buttonOnly ? '' : statusText(s, part); el.hidden = !el.textContent;
  };
  listeners.add(draw);
  draw(libraryStatus());
}

const authed = (url) => fetch(url, { cache: 'no-cache', headers: state.token ? { authorization: 'Bearer ' + state.token } : {} });

// Run a list of jobs a few at a time.
async function pool(items, size, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) await fn(items[i++]); }));
}

// Same short fingerprint the server uses (first 16 hex digits of SHA-256).
async function hashOf(res) {
  if (!crypto?.subtle) return null;
  const buf = await crypto.subtle.digest('SHA-256', await res.arrayBuffer());
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
}

async function run() {
  const choice = libraryChoice() || {};
  const cache = await caches.open(LIBRARY);
  navigator.storage?.persist?.().catch(() => {});
  const manifest = await (await fetch('/api/library/manifest', { cache: 'no-cache' })).json();
  const saved = read(SAVED_KEY) || { files: {}, hymns: {} };
  saved.files ||= {}; saved.hymns ||= {};

  // 1. Bible and hymnal files: only the ones that are missing or changed.
  //    Hymns first (small), then the Bible, so the hymnal is ready offline soonest.
  const wanted = { ...(choice.hymnal ? manifest.hymnal.files : {}), ...(choice.bible ? manifest.bible.files : {}) };
  const files = [];
  for (const [url, hash] of Object.entries(wanted)) {
    if (saved.files[url] === hash) continue;
    const hit = await cache.match(url);
    if (hit && !saved.files[url] && (await hashOf(hit)) === hash) { saved.files[url] = hash; continue; } // saved before fingerprints existed
    files.push(url);
  }
  // Files the server no longer has (an old version of a script, a removed score).
  for (const url of Object.keys(saved.files)) {
    const part = url.startsWith('/bible/') ? manifest.bible : manifest.hymnal;
    if (!part.files[url]) { await cache.delete(url); delete saved.files[url]; }
  }

  // 2. Hymns moderators added in other languages: the list for each language,
  //    then each hymn that is new or was edited since it was saved.
  const data = [];
  const scores = [];
  if (choice.hymnal) {
    const langsRes = await authed('/api/hymnal/languages');
    await cache.put('/api/hymnal/languages', langsRes.clone());
    const langs = await langsRes.json();
    const keep = new Set();
    // Every language's list is saved (empty ones too, so moderators can open them offline).
    await Promise.all(langs.map(async (l) => {
      const url = `/api/hymns?lang=${l.code}`;
      const res = await authed(url);
      if (!res.ok) { (await cache.keys()).forEach((r) => { const p = new URL(r.url).pathname; if (p.startsWith(`/api/hymns/${l.code}/`)) keep.add(p); }); return; }
      await cache.put(url, res.clone());
      for (const h of await res.json()) {
        const hymnUrl = `/api/hymns/${l.code}/${h.number}`;
        keep.add(hymnUrl);
        if (!h.updated_at || saved.hymns[hymnUrl] !== h.updated_at || !(await cache.match(hymnUrl))) data.push({ url: hymnUrl, updated_at: h.updated_at });
      }
    }));
    // Hymns that were deleted or renumbered.
    for (const req of await cache.keys()) {
      const p = new URL(req.url).pathname;
      if (/^\/api\/hymns\/[^/]+\/\d+$/.test(p) && !keep.has(p)) { await cache.delete(req); delete saved.hymns[p]; }
    }
  }

  let done = 0, failed = 0;
  const total = files.length + data.length;
  const tick = () => { done++; if (done % 5 === 0 || done === total) setStatus({ ...libraryStatus(), saving: true, done, total }); };
  if (total) setStatus({ ...libraryStatus(), saving: true, done, total });

  const hymnFirst = files.filter((u) => !u.startsWith('/bible/'));
  const bibleFiles = files.filter((u) => u.startsWith('/bible/'));
  const saveFile = async (url) => {
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) throw new Error();
      await cache.put(url, res);
      saved.files[url] = wanted[url];
    } catch { failed++; }
    tick();
  };
  await pool(hymnFirst, 4, saveFile);
  await pool(data, 4, async ({ url, updated_at }) => {
    try {
      const res = await authed(url);
      if (!res.ok) throw new Error();
      await cache.put(url, res.clone());
      const h = await res.json().catch(() => null);
      if (h?.score_url) scores.push(h.score_url);
      if (updated_at) saved.hymns[url] = updated_at;
    } catch { failed++; }
    tick();
  });
  // Sheet music pictures/PDFs that moderators uploaded (each upload gets a new name).
  await pool(scores, 3, async (url) => { try { if (!(await cache.match(url))) await cache.add(url); } catch { failed++; } });
  write(SAVED_KEY, saved); // keep what is done so far, even if the Bible is cut off
  await pool(bibleFiles, 4, saveFile);
  write(SAVED_KEY, saved);
  // If anything failed (weak signal), try again next time the app is online.
  setStatus({ savedAt: total || !libraryStatus()?.savedAt ? Date.now() : libraryStatus().savedAt, checkedAt: Date.now(), incomplete: failed > 0 });
}

// Download what the member chose, or bring it up to date. Cheap when nothing
// changed: one small list from the server and one list per hymnal language.
export function saveLibraryOffline({ force = false } = {}) {
  const choice = libraryChoice();
  if (!supported() || !navigator.onLine || !state.token || !(choice?.bible || choice?.hymnal)) return Promise.resolve();
  const s = libraryStatus();
  if (!force && !s?.incomplete && s?.checkedAt && Date.now() - s.checkedAt < CHECK_MS) return running || Promise.resolve();
  if (!running) {
    running = run().catch(() => setStatus({ savedAt: s?.savedAt || null, checkedAt: s?.checkedAt || null, incomplete: Boolean(s?.savedAt) }))
      .finally(() => { running = null; });
  }
  return running;
}

// Keep checking for updates while the app is open, and when it comes back.
export function startLibraryUpdates() {
  saveLibraryOffline();
  setInterval(() => saveLibraryOffline(), CHECK_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') saveLibraryOffline(); });
  window.addEventListener('online', () => saveLibraryOffline());
}

const mb = (bytes) => `${Math.max(0.1, bytes / 1e6).toFixed(1)} MB`;

// The download popup. Shown by itself the first time someone signs in on this
// device; the "Download … for offline use" buttons open it again later.
export async function offerLibraryDownload({ only } = {}) {
  if (!supported() || document.getElementById('libraryDialog')) return;
  let sizes = { bible: 4.2e6, hymnal: 1.5e6 };
  try { const m = await (await fetch('/api/library/manifest', { cache: 'no-cache' })).json(); sizes = { bible: m.bible.bytes, hymnal: m.hymnal.bytes }; } catch {}
  const current = libraryChoice() || {};
  const checked = (part) => (only ? only === part || current[part] : true) ? 'checked' : '';
  const dlg = document.createElement('dialog');
  dlg.id = 'libraryDialog';
  dlg.innerHTML = `<form method="dialog" class="library-offer">
    <div class="library-offer-icon" aria-hidden="true">📖🎵</div>
    <h3>Read and sing without internet</h3>
    <p class="small muted">Download the Bible and the hymnal onto this ${/Mobi|Android/i.test(navigator.userAgent) ? 'phone' : 'device'} once. After that they open with no internet, and any new or corrected parts download by themselves in the background.</p>
    <div class="library-picks">
      <label class="library-pick"><input type="checkbox" name="bible" ${checked('bible')}><span><b>📖 Holy Bible</b><span class="muted small">King James Version, all 66 books · ${mb(sizes.bible)}</span></span></label>
      <label class="library-pick"><input type="checkbox" name="hymnal" ${checked('hymnal')}><span><b>🎵 SDA Hymnal</b><span class="muted small">Words, sheet music and every language · ${mb(sizes.hymnal)}</span></span></label>
    </div>
    <div class="library-progress" hidden><progress max="100" value="0"></progress><p class="small muted" id="libraryProgressText">Starting…</p></div>
    <p class="small muted library-tip">Tip: use Wi-Fi if your data bundle is small. You can also do this later from the Bible or Hymnal page.</p>
    <div class="row" style="justify-content:flex-end"><button class="btn ghost" value="later">Not now</button><button class="btn gold" value="download">📥 Download</button></div>
  </form>`;
  document.body.appendChild(dlg);
  dlg.showModal();
  const form = dlg.querySelector('form');
  const [later, go] = form.querySelectorAll('.row button');
  const syncButton = () => { go.disabled = !form.bible.checked && !form.hymnal.checked; };
  form.onchange = syncButton; syncButton();

  form.onsubmit = (e) => {
    const action = e.submitter?.value;
    if (action !== 'download') return;
    e.preventDefault();
    setChoice({ bible: form.bible.checked || Boolean(current.bible), hymnal: form.hymnal.checked || Boolean(current.hymnal) });
    form.querySelector('.library-picks').hidden = true;
    form.querySelector('.library-tip').hidden = true;
    const box = form.querySelector('.library-progress'); box.hidden = false;
    const bar = box.querySelector('progress'), text = box.querySelector('#libraryProgressText');
    later.textContent = 'Continue in background'; later.value = 'close';
    go.hidden = true;
    const draw = (s) => {
      if (!dlg.isConnected) { listeners.delete(draw); return; }
      if (s?.saving) { bar.value = pct(s); text.textContent = `Downloading… ${pct(s)}%. You can keep using the app.`; }
    };
    listeners.add(draw);
    saveLibraryOffline({ force: true }).then(() => {
      listeners.delete(draw);
      if (!dlg.isConnected) return;
      const s = libraryStatus();
      bar.value = 100;
      text.textContent = s?.incomplete
        ? '⚠️ Some parts could not be downloaded (weak signal). The app will finish by itself next time it is online.'
        : '✓ Saved on this device. It works without internet, and updates will download by themselves.';
      later.textContent = 'Done';
    });
  };
  // Closing without downloading counts as "Not now": the buttons on the Bible
  // and Hymnal pages offer it again.
  dlg.onclose = () => { if (!libraryChoice()) setChoice({ bible: false, hymnal: false }); dlg.remove(); };
}

// First sign-in on this device: offer the download once.
export function maybeOfferLibraryDownload() {
  if (!supported() || libraryChoice() || !navigator.onLine) return;
  setTimeout(() => { if (!libraryChoice() && !document.querySelector('dialog[open]')) offerLibraryDownload(); }, 1200);
}
