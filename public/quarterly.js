// Sabbath School quarterly: this quarter's lessons, this week's daily readings and Bible
// texts (opening in the app's KJV Bible), and links to the official places to read
// the full lesson. The study guide text is © General Conference of SDA, so the app
// shows only titles, dates and Bible references.
import { api, esc } from './app.js';
import { parseRef } from './bible.js';

const $ = (sel, el = document) => el.querySelector(sel);
const SAVED = 'gb_quarterly';
const APP_LINK = 'https://play.google.com/store/apps/details?id=com.cryart.sabbathschool';
const DAYS = ['Sabbath', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

export const savedQuarterly = () => { try { return JSON.parse(localStorage.getItem(SAVED) || 'null'); } catch { return null; } };
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// The quarter for today. Falls back to the copy saved on this phone when offline.
export async function loadQuarterly() {
  const day = localDay();
  const saved = savedQuarterly();
  if (saved && saved.start <= day && day <= saved.end && saved._at && Date.now() - saved._at < 12 * 3600e3) return saved;
  try {
    const q = await api(`/quarterly?today=${day}`);
    try { localStorage.setItem(SAVED, JSON.stringify({ ...q, _at: Date.now() })); } catch {}
    return q;
  } catch (err) {
    if (saved) return saved;
    throw err;
  }
}

// The lesson that covers a day (or the next one, or the last one).
export function weekFor(q, day = localDay()) {
  return q.weeks.find((w) => w.start <= day && day <= w.end) || q.weeks.find((w) => w.start > day) || q.weeks[q.weeks.length - 1];
}
// Short line for the home tile.
export function homeLabel() {
  const q = savedQuarterly();
  const w = q && q.weeks?.length && weekFor(q);
  return w ? `Lesson ${w.n}` : 'Bible study guide';
}

const fmt = (iso, opts) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, opts);
const range = (a, b) => `${fmt(a, { month: 'short', day: 'numeric' })} – ${fmt(b, { month: 'short', day: 'numeric' })}`;
const lessonUrl = (q, w) => `${q.ssnet}less${String(w.n).padStart(2, '0')}.html`;

// "Dan. 2:28; Matt. 24:15, 16; 7:10" -> [{ text, ref }] where ref is the first verse to open.
export function splitRefs(text) {
  const out = [];
  let book = '';
  for (const raw of String(text || '').replace(/[–—]/g, '-').split(/\s*;\s*|\s*,\s*|\s+and\s+/)) {
    const t = raw.trim().replace(/\.$/, '');
    if (!t) continue;
    const m = t.match(/^((?:\d\s*)?[A-Za-z][A-Za-z. ]*?)\.?\s*(\d.*)?$/);
    if (m && /[a-z]/i.test(t)) { book = m[1]; out.push({ text: t, ref: `${m[1]} ${(m[2] || '1').split('-')[0]}` }); }
    else if (/:/.test(t) && book) out.push({ text: t, ref: `${book} ${t.split('-')[0]}` });
    else if (out.length) out[out.length - 1].text += `, ${t}`;
  }
  return out;
}
async function refLinks(text) {
  const parts = await Promise.all(splitRefs(text).map(async (p) => {
    const r = await parseRef(p.ref).catch(() => null);
    return r ? `<a class="q-ref" href="#/bible/${r.book}/${r.chapter}${r.verse ? '?v=' + r.verse : ''}">${esc(p.text)}</a>` : `<span class="q-ref plain">${esc(p.text)}</span>`;
  }));
  return parts.join('');
}

export async function renderQuarterly(view, args) {
  view.innerHTML = '<div class="page narrow"><div class="empty">Loading the Sabbath School lesson…</div></div>';
  const q = await loadQuarterly();
  const today = localDay();
  const now = weekFor(q, today);
  const w = q.weeks.find((x) => x.n === Number(args[0])) || now;
  const isNow = w === now;
  const [reading, memory] = await Promise.all([refLinks(w.reading), refLinks(w.memory_ref)]);
  const dayRow = (d) => {
    const on = d.date === today;
    return `<li class="${on ? 'today' : ''}"><span class="q-day">${DAYS[d.n - 1] || ''}<small>${d.date ? esc(fmt(d.date, { month: 'short', day: 'numeric' })) : ''}</small></span>
      <span class="q-dt">${esc(d.title)}${on ? ' <span class="tag">Today</span>' : ''}</span></li>`;
  };
  view.innerHTML = `<div class="page narrow quarterly">
    <a href="#/feed" class="muted small" style="text-decoration:none">← Home</a>
    <header class="q-hero" style="--q:${esc(q.color)}">
      <div class="eyebrow">Sabbath School · ${esc(q.human_date)}</div>
      <h2>${esc(q.title)}</h2>
      <div class="q-sub">Adult Bible Study Guide</div>
    </header>
    <section class="card q-week">
      <div class="eyebrow">${isNow ? 'This week' : 'Lesson'} · Lesson ${w.n} · ${esc(range(w.start, w.end))}</div>
      <h3>${esc(w.title)}</h3>
      ${memory ? `<div class="q-line"><b>Memory text</b><div class="q-refs">${memory}</div></div>` : ''}
      ${reading ? `<div class="q-line"><b>Read for this week's study</b><div class="q-refs">${reading}</div></div>` : ''}
      <ol class="q-days">${w.days.map(dayRow).join('')}</ol>
      <div class="q-actions">
        <a class="btn" href="${esc(lessonUrl(q, w))}" target="_blank" rel="noopener">Read the full lesson ↗</a>
        <a class="btn ghost" href="${APP_LINK}" target="_blank" rel="noopener">Sabbath School app ↗</a>
      </div>
      <p class="muted small" style="margin:8px 0 0">Tap a Bible text to open it in the King James Version.</p>
    </section>
    <h3 class="bible-h">All lessons this quarter</h3>
    <div class="q-list">${q.weeks.map((x) => `<a class="card row ${x === now ? 'now' : ''} ${x === w ? 'open' : ''}" href="#/quarterly/${x.n}">
      <span class="q-num">${x.n}</span><div style="flex:1;min-width:0"><b>${esc(x.title)}</b><div class="muted small">${esc(range(x.start, x.end))}${x === now ? ' · This week' : ''}</div></div><span>›</span></a>`).join('')}</div>
    <p class="muted small">Lesson titles and dates from the Sabbath School app's lesson list (Adventech). The Adult Sabbath School Bible Study Guide is © General Conference of Seventh-day Adventists; read it at <a href="${esc(q.ssnet)}" target="_blank" rel="noopener">Sabbath School Net</a> or in the Sabbath School app.</p>
  </div>`;
  if (args[0]) $('.q-week', view)?.scrollIntoView({ block: 'start' });
}
